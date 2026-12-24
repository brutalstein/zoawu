import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SafePathBroker } from "@zoawu/core";
import {
  parseUnityCompilerErrors,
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

describe("Unity adapter with an offline editor runner", () => {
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
  });

  it("aborts sibling playthrough processes when one fails", async () => {
    const dir = makeTempDir("zoawu-unity-abort-");
    const broker = new SafePathBroker(dir);
    const fakeUnity: UnityInstallation = {
      version: "6000.4.8f1",
      editorDir: dir,
      editorExe: path.join(dir, "Unity.exe"),
      playbackEngines: ["windowsstandalonesupport"],
    };
    const adapter = new RealUnityEngineAdapter({ installations: [fakeUnity] });
    adapter.createNativeUnityProject({ pathBroker: broker, editorVersion: "6000.4.8f1" });
    mkdirSync(path.join(dir, "Assets/Zoawu/Cinematics"), { recursive: true });
    writeFileSync(
      path.join(dir, "Assets/Zoawu/Cinematics/intro-camera.json"),
      JSON.stringify({ length_s: 2, shots: [{ name: "s1", subject: "room" }] }),
    );
    const siblingSignals: Array<AbortSignal | undefined> = [];
    const runnerAdapter = new RealUnityEngineAdapter({
      installations: [fakeUnity],
      runner: async (exe, args, opts) => {
        if (exe === fakeUnity.editorExe) {
          mkdirSync(path.join(dir, "Builds/Win64"), { recursive: true });
          writeFileSync(path.join(dir, "Builds/Win64/Game.exe"), "game");
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (args.includes("-zoawu-camera")) {
          siblingSignals.push(opts.signal);
          if (opts.signal?.aborted) return { exitCode: 1, stdout: "", stderr: "aborted" };
          return new Promise((resolve) => {
            opts.signal?.addEventListener("abort", () => resolve({ exitCode: 1, stdout: "", stderr: "aborted" }), { once: true });
          });
        }
        return { exitCode: 1, stdout: "", stderr: "failed" };
      },
    });
    await expect(runnerAdapter.buildSlice("package", broker, true)).rejects.toThrow(/did not reach its ending/);
    expect(siblingSignals).toHaveLength(1);
    expect(siblingSignals[0]?.aborted).toBe(true);
  });
});
