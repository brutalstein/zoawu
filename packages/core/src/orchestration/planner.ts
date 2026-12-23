import {
  CONTRACT_SCHEMA_VERSION,
  GamePlanSchema,
  GddRevisionSchema,
  isGate,
  PlanIdeaSchema,
  type ForgeKit,
  type GamePlan,
  type GddRevision,
  type PlanIdea,
  type Task,
} from "@zoawu/contracts";
import { draftPlan, type Draft } from "../plan/brief.js";
import { assemblePlan, layOut } from "../plan/layout.js";
import { OrchestratorError, type ZoawuEngine } from "./orchestrator.js";
import { bibleOf, planSteps } from "../plan/production.js";
import { scriptProblems, withScript } from "../script/script.js";

const STEP_POLICY = {
  cloud_allowed: false,
  max_cost_micros: 0,
  max_attempts: 2,
  requires_editor_lock: false,
  requires_approval: false,
};

export interface BriefInput {
  title: string;
  genre: string;
  core_loop: string;
  controls: string[];
  acceptance_scenarios: string[];
  approved_by_user?: boolean;
  brief?: string;
  plan?: GamePlan;
}

export interface GamePlanSummary {
  project_id: string;
  gdd_revision: number;
  /** Finished steps of the previous revision that this one keeps, by name. */
  reused_steps: string[];
  /** The props among them. */
  reused_asset_ids: string[];
  tasks: Task[];
}

/**
 * Virtual Studio Producer & Planner (U06):
 * Turns an approved plan into a versioned GDD, its production bible and the steps that build it.
 * A new revision redoes only the steps whose bible entries or inputs changed (ADR-0003).
 */
export class StudioPlanner {
  constructor(
    private readonly engine: ZoawuEngine,
    private readonly kits: ForgeKit[],
  ) {}

  saveGddRevision(projectId: string, brief: BriefInput): {
    gdd: GddRevision;
    invalidatedTaskIds: string[];
  } {
    return this.engine.zdb.transaction(() => {
      const gdd = this.insertGdd(projectId, brief);
      const nextRev = gdd.gdd_revision;
      const now = gdd.created_at;
      // A hand-written GDD says nothing about which steps it touches, so every earlier step is redone.
      const invalidatedTaskIds: string[] = [];
      if (nextRev > 1) {
        const tasks = this.engine.listTasks(projectId);
        for (const task of tasks) {
          const boundGddRev =
            typeof task.payload.gdd_revision === "number" ? task.payload.gdd_revision : 0;
          if (boundGddRev > 0 && boundGddRev < nextRev) {
            this.engine.zdb.db
              .prepare("UPDATE tasks SET stale = 1, updated_at = ? WHERE task_id = ?")
              .run(now, task.task_id);
            invalidatedTaskIds.push(task.task_id);
          }
        }
      }

      return { gdd, invalidatedTaskIds };
    });
  }

  private insertGdd(projectId: string, brief: BriefInput): GddRevision {
    return this.engine.zdb.transaction(() => {
      const project = this.engine.getProject(projectId);
      const nextRev = project.gdd_revision + 1;
      const now = new Date().toISOString();

      const gdd = GddRevisionSchema.parse({
        schema_version: CONTRACT_SCHEMA_VERSION,
        project_id: projectId,
        gdd_revision: nextRev,
        title: brief.title,
        genre: brief.genre,
        core_loop: brief.core_loop,
        controls: brief.controls,
        acceptance_scenarios: brief.acceptance_scenarios,
        approved_by_user: brief.approved_by_user ?? false,
        brief: brief.brief,
        plan: brief.plan,
        created_at: now,
      });

      this.engine.zdb.db
        .prepare(
          "INSERT INTO gdd_revisions (project_id, gdd_revision, record_json, approved_by_user, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(projectId, nextRev, JSON.stringify(gdd), gdd.approved_by_user ? 1 : 0, now);

      this.engine.zdb.db
        .prepare("UPDATE projects SET gdd_revision = ?, updated_at = ? WHERE project_id = ?")
        .run(nextRev, now, projectId);
      return gdd;
    });
  }

  getLatestGdd(projectId: string): GddRevision | undefined {
    const row = this.engine.zdb.db
      .prepare(
        "SELECT record_json FROM gdd_revisions WHERE project_id = ? ORDER BY gdd_revision DESC LIMIT 1",
      )
      .get(projectId) as { record_json: string } | undefined;
    if (!row) return undefined;
    const record = JSON.parse(row.record_json) as Record<string, unknown>;
    return GddRevisionSchema.parse({ ...record, plan: withScript(record.plan) });
  }

  draft(brief: string, projectName: string): Draft {
    return draftPlan(brief, this.kits, projectName);
  }

  /** Records the plan as an approved GDD revision and creates the steps that build it. */
  planGame(projectId: string, input: { brief: string; idea: PlanIdea }): GamePlanSummary {
    const parsed = PlanIdeaSchema.safeParse(withScript(input.idea));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new OrchestratorError("INVALID_PLAN", `Plan field '${issue?.path.join(".")}': ${issue?.message}`);
    }
    const plan = GamePlanSchema.parse(assemblePlan(parsed.data, this.kits));
    const { level, problems } = layOut(plan, this.kits);
    problems.push(...scriptProblems(plan));
    if (problems.length > 0) throw new OrchestratorError("INVALID_PLAN", problems.join(" "));

    return this.engine.zdb.transaction(() => {
      const steps = this.engine.listTasks(projectId).filter((t) => typeof t.payload.gdd_revision === "number");
      const current = this.getLatestGdd(projectId);
      if (current?.brief === input.brief && JSON.stringify(current.plan) === JSON.stringify(plan)) {
        const tasks = steps.filter((t) => t.payload.gdd_revision === current.gdd_revision);
        return { project_id: projectId, gdd_revision: current.gdd_revision, reused_steps: [], reused_asset_ids: [], tasks };
      }
      if (steps.some((t) => t.state === "RUNNING")) {
        throw new OrchestratorError("PLAN_BUSY", "A step is still running. Wait for it before changing the plan.");
      }

      const gdd = this.insertGdd(projectId, {
        title: plan.title,
        genre: plan.genre,
        core_loop: `${plan.objectives.map((o) => o.label[plan.language]).join(", ")}, then leave through the door.`,
        controls: ["WASD move", "Mouse look", "E interact", "Space skip intro", "Esc options", "R restart"],
        acceptance_scenarios: [
          ...plan.objectives.map((o) => `The player can reach and finish: ${o.label[plan.language]}`),
          "The door opens only after every goal, and the packaged game plays itself to the ending",
          ...(plan.time_limit_s ? [`The ending is reached within ${plan.time_limit_s} seconds`] : []),
        ],
        approved_by_user: true,
        brief: input.brief,
        plan,
      });
      // The bible first: a changed entry marks the steps that read it out of date.
      this.engine.bible.write(projectId, bibleOf(plan, level));
      return this.createSteps(projectId, gdd.gdd_revision, plan);
    });
  }

