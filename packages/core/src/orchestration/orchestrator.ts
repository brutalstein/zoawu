import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  ApprovalSchema,
  AssetRevisionSchema,
  CONTRACT_SCHEMA_VERSION,
  CreateProjectInputSchema,
  CreateTaskInputSchema,
  EvidenceRecordSchema,
  PrivacyProfileSchema,
  TaskPolicySchema,
  type Approval,
  type AssetRevision,
  type CreateProjectInput,
  type CreateTaskInput,
  type EvidenceRecord,
  type JobEvent,
  type Project,
  type Task,
  type TaskState,
  isGate,
  isRun,
  RUN_CONTRACT,
} from "@zoawu/contracts";
import { ContentAddressableStore } from "../storage/artifact-store.js";
import { ProductionBible } from "../plan/bible.js";
import { ZoawuDatabase } from "../storage/db.js";
import { SafePathBroker } from "../storage/path-broker.js";
import { BudgetLedger, PolicyBroker, PolicyViolationError, type ProjectBudgetSummary } from "./policy-and-ledger.js";
import { studioReleaseBlockers } from "./release-rights.js";
import { MemorySecretVault, type SecretVault } from "../storage/vault.js";

export class OrchestratorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OrchestratorError";
    this.code = code;
  }
}

export interface ZoawuEngineOptions {
  dbPath: string;
  artifactsDir: string;
  vault?: SecretVault;
  offlineMode?: boolean;
}

/** How a step went that its maker ran itself. */
export interface RunEnd {
  state: "SUCCEEDED" | "FAILED" | "CANCELED";
  said: string;
  /** The program or model that did it. */
  by: string;
  input_hashes?: string[];
}

/** What the minds of a project took. `untold` questions went to a program that did not say how much. */
export interface TokenSum {
  asked: number;
  untold: number;
  input: number;
  /** The part of `input` that came from a cache. */
  cached: number;
  output: number;
}

export interface AuditExportBundle {
  schema_version: typeof CONTRACT_SCHEMA_VERSION;
  exported_at: string;
  project: Project;
  budget: ProjectBudgetSummary;
  tasks: Task[];
  assets: AssetRevision[];
  approvals: Approval[];
  evidence: EvidenceRecord[];
  tokens: TokenSum;
  release_rights_passed: boolean;
  rights_blockers: string[];
}

/**
 * Authoritative local durable orchestrator owning projects, task DAGs, leases,
 * CAS project revisions, editor locks, assets, approvals, budget ledger, and events.
 */
export class ZoawuEngine {
  readonly zdb: ZoawuDatabase;
  readonly artifacts: ContentAddressableStore;
  readonly policy: PolicyBroker;
  readonly ledger: BudgetLedger;
  readonly bible: ProductionBible;
  readonly vault: SecretVault;
  readonly offlineMode: boolean;

  constructor(options: ZoawuEngineOptions) {
    this.zdb = new ZoawuDatabase(options.dbPath);
    this.artifacts = new ContentAddressableStore(options.artifactsDir);
    this.policy = new PolicyBroker();
    this.ledger = new BudgetLedger(this.zdb);
    this.bible = new ProductionBible(this.zdb, (projectId, revised) => {
      this.appendEvent(projectId, null, "bible.revised", { entries: revised });
      const ids = new Set(revised.map((r) => r.entry_id));
      this.markStale(
        projectId,
        this.listTasks(projectId)
          .filter((t) => (t.state === "SUCCEEDED" || t.state === "RUNNING") && t.reads.some((id) => ids.has(id)))
          .map((t) => t.task_id),
        { trigger_entry_ids: [...ids] },
      );
    });
    this.vault = options.vault ?? new MemorySecretVault();
    this.offlineMode = options.offlineMode ?? true;
  }

  close(): void {
    this.zdb.close();
  }

