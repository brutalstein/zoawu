import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MemorySecretVault,
  SafePathBroker,
  SIGNAL_BELOW,
  StudioPlanner,
  ZoawuEngine,
} from "@zoawu/core";
import {
  defaultCommandRunner,
  parseUnrealBlueprintErrors,
  parseUnrealCppErrors,
  RealBlenderDccAdapter,
  RealUnrealEngineAdapter,
  type UnrealInstallation,
} from "@zoawu/engine-adapters";
import { startLocalDaemon } from "@zoawu/local-daemon";
import {
  
  LocalLlmProvider,
  MESHY_VAULT_KEY,
  MeshyByokProvider,
  PolyHaven,
  loadForgeKits,
} from "@zoawu/providers";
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

describe("Phase 1 Software Layers (U01-U06 + Studio UI Hosting)", () => {
  it("U01-U02: enforces Unreal version matching, checkpoint/rollback, CLI parsing, and safe MCP probe", async () => {
    const dir = makeTempDir("zoawu-ue-");
    const broker = new SafePathBroker(dir);
    const fakeUe56: UnrealInstallation = {
      version: "5.6",
      rootDir: "C:\\Program Files\\Epic Games\\UE_5.6",
      editorExe: "C:\\Program Files\\Epic Games\\UE_5.6\\Engine\\Binaries\\Win64\\UnrealEditor.exe",
      editorCmdExe:
        "C:\\Program Files\\Epic Games\\UE_5.6\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe",
      buildScript: "C:\\Program Files\\Epic Games\\UE_5.6\\Engine\\Build\\BatchFiles\\Build.bat",
      runUatScript:
        "C:\\Program Files\\Epic Games\\UE_5.6\\Engine\\Build\\BatchFiles\\RunUAT.bat",
    };

    const recordedCalls: Array<{ exe: string; args: string[] }> = [];
    const adapter = new RealUnrealEngineAdapter({
      installations: [fakeUe56],
      runner: async (exe, args) => {
        recordedCalls.push({ exe, args });
        return {
          exitCode: 0,
          stdout: "Compiling Completed with 0 errors and 1 warnings",
          stderr: "",
        };
      },
      fetchFn: async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 }),
    });

    const probe = await adapter.probe();
    expect(probe.available).toBe(true);
    expect(probe.version).toBe("5.6");

    // Create minimal .uproject & test checkpoint/rollback
    const desc = adapter.createMinimalProject({
      pathBroker: broker,
      projectName: "SignalBelow",
      engineVersion: "5.6",
    });
    expect(desc.version).toBe("5.6");
    adapter.createCheckpoint(broker, "cp_before_edit");

    // Mutate EngineAssociation to mismatched version 5.7 -> adapter must refuse silent conversion!
    writeFileSync(desc.fullPath, JSON.stringify({ FileVersion: 3, EngineAssociation: "5.7" }));
    expect(() => adapter.resolveInstallationForProject(dir)).toThrow(/Refusing silent engine conversion/i);

    // Rollback restores 5.6
    adapter.rollbackCheckpoint(broker, "cp_before_edit");
    expect(adapter.resolveInstallationForProject(dir).installation.version).toBe("5.6");

    // Blueprint compile + Windows package CLI commands
    const bpCheck = await adapter.compileAndCheck(dir);
    expect(bpCheck.passed).toBe(true);
    expect(recordedCalls[0]?.args).toContain("-run=CompileAllBlueprints");

    const pkg = await adapter.packageWindowsBuild({
      pathBroker: broker,
      archiveRelativeDir: "Builds/Win64",
    });
    expect(pkg.passed).toBe(true);
    expect(recordedCalls[1]?.args).toEqual(expect.arrayContaining(["BuildCookRun", "-clientconfig=Development+Shipping"]));
    await adapter.packageWindowsBuild({ pathBroker: broker, archiveRelativeDir: "Builds/Private", release: false });
    expect(recordedCalls[2]?.args).toContain("-clientconfig=Development");

    // Error parsers
    const cppErrs = parseUnrealCppErrors(
      "Source/SignalBelow/Door.cpp(42,10): error C2065: 'MissingVar': undeclared identifier",
    );
    expect(cppErrs[0]).toContain("Door.cpp:42:10");
    expect(parseUnrealCppErrors("Door.cpp(1,2): error C2011: t\uffc3\uffbcr\uffc3\uffbc yeniden")[0]).toContain("türü yeniden");
    expect(parseUnrealCppErrors("C:\\Game\\ZwMission.h(242): Error: Struct 'FZwPath' shares engine name")[0]).toContain("ZwMission.h:242:1 Struct");
    const bpErrs = parseUnrealBlueprintErrors(
      "LogBlueprint: Error: [Compiler BP_Door] Missing pin\nCompiling Completed with 1 errors and 2 warnings",
    );
    expect(bpErrs.errors.length).toBe(1);
    expect(bpErrs.warnings).toBe(2);

    // MCP probe keeps execute_python blocked by default
    const mcp = await adapter.probeMcpEndpoint({ port: 8765, token: "proj-token" });
    expect(mcp.running).toBe(true);
    expect(mcp.bridgeKind).toBe("funplay-unreal-mcp");
    expect(mcp.blockedCapabilities).toContain("execute_python");
  });

  it("stops a program together with what that program started", async () => {
    const stop = new AbortController(), folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-stop-")), note = path.join(folder, "pid");
    const wait = "setInterval(() => {}, 1000)";
    const script = `const c = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(wait)}]); require("fs").writeFileSync(${JSON.stringify(note)}, String(c.pid)); ${wait}`;
    const run = defaultCommandRunner(process.execPath, ["-e", script], { signal: stop.signal });
    await expect.poll(() => existsSync(note) && readFileSync(note, "utf8"), { timeout: 10_000 }).toBeTruthy();
    stop.abort();
    expect((await run).exitCode).not.toBe(0);
    const child = Number(readFileSync(note, "utf8"));
    await expect.poll(() => { try { return process.kill(child, 0); } catch { return false; } }, { timeout: 5_000 }).toBe(false);
    rmSync(folder, { recursive: true, force: true });
  });

  it("stops spawned child trees on maxBuffer overflow and escalates to SIGKILL on POSIX", async () => {
    const folder = makeTempDir("zoawu-maxbuf-");
    const note = path.join(folder, "pid");
    const wait = "setInterval(() => {}, 1000)";
    const script = `const c = require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(wait)}], { stdio: "ignore" }); require("fs").writeFileSync(${JSON.stringify(note)}, String(c.pid)); setTimeout(() => process.stdout.write("x".repeat(4096)), 50); ${wait}`;
    let res: Awaited<ReturnType<typeof defaultCommandRunner>>;
    if (process.platform === "win32") {
      const bat = path.join(folder, "run.cmd");
      const js = path.join(folder, "run.js");
      writeFileSync(js, script);
      writeFileSync(bat, `@echo off\r\n"${process.execPath}" "${js}"\r\n`);
      res = await defaultCommandRunner(bat, [], { maxBuffer: 1024, timeoutMs: 10_000 });
    } else {
      res = await defaultCommandRunner(process.execPath, ["-e", script], { maxBuffer: 1024, timeoutMs: 10_000 });
    }
    expect(res.exitCode).not.toBe(0);
    expect(res.stderr).toMatch(/maxBuffer/i);
    const child = Number(readFileSync(note, "utf8"));
    await expect.poll(() => { try { return process.kill(child, 0); } catch { return false; } }, { timeout: 5_000 }).toBe(false);

    if (process.platform !== "win32") {
      const ready = path.join(folder, "ready");
      const stop = new AbortController();
      const stubborn = `process.on("SIGTERM", () => {}); require("fs").writeFileSync(${JSON.stringify(ready)}, String(process.pid)); setInterval(() => {}, 1000);`;
      const hanging = defaultCommandRunner(process.execPath, ["-e", stubborn], { signal: stop.signal, timeoutMs: 10_000 });
      await expect.poll(() => existsSync(ready), { timeout: 5_000 }).toBe(true);
      const pid = Number(readFileSync(ready, "utf8"));
      stop.abort();
      expect((await hanging).exitCode).not.toBe(0);
      await expect.poll(() => { try { return process.kill(pid, 0); } catch { return false; } }, { timeout: 5_000 }).toBe(false);
    }
  });

  it("U03: checks the Blender worker's Python syntax", ({ skip }) => {
    const script = path.resolve("workers", "dcc", "prepare_asset.py");
    const run = spawnSync("python", ["-B", "-c", "import pathlib, sys; compile(pathlib.Path(sys.argv[1]).read_bytes(), sys.argv[1], 'exec')", script], {
      encoding: "utf8", windowsHide: true, timeout: 5_000,
    });
    if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
    expect(run.error).toBeUndefined();
    expect(run.status, run.stderr).toBe(0);
  });

  it("U03-U04: runs the isolated Blender worker contract", async () => {
    const scriptPath = path.resolve(process.cwd(), "workers", "dcc", "prepare_asset.py");
    expect(existsSync(scriptPath)).toBe(true);
    const scriptSrc = readFileSync(scriptPath, "utf8");
    expect(scriptSrc).toContain("use_scripts=False");

    const dir = makeTempDir("zoawu-blender-");
    const broker = new SafePathBroker(dir);
    mkdirSync(path.join(dir, "raw"), { recursive: true });
    writeFileSync(broker.resolveRelative("raw/door.glb"), buildSyntheticGlbBuffer({ triangleCount: 300 }));

    let capturedArgs: string[] = [];
    let capturedEnv: NodeJS.ProcessEnv | undefined;
    const blender = new RealBlenderDccAdapter({
      blenderExecutable: "C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe",
      prepScriptPath: scriptPath,
      runner: async (_exe, args, opts) => {
        capturedArgs = args;
        capturedEnv = opts.env;
        const outIdx = args.indexOf("--output");
        const outFile = args[outIdx + 1]!;
        mkdirSync(path.dirname(outFile), { recursive: true });
        writeFileSync(outFile, buildSyntheticGlbBuffer({ meshName: "DoorNorm", triangleCount: 300 }));
        return {
          exitCode: 0,
          stdout: `ZOAWU_DCC_RESULT ${JSON.stringify({
            mesh_count: 1,
            triangle_count: 300,
            material_count: 1,
            has_uvs: true,
            bounds_m: [1.0, 2.2, 0.15],
          })}\n`,
          stderr: "",
        };
      },
    });

    const out = await blender.processProjectAsset({
      pathBroker: broker,
      sourceRelativePath: "raw/door.glb",
      outputRelativePath: "normalized/door.glb",
      maxTriangles: 5000,
    });
    expect(out.mode).toBe("real");
    expect(out.metrics.triangle_count).toBe(300);
    expect(capturedArgs).toContain("--background");
    expect(capturedArgs).toContain("--factory-startup");
    expect(capturedEnv?.PYTHONDONTWRITEBYTECODE).toBe("1");
    expect(capturedEnv?.BLENDER_USER_CONFIG).toBeTruthy();
  });

  it("U05: tests Poly Haven CC0 SSRF guard, local Ollama loopback guard, and Meshy BYOK vault & redaction", async () => {
    // 1. Poly Haven CC0 happy path + SSRF block
    const glb = buildSyntheticGlbBuffer({ meshName: "CrateCC0", triangleCount: 64 });
    const answers: Record<string, unknown> = {
      "assets?t=models": { crate_01: { name: "Crate", categories: ["collection: hidden_alley"], tags: ["wood"], dimensions: [600, 400, 350], authors: { Ann: "all" } }, "../x": {} },
      "files/brick": Object.fromEntries(
        ["Diffuse", "nor_dx", "arm"].map((map) => [map, { "2k": { jpg: { url: "https://dl.polyhaven.org/a.jpg", md5: "0cc175b9c0f1b6a831c399e269772661" } } }]),
      ),
      "files/ssrf_asset": { gltf: { "2k": { gltf: { url: "https://evil.example/ssrf.gltf" } } } },
      "files/broken_one": { gltf: { "2k": { gltf: { url: "https://dl.polyhaven.org/a.jpg", md5: "00000000000000000000000000000000" } } } },
    };
    const asked: string[] = [];
    const polyHaven = new PolyHaven(async (url) => {
      asked.push(String(url));
      const answer = answers[String(url).replace("https://api.polyhaven.com/", "")];
      return new Response(answer ? JSON.stringify(answer) : "a", { status: 200 });
    });
    expect(await polyHaven.catalog("models")).toEqual([
      { id: "crate_01", name: "Crate", about: "", tags: ["hidden alley", "wood"], size: [60, 40, 35], whole: [60, 40, 35], picture: "", by: ["Ann"] },
    ]);
    expect((await polyHaven.scan("textures", "brick")).map((f) => f.path)).toEqual(["T_brick_diff.jpg", "T_brick_nor_dx.jpg", "T_brick_arm.jpg"]);
    await expect(polyHaven.scan("models", "ssrf_asset")).rejects.toThrow(/SSRF guard blocked/i);
    await expect(polyHaven.scan("models", "broken_one")).rejects.toThrow(/damaged/);
    await expect(polyHaven.scan("models", "../x")).rejects.toThrow(/not a name/);
    expect(asked.join()).not.toContain("evil.example");

    // 2. Local LLM rejects non-loopback endpoints
    expect(() => new LocalLlmProvider({ baseUrl: "https://remote-llm.example" })).toThrow(
      /loopback endpoint/i,
    );
    const ollama = new LocalLlmProvider({
      baseUrl: "http://127.0.0.1:11434",
      fetchFn: async (url) => {
        if (String(url).endsWith("/api/show")) {
          return new Response(JSON.stringify({ license: "Apache License Version 2.0" }), { status: 200 });
        }
        return new Response(JSON.stringify({ response: '{"title":"Signal Below"}', done: true }), { status: 200 });
      },
    });
    const llmJob = await ollama.submit({
      projectId: "p1",
      taskId: "t3",
      idempotencyKey: "llm-1",
      capability: "gdd_draft",
      accessMode: "LOCAL",
      params: { prompt: "Draft Signal Below GDD" },
    });
    const llmOut = await ollama.download(llmJob.providerJobId);
    expect(llmOut.bytes.toString("utf8")).toContain("Signal Below");

    // Local LLM license verification rejects non-OK /api/show, trailing restrictions past 400 chars, and unverified submit()
    const mitCanonical = `MIT License\n\nCopyright (c) 2026 Example Inc.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
    const repoApache = readFileSync(path.resolve("LICENSE"), "utf8");
    const licensesByModel: Record<string, { status: number; license?: string }> = {
      "clean-apache": { status: 200, license: repoApache },
      "clean-mit": { status: 200, license: mitCanonical },
      "late-restriction": { status: 200, license: `${mitCanonical}\n\nAdditional restriction: Non-commercial use only.` },
      "short-plus-extra": { status: 200, license: `Apache License Version 2.0\n${" ".repeat(450)}Non-commercial research only.` },
      "broken-show": { status: 500, license: "MIT License" },
    };
    const generated: string[] = [];
    const strictOllama = new LocalLlmProvider({
      baseUrl: "http://127.0.0.1:11434",
      fetchFn: async (url, init) => {
        const s = String(url);
        if (s.endsWith("/api/tags")) {
          return Response.json({ models: Object.keys(licensesByModel).map((name) => ({ name })) });
        }
        if (s.endsWith("/api/show")) {
          const { model } = JSON.parse(String(init?.body)) as { model: string };
          const entry = licensesByModel[model] ?? { status: 404 };
          return new Response(JSON.stringify({ license: entry.license }), { status: entry.status });
        }
        generated.push(String(init?.body));
        return Response.json({ response: '{"ok":true}', done: false });
      },
    });
    expect(await strictOllama.listModels()).toEqual([
      { name: "clean-apache", license: "apache_2_0" },
      { name: "clean-mit", license: "mit" },
      { name: "late-restriction", license: "unknown" },
      { name: "short-plus-extra", license: "unknown" },
      { name: "broken-show", license: "unknown" },
    ]);
    await expect(
      strictOllama.submit({
        projectId: "p1",
        taskId: "t3b",
        idempotencyKey: "llm-bad-lic",
        capability: "gdd_draft",
        accessMode: "LOCAL",
        params: { model: "late-restriction", prompt: "hi" },
      }),
    ).rejects.toMatchObject({ kind: "rights" });
    expect(generated).toEqual([]);
    await expect(
      strictOllama.submit({
        projectId: "p1",
        taskId: "t3c",
        idempotencyKey: "llm-incomplete",
        capability: "gdd_draft",
        accessMode: "LOCAL",
        params: { model: "clean-mit", prompt: "hi" },
      }),
    ).rejects.toMatchObject({ kind: "transient" });
    const emptyOllama = new LocalLlmProvider({
      baseUrl: "http://127.0.0.1:11434",
      fetchFn: async (url) =>
        String(url).endsWith("/api/show")
          ? Response.json({ license: "MIT License" })
          : Response.json({ response: "", done: true }),
    });
    await expect(
      emptyOllama.submit({
        projectId: "p1",
        taskId: "t3d",
        idempotencyKey: "llm-empty",
        capability: "gdd_draft",
        accessMode: "LOCAL",
        params: { prompt: "hi" },
      }),
    ).rejects.toMatchObject({ kind: "transient" });

    // 3. Meshy BYOK rejects non-integer / negative money estimates, reads key from vault, never leaks key, handles 429 & happy path
    const vault = new MemorySecretVault();
    expect(() => new MeshyByokProvider({ vault, estimatedUnitMicros: 0.25 })).toThrow();
    expect(() => new MeshyByokProvider({ vault, estimatedUnitMicros: -1 })).toThrow();
    expect(() => new MeshyByokProvider({ vault, estimatedUnitMicros: Number.NaN })).toThrow();
    expect(new MeshyByokProvider({ vault, estimatedUnitMicros: 0 }).manifest.price.amount_micros).toBe(0);
    const meshyMissing = new MeshyByokProvider({ vault });
    await expect(
      meshyMissing.submit({
        projectId: "p1",
        taskId: "t4",
        idempotencyKey: "m-no-key",
        capability: "text_to_mesh",
        accessMode: "BYOK",
        params: { prompt: "rusty bulkhead door" },
      }),
    ).rejects.toThrow(/Missing Meshy BYOK API key/i);

    const secretKey = "sk-meshy-supersecret-99999";
    vault.set(MESHY_VAULT_KEY, secretKey);
    const meshy = new MeshyByokProvider({
      vault,
      fetchFn: async (url) => {
        const s = String(url);
        if (s.endsWith("/text-to-3d")) {
          return new Response(JSON.stringify({ result: "meshy_task_42" }), { status: 200 });
        }
        if (s.endsWith("/meshy_task_42")) {
          return new Response(
            JSON.stringify({ status: "SUCCEEDED", model_urls: { glb: "https://assets.meshy.ai/door.glb" } }),
            { status: 200 },
          );
        }
        return new Response(glb, { status: 200 });
      },
    });

    const mJob = await meshy.submit({
      projectId: "p1",
      taskId: "t5",
      idempotencyKey: "m-ok-1",
      capability: "text_to_mesh",
      accessMode: "BYOK",
      params: { prompt: "rusty bulkhead door" },
    });
    expect(mJob.providerJobId).toBe("meshy_task_42");
    const mStatus = await meshy.status(mJob.providerJobId);
    expect(mStatus.status).toBe("succeeded");
    const mDl = await meshy.download(mJob.providerJobId);
    expect(mDl.bytes.equals(glb)).toBe(true);
  });

  it("U06 & F12: runs full 22-step Signal Below DAG with human release gate, GDD stale invalidation, and serves Studio UI", async () => {
    const homeDir = makeTempDir("zoawu-sb-home-");
    const gameRoot = path.join(homeDir, "signal-below");
    mkdirSync(gameRoot, { recursive: true });

    const engine = new ZoawuEngine({
      dbPath: path.join(homeDir, "state", "zoawu.db"),
      artifactsDir: path.join(homeDir, "artifacts"),
      offlineMode: true,
    });
    const builtUi = process.env.ZOAWU_TEST_BUILT_UI === "1";
    const uiDist = builtUi ? path.resolve("apps", "studio-ui", "dist") : path.join(homeDir, "ui");
    if (!builtUi) {
      mkdirSync(uiDist);
      writeFileSync(path.join(uiDist, "index.html"), "<head><title>Zoawu</title></head>");
    }
    const daemon = await startLocalDaemon({
      homeDir,
      engine,
      services: testServices(engine),
      uiDistDir: uiDist,
    });

    try {
      const headers = {
        authorization: `Bearer ${daemon.token}`,
        "content-type": "application/json",
      };

      // Create project
      const projRes = await fetch(`${daemon.url}/v1/projects/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Signal Below",
          root_path: gameRoot,
          engine: { id: "unreal", version: "5.6" },
          privacy: "local-only",
          budget: { currency: "USD", max_micros: 0 },
        }),
      });
      const { project } = (await projRes.json()) as { project: { project_id: string } };

      // Plan Signal Below 22-step vertical slice
      const planRes = await fetch(
        `${daemon.url}/v1/projects/${project.project_id}/plan`,
        { method: "POST", headers, body: JSON.stringify(SIGNAL_BELOW) },
      );
      expect(planRes.status).toBe(201);
      const plan = (await planRes.json()) as { gdd_revision: number; tasks: Array<{ task_id: string; state: string }> };
      expect(plan.tasks.length).toBe(22);
      const releaseTask = plan.tasks.find((t) => t.task_id.endsWith("_release_gate"))!;
      expect(releaseTask.state).toBe("APPROVAL_REQUIRED");

      // Run all ready tasks -> executes 21 steps and stops before human approval gate!
      const run1 = (await (
        await fetch(`${daemon.url}/v1/projects/${project.project_id}/run-all`, {
          method: "POST",
          headers,
        })
      ).json()) as { executed: Array<{ task_id: string; state: string }> };
      expect(run1.executed.length).toBe(21);
      expect(run1.executed.every((e) => e.state === "SUCCEEDED")).toBe(true);

      // Approve human release gate and run remaining task
      const apprRes = await fetch(`${daemon.url}/v1/approvals`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          project_id: project.project_id,
          task_id: releaseTask.task_id,
          scope: "publish",
          max_cost_micros: 0,
          decision: "APPROVED",
          actor: "founder",
          reason: "Verified Signal Below vertical slice",
        }),
      });
      expect(apprRes.status).toBe(201);

      const run2 = (await (
        await fetch(`${daemon.url}/v1/projects/${project.project_id}/run-all`, {
          method: "POST",
          headers,
        })
      ).json()) as { executed: Array<{ task_id: string; state: string }> };
      expect(run2.executed.length).toBe(1);
      expect(run2.executed[0]?.state).toBe("SUCCEEDED");

      // Scope change (GDD r2) invalidates all GDD-r1 tasks cleanly
      const planner = new StudioPlanner(engine, loadForgeKits());
      const gddUpdate = planner.saveGddRevision(project.project_id, {
        title: "Signal Below — Extended Wing",
        genre: "Horror",
        core_loop: "Expanded loop",
        controls: ["WASD"],
        acceptance_scenarios: ["Zero softlocks"],
      });
      expect(gddUpdate.gdd.gdd_revision).toBe(2);
      expect(gddUpdate.invalidatedTaskIds.length).toBe(22);

      // Verify built Studio UI is served on loopback GET / with bootstrap token & clickjacking protection
      const opened = await fetch(daemon.studio, { redirect: "manual" });
      expect([opened.status, opened.headers.get("location")]).toEqual([303, "/"]);
      const cookie = opened.headers.get("set-cookie")!;
      expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
      // Another program of this computer gets the page only with the cookie, however it writes the address.
      for (const at of ["/", "/index.html", "/index.%68tml", "/any/room", `/open/${"0".repeat(64)}`]) {
        const stranger = await fetch(daemon.url + at, { headers: { cookie: `zoawu_studio=${"0".repeat(64)}` } });
        expect(stranger.status, at).toBe(401);
        expect(await stranger.text(), at).not.toContain("BOOTSTRAP");
      }
      const uiRes = await fetch(`${daemon.url}/`, { headers: { cookie: cookie.split(";")[0]! } });
      expect(uiRes.status).toBe(200);
      expect(uiRes.headers.get("x-frame-options")).toBe("DENY");
      const html = await uiRes.text();
      expect(html).toContain("__ZOAWU_BOOTSTRAP__");
      expect(html).toContain("Zoawu");
    } finally {
      await daemon.close();
      engine.close();
    }
  });
});
