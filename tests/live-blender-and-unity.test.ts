import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SafePathBroker } from "@zoawu/core";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  discoverUnityInstallations,
  parseUnityCompilerErrors,
  RealBlenderDccAdapter,
  RealUnityEngineAdapter,
  type UnityInstallation,
} from "@zoawu/engine-adapters";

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

describe("T2 Live Blender 5.x DCC & Unity 6 + CoplayDev/unity-mcp Integration", () => {
  it("runs REAL headless Blender to generate .blend -> normalize GLB -> import into native Unity 6 project", async () => {
    const discovered = discoverBlenderExecutable();
    if (!discovered.found || !discovered.executable) {
      // Honest skip on CI runners without Blender installed
      return;
    }

    const workDir = makeTempDir("zoawu-live-t2-");
    const broker = new SafePathBroker(workDir);
    const fixtureScript = path.resolve(process.cwd(), "workers", "dcc", "generate_fixture.py");
    const blendAbs = broker.resolveRelative("SourceArt/door_security_01.blend");

    // 1. Generate a real 3D .blend fixture using real installed Blender
    const genRes = spawnSync(
      discovered.executable,
      [
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        fixtureScript,
        "--",
        "--output",
        blendAbs,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 120_000 },
    );
    expect(genRes.status).toBe(0);
    expect(existsSync(blendAbs)).toBe(true);

    // 2. Run REAL RealBlenderDccAdapter (headless Blender + prepare_asset.py + post-export GLB validator)
    const blender = new RealBlenderDccAdapter({
      blenderExecutable: discovered.executable,
    });
    const probe = await blender.probe();
    expect(probe.available).toBe(true);
    expect(probe.mode).toBe("real");
    expect(probe.version).toMatch(/^Blender \d+\.\d+/);

    const processed = await blender.processProjectAsset({
      pathBroker: broker,
      sourceRelativePath: "SourceArt/door_security_01.blend",
      outputRelativePath: "Processed/door_security_01.glb",
      maxTriangles: 5000,
    });
    expect(processed.mode).toBe("real");
    expect(processed.metrics.mesh_count).toBe(1);
    expect(processed.metrics.triangle_count).toBe(12);
    expect(processed.metrics.material_count).toBe(1);
    expect(processed.metrics.has_uvs).toBe(true);
    expect(processed.metrics.bounds_m[0]).toBeCloseTo(1.1, 2);
    expect(processed.metrics.bounds_m[1]).toBeCloseTo(0.14, 2);
    expect(processed.metrics.bounds_m[2]).toBeCloseTo(2.2, 2);

    // 3. Scaffold native Unity 6 project (with CoplayDev/unity-mcp) and import the real Blender GLB
    const unityDir = makeTempDir("zoawu-unity-live-proj-");
    const unityBroker = new SafePathBroker(unityDir);
    const unity = new RealUnityEngineAdapter();
    const unityDesc = unity.createNativeUnityProject({
      pathBroker: unityBroker,
      includeUnityMcp: true,
    });
    expect(unityDesc.hasUnityMcpPackage).toBe(true);
    expect(unityDesc.hasGltfFastPackage).toBe(true);

    const manifestJson = JSON.parse(
      readFileSync(path.join(unityDir, "Packages", "manifest.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(manifestJson.dependencies["com.coplaydev.unity-mcp"]).toBe(COPLAY_UNITY_MCP_UPM_URL);

    const glbBytes = readFileSync(processed.outputPath);
    const imported = await unity.importAsset({
      pathBroker: unityBroker,
      sourceBuffer: glbBytes,
      targetRelativePath: "Assets/Zoawu/Imported/door_security_01.glb",
      assetId: "door_security_01",
      budgetRules: { maxTriangles: 5000 },
    });
    expect(imported.mode).toBe("real");
    expect(imported.validation.valid).toBe(true);
    expect(imported.validation.triangleCount).toBe(12);
    expect(existsSync(path.join(unityDir, "Assets", "Zoawu", "Imported", "door_security_01.glb"))).toBe(
      true,
    );
  }, 120_000);

  it("verifies Unity 6 version matching, checkpoint/rollback, license/CS error parsing, and safe MCP probe", async () => {
    const dir = makeTempDir("zoawu-unity-unit-");
    const broker = new SafePathBroker(dir);
    const fakeUnity: UnityInstallation = {
      version: "6000.4.8f1",
      editorDir: "C:\\Program Files\\Unity\\Hub\\Editor\\6000.4.8f1",
      editorExe: "C:\\Program Files\\Unity\\Hub\\Editor\\6000.4.8f1\\Editor\\Unity.exe",
      playbackEngines: ["AndroidPlayer", "iOSSupport", "windowsstandalonesupport"],
    };

    const adapter = new RealUnityEngineAdapter({
      installations: [fakeUnity],
      runner: async () => ({
        exitCode: 198,
        stdout: "",
        stderr: "No valid Unity Editor license found. Please activate your license.",
      }),
      fetchFn: async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 }),
    });

    const probe = await adapter.probe();
    expect(probe.available).toBe(true);
    expect(probe.version).toBe("unity-6000.4.8f1");
    expect(probe.capabilities).toContain("unity.build_win64");

    adapter.createNativeUnityProject({
      pathBroker: broker,
      editorVersion: "6000.4.8f1",
    });
    adapter.createCheckpoint(broker, "cp_unity_1");

    // Version mismatch must refuse silent upgrade
    writeFileSync(
      path.join(dir, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 2022.3.10f1\n",
    );
    expect(() => adapter.resolveInstallationForProject(dir)).toThrow(/Refusing silent Unity project upgrade/i);

    // Rollback restores 6000.4.8f1
    adapter.rollbackCheckpoint(broker, "cp_unity_1");
    expect(adapter.resolveInstallationForProject(dir).installation.version).toBe("6000.4.8f1");

    // Batchmode exit 198 produces clear actionable license message
    const compile = await adapter.compileAndCheck(dir);
    expect(compile.passed).toBe(false);
    expect(compile.errors[0]).toMatch(/license not activated/i);

    // Slice steps report the reason the editor logged, and refuse a project that is open elsewhere
    const failing = (log: string) =>
      new RealUnityEngineAdapter({
        installations: [fakeUnity],
        runner: async (_exe, args) => {
          writeFileSync(args[args.indexOf("-logFile") + 1]!, log);
          return { exitCode: 1, stdout: "", stderr: "" };
        },
      }).buildSlice("scene", broker);
    await expect(
      failing("[Zoawu] BuildScene failed: System.InvalidOperationException: Prop did not import: Assets/Imported/x.glb\n"),
    ).rejects.toThrow("Prop did not import: Assets/Imported/x.glb");
    await expect(failing("It looks like another Unity instance is running with this project open.")).rejects.toThrow(
      /open in the Unity Editor/,
    );

    // The code is installed and compiled once. The scene step finds it in place and Unity keeps its work.
    const scripts = path.join(dir, "Assets/Zoawu/Scripts");
    const compiled = path.join(dir, "Library/ScriptAssemblies/Assembly-CSharp.dll");
    const calls: string[][] = [];
    const working = new RealUnityEngineAdapter({
      installations: [fakeUnity],
      runner: async (_exe, args) => {
        calls.push(args);
        mkdirSync(path.dirname(compiled), { recursive: true });
        writeFileSync(compiled, "dll");
        writeFileSync(path.join(scripts, "RoomGame.cs.meta"), "guid: kept");
        writeFileSync(path.join(dir, "Assets/Zoawu/Scenes/Room.unity"), "scene");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    writeFileSync(path.join(scripts, "FromAnOlderVersion.cs"), "does not compile");
    mkdirSync(path.join(dir, "Assets/Zoawu/Scenes"), { recursive: true });
    expect((await working.buildSlice("prepare", broker)).outputs).toEqual([
      "Library/ScriptAssemblies/Assembly-CSharp.dll",
    ]);
    expect(calls[0]).not.toContain("-executeMethod");
    expect(existsSync(path.join(scripts, "FromAnOlderVersion.cs"))).toBe(false);
    await working.buildSlice("scene", broker);
    expect(calls[1]).toContain("Zoawu.Editor.ZoawuBuildRunner.BuildScene");
    expect(existsSync(path.join(scripts, "RoomGame.cs.meta"))).toBe(true);

    // C# error parser
    const parsed = parseUnityCompilerErrors(
      "Assets/Zoawu/Scripts/Door.cs(18,12): error CS1002: ; expected",
    );
    expect(parsed.licenseError).toBe(false);
    expect(parsed.errors[0]).toContain("CS1002");

    // Loopback MCP probe blocks raw execute_code by default
    const mcp = await adapter.probeMcpEndpoint({ port: 8080 });
    expect(mcp.running).toBe(true);
    expect(mcp.blockedCapabilities).toContain("execute_code");

    // Also verify real local Unity discovery if installed on host
    const localUnities = discoverUnityInstallations();
    if (localUnities.length > 0) {
      expect(localUnities[0]?.editorExe).toContain("Unity");
    }
  });
});