  createProject(rawInput: CreateProjectInput): Project {
    const input = CreateProjectInputSchema.parse(rawInput);
    const rootKey = (dir: string) => {
      const resolved = path.resolve(dir);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    const takenBy = (key: string) => {
      const rows = this.zdb.db
        .prepare("SELECT name, local_root_path FROM projects")
        .all() as Array<{ name: string; local_root_path: string }>;
      return rows.find((row) => rootKey(row.local_root_path) === key);
    };
    const early = takenBy(rootKey(input.root_path));
    if (early) {
      throw new OrchestratorError(
        "PROJECT_FOLDER_TAKEN",
        `This folder already belongs to '${early.name}'. Pick another folder.`,
      );
    }
    const broker = new SafePathBroker(input.root_path);
    const projectId = input.project_id ?? `proj_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const rootHandle = `root_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();

    this.zdb.transaction(() => {
      // Checked inside the transaction so existing duplicate folders still open while new clashes are blocked.
      const clash = takenBy(rootKey(broker.canonicalRoot));
      if (clash) {
        throw new OrchestratorError(
          "PROJECT_FOLDER_TAKEN",
          `This folder already belongs to '${clash.name}'. Pick another folder.`,
        );
      }
      this.zdb.db
        .prepare(
          `INSERT INTO projects
           (project_id, name, revision, engine_id, engine_version, target_json, root_handle, local_root_path, privacy, budget_currency, budget_max_micros, gdd_revision, style_revision, created_at, updated_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        )
        .run(
          projectId,
          input.name,
          input.engine.id,
          input.engine.version,
          JSON.stringify(input.target),
          rootHandle,
          broker.canonicalRoot,
          input.privacy,
          input.budget.currency,
          input.budget.max_micros,
          now,
          now,
        );

      this.appendEvent(projectId, null, "project.created", {
        project_id: projectId,
        name: input.name,
        engine: input.engine,
        privacy: input.privacy,
      });
    });

    return this.getProject(projectId);
  }

  adoptProject(rawInput: CreateProjectInput): Project {
    const resolved = path.resolve(rawInput.root_path);
    if (!existsSync(resolved)) {
      throw new OrchestratorError(
        "PROJECT_ROOT_MISSING",
        `Cannot adopt non-existent project directory: ${resolved}`,
      );
    }
    return this.createProject(rawInput);
  }

  getProject(projectId: string): Project {
    const row = this.zdb.db
      .prepare("SELECT * FROM projects WHERE project_id = ?")
      .get(projectId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new OrchestratorError("PROJECT_NOT_FOUND", `Project not found: ${projectId}`);
    }
    return this.mapProject(row);
  }

  /** Whether the tools that need the internet may be used for this project at all. */
  setPrivacy(projectId: string, privacy: Project["privacy"]): Project {
    return this.zdb.transaction(() => {
      this.getProject(projectId);
      this.zdb.db
        .prepare("UPDATE projects SET privacy = ?, updated_at = ? WHERE project_id = ?")
        .run(PrivacyProfileSchema.parse(privacy), new Date().toISOString(), projectId);
      this.appendEvent(projectId, null, "project.privacy", { privacy });
      return this.getProject(projectId);
    });
  }

  rename(projectId: string, name: string): void {
    this.zdb.transaction(() => {
      this.getProject(projectId);
      const next = CreateProjectInputSchema.shape.name.parse(name);
      this.zdb.db.prepare("UPDATE projects SET name = ?, updated_at = ? WHERE project_id = ?").run(next, new Date().toISOString(), projectId);
      this.appendEvent(projectId, null, "project.renamed", { name: next });
    });
  }

  getProjectRootPath(projectId: string): string {
    const row = this.zdb.db
      .prepare("SELECT local_root_path FROM projects WHERE project_id = ?")
      .get(projectId) as { local_root_path: string } | undefined;
    if (!row) {
      throw new OrchestratorError("PROJECT_NOT_FOUND", `Project not found: ${projectId}`);
    }
    return row.local_root_path;
  }

  listProjectRoots(): string[] {
    const rows = this.zdb.db
      .prepare("SELECT local_root_path FROM projects")
      .all() as Array<{ local_root_path: string }>;
    return rows.map((r) => r.local_root_path);
  }

  getProjectPathBroker(projectId: string): SafePathBroker {
    return new SafePathBroker(this.getProjectRootPath(projectId));
  }

  listProjects(removed = false): Project[] {
    const rows = this.zdb.db
      .prepare(`SELECT * FROM projects WHERE removed_at IS ${removed ? "NOT NULL" : "NULL"} ORDER BY created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProject(r));
  }

  /** Takes a project off the list, or puts it back. Its folder and its history stay as they are. */
  setProjectRemoved(projectId: string, removed: boolean): void {
    this.zdb.transaction(() => {
      this.getProject(projectId);
      this.zdb.db.prepare("UPDATE projects SET removed_at = ? WHERE project_id = ?").run(removed ? new Date().toISOString() : null, projectId);
      this.appendEvent(projectId, null, removed ? "project.removed" : "project.restored", {});
    });
  }

  /** The same for what was made in it. Its revisions stay, and a new one brings it back. */
  setAssetRemoved(projectId: string, assetId: string, removed: boolean): void {
    this.zdb.transaction(() => {
      if (this.listAssetRevisions(projectId, assetId).length === 0) throw new OrchestratorError("NOT_FOUND", `There is no ${assetId} in this project.`);
      if (removed) {
        const needed = this.listTasks(projectId).some(
          ({ state, payload }) =>
            state !== "CANCELED" && !payload.forge && (payload.asset_id === assetId || (Array.isArray(payload.shared_asset_ids) && payload.shared_asset_ids.includes(assetId))),
        );
        if (needed) throw new OrchestratorError("ASSET_NEEDED", `The plan of the game needs ${assetId}. Change the plan in Game first.`);
        this.zdb.db.prepare("INSERT OR REPLACE INTO removed_assets VALUES (?, ?, ?)").run(projectId, assetId, new Date().toISOString());
      } else {
        this.zdb.db.prepare("DELETE FROM removed_assets WHERE project_id = ? AND asset_id = ?").run(projectId, assetId);
      }
      this.appendEvent(projectId, null, removed ? "asset.removed" : "asset.restored", { asset_id: assetId });
    });
  }

  listRemovedAssets(projectId: string): Array<{ asset_id: string; removed_at: string }> {
    return this.zdb.db
      .prepare("SELECT asset_id, removed_at FROM removed_assets WHERE project_id = ? ORDER BY removed_at DESC")
      .all(projectId) as Array<{ asset_id: string; removed_at: string }>;
  }

  createTask(rawInput: CreateTaskInput): Task {
    const input = CreateTaskInputSchema.parse(rawInput);
    if (input.capability === "release.export_bundle") input.policy.requires_approval = true;
    if (isRun(input)) throw new OrchestratorError("INVALID_TRANSITION", "Such a step is begun by whoever carries it out.");

    return this.zdb.transaction(() => {
      const project = this.getProject(input.project_id);

      // Idempotency return if already exists
      const existing = this.zdb.db
        .prepare("SELECT * FROM tasks WHERE project_id = ? AND idempotency_key = ?")
        .get(input.project_id, input.idempotency_key) as Record<string, unknown> | undefined;
      if (existing) {
        return this.mapTask(existing);
      }

      if (input.expected_project_revision !== project.revision) {
        throw new OrchestratorError(
          "STALE_PROJECT_REVISION",
          `Expected project revision ${input.expected_project_revision}, actual is ${project.revision}.`,
        );
      }

      const taskId = input.task_id ?? `task_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

      // Verify all dependency tasks exist in the same project and form an acyclic DAG
      for (const depId of input.depends_on) {
        if (depId === taskId) {
          throw new OrchestratorError("DAG_CYCLE_DETECTED", `Task '${taskId}' cannot depend on itself.`);
        }
        const dep = this.zdb.db
          .prepare("SELECT task_id FROM tasks WHERE project_id = ? AND task_id = ?")
          .get(input.project_id, depId);
        if (!dep) {
          throw new OrchestratorError(
            "DEPENDENCY_NOT_FOUND",
            `Dependency task '${depId}' does not exist in project '${input.project_id}'.`,
          );
        }
      }
      this.assertNoDagCycle(input.project_id, taskId, input.depends_on);

      const initialState: TaskState = input.policy.requires_approval
        ? "APPROVAL_REQUIRED"
        : this.areDependenciesSucceeded(input.project_id, input.depends_on)
          ? "READY"
          : "PLANNED";

      const now = new Date().toISOString();
      this.zdb.db
        .prepare(
          `INSERT INTO tasks
           (task_id, project_id, expected_project_revision, capability, depends_on_json, inputs_json, reads_json, payload_json, output_contract, policy_json, idempotency_key, state, attempt, worker_id, lease_expires_at, stale, error_code, error_message, result_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 0, NULL, NULL, NULL, ?, ?)`,
        )
        .run(
          taskId,
          input.project_id,
          input.expected_project_revision,
          input.capability,
          JSON.stringify(input.depends_on),
          JSON.stringify(input.inputs),
          JSON.stringify(input.reads),
          JSON.stringify(input.payload),
          input.output_contract,
          JSON.stringify(input.policy),
          input.idempotency_key,
          initialState,
          now,
          now,
        );

      this.appendEvent(input.project_id, taskId, "task.created", {
        task_id: taskId,
        capability: input.capability,
        state: initialState,
      });

      return this.getTask(taskId);
    });
  }

  /**
   * Begins a step that the caller carries out itself. The same `key` is the same step, tried once more, and what was
   * built on it before is out of date from now on. It has no lease: `endCutRuns` closes what a crash left open.
   */
  beginRun(input: { project_id: string; key: string; capability: string; after?: string | undefined; payload?: Record<string, unknown> }): Task {
    return this.zdb.transaction(() => {
      const project = this.getProject(input.project_id), nowIso = new Date().toISOString();
      const find = (key: string) => {
        const row = this.zdb.db.prepare("SELECT * FROM tasks WHERE project_id = ? AND idempotency_key = ?").get(input.project_id, key) as Record<string, unknown> | undefined;
        return row && this.mapTask(row);
      };
      const old = find(input.key), after = input.after === undefined ? undefined : find(input.after);
      if (old && !isRun(old)) throw new OrchestratorError("INVALID_TRANSITION", `Task '${old.task_id}' is not run by its maker.`);
      if (old?.state === "RUNNING") throw new OrchestratorError("INVALID_TRANSITION", `Task '${old.task_id}' is running already.`);
      const taskId = old?.task_id ?? `task_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      if (!old) {
        this.zdb.db
          .prepare(
            `INSERT INTO tasks
             (task_id, project_id, expected_project_revision, capability, depends_on_json, inputs_json, payload_json, output_contract, policy_json, idempotency_key, state, created_at, updated_at)
             VALUES (?, ?, ?, ?, '[]', '[]', '{}', ?, ?, ?, 'CREATED', ?, ?)`,
          )
          .run(taskId, input.project_id, project.revision, input.capability, RUN_CONTRACT, JSON.stringify(TaskPolicySchema.parse({})), input.key, nowIso, nowIso);
      }
      this.zdb.db
        .prepare(
          `UPDATE tasks
           SET state = 'RUNNING', attempt = attempt + 1, stale = 0, depends_on_json = ?, payload_json = ?, expected_project_revision = ?, worker_id = ?, lease_expires_at = NULL, error_code = NULL, error_message = NULL, result_json = NULL, updated_at = ?
           WHERE task_id = ?`,
        )
        .run(JSON.stringify(after ? [after.task_id] : []), JSON.stringify(input.payload ?? {}), project.revision, RUN_CONTRACT, nowIso, taskId);
      const task = this.getTask(taskId);
      this.appendEvent(input.project_id, taskId, "task.started", { task_id: taskId, capability: input.capability, attempt: task.attempt });
      const tasks = this.listTasks(input.project_id), later = this.withDependents(tasks, [taskId]);
      for (const { task_id, state, stale } of tasks) {
        if (task_id === taskId || !later.has(task_id) || state !== "SUCCEEDED" || stale) continue;
        this.zdb.db.prepare("UPDATE tasks SET stale = 1, updated_at = ? WHERE task_id = ?").run(nowIso, task_id);
        this.appendEvent(input.project_id, task_id, "task.invalidated_stale", { trigger_task_id: taskId });
      }
      return task;
    });
  }

  /** Closes a step of `beginRun`. One that came to an end leaves evidence, whether it went well or not. */
  endRun(taskId: string, end: RunEnd): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      if (!isRun(task) || task.state !== "RUNNING") throw new OrchestratorError("INVALID_TRANSITION", `Task '${taskId}' is not being run by its maker.`);
      if (end.state === "CANCELED") return this.cancel(task, end.said);
      return this.completeTask({
        taskId,
        workerId: RUN_CONTRACT,
        result: { said: end.said },
        evidence: { input_hashes: end.input_hashes ?? [], output_hashes: [], engine_or_provider_version: end.by, policy_decision: "allowed", cost_micros: 0, passed: end.state === "SUCCEEDED", summary: end.said || "Done" },
      }).task;
    });
  }

