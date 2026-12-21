import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StudioPlanner, ZoawuEngine } from "@zoawu/core";
import { createDefaultLocalServices, executeLeasedTask, startLocalDaemon } from "@zoawu/local-daemon";
import { buildSyntheticGlbBuffer, ForgeProvider, loadForgeKits, parseForgeSpec } from "@zoawu/providers";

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
  const daemon = await startLocalDaemon({ homeDir, engine });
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
      await expect.poll(() => engine.getTask(task.task_id).state).toBe("SUCCEEDED");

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
    const services = createDefaultLocalServices(engine);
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
    const planner = new StudioPlanner(engine);
    for (const { project_id } of [project, second]) {
      planner.planSignalBelowVerticalSlice(project_id);
      planner.planSignalBelowVerticalSlice(project_id);
      expect(engine.listTasks(project_id)).toHaveLength(8);
    }
    await close();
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
