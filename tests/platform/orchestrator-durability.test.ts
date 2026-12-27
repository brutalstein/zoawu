import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTRACT_SCHEMA_VERSION } from "@zoawu/contracts";
import { OrchestratorError, ZoawuEngine } from "@zoawu/core";
import { ProviderAdapterError, ProviderRegistry } from "@zoawu/provider-sdk";
import { executeLeasedTask } from "../../services/local-daemon/src/runtime/executor.js";
import { FakeProvider, testServices } from "../support/doubles.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("C04: Durable Task DAG, CAS Revisions, Editor Locks & Crash Restart Recovery (A05)", () => {
  it.each(["valid GLB", "invalid GLB", "submit timeout", "over reserve", "missing cost", "download failure", "pause", "cancel", "competing imports"])(
    "keeps task, asset and budget state consistent after %s",
    async (caseName) => {
      const dir = makeTempDir("zoawu-asset-durability-");
      const engine = new ZoawuEngine({ dbPath: path.join(dir, "state.db"), artifactsDir: path.join(dir, "artifacts") });
      try {
        const project = engine.createProject({
          name: "Asset job", root_path: path.join(dir, "game"), engine: { id: "unreal", version: "5.6" },
          target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
          privacy: "local-only", budget: { currency: "USD", max_micros: 100 },
        });
        const task = engine.createTask({
          project_id: project.project_id, expected_project_revision: 1, capability: "asset.generate_and_import",
          depends_on: [], inputs: [], payload: { ...(caseName === "invalid GLB" && { simulate: "corrupt_download" }) },
          output_contract: "import.v1", idempotency_key: "asset-job",
          policy: { cloud_allowed: false, max_cost_micros: 20, max_attempts: 2, requires_editor_lock: false, requires_approval: false },
        });
        const services = testServices(engine, dir);
        const provider = new FakeProvider({ unitCostMicros: 20 });
        services.providers = new ProviderRegistry(engine.policy);
        services.providers.register(provider);
        if (caseName === "valid GLB" || caseName === "invalid GLB") {
          vi.spyOn(engine, "completeTask").mockImplementationOnce(() => { throw new OrchestratorError("TEST_COMPLETION", "Injected completion failure"); });
        }
        if (caseName === "submit timeout") vi.spyOn(provider, "submit").mockRejectedValueOnce(new ProviderAdapterError("timeout_unknown", "No reply"));
        if (caseName === "over reserve") {
          const submit = provider.submit.bind(provider);
          vi.spyOn(provider, "submit").mockImplementationOnce(async (request) => ({ ...await submit(request), actualMicros: 21 }));
        }
        if (caseName === "missing cost") {
          const submit = provider.submit.bind(provider);
          vi.spyOn(provider, "submit").mockImplementationOnce(async (request) => ({ ...await submit(request), actualMicros: undefined }));
        }
        if (caseName === "download failure") vi.spyOn(provider, "download").mockRejectedValueOnce(new Error("Download failed"));
        const leased = engine.leaseNextReadyTask(project.project_id, "first-worker")!;
        if (caseName === "competing imports") {
          engine.createTask({ ...task, task_id: "second-job", idempotency_key: "second-job", payload: { triangle_count: 24 } });
          const second = engine.leaseNextReadyTask(project.project_id, "second-worker")!;
          const both = await Promise.all([executeLeasedTask(services, leased, "first-worker"), executeLeasedTask(services, second, "second-worker")]);
          expect(both.map(({ task }) => task.state)).toEqual(["SUCCEEDED", "SUCCEEDED"]);
          const revisions = engine.listAssetRevisions(project.project_id);
          expect(revisions.map(({ revision }) => revision)).toEqual([1, 2]);
          const current = revisions.at(-1)!;
          const expectedPath = "Assets/Imported/prop_door_a.glb";
          expect(current.local_relative_path).toBe(expectedPath);
          const bytes = readFileSync(engine.getProjectPathBroker(project.project_id).resolveRelative(expectedPath));
          expect(createHash("sha256").update(bytes).digest("hex")).toBe(current.processed_hash);
          return;
        }
        if (caseName === "pause" || caseName === "cancel") {
          const submit = provider.submit.bind(provider);
          const submitted = Promise.withResolvers<void>();
          const proceed = Promise.withResolvers<void>();
          const call = vi.spyOn(provider, "submit").mockImplementationOnce(async (request) => {
            submitted.resolve();
            await proceed.promise;
            return submit(request);
          });
          const executing = executeLeasedTask(services, leased, "first-worker");
          await submitted.promise;
          try {
            if (caseName === "pause") engine.pauseTask(task.task_id);
            else engine.cancelTask(task.task_id);
            expect.soft(engine.zdb.db.prepare("SELECT state FROM budget_reservations WHERE task_id = ?").get(task.task_id)).toMatchObject({ state: "RECONCILING" });
            if (caseName === "pause") {
              engine.resumeTask(task.task_id);
              const retry = engine.leaseNextReadyTask(project.project_id, "second-worker")!;
              await executeLeasedTask(services, retry, "second-worker");
              expect.soft(call).toHaveBeenCalledOnce();
            }
          } finally {
            proceed.resolve();
            await executing;
          }
        } else {
          const result = await executeLeasedTask(services, leased, "first-worker");
          if (caseName === "valid GLB" || caseName === "invalid GLB") expect.soft(result.task.error_code).toBe("TEST_COMPLETION");
        }
        expect.soft(engine.listAssetRevisions(project.project_id)).toEqual([]);
        const imports = engine.getProjectPathBroker(project.project_id).resolveRelative("Assets/Imported");
        expect.soft(existsSync(imports) ? readdirSync(imports) : []).toEqual([]);
        expect.soft(engine.ledger.getSummary(project.project_id)).toMatchObject(
          // A price the provider confirmed is a charge, also when the work fails later. Without one the hold stays for a person.
          ["submit timeout", "missing cost", "over reserve"].includes(caseName)
            ? { available_micros: 80, reserved_micros: 20, settled_micros: 0 }
            : { available_micros: 80, reserved_micros: 0, settled_micros: 20 },
        );
        const summary = engine.ledger.getSummary.bind(engine.ledger);
        vi.spyOn(engine.ledger, "getSummary").mockImplementationOnce((id) => {
          expect.soft(engine.zdb.db.isTransaction).toBe(true);
          return summary(id);
        });
        engine.exportAuditReport(project.project_id);
      } finally {
        engine.close();
      }
    },
  );
  it("survives simulated process crash/restart, recovers expired leases safely, and holds reconciling reserves", () => {
    const dir = makeTempDir("zoawu-crash-");
    const dbPath = path.join(dir, "zoawu.db");
    const artifactsDir = path.join(dir, "artifacts");
    const projRoot = path.join(dir, "game");
    mkdirSync(projRoot, { recursive: true });

    let projectId = "";
    let taskId = "";
    let reservationId = "";

    // Process 1: create project, create task, lease with short TTL, reserve budget, then "crash" (close DB)
    const engine1 = new ZoawuEngine({ dbPath, artifactsDir });
    try {
      const proj = engine1.createProject({
        name: "Crash Recovery Proof",
        root_path: projRoot,
        engine: { id: "unreal", version: "5.6" },
        target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
        privacy: "local-only",
        budget: { currency: "USD", max_micros: 500_000 },
      });
      projectId = proj.project_id;

      const task = engine1.createTask({
        project_id: projectId,
        expected_project_revision: 1,
        capability: "asset.generate_and_import",
        depends_on: [],
        inputs: [],
        payload: { asset_id: "door_a" },
        output_contract: "import.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 100_000,
          max_attempts: 2,
          requires_editor_lock: true,
          requires_approval: false,
        },
        idempotency_key: "crash-test-1",
      });
      taskId = task.task_id;

      const leased = engine1.leaseNextReadyTask(projectId, "worker-crashed", 10);
      expect(leased?.state).toBe("RUNNING");

      const res = engine1.ledger.reserve({
        projectId,
        taskId,
        idempotencyKey: "res-crash-1",
        amountMicros: 100_000,
      });
      reservationId = res.reservation_id;
    } finally {
      engine1.close();
    }

    // Process 2 (fresh instance after restart): recover expired lease
    const engine2 = new ZoawuEngine({ dbPath, artifactsDir });
    try {
      const futureNow = new Date(Date.now() + 60_000);
      const recovered = engine2.recoverExpiredLeases(futureNow);
      expect(recovered.length).toBe(1);
      expect(recovered[0]?.task_id).toBe(taskId);
      // Must enter RECOVERING, not blindly READY!
      expect(recovered[0]?.state).toBe("RECOVERING");

      // Reservation remains locked in RECONCILING (not silently released for free double-spend)
      const budget = engine2.ledger.getSummary(projectId);
      expect(budget.reserved_micros).toBe(100_000);
      expect(budget.available_micros).toBe(400_000);
      expect.soft(() => engine2.ledger.release(reservationId)).toThrow(/reconcil/i);

      // Explicit operator reconciliation releases reserve & resumes task
      engine2.ledger.release(reservationId, { reconciled: true });
      const resumed = engine2.resumeTask(taskId);
      expect(resumed.state).toBe("READY");

      const leasedAgain = engine2.leaseNextReadyTask(projectId, "worker-healthy", 30_000);
      expect(leasedAgain?.attempt).toBe(2);
      const done = engine2.completeTask({
        taskId,
        workerId: "worker-healthy",
        bumpProjectRevision: true,
        result: { ok: true },
        evidence: {
          input_hashes: [],
          output_hashes: [],
          engine_or_provider_version: "mock@0.1.0",
          policy_decision: "allowed",
          cost_micros: 0,
          passed: true,
          summary: "Recovered and completed cleanly.",
        },
      });
      expect(done.task.state).toBe("SUCCEEDED");
      expect(done.project.revision).toBe(2);
    } finally {
      engine2.close();
    }
  });

  it("enforces single editor write lock, CAS revision conflict, DAG order, and selective stale invalidation", () => {
    const dir = makeTempDir("zoawu-dag-");
    const projRoot = path.join(dir, "game");
    mkdirSync(projRoot, { recursive: true });
    const engine = new ZoawuEngine({
      dbPath: path.join(dir, "zoawu.db"),
      artifactsDir: path.join(dir, "artifacts"),
    });

    try {
      const proj = engine.createProject({
        name: "DAG Proof",
        root_path: projRoot,
        engine: { id: "unreal", version: "5.6" },
        target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
        privacy: "local-only",
        budget: { currency: "USD", max_micros: 0 },
      });

      const t1 = engine.createTask({
        task_id: "t_edit_1",
        project_id: proj.project_id,
        expected_project_revision: 1,
        capability: "engine.edit",
        depends_on: [],
        inputs: [{ asset_id: "door_a", revision: 1 }],
        payload: {},
        output_contract: "edit.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: true,
          requires_approval: false,
        },
        idempotency_key: "k1",
      });

      const t2 = engine.createTask({
        task_id: "t_edit_2",
        project_id: proj.project_id,
        expected_project_revision: 1,
        capability: "engine.edit",
        depends_on: [],
        inputs: [],
        payload: {},
        output_contract: "edit.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: true,
          requires_approval: false,
        },
        idempotency_key: "k2",
      });

      const t3Dependent = engine.createTask({
        task_id: "t_compile_after_1",
        project_id: proj.project_id,
        expected_project_revision: 1,
        capability: "engine.compile_check",
        depends_on: [t1.task_id],
        inputs: [],
        payload: {},
        output_contract: "compile.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: false,
          requires_approval: false,
        },
        idempotency_key: "k3",
      });
      expect(t3Dependent.state).toBe("PLANNED");

      // Reject self-cycle
      expect(() =>
        engine.createTask({
          task_id: "t_self",
          project_id: proj.project_id,
          expected_project_revision: 1,
          capability: "noop",
          depends_on: ["t_self"],
          inputs: [],
          payload: {},
          output_contract: "v1",
          policy: {
            cloud_allowed: false,
            max_cost_micros: 0,
            max_attempts: 1,
            requires_editor_lock: false,
            requires_approval: false,
          },
          idempotency_key: "k_self",
        }),
      ).toThrow(OrchestratorError);

      // Lease t1 -> acquires editor lock
      const leased1 = engine.leaseNextReadyTask(proj.project_id, "w1", 30_000);
      expect(leased1?.task_id).toBe(t1.task_id);

      // Second worker CANNOT lease t2 while editor lock is held by t1
      const blocked = engine.leaseNextReadyTask(proj.project_id, "w2", 30_000);
      expect(blocked).toBeUndefined();

      // Complete t1 (bumps revision 1 -> 2)
      engine.completeTask({
        taskId: t1.task_id,
        workerId: "w1",
        bumpProjectRevision: true,
        result: { edited: true },
        evidence: {
          input_hashes: [],
          output_hashes: [],
          engine_or_provider_version: "mock",
          policy_decision: "allowed",
          cost_micros: 0,
          passed: true,
          summary: "t1 ok",
        },
      });

      // Now t2 leases, but completing with bumpProjectRevision fails CAS_CONFLICT (expected 1, actual 2)
      const leased2 = engine.leaseNextReadyTask(proj.project_id, "w2", 30_000);
      expect(leased2?.task_id).toBe(t2.task_id);
      expect(() =>
        engine.completeTask({
          taskId: t2.task_id,
          workerId: "w2",
          bumpProjectRevision: true,
          result: {},
          evidence: {
            input_hashes: [],
            output_hashes: [],
            engine_or_provider_version: "mock",
            policy_decision: "allowed",
            cost_micros: 0,
            passed: true,
            summary: "stale",
          },
        }),
      ).toThrow(/CAS conflict/i);
      expect.soft(engine.getTask(t2.task_id)).toMatchObject({ state: "FAILED", error_code: "CAS_CONFLICT", worker_id: null });
      expect.soft(engine.zdb.db.prepare("SELECT * FROM editor_locks WHERE project_id = ?").get(proj.project_id)).toBeUndefined();

      // Registering door_a rev 2 invalidates t1 and its downstream t3Dependent, but NOT unrelated t2
      const hash = "a".repeat(64);
      engine.registerAsset({
        schema_version: CONTRACT_SCHEMA_VERSION,
        project_id: proj.project_id,
        asset_id: "door_a",
        revision: 2,
        semantic_role: "door",
        source_hash: hash,
        processed_hash: hash,
        source_format: "glb",
        coordinates: { units: "meters", up_axis: "Y", handedness: "right" },
        local_relative_path: "Assets/door_a.glb",
        dependencies: [],
        provenance: {
          source_uri_or_job: "local:door",
          provider_id: "zoawu.mock_3d",
          model_id: "mock",
          adapter_version: "0.1.0",
          access_mode: "LOCAL",
          license_classification: "cc0",
          commercial_use: "allowed",
          attribution_required: false,
        },
        quality_metrics: {
          mesh_count: 1,
          triangle_count: 12,
          material_count: 1,
          has_uvs: true,
          has_collision: true,
          bytes: 128,
        },
        validation_report: {
          passed: true,
          checks: [{ id: "ok", passed: true, detail: "ok" }],
          checked_at: new Date().toISOString(),
        },
        approved: true,
        created_at: new Date().toISOString(),
      });

      expect(engine.getTask(t1.task_id).stale).toBe(true);
      expect(engine.getTask(t3Dependent.task_id).stale).toBe(true);
      expect(engine.getTask(t2.task_id).stale).toBe(false);

      engine.zdb.db.exec("CREATE TEMP TRIGGER reject_event BEFORE INSERT ON job_events BEGIN SELECT RAISE(ABORT, 'test event failure'); END");
      const before = engine.getProject(proj.project_id);
      for (const mutate of [
        () => engine.rename(proj.project_id, "Changed"),
        () => engine.setPrivacy(proj.project_id, "hybrid-consent"),
        () => engine.setProjectRemoved(proj.project_id, true),
        () => engine.setAssetRemoved(proj.project_id, "door_a", true),
      ]) expect.soft(mutate).toThrow(/test event failure/);
      expect.soft(engine.getProject(proj.project_id)).toEqual(before);
      expect.soft(engine.listProjects(true)).toEqual([]);
      expect.soft(engine.listRemovedAssets(proj.project_id)).toEqual([]);
    } finally {
      engine.close();
    }
  });
});