  /** For a daemon that has just started: nobody is left to finish what the one before it was running. */
  endCutRuns(): Task[] {
    const rows = this.zdb.db.prepare("SELECT task_id FROM tasks WHERE state = 'RUNNING' AND output_contract = ?").all(RUN_CONTRACT) as Array<{ task_id: string }>;
    return rows.map(({ task_id }) => this.failTask(task_id, null, "INTERRUPTED", "It was stopped before it was done."));
  }

  private notRun(task: Task): void {
    if (isRun(task)) throw new OrchestratorError("INVALID_TRANSITION", "This step belongs to a game that is made in Play. Begin it or stop it there.");
  }

  getTask(taskId: string): Task {
    const row = this.zdb.db
      .prepare("SELECT * FROM tasks WHERE task_id = ?")
      .get(taskId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new OrchestratorError("TASK_NOT_FOUND", `Task not found: ${taskId}`);
    }
    return this.mapTask(row);
  }

  listTasks(projectId: string): Task[] {
    const rows = this.zdb.db
      .prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTask(r));
  }

  recordApproval(input: {
    projectId: string;
    taskId?: string | null;
    scope: Approval["scope"];
    maxCostMicros?: number;
    decision: Approval["decision"];
    actor: string;
    reason: string;
    ttlSeconds?: number;
  }): Approval {
    return this.zdb.transaction(() => {
      this.getProject(input.projectId);
      if (input.taskId && this.getTask(input.taskId).project_id !== input.projectId) {
        throw new OrchestratorError("TASK_NOT_FOUND", `Task not found in this project: ${input.taskId}`);
      }
      const now = new Date();
      const expiresAt = new Date(now.getTime() + (input.ttlSeconds ?? 3600) * 1000).toISOString();
      const approvalId = `appr_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const decidedAt = input.decision === "PENDING" ? null : now.toISOString();

      this.zdb.db
        .prepare(
          `INSERT INTO approvals
           (approval_id, project_id, task_id, scope, max_cost_micros, decision, actor, reason, expires_at, created_at, decided_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          approvalId,
          input.projectId,
          input.taskId ?? null,
          input.scope,
          input.maxCostMicros ?? 0,
          input.decision,
          input.actor,
          input.reason,
          expiresAt,
          now.toISOString(),
          decidedAt,
        );

      if (input.taskId && input.decision === "APPROVED") {
        const task = this.getTask(input.taskId);
        if (task.state === "APPROVAL_REQUIRED") {
          const nextState: TaskState = this.areDependenciesSucceeded(
            task.project_id,
            task.depends_on,
          )
            ? "READY"
            : "PLANNED";
          this.zdb.db
            .prepare("UPDATE tasks SET state = ?, updated_at = ? WHERE task_id = ?")
            .run(nextState, now.toISOString(), task.task_id);
        }
      }

      this.appendEvent(input.projectId, input.taskId ?? null, "approval.recorded", {
        approval_id: approvalId,
        scope: input.scope,
        decision: input.decision,
      });

      const row = this.zdb.db
        .prepare("SELECT * FROM approvals WHERE approval_id = ?")
        .get(approvalId) as Record<string, unknown>;
      return this.mapApproval(row);
    });
  }

  /** The oldest ready step that `accept` agrees to. */
  leaseNextReadyTask(
    projectId: string,
    workerId: string,
    leaseMs = 30_000,
    accept: (task: Task) => boolean = () => true,
  ): Task | undefined {
    return this.zdb.transaction(() => {
      this.promotePlannedTasks(projectId);
      const candidates = this.zdb.db
        .prepare(
          "SELECT * FROM tasks WHERE project_id = ? AND state = 'READY' ORDER BY created_at ASC, rowid ASC",
        )
        .all(projectId) as Array<Record<string, unknown>>;

      const now = new Date();
      const nowIso = now.toISOString();
      const leaseUntil = new Date(now.getTime() + leaseMs).toISOString();

      for (const row of candidates) {
        const task = this.mapTask(row);
        if (task.policy.requires_editor_lock) {
          const lock = this.zdb.db
            .prepare("SELECT * FROM editor_locks WHERE project_id = ?")
            .get(projectId) as { lease_expires_at: string } | undefined;
          if (lock && new Date(lock.lease_expires_at).getTime() > now.getTime()) {
            // Editor busy: skip mutating tasks while allowing read-only tasks
            continue;
          }
        }
        if (!accept(task)) continue;
        if (task.policy.requires_editor_lock) {
          this.zdb.db
            .prepare(
              `INSERT OR REPLACE INTO editor_locks (project_id, task_id, worker_id, acquired_at, lease_expires_at)
               VALUES (?, ?, ?, ?, ?)`,
            )
            .run(projectId, task.task_id, workerId, nowIso, leaseUntil);
        }

        this.zdb.db
          .prepare(
            `UPDATE tasks
             SET state = 'RUNNING', attempt = attempt + 1, stale = ?, read_revisions_json = ?, worker_id = ?, lease_expires_at = ?, updated_at = ?
             WHERE task_id = ?`,
          )
          .run(
            // It works with what is there now. What changes while it runs marks it stale again.
            task.depends_on.map((dep) => this.getTask(dep)).some((dep) => dep.stale && !isGate(dep)) ? 1 : 0,
            JSON.stringify(
              Object.fromEntries(
                task.reads.flatMap((id) => {
                  const entry = this.bible.get(projectId, id);
                  return entry ? [[id, entry.revision]] : [];
                }),
              ),
            ),
            workerId,
            leaseUntil,
            nowIso,
            task.task_id,
          );

        this.appendEvent(projectId, task.task_id, "task.leased", {
          task_id: task.task_id,
          worker_id: workerId,
          attempt: task.attempt + 1,
          lease_expires_at: leaseUntil,
        });

        return this.getTask(task.task_id);
      }

      return undefined;
    });
  }

  heartbeat(taskId: string, workerId: string, leaseMs = 30_000): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      if (task.state !== "RUNNING" || task.worker_id !== workerId) {
        throw new OrchestratorError(
          "LEASE_MISMATCH",
          `Task '${taskId}' is not actively leased by worker '${workerId}'.`,
        );
      }
      const now = new Date();
      const leaseUntil = new Date(now.getTime() + leaseMs).toISOString();
      this.zdb.db
        .prepare("UPDATE tasks SET lease_expires_at = ?, updated_at = ? WHERE task_id = ?")
        .run(leaseUntil, now.toISOString(), taskId);

      if (task.policy.requires_editor_lock) {
        this.zdb.db
          .prepare(
            "UPDATE editor_locks SET lease_expires_at = ? WHERE project_id = ? AND task_id = ?",
          )
          .run(leaseUntil, task.project_id, taskId);
      }
      return this.getTask(taskId);
    });
  }

  completeTask(input: {
    taskId: string;
    workerId: string;
    result: Record<string, unknown>;
    evidence: Omit<EvidenceRecord, "schema_version" | "evidence_id" | "project_id" | "task_id" | "recorded_at">;
    bumpProjectRevision?: boolean;
  }): { task: Task; project: Project; evidence: EvidenceRecord } {
    const completion = this.zdb.transaction(() => {
      const task = this.getTask(input.taskId);
      if (task.state !== "RUNNING" || task.worker_id !== input.workerId) {
        throw new OrchestratorError(
          "LEASE_MISMATCH",
          `Cannot complete task '${input.taskId}' (state=${task.state}, owner=${task.worker_id}).`,
        );
      }

      const project = this.getProject(task.project_id);
      const nowIso = new Date().toISOString();

      // Compare-and-swap check when task mutates project state
      if (input.bumpProjectRevision) {
        if (project.revision !== task.expected_project_revision) {
          const message = `CAS conflict on project '${project.project_id}': expected revision ${task.expected_project_revision}, found ${project.revision}.`;
          this.failTask(task.task_id, input.workerId, "CAS_CONFLICT", message);
          return new OrchestratorError("CAS_CONFLICT", message);
        }
        this.zdb.db
          .prepare("UPDATE projects SET revision = revision + 1, updated_at = ? WHERE project_id = ?")
          .run(nowIso, project.project_id);
      }

      // Transition RUNNING -> VALIDATING -> SUCCEEDED (or FAILED if evidence failed)
      const evidenceId = `ev_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const evidenceRecord = EvidenceRecordSchema.parse({
        schema_version: CONTRACT_SCHEMA_VERSION,
        evidence_id: evidenceId,
        project_id: task.project_id,
        task_id: task.task_id,
        ...input.evidence,
        recorded_at: nowIso,
      });

      this.zdb.db
        .prepare(
          "INSERT INTO evidence_records (evidence_id, project_id, task_id, record_json, recorded_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(
          evidenceRecord.evidence_id,
          task.project_id,
          task.task_id,
          JSON.stringify(evidenceRecord),
          nowIso,
        );

      const finalState: TaskState = evidenceRecord.passed ? "SUCCEEDED" : "FAILED";
      this.zdb.db
        .prepare(
          `UPDATE tasks
           SET state = ?, worker_id = NULL, lease_expires_at = NULL, result_json = ?, error_code = ?, error_message = ?, updated_at = ?
           WHERE task_id = ?`,
        )
        .run(
          finalState,
          JSON.stringify(input.result),
          evidenceRecord.passed ? null : "VALIDATION_FAILED",
          evidenceRecord.passed ? null : evidenceRecord.summary,
          nowIso,
          task.task_id,
        );

      this.releaseEditorLock(task.project_id, task.task_id);
      this.promotePlannedTasks(task.project_id);

      this.appendEvent(task.project_id, task.task_id, `task.${finalState.toLowerCase()}`, {
        task_id: task.task_id,
        evidence_id: evidenceRecord.evidence_id,
        passed: evidenceRecord.passed,
      });

      return {
        task: this.getTask(task.task_id),
        project: this.getProject(task.project_id),
        evidence: evidenceRecord,
      };
    });
    if (completion instanceof OrchestratorError) throw completion;
    return completion;
  }

  failTask(taskId: string, workerId: string | null, code: string, message: string): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      if (workerId && task.worker_id && task.worker_id !== workerId) {
        throw new OrchestratorError("LEASE_MISMATCH", `Worker '${workerId}' does not own task '${taskId}'.`);
      }
      const nowIso = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE tasks
           SET state = 'FAILED', worker_id = NULL, lease_expires_at = NULL, error_code = ?, error_message = ?, updated_at = ?
           WHERE task_id = ?`,
        )
        .run(code, message, nowIso, taskId);
      this.releaseEditorLock(task.project_id, taskId);
      this.appendEvent(task.project_id, taskId, "task.failed", { code, message });
      return this.getTask(taskId);
    });
  }

  cancelTask(taskId: string, reason = "Canceled by user"): Task {
    const task = this.getTask(taskId);
    this.notRun(task);
    return this.cancel(task, reason);
  }

  private cancel({ task_id: taskId }: Task, reason: string): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      if (task.state === "SUCCEEDED" || task.state === "CANCELED") {
        return task;
      }
      const nowIso = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE tasks
           SET state = 'CANCELED', worker_id = NULL, lease_expires_at = NULL, error_code = 'CANCELED', error_message = ?, updated_at = ?
           WHERE task_id = ?`,
        )
        .run(reason, nowIso, taskId);
      this.releaseEditorLock(task.project_id, taskId);
      this.ledger.reconcileTaskReservations(task.project_id, taskId);
      this.appendEvent(task.project_id, taskId, "task.canceled", { reason });
      return this.getTask(taskId);
    });
  }

  pauseTask(taskId: string): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      this.notRun(task);
      if (task.state !== "READY" && task.state !== "PLANNED" && task.state !== "RUNNING") {
        throw new OrchestratorError("INVALID_TRANSITION", `Cannot pause task in state '${task.state}'.`);
      }
      const nowIso = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE tasks SET state = 'PAUSED', worker_id = NULL, lease_expires_at = NULL, updated_at = ? WHERE task_id = ?`,
        )
        .run(nowIso, taskId);
      this.releaseEditorLock(task.project_id, taskId);
      this.ledger.reconcileTaskReservations(task.project_id, taskId);
      this.appendEvent(task.project_id, taskId, "task.paused", {});
      return this.getTask(taskId);
    });
  }

  /**
   * Puts a finished or failed step back in the queue together with every step that builds on it.
   * Approval gates close again, because what was approved is about to change.
   */
  rerunTask(taskId: string): Task {
    return this.zdb.transaction(() => {
      const target = this.getTask(taskId);
      this.notRun(target);
      if (!["SUCCEEDED", "FAILED", "CANCELED"].includes(target.state)) {
        throw new OrchestratorError("INVALID_TRANSITION", `Cannot re-run task in state '${target.state}'.`);
      }
      const tasks = this.listTasks(target.project_id);
      const later = this.withDependents(tasks, [taskId]), affected = tasks.filter((t) => later.has(t.task_id));
      if (affected.some((t) => t.state === "RUNNING")) {
        throw new OrchestratorError("INVALID_TRANSITION", "A later step is still running.");
      }
      if (affected.some((t) => t.policy.max_cost_micros > 0)) {
        throw new OrchestratorError("INVALID_TRANSITION", "Paid steps cannot be re-run. Create a new task.");
      }
      const nowIso = new Date().toISOString();
      for (const task of affected) {
        const open = this.zdb.db
          .prepare("SELECT reservation_id FROM budget_reservations WHERE project_id = ? AND task_id = ? AND state IN ('RESERVED', 'RECONCILING') AND reserved_micros = 0")
          .all(task.project_id, task.task_id) as Array<{ reservation_id: string }>;
        for (const r of open) this.ledger.release(r.reservation_id, { reconciled: true });
        this.zdb.db
          .prepare(
            `UPDATE tasks
             SET state = ?, stale = 0, error_code = NULL, error_message = NULL, result_json = NULL, updated_at = ?
             WHERE task_id = ?`,
          )
          .run(task.policy.requires_approval ? "APPROVAL_REQUIRED" : "PLANNED", nowIso, task.task_id);
        this.appendEvent(task.project_id, task.task_id, "task.requeued", { trigger_task_id: taskId });
      }
      this.promotePlannedTasks(target.project_id);
      return this.getTask(taskId);
    });
  }

  resumeTask(taskId: string): Task {
    return this.zdb.transaction(() => {
      const task = this.getTask(taskId);
      if (task.state !== "PAUSED" && task.state !== "RECOVERING") {
        throw new OrchestratorError("INVALID_TRANSITION", `Cannot resume task in state '${task.state}'.`);
      }
      const nextState: TaskState = this.areDependenciesSucceeded(task.project_id, task.depends_on)
        ? "READY"
        : "PLANNED";
      const nowIso = new Date().toISOString();
      this.zdb.db
        .prepare("UPDATE tasks SET state = ?, updated_at = ? WHERE task_id = ?")
        .run(nextState, nowIso, taskId);
      this.appendEvent(task.project_id, taskId, "task.resumed", { state: nextState });
      return this.getTask(taskId);
    });
  }

  /**
   * Crash/restart recovery: transitions expired RUNNING leases to RECOVERING (not blindly READY).
   * Safe local zero-cost tasks within retry budget can then be resumed; paid tasks retain reserve
   * in RECONCILING state until reconciled to prevent double charges.
   */
  recoverExpiredLeases(now = new Date(), stillRunning: { has(taskId: string): boolean } = new Set()): Task[] {
    return this.zdb.transaction(() => {
      const nowIso = now.toISOString();
      const rows = this.zdb.db
        .prepare(
          "SELECT * FROM tasks WHERE state = 'RUNNING' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
        )
        .all(nowIso) as Array<Record<string, unknown>>;

      const recovered: Task[] = [];
      for (const row of rows) {
        const task = this.mapTask(row);
        if (stillRunning.has(task.task_id)) continue; // the computer slept through a heartbeat
        const exhausted = task.attempt >= task.policy.max_attempts;
        const nextState: TaskState = exhausted ? "FAILED" : "RECOVERING";

        this.zdb.db
          .prepare(
            `UPDATE tasks
             SET state = ?, worker_id = NULL, lease_expires_at = NULL, error_code = ?, error_message = ?, updated_at = ?
             WHERE task_id = ?`,
          )
          .run(
            nextState,
            exhausted ? "RETRY_EXHAUSTED" : "LEASE_EXPIRED",
            exhausted
              ? `Lease expired after max attempts (${task.policy.max_attempts}).`
              : "Worker lease expired; awaiting safe recovery/reconciliation.",
            nowIso,
            task.task_id,
          );

        this.releaseEditorLock(task.project_id, task.task_id);

        const reconciling = this.ledger.reconcileTaskReservations(task.project_id, task.task_id);

        this.appendEvent(task.project_id, task.task_id, "task.recovered", {
          previous_worker: task.worker_id,
          next_state: nextState,
          reconciling_reservations: reconciling,
        });

        recovered.push(this.getTask(task.task_id));
      }
      return recovered;
    });
  }

  /** Puts the free steps of a crashed run back in line. Paid steps wait for a person to reconcile them. */
  resumeCrashedTasks(projectId: string, stillRunning?: { has(taskId: string): boolean }): void {
    this.recoverExpiredLeases(new Date(), stillRunning);
    for (const task of this.listTasks(projectId)) {
      if (task.state !== "RECOVERING" || task.policy.max_cost_micros > 0) continue;
      this.zdb.transaction(() => {
        const open = this.zdb.db
          .prepare("SELECT reservation_id FROM budget_reservations WHERE project_id = ? AND task_id = ? AND state = 'RECONCILING' AND reserved_micros = 0")
          .all(projectId, task.task_id) as Array<{ reservation_id: string }>;
        for (const r of open) this.ledger.release(r.reservation_id, { reconciled: true });
        this.resumeTask(task.task_id);
      });
    }
  }

  registerAsset(rawAsset: AssetRevision): AssetRevision {
    const asset = AssetRevisionSchema.parse(rawAsset);
    return this.zdb.transaction(() => {
      this.getProject(asset.project_id);
      this.zdb.db
        .prepare(
          `INSERT INTO assets
           (project_id, asset_id, revision, semantic_role, source_hash, processed_hash, source_format, record_json, approved, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          asset.project_id,
          asset.asset_id,
          asset.revision,
          asset.semantic_role,
          asset.source_hash,
          asset.processed_hash,
          asset.source_format,
          JSON.stringify(asset),
          asset.approved ? 1 : 0,
          asset.created_at,
        );

      this.zdb.db.prepare("DELETE FROM removed_assets WHERE project_id = ? AND asset_id = ?").run(asset.project_id, asset.asset_id);
      this.appendEvent(asset.project_id, null, "asset.registered", {
        asset_id: asset.asset_id,
        revision: asset.revision,
        processed_hash: asset.processed_hash,
      });

      // Invalidate downstream tasks that consumed an older revision of this asset
      this.invalidateDependentTasks(asset.project_id, asset.asset_id, asset.revision);
      return asset;
    });
  }

  listAssetRevisions(projectId: string, assetId?: string): AssetRevision[] {
    const rows = assetId
      ? (this.zdb.db
          .prepare(
            "SELECT record_json FROM assets WHERE project_id = ? AND asset_id = ? ORDER BY revision ASC",
          )
          .all(projectId, assetId) as Array<{ record_json: string }>)
      : (this.zdb.db
          .prepare(
            "SELECT record_json FROM assets WHERE project_id = ? AND asset_id NOT IN (SELECT asset_id FROM removed_assets r WHERE r.project_id = assets.project_id) ORDER BY asset_id ASC, revision ASC",
          )
          .all(projectId) as Array<{ record_json: string }>);
    return rows.map((r) => AssetRevisionSchema.parse(JSON.parse(r.record_json)));
  }

  listEvents(afterCursor = 0, projectId?: string): JobEvent[] {
    const rows = projectId
      ? (this.zdb.db
          .prepare(
            "SELECT * FROM job_events WHERE project_id = ? AND cursor > ? ORDER BY cursor ASC",
          )
          .all(projectId, afterCursor) as Array<Record<string, unknown>>)
      : (this.zdb.db
          .prepare("SELECT * FROM job_events WHERE cursor > ? ORDER BY cursor ASC")
          .all(afterCursor) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      cursor: Number(r.cursor),
      schema_version: CONTRACT_SCHEMA_VERSION,
      project_id: String(r.project_id),
      task_id: r.task_id ? String(r.task_id) : null,
      event_type: String(r.event_type),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      created_at: String(r.created_at),
    }));
  }

  noteTokens(projectId: string, asked: { tool: string; model?: string | undefined; tokens?: { input: number; cached: number; output: number } | undefined }): void {
    if (!this.zdb.db.isOpen) return; // an answer that came after the end
    this.appendEvent(projectId, null, "mind.asked", { tool: asked.tool, ...(asked.model && { model: asked.model }), ...asked.tokens });
  }

  tokensOf(projectId: string): TokenSum {
    const of = (what: string) => `json_extract(payload_json, '$.${what}')`;
    const row = this.zdb.db
      .prepare(`SELECT COUNT(*) AS asked, COALESCE(SUM(${of("input")} IS NULL), 0) AS untold, COALESCE(SUM(${of("input")}), 0) AS input, COALESCE(SUM(${of("cached")}), 0) AS cached, COALESCE(SUM(${of("output")}), 0) AS output FROM job_events WHERE project_id = ? AND event_type = 'mind.asked'`)
      .get(projectId) as unknown as TokenSum;
    return { ...row };
  }

  exportAuditReport(projectId: string): AuditExportBundle {
    const { project, budget, tasks, assets, approvals, evidence } = this.zdb.transaction(() => {
      const project = this.getProject(projectId);
      const budget = this.ledger.getSummary(projectId);
      const tasks = this.listTasks(projectId);
      const assets = this.listAssetRevisions(projectId);
      const approvals = (
        this.zdb.db
          .prepare("SELECT * FROM approvals WHERE project_id = ? ORDER BY created_at ASC, rowid ASC")
          .all(projectId) as Array<Record<string, unknown>>
      ).map((r) => this.mapApproval(r));
      const evidence = (
        this.zdb.db
          .prepare("SELECT record_json FROM evidence_records WHERE project_id = ? ORDER BY recorded_at ASC")
          .all(projectId) as Array<{ record_json: string }>
      ).map((r) => EvidenceRecordSchema.parse(JSON.parse(r.record_json)));
      return { project, budget, tasks, assets, approvals, evidence };
    });

    const rightsBlockers = studioReleaseBlockers(this.getProjectPathBroker(projectId), this.policy);
    for (const asset of assets) {
      try {
        this.policy.evaluateAssetReleaseRights(
          asset.provenance.license_classification,
          asset.provenance.commercial_use,
        );
      } catch (err) {
        if (err instanceof PolicyViolationError) {
          rightsBlockers.push(`${asset.asset_id}@r${asset.revision}: ${err.message}`);
        } else {
          throw err;
        }
      }
    }

    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      project,
      budget,
      tasks,
      assets,
      approvals,
      evidence,
      tokens: this.tokensOf(projectId),
      release_rights_passed: rightsBlockers.length === 0,
      rights_blockers: rightsBlockers,
    };
  }

  private invalidateDependentTasks(projectId: string, assetId: string, newRevision: number): void {
    const consumers = this.listTasks(projectId).filter(
      (task) =>
        task.inputs.some((inp) => inp.asset_id === assetId && inp.revision < newRevision) ||
        // Steps that take whatever revision is current are out of date only once they have started.
        ((task.state === "SUCCEEDED" || task.state === "RUNNING") &&
          Array.isArray(task.payload.shared_asset_ids) &&
          task.payload.shared_asset_ids.includes(assetId)),
    );

    this.markStale(
      projectId,
      consumers.map((task) => task.task_id),
      { trigger_asset_id: assetId, new_revision: newRevision },
    );
  }

  /** Marks the given steps and everything downstream of them out of date. */
  private markStale(projectId: string, rootIds: readonly string[], reason: Record<string, unknown>): void {
    const nowIso = new Date().toISOString();
    for (const id of this.withDependents(this.listTasks(projectId), rootIds)) {
      this.zdb.db.prepare("UPDATE tasks SET stale = 1, updated_at = ? WHERE task_id = ?").run(nowIso, id);
      this.appendEvent(projectId, id, "task.invalidated_stale", reason);
    }
  }

  /**
   * The given tasks plus everything built from them. A gate hands nothing on, so its followers are
   * only affected when they also depend on what changed.
   */
  private withDependents(tasks: readonly Task[], rootIds: readonly string[]): Set<string> {
    const ids = new Set(rootIds);
    const gates = new Set(tasks.filter(isGate).map((t) => t.task_id));
    let changed = true;
    while (changed) {
      changed = false;
      for (const task of tasks) {
        if (!ids.has(task.task_id) && task.depends_on.some((dep) => ids.has(dep) && !gates.has(dep))) {
          ids.add(task.task_id);
          changed = true;
        }
      }
    }
    return ids;
  }

  private promotePlannedTasks(projectId: string): void {
    const planned = this.zdb.db
      .prepare("SELECT * FROM tasks WHERE project_id = ? AND state = 'PLANNED'")
      .all(projectId) as Array<Record<string, unknown>>;
    const nowIso = new Date().toISOString();
    for (const row of planned) {
      const task = this.mapTask(row);
      if (this.areDependenciesSucceeded(projectId, task.depends_on)) {
        this.zdb.db
          .prepare("UPDATE tasks SET state = 'READY', updated_at = ? WHERE task_id = ?")
          .run(nowIso, task.task_id);
      }
    }
  }

  private areDependenciesSucceeded(projectId: string, depIds: readonly string[]): boolean {
    for (const depId of depIds) {
      const row = this.zdb.db
        .prepare("SELECT state FROM tasks WHERE project_id = ? AND task_id = ?")
        .get(projectId, depId) as { state: string } | undefined;
      if (!row || row.state !== "SUCCEEDED") return false;
    }
    return true;
  }

  private assertNoDagCycle(projectId: string, newTaskId: string, newDependsOn: readonly string[]): void {
    const rows = this.zdb.db
      .prepare("SELECT task_id, depends_on_json FROM tasks WHERE project_id = ?")
      .all(projectId) as Array<{ task_id: string; depends_on_json: string }>;

    const graph = new Map<string, string[]>();
    for (const r of rows) {
      graph.set(r.task_id, JSON.parse(r.depends_on_json) as string[]);
    }
    graph.set(newTaskId, [...newDependsOn]);

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (node: string): void => {
      if (visiting.has(node)) {
        throw new OrchestratorError("DAG_CYCLE_DETECTED", `Cycle detected involving task '${node}'.`);
      }
      if (visited.has(node)) return;
      visiting.add(node);
      for (const next of graph.get(node) ?? []) {
        dfs(next);
      }
      visiting.delete(node);
      visited.add(node);
    };

    for (const node of graph.keys()) {
      dfs(node);
    }
  }

  private releaseEditorLock(projectId: string, taskId: string): void {
    this.zdb.db
      .prepare("DELETE FROM editor_locks WHERE project_id = ? AND task_id = ?")
      .run(projectId, taskId);
  }

  private appendEvent(
    projectId: string,
    taskId: string | null,
    eventType: string,
    payload: Record<string, unknown>,
  ): void {
    this.zdb.db
      .prepare(
        "INSERT INTO job_events (project_id, task_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(projectId, taskId, eventType, JSON.stringify(payload), new Date().toISOString());
  }

  private mapProject(row: Record<string, unknown>): Project {
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      project_id: String(row.project_id),
      name: String(row.name),
      revision: Number(row.revision),
      engine: {
        id: row.engine_id as Project["engine"]["id"],
        version: String(row.engine_version),
      },
      target: JSON.parse(String(row.target_json)) as Project["target"],
      root_handle: String(row.root_handle),
      privacy: row.privacy as Project["privacy"],
      budget: {
        currency: String(row.budget_currency),
        max_micros: Number(row.budget_max_micros),
      },
      gdd_revision: Number(row.gdd_revision),
      style_revision: Number(row.style_revision),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  private mapTask(row: Record<string, unknown>): Task {
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      task_id: String(row.task_id),
      project_id: String(row.project_id),
      expected_project_revision: Number(row.expected_project_revision),
      capability: String(row.capability),
      depends_on: JSON.parse(String(row.depends_on_json)) as string[],
      inputs: JSON.parse(String(row.inputs_json)) as Task["inputs"],
      reads: JSON.parse(String(row.reads_json)) as string[],
      read_revisions: JSON.parse(String(row.read_revisions_json)) as Record<string, number>,
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
      output_contract: String(row.output_contract),
      policy: JSON.parse(String(row.policy_json)) as Task["policy"],
      idempotency_key: String(row.idempotency_key),
      state: row.state as TaskState,
      attempt: Number(row.attempt),
      worker_id: row.worker_id ? String(row.worker_id) : null,
      lease_expires_at: row.lease_expires_at ? String(row.lease_expires_at) : null,
      stale: Boolean(row.stale),
      error_code: row.error_code ? String(row.error_code) : null,
      error_message: row.error_message ? String(row.error_message) : null,
      result: row.result_json ? (JSON.parse(String(row.result_json)) as Record<string, unknown>) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  private mapApproval(row: Record<string, unknown>): Approval {
    return ApprovalSchema.parse({
      schema_version: CONTRACT_SCHEMA_VERSION,
      approval_id: String(row.approval_id),
      project_id: String(row.project_id),
      task_id: row.task_id ? String(row.task_id) : null,
      scope: row.scope,
      max_cost_micros: Number(row.max_cost_micros),
      decision: row.decision,
      actor: String(row.actor),
      reason: String(row.reason),
      expires_at: String(row.expires_at),
      created_at: String(row.created_at),
      decided_at: row.decided_at ? String(row.decided_at) : null,
    });
  }
}
