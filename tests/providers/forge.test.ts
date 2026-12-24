import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SIGNAL_BELOW, StudioPlanner, ZoawuEngine } from "@zoawu/core";
import { executeLeasedTask, removeStagingDir, startLocalDaemon, sweepAbandonedImports } from "@zoawu/local-daemon";
import { ProviderRegistry } from "@zoawu/provider-sdk";
import { ForgeProvider, loadForgeKits, parseForgeSpec } from "@zoawu/providers";
import { buildSyntheticGlbBuffer, FakeProvider, testServices } from "../support/doubles.js";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function daemonFixture() {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "zoawu-forge-test-"));
  tempDirs.push(homeDir);
  const root = path.join(homeDir, "game");
  mkdirSync(root);
  const engine = new ZoawuEngine({
    dbPath: path.join(homeDir, "state", "zoawu.db"),
    artifactsDir: path.join(homeDir, "artifacts"),
    offlineMode: true,
  });
  const project = engine.createProject({
    name: "Forge test",
    root_path: root,
    engine: { id: "unity", version: "probe-required" },
    privacy: "local-only",
    budget: { currency: "USD", max_micros: 0 },
  } as never);
  const daemon = await startLocalDaemon({ homeDir, engine, services: testServices(engine) });
  const call = (route: string, init: RequestInit = {}) =>
    fetch(`${daemon.url}${route}`, {
      ...init,
      headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
    });
  const close = async () => {
    await daemon.close();
    engine.close();
  };
  return { engine, project, daemon, call, close };
}