it("lets an approval open only a step of the project that it was given for", () => {
  const dir = makeTempDir("zoawu-approval-");
  const engine = new ZoawuEngine({ dbPath: path.join(dir, "state.db"), artifactsDir: path.join(dir, "artifacts") });
  try {
    const [one, two] = ["one", "two"].map((name) => engine.createProject({ name, root_path: path.join(dir, name), engine: { id: "unity", version: "6" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id) as [string, string];
    const { task_id, state } = engine.createTask({ project_id: two, expected_project_revision: 1, capability: "release.export_bundle", output_contract: "x.v1", idempotency_key: "release" });
    expect(state).toBe("APPROVAL_REQUIRED");
    const approve = (projectId: string) => engine.recordApproval({ projectId, taskId: task_id, scope: "publish", decision: "APPROVED", actor: "somebody", reason: "ok" });
    expect(() => approve(one)).toThrow(OrchestratorError);
    expect(engine.getTask(task_id).state).toBe("APPROVAL_REQUIRED");
    expect(engine.exportAuditReport(one).approvals).toEqual([]);
    approve(two);
    expect(engine.getTask(task_id).state).toBe("READY");
  } finally {
    engine.close();
  }
});

describe("steps that their maker runs", () => {
  const open = () => {
    const dir = makeTempDir("zoawu-runs-");
    const engine = new ZoawuEngine({ dbPath: path.join(dir, "state.db"), artifactsDir: path.join(dir, "artifacts") });
    const { project_id } = engine.createProject({ name: "Runs", root_path: path.join(dir, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
    return { engine, project_id, begin: (step: string, after?: string) => engine.beginRun({ project_id, key: `play:one:${step}`, capability: `play.${step}`, after: after && `play:one:${after}` }) };
  };

  it("keeps one task for a step however often it is done, and marks what was built on it", () => {
    const { engine, project_id, begin } = open();
    try {
      const place = begin("place");
      expect(() => begin("place")).toThrow(/running already/);
      engine.endRun(place.task_id, { state: "SUCCEEDED", said: "9 people", by: "zoawu" });
      const world = begin("world", "place");
      engine.endRun(world.task_id, { state: "SUCCEEDED", said: "", by: "unreal 5.9" });
      expect(begin("place")).toMatchObject({ task_id: place.task_id, attempt: 2, result: null });
      expect(engine.getTask(world.task_id)).toMatchObject({ state: "SUCCEEDED", stale: true, depends_on: [place.task_id] });
      expect(engine.endRun(place.task_id, { state: "CANCELED", said: "Stopped.", by: "zoawu" })).toMatchObject({ state: "CANCELED", error_message: "Stopped." });
      expect(begin("world", "place").stale).toBe(false);
      expect(engine.exportAuditReport(project_id).evidence.map((e) => e.summary)).toEqual(["9 people", "Done"]);
    } finally {
      engine.close();
    }
  });

  it("leaves them to their maker: no worker leases one, and nobody else begins, pauses, stops or repeats it", () => {
    const { engine, project_id, begin } = open();
    try {
      const { task_id } = begin("test");
      for (const act of [() => engine.pauseTask(task_id), () => engine.cancelTask(task_id), () => engine.rerunTask(task_id), () => engine.createTask({ project_id, expected_project_revision: 1, capability: "play.test", output_contract: "run.v1", idempotency_key: "mine" })]) expect(act).toThrow(OrchestratorError);
      engine.resumeCrashedTasks(project_id);
      expect(engine.leaseNextReadyTask(project_id, "worker")).toBeUndefined();
      expect(engine.getTask(task_id).state).toBe("RUNNING");
      // The daemon ended in the middle. The next one says so, once.
      expect(engine.endCutRuns()).toMatchObject([{ task_id, state: "FAILED", error_code: "INTERRUPTED" }]);
      expect(engine.endCutRuns()).toEqual([]);
      expect(begin("test")).toMatchObject({ task_id, attempt: 2, error_code: null });
    } finally {
      engine.close();
    }
  });
});
