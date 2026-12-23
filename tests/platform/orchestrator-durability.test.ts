import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_SCHEMA_VERSION } from "@zoawu/contracts";
import { OrchestratorError, ZoawuEngine } from "@zoawu/core";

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

      // Explicit operator reconciliation releases reserve & resumes task
      engine2.ledger.release(reservationId);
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
    } finally {
      engine.close();
    }
  });
});