  private createSteps(
    projectId: string,
    gddRev: number,
    plan: GamePlan,
  ): GamePlanSummary {
    const rev = this.engine.getProject(projectId).revision;
    // Read after the bible was written, which marks the steps it touched out of date.
    const earlier = this.engine.listTasks(projectId).filter((t) => typeof t.payload.gdd_revision === "number");
    const stepOf = (t: Task) =>
      typeof t.payload.step === "string" ? t.payload.step : /_r\d+_(.+)$/.exec(t.task_id)?.[1];
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const kindOf = new Map(earlier.map((t) => [t.task_id, t]));
    /** What a step is built from: a gate before it only decided when it could start. */
    const inputs = (step: { capability: string }, ids: string[]) =>
      ids.filter((id) => isGate(step) || !isGate(kindOf.get(id) ?? this.engine.getTask(id)));
    const byName = new Map<string, Task>();
    const reused: Task[] = [];

    for (const def of planSteps(plan, this.kits)) {
      const depends_on = def.after.map((name) => byName.get(name)!.task_id);
      const payload = { step: def.name, department: def.department, ...def.payload };
      const policy = { ...STEP_POLICY, ...def.policy };
      const last = earlier.filter((t) => stepOf(t) === def.name).at(-1);
      const { gdd_revision: _rev, ...lastPayload } = last?.payload ?? {};
      // A finished step is kept when nothing it was built from changed, its inputs included.
      if (
        last?.state === "SUCCEEDED" &&
        !last.stale &&
        last.capability === def.capability &&
        same(inputs(last, last.depends_on), inputs(def, depends_on)) &&
        same(last.reads, def.reads) &&
        same(lastPayload, payload) &&
        same(last.policy, policy)
      ) {
        this.engine.zdb.db
          .prepare("UPDATE tasks SET payload_json = ?, depends_on_json = ? WHERE task_id = ?")
          .run(JSON.stringify({ ...last.payload, gdd_revision: gddRev }), JSON.stringify(depends_on), last.task_id);
        const task = this.engine.getTask(last.task_id);
        byName.set(def.name, task);
        reused.push(task);
        continue;
      }
      byName.set(
        def.name,
        this.engine.createTask({
          task_id: `${projectId}_r${gddRev}_${def.name}`,
          project_id: projectId,
          expected_project_revision: rev,
          capability: def.capability,
          depends_on,
          inputs: [],
          reads: def.reads,
          payload: { gdd_revision: gddRev, ...payload },
          output_contract: def.output_contract,
          policy,
          idempotency_key: `r${gddRev}:${def.name}`,
        }),
      );
    }

    const tasks = [...byName.values()];
    const kept = new Set(tasks.map((t) => t.task_id));
    for (const task of earlier) {
      if (!kept.has(task.task_id)) this.engine.cancelTask(task.task_id, `Replaced by plan revision ${gddRev}`);
    }
    return {
      project_id: projectId,
      gdd_revision: gddRev,
      reused_steps: reused.map((t) => stepOf(t)!),
      reused_asset_ids: reused.flatMap((t) => (typeof t.payload.asset_id === "string" ? [t.payload.asset_id] : [])),
      tasks,
    };
  }
}
