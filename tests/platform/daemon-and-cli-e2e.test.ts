import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { inspectGlbBuffer } from "@zoawu/engine-adapters";
import { startLocalDaemon } from "@zoawu/local-daemon";
import { runCli } from "../../apps/cli/src/index.js";
import { buildSyntheticGlbBuffer, testServices } from "../support/doubles.js";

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

describe("C06 & C07: Loopback Daemon API, Asset Validation (A03/A04) & Local CLI Journey (A01)", () => {
  it("validates healthy GLB and rejects corrupt or over-budget GLB fixtures (A03)", () => {
    const validBuf = buildSyntheticGlbBuffer({ meshName: "DoorA", triangleCount: 240 });
    const ok = inspectGlbBuffer(validBuf, { maxTriangles: 500 });
    expect(ok.valid).toBe(true);
    expect(ok.triangleCount).toBe(240);

    const tooHeavy = inspectGlbBuffer(validBuf, { maxTriangles: 100 });
    expect(tooHeavy.valid).toBe(false);

    const corrupt = inspectGlbBuffer(Buffer.from("NOT_GLTF"));
    expect(corrupt.valid).toBe(false);
  });

  it("does not open a second Studio beside one that is there, and is not stopped by one that is gone", async () => {
    const homeDir = makeTempDir("zoawu-daemon-twice-");
    const other = createServer((_, res) => res.end(JSON.stringify({ ok: true, service: "zoawu-local-daemon" })));
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    mkdirSync(path.join(homeDir, "run"));
    writeFileSync(path.join(homeDir, "run", "endpoint.json"), JSON.stringify({ url, pid: process.pid + 1, token: "x" }));
    const engine = new ZoawuEngine({ dbPath: path.join(homeDir, "zoawu.db"), artifactsDir: path.join(homeDir, "artifacts"), offlineMode: true });
    const start = () => startLocalDaemon({ homeDir, engine, services: testServices(engine) });
    try {
      await expect(start()).rejects.toThrow(url);
      other.closeAllConnections();
      await new Promise((resolve) => other.close(resolve));
      await (await start()).close();
    } finally {
      engine.close();
    }
  });

  it("does not take a Studio that is busy for one that is gone", async () => {
    const homeDir = makeTempDir("zoawu-daemon-busy-");
    const busy = createServer(() => undefined); // takes the call and never answers
    await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(busy.address() as AddressInfo).port}`;
    mkdirSync(path.join(homeDir, "run"));
    writeFileSync(path.join(homeDir, "run", "endpoint.json"), JSON.stringify({ url, pid: process.ppid, token: "x" }));
    const engine = new ZoawuEngine({ dbPath: path.join(homeDir, "zoawu.db"), artifactsDir: path.join(homeDir, "artifacts"), offlineMode: true });
    try {
      await expect(startLocalDaemon({ homeDir, engine, services: testServices(engine) }).then((d) => d.close())).rejects.toThrow(url);
    } finally {
      busy.closeAllConnections();
      busy.close();
      engine.close();
    }
  });

  it("runs authenticated loopback daemon E2E: project -> DAG -> import -> events cursor -> audit export", async () => {
    const homeDir = makeTempDir("zoawu-daemon-home-");
    const gameRoot = path.join(homeDir, "signal-below");
    mkdirSync(gameRoot, { recursive: true });

    const engine = new ZoawuEngine({
      dbPath: path.join(homeDir, "state", "zoawu.db"),
      artifactsDir: path.join(homeDir, "artifacts"),
      offlineMode: true,
    });
    const daemon = await startLocalDaemon({ homeDir, engine, services: testServices(engine) });

    try {
      // 1. Health endpoint works without auth
      const healthRes = await fetch(`${daemon.url}/v1/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; offline_mode: boolean };
      expect(health.ok).toBe(true);
      expect(health.offline_mode).toBe(true);

      // 2. Protected route rejects missing token
      const unauth = await fetch(`${daemon.url}/v1/projects`);
      expect(unauth.status).toBe(401);

      const authHeaders = {
        authorization: `Bearer ${daemon.token}`,
        "content-type": "application/json",
      };

      // 3. Create project
      const createProjRes = await fetch(`${daemon.url}/v1/projects/create`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          name: "Signal Below Proof",
          root_path: gameRoot,
          engine: { id: "unreal", version: "probe-required" },
          privacy: "local-only",
          budget: { currency: "USD", max_micros: 0 },
        }),
      });
      expect(createProjRes.status).toBe(201);
      const { project } = (await createProjRes.json()) as { project: { project_id: string; revision: number } };

      // 4. Create parent import task + dependent compile check task
      const t1Res = await fetch(`${daemon.url}/v1/tasks`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          project_id: project.project_id,
          expected_project_revision: project.revision,
          capability: "asset.generate_and_import",
          payload: { asset_id: "door_security_01", triangle_count: 120 },
          policy: {
            cloud_allowed: false,
            max_cost_micros: 0,
            max_attempts: 2,
            requires_editor_lock: true,
            requires_approval: false,
          },
          idempotency_key: "e2e-door-1",
        }),
      });
      expect(t1Res.status).toBe(201);
      const { task: task1 } = (await t1Res.json()) as { task: { task_id: string } };

      const t2Res = await fetch(`${daemon.url}/v1/tasks`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          project_id: project.project_id,
          expected_project_revision: project.revision,
          capability: "engine.compile_check",
          depends_on: [task1.task_id],
          policy: {
            cloud_allowed: false,
            max_cost_micros: 0,
            max_attempts: 2,
            requires_editor_lock: false,
            requires_approval: false,
          },
          idempotency_key: "e2e-compile-1",
        }),
      });
      expect(t2Res.status).toBe(201);

      // 5. Execute both tasks via daemon
      const run1 = (await (
        await fetch(`${daemon.url}/v1/projects/${project.project_id}/run-once`, {
          method: "POST",
          headers: authHeaders,
        })
      ).json()) as { executed: boolean; task: { state: string } };
      expect(run1.executed).toBe(true);
      expect(run1.task.state).toBe("SUCCEEDED");

      const run2 = (await (
        await fetch(`${daemon.url}/v1/projects/${project.project_id}/run-once`, {
          method: "POST",
          headers: authHeaders,
        })
      ).json()) as { executed: boolean; task: { state: string } };
      expect(run2.executed).toBe(true);
      expect(run2.task.state).toBe("SUCCEEDED");

      // Verify GLB file written safely inside project root
      expect(existsSync(path.join(gameRoot, "Assets", "Imported", "door_security_01.glb"))).toBe(true);

      // 6. Verify cursor-based event log resumption
      const ev1 = (await (
        await fetch(`${daemon.url}/v1/events?after=0&project_id=${project.project_id}`, {
          headers: authHeaders,
        })
      ).json()) as { events: Array<{ cursor: number }> };
      expect(ev1.events.length).toBeGreaterThanOrEqual(5);
      const lastCursor = ev1.events.at(-1)!.cursor;
      const ev2 = (await (
        await fetch(`${daemon.url}/v1/events?after=${lastCursor}&project_id=${project.project_id}`, {
          headers: authHeaders,
        })
      ).json()) as { events: Array<{ cursor: number }> };
      expect(ev2.events.length).toBe(0);

      // 7. Export audit report
      const exportRes = await fetch(`${daemon.url}/v1/projects/${project.project_id}/export`, {
        method: "POST",
        headers: authHeaders,
      });
      expect(exportRes.status).toBe(200);
      const audit = (await exportRes.json()) as {
        release_rights_passed: boolean;
        assets: unknown[];
        evidence: unknown[];
      };
      expect(audit.release_rights_passed).toBe(true);
      expect(audit.assets.length).toBe(1);
      expect(audit.evidence.length).toBe(2);
    } finally {
      await daemon.close();
      engine.close();
    }
  });

  it("completes the full local-only zoawu CLI journey with zero credentials (A01/C07)", async () => {
    const homeDir = makeTempDir("zoawu-cli-home-");
    const gameRoot = path.join(homeDir, "my-indie-game");
    mkdirSync(gameRoot, { recursive: true });

    const doc = await runCli(["doctor", "--json"]);
    expect(doc.exitCode).toBe(0);
    expect(JSON.parse(doc.stdout).offline_ready).toBe(true);

    const created = await runCli([
      "project",
      "create",
      "--home",
      homeDir,
      "--name",
      "CLI Signal Below",
      "--root",
      gameRoot,
      "--json",
    ], testServices);
    expect(created.exitCode).toBe(0);
    const projectId = JSON.parse(created.stdout).project_id as string;

    const t1 = await runCli([
      "task",
      "create",
      "--home",
      homeDir,
      "--project",
      projectId,
      "--capability",
      "asset.generate_and_import",
      "--asset",
      "keycard_01",
      "--key",
      "cli-k1",
      "--json",
    ]);
    expect(t1.exitCode).toBe(0);

    const runRes = await runCli(["run", "--home", homeDir, "--project", projectId, "--json"], testServices);
    expect(runRes.exitCode).toBe(0);
    const runData = JSON.parse(runRes.stdout) as { executed: Array<{ state: string }> };
    expect(runData.executed[0]?.state).toBe("SUCCEEDED");

    const exp = await runCli(["export", "--home", homeDir, "--project", projectId]);
    expect(exp.exitCode).toBe(0);
    const audit = JSON.parse(exp.stdout) as { release_rights_passed: boolean };
    expect(audit.release_rights_passed).toBe(true);
  });

  it("serve --open shows the Studio by its link, and only when asked", async () => {
    const homeDir = makeTempDir("zoawu-cli-open-");
    const shown: string[] = [];
    const over = (flags: string[]) => runCli(["serve", "--home", homeDir, ...flags], testServices, (link) => shown.push(link));
    const stop = async () => {
      await expect.poll(async () => (await runCli(["studio", "--home", homeDir])).exitCode).toBe(0);
      const { stdout } = await runCli(["studio", "--home", homeDir]);
      await expect.poll(() => process.listenerCount("SIGTERM")).toBeGreaterThan(before);
      process.emit("SIGTERM");
      return stdout;
    };
    const before = process.listenerCount("SIGTERM");
    const quiet = over([]);
    await stop();
    await quiet;
    expect(shown).toEqual([]);
    const open = over(["--open"]);
    expect(await stop()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/open\//);
    expect((await open).exitCode).toBe(0);
    expect(shown).toHaveLength(1);
  });
});