describe("Forge: parametric prop generation", () => {
  it("accepts catalog kits and rejects unknown kits, bad colors and out-of-range sizes", () => {
    const kits = loadForgeKits();
    expect(kits.length).toBeGreaterThanOrEqual(8);
    for (const kit of kits) expect(parseForgeSpec({ kit: kit.id }, kits).kit.id).toBe(kit.id);

    expect(() => parseForgeSpec({ kit: "death_star" }, kits)).toThrow(/Unknown forge kit/);
    expect(() => parseForgeSpec({ kit: "fuel_barrel", paint: "red; import os" }, kits)).toThrow(/paint/);
    expect(() => parseForgeSpec({ kit: "fuel_barrel", size_m: [60, 0.6, 0.9] }, kits)).toThrow(/Size axis 0/);
    expect(() => parseForgeSpec({ kit: "fuel_barrel", texture_px: 8192 }, kits)).toThrow(/texture_px/);
  });

  it("runs the worker with a spec file and returns the GLB it wrote", async () => {
    const glb = buildSyntheticGlbBuffer({ triangleCount: 42 });
    const provider = new ForgeProvider("blender.exe", async (_exe, args) => {
      writeFileSync(args[args.indexOf("--output") + 1]!, glb);
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    const job = await provider.submit({
      projectId: "p",
      taskId: "t",
      idempotencyKey: "k",
      capability: "primitive_prop",
      accessMode: "LOCAL",
      params: { forge: { kit: "supply_crate" } },
    });
    expect((await provider.download(job.providerJobId)).bytes.equals(glb)).toBe(true);
  });

  it("queues a forge job over the API and serves the finished artifact", async () => {
    const { engine, project, call, close } = await daemonFixture();
    try {
      const forge = (body: unknown) =>
        call(`/v1/projects/${project.project_id}/forge`, { method: "POST", body: JSON.stringify(body) });

      expect((await forge({ asset_id: "../escape", spec: { kit: "supply_crate" } })).status).toBe(400);
      expect((await forge({ asset_id: "crate_01", spec: { kit: "nope" } })).status).toBe(400);

      const res = await forge({ asset_id: "crate_01", spec: { kit: "supply_crate", wear: 0.8 } });
      expect(res.status).toBe(202);
      const { task } = (await res.json()) as { task: { task_id: string } };
      await expect.poll(() => engine.getTask(task.task_id).state, { timeout: 5000 }).toBe("SUCCEEDED");

      const [asset] = engine.listAssetRevisions(project.project_id);
      expect(asset?.recipe).toEqual({ kit: "supply_crate", wear: 0.8 });
      const artifact = await call(`/v1/artifacts/${asset!.processed_hash}`);
      expect(Buffer.from(await artifact.arrayBuffer()).toString("latin1", 0, 4)).toBe("glTF");
      expect((await call(`/v1/artifacts/${"0".repeat(64)}`)).status).toBe(404);
    } finally {
      await close();
    }
  });

  it("writes nothing to the project when the task is canceled while Blender runs", async () => {
    const { engine, project, close } = await daemonFixture();
    const services = testServices(engine);
    const normalize = services.dcc.normalizeAndValidateGlb.bind(services.dcc);
    const task = engine.createTask({
      project_id: project.project_id,
      capability: "asset.generate_and_import",
      idempotency_key: "cancel-me",
      expected_project_revision: project.revision,
      payload: { asset_id: "crate_01" },
    } as never);
    services.dcc.normalizeAndValidateGlb = async (...args) => {
      engine.cancelTask(task.task_id);
      return normalize(...args);
    };
    const leased = engine.leaseNextReadyTask(project.project_id, "worker-a");
    const out = await executeLeasedTask(services, leased!, "worker-a");
    expect(out.task.state).toBe("CANCELED");
    expect(engine.listAssetRevisions(project.project_id)).toEqual([]);
    expect(existsSync(path.join(engine.getProjectPathBroker(project.project_id).canonicalRoot, "Assets"))).toBe(false);
    await close();
  });

  it("plans Signal Below in every project, not only the first", async () => {
    const { engine, project, close } = await daemonFixture();
    const second = engine.createProject({
      name: "Second",
      root_path: path.dirname(engine.getProjectPathBroker(project.project_id).canonicalRoot),
      engine: { id: "unity", version: "probe-required" },
      privacy: "local-only",
      budget: { currency: "USD", max_micros: 0 },
    } as never);
    const planner = new StudioPlanner(engine, loadForgeKits());
    for (const { project_id } of [project, second]) {
      planner.planGame(project_id, SIGNAL_BELOW);
      planner.planGame(project_id, SIGNAL_BELOW);
      expect(engine.listTasks(project_id)).toHaveLength(22);
    }
    await close();
  });

  it("marks the room out of date when a prop changes, and re-runs it with every later step", async () => {
    const { engine, project, call, close } = await daemonFixture();
    const id = project.project_id;
    const step = (suffix: string) => engine.listTasks(id).find((t) => t.task_id.endsWith(suffix))!;
    const run = () => call(`/v1/projects/${id}/run-all`, { method: "POST" });
    new StudioPlanner(engine, loadForgeKits()).planGame(id, SIGNAL_BELOW);
    await run();
    const approve = () =>
      engine.recordApproval({
        projectId: id,
        taskId: step("_release_gate").task_id,
        scope: "publish",
        decision: "APPROVED",
        actor: "test",
        reason: "test",
      });
    approve();
    await run();
    expect(engine.listTasks(id).every((t) => t.state === "SUCCEEDED" && !t.stale)).toBe(true);
    const root = engine.getProjectPathBroker(id).canonicalRoot;
    expect(JSON.parse(readFileSync(path.join(root, "Assets/Zoawu/style-bible.json"), "utf8")).colors.wall).toMatch(/^#/);
    expect(readFileSync(path.join(root, "Release/NOTICES.txt"), "utf8")).toContain("security_door_01 r1");

    await call(`/v1/projects/${id}/forge`, {
      method: "POST",
      body: JSON.stringify({ asset_id: "security_door_01", spec: { kit: "security_door", wear: 1 } }),
    });
    await expect.poll(() => step("_level_graybox").stale, { timeout: 5000 }).toBe(true);
    expect(step("_asset_security_door_01").stale).toBe(false);
    engine.rerunTask(step("_release_gate").task_id);
    approve();
    await run();
    expect(step("_release_gate")).toMatchObject({ state: "FAILED", error_message: expect.stringContaining("out of date") });

    await call(`/v1/tasks/${step("_level_graybox").task_id}/rerun`, { method: "POST" });
    expect(step("_level_graybox").state).toBe("READY");
    expect(step("_cinematics").state).toBe("PLANNED");
    expect(step("_release_gate").state).toBe("APPROVAL_REQUIRED"); // approval is asked for again
    expect(step("_asset_security_door_01").state).toBe("SUCCEEDED");
    await run();
    expect(step("_qa_compile_smoke")).toMatchObject({ state: "SUCCEEDED", stale: false });
    await close();
  });

  it("can run a failed prop step again", async () => {
    const { engine, project, close } = await daemonFixture();
    const services = testServices(engine);
    const normalize = services.dcc.normalizeAndValidateGlb.bind(services.dcc);
    services.dcc.normalizeAndValidateGlb = async () => {
      throw new Error("Blender crashed");
    };
    new StudioPlanner(engine, loadForgeKits()).planGame(project.project_id, SIGNAL_BELOW);
    const door = engine.listTasks(project.project_id).find((t) => t.task_id.endsWith("_asset_security_door_01"))!;
    const attempt = async () => {
      const leased = engine.leaseNextReadyTask(project.project_id, "w", undefined, (t) => t.task_id === door.task_id)!;
      return (await executeLeasedTask(services, leased, "w")).task;
    };
    const style = engine.leaseNextReadyTask(project.project_id, "w")!;
    await executeLeasedTask(services, style, "w");
    expect((await attempt()).state).toBe("FAILED");
    services.dcc.normalizeAndValidateGlb = normalize;
    engine.rerunTask(door.task_id);
    expect((await attempt()).state).toBe("SUCCEEDED");
    await close();
  });

  it("releases zero-cost holds when submit throws before returning a handle and clears old zero-cost holds on rerun", async () => {
    const { engine, project, close } = await daemonFixture();
    try {
      const services = testServices(engine);
      let failSubmit = true;
      const providers = new ProviderRegistry(engine.policy);
      const inner = new FakeProvider({ accessModes: ["LOCAL"] });
      providers.register({
        manifest: inner.manifest,
        probe: () => inner.probe(),
        quote: (req) => inner.quote(req),
        submit: async (req) => {
          if (failSubmit) throw new Error("Blender exited before returning a handle");
          return inner.submit(req);
        },
        status: (id) => inner.status(id),
        cancel: (id) => inner.cancel(id),
        download: (id) => inner.download(id),
      });
      services.providers = providers;

      const task = engine.createTask({
        project_id: project.project_id,
        expected_project_revision: project.revision,
        capability: "asset.generate_and_import",
        depends_on: [],
        inputs: [],
        payload: { asset_id: "crate_01" },
        output_contract: "engine-import-report.v1",
        policy: { cloud_allowed: false, max_cost_micros: 0, max_attempts: 3, requires_editor_lock: false, requires_approval: false },
        idempotency_key: "forge-submit-crash",
      });

      const leased1 = engine.leaseNextReadyTask(project.project_id, "w")!;
      const failed = await executeLeasedTask(services, leased1, "w");
      expect(failed.task.state).toBe("FAILED");
      const firstHold = engine.zdb.db
        .prepare("SELECT state FROM budget_reservations WHERE task_id = ?")
        .get(task.task_id) as { state: string };
      expect(firstHold.state).toBe("RELEASED");

      engine.zdb.db
        .prepare("UPDATE budget_reservations SET state = 'RECONCILING' WHERE task_id = ?")
        .run(task.task_id);
      failSubmit = false;
      engine.rerunTask(task.task_id);
      const leased2 = engine.leaseNextReadyTask(project.project_id, "w")!;
      const succeeded = await executeLeasedTask(services, leased2, "w");
      expect(succeeded.task.state).toBe("SUCCEEDED");
    } finally {
      await close();
    }
  });

  it("settles known billable charges, releases confirmed zero charges, and persists provider_job_id on unknown outcomes", async () => {
    const homeDir = mkdtempSync(path.join(os.tmpdir(), "zoawu-billable-"));
    tempDirs.push(homeDir);
    const root = path.join(homeDir, "game");
    mkdirSync(root);
    const engine = new ZoawuEngine({
      dbPath: path.join(homeDir, "zoawu.db"),
      artifactsDir: path.join(homeDir, "artifacts"),
      offlineMode: true,
    });
    try {
      const project = engine.createProject({
        name: "Billable test",
        root_path: root,
        engine: { id: "unreal", version: "5.9" },
        target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
        privacy: "local-only",
        budget: { currency: "USD", max_micros: 1_000_000 },
      });

      const makeServices = (actualMicros: number | undefined, status: "succeeded" | "unknown", failImport: boolean) => {
        const services = testServices(engine);
        const inner = new FakeProvider({ id: "billable.props", accessModes: ["LOCAL"], unitCostMicros: 500_000 });
        const providers = new ProviderRegistry(engine.policy);
        providers.register({
          manifest: inner.manifest,
          probe: () => inner.probe(),
          quote: (req) => inner.quote(req),
          submit: async (req) => {
            await inner.submit(req);
            return { providerJobId: `job_${req.idempotencyKey}`, status, ...(actualMicros !== undefined && { actualMicros }) };
          },
          status: (id) => inner.status(id),
          cancel: (id) => inner.cancel(id),
          download: async () => ({
            bytes: buildSyntheticGlbBuffer(),
            sha256: "0".repeat(64),
            mimeType: "model/gltf-binary",
            extension: "glb",
          }),
        });
        services.providers = providers;
        if (failImport) {
          const fakeEngine = services.engineFor(project);
          services.engineFor = () =>
            Object.assign(Object.create(fakeEngine) as typeof fakeEngine, {
              importAsset: async () => {
                throw new Error("Engine import crashed");
              },
            });
        }
        return services;
      };

      const createPaidTask = (key: string) =>
        engine.createTask({
          project_id: project.project_id,
          expected_project_revision: project.revision,
          capability: "asset.generate_and_import",
          depends_on: [],
          inputs: [],
          payload: { asset_id: `prop_${key}` },
          output_contract: "engine-import-report.v1",
          policy: { cloud_allowed: false, max_cost_micros: 500_000, max_attempts: 2, requires_editor_lock: false, requires_approval: false },
          idempotency_key: key,
        });

      const knownTask = createPaidTask("known_cost");
      const knownLeased = engine.leaseNextReadyTask(project.project_id, "w", undefined, (t) => t.task_id === knownTask.task_id)!;
      const knownOut = await executeLeasedTask(makeServices(300_000, "succeeded", true), knownLeased, "w");
      expect(knownOut.task.state).toBe("FAILED");
      expect(engine.ledger.getSummary(project.project_id)).toMatchObject({
        reserved_micros: 0,
        settled_micros: 300_000,
        available_micros: 700_000,
      });

      const zeroTask = createPaidTask("zero_cost");
      const zeroLeased = engine.leaseNextReadyTask(project.project_id, "w", undefined, (t) => t.task_id === zeroTask.task_id)!;
      const zeroOut = await executeLeasedTask(makeServices(0, "succeeded", true), zeroLeased, "w");
      expect(zeroOut.task.state).toBe("FAILED");
      expect(engine.ledger.getSummary(project.project_id)).toMatchObject({
        reserved_micros: 0,
        settled_micros: 300_000,
        available_micros: 700_000,
      });
      const zeroRes = engine.zdb.db
        .prepare("SELECT state FROM budget_reservations WHERE task_id = ?")
        .get(zeroTask.task_id) as { state: string };
      expect(zeroRes.state).toBe("RELEASED");
      engine.zdb.db.prepare("UPDATE tasks SET state = 'RECOVERING' WHERE task_id = ?").run(zeroTask.task_id);
      engine.resumeTask(zeroTask.task_id);
      const zeroRetry = engine.leaseNextReadyTask(project.project_id, "w", undefined, (t) => t.task_id === zeroTask.task_id)!;
      const zeroRetried = await executeLeasedTask(makeServices(0, "succeeded", false), zeroRetry, "w");
      expect(zeroRetried.task.state).toBe("SUCCEEDED");

      const unknownTask = createPaidTask("unknown_outcome");
      const unknownLeased = engine.leaseNextReadyTask(project.project_id, "w", undefined, (t) => t.task_id === unknownTask.task_id)!;
      const unknownOut = await executeLeasedTask(makeServices(undefined, "unknown", false), unknownLeased, "w");
      expect(unknownOut.task).toMatchObject({ state: "FAILED", error_code: "PROVIDER_RESULT_UNKNOWN" });
      expect(engine.ledger.getSummary(project.project_id)).toMatchObject({
        reserved_micros: 500_000,
        settled_micros: 300_000,
        available_micros: 200_000,
      });
      const unknownRes = engine.zdb.db
        .prepare("SELECT state, provider_job_id FROM budget_reservations WHERE task_id = ?")
        .get(unknownTask.task_id) as { state: string; provider_job_id: string | null };
      expect(unknownRes).toEqual({ state: "RECONCILING", provider_job_id: "job_unknown_outcome" });
    } finally {
      engine.close();
    }
  });

  it("retries transient staging cleanup errors and sweeps abandoned import directories when a project opens", async () => {
    const { engine, project, call, close } = await daemonFixture();
    try {
      let attempts = 0;
      await removeStagingDir("unused", {
        maxRetries: 3,
        retryDelayMs: 1,
        remove: () => {
          attempts++;
          if (attempts < 3) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        },
      });
      expect(attempts).toBe(3);

      const root = engine.getProjectPathBroker(project.project_id).canonicalRoot;
      const abandoned = path.join(root, "Saved/Zoawu/Imports/res_0123456789abcdef");
      mkdirSync(abandoned, { recursive: true });
      writeFileSync(path.join(abandoned, "stale.glb"), "stale");

      const keepOther = path.join(root, "Saved/Zoawu/Imports/custom");
      mkdirSync(keepOther, { recursive: true });
      writeFileSync(path.join(keepOther, "note.txt"), "keep");

      const liveTask = engine.createTask({
        project_id: project.project_id,
        expected_project_revision: project.revision,
        capability: "asset.generate_and_import",
        depends_on: [],
        inputs: [],
        payload: { asset_id: "live_prop" },
        output_contract: "engine-import-report.v1",
        policy: { cloud_allowed: false, max_cost_micros: 0, max_attempts: 2, requires_editor_lock: false, requires_approval: false },
        idempotency_key: "live-import",
      });
      engine.leaseNextReadyTask(project.project_id, "w");
      const liveRes = engine.ledger.reserve({
        projectId: project.project_id,
        taskId: liveTask.task_id,
        idempotencyKey: `asset:${liveTask.task_id}:1`,
        amountMicros: 0,
      });
      const activeDir = path.join(root, `Saved/Zoawu/Imports/${liveRes.reservation_id}`);
      mkdirSync(activeDir, { recursive: true });
      writeFileSync(path.join(activeDir, "live.glb"), "live");

      sweepAbandonedImports(engine, project.project_id);
      expect(existsSync(abandoned)).toBe(false);
      expect(existsSync(keepOther)).toBe(true);
      expect(existsSync(activeDir)).toBe(true);

      const crashedDir = path.join(root, "Saved/Zoawu/Imports/res_fedcba9876543210");
      mkdirSync(crashedDir, { recursive: true });
      writeFileSync(path.join(crashedDir, "crashed.glb"), "crashed");
      expect((await call(`/v1/projects/${project.project_id}`)).status).toBe(200);
      expect(existsSync(crashedDir)).toBe(false);
      expect(existsSync(keepOther)).toBe(true);
    } finally {
      await close();
    }
  });

  it("rejects a foreign Host header so a rebinding page cannot read the token", async () => {
    const { daemon, close } = await daemonFixture();
    try {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port: daemon.port, path: "/", headers: { host: "evil.example" } }, (res) => {
            res.resume();
            resolve(res.statusCode);
          })
          .on("error", reject);
      });
      expect(status).toBe(403);
    } finally {
      await close();
    }
  });
});
