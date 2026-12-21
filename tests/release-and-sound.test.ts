import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ambienceFile, draftPlan, SafePathBroker, synthesizeSounds } from "@zoawu/core";
import { fileNameOf, filesUnder, RealUnityEngineAdapter, wavPeak, writeZip } from "@zoawu/engine-adapters";
import { loadForgeKits } from "@zoawu/providers";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zoawu-release-test-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 5 });
});

function unzip(archive: string, into: string): void {
  if (process.platform === "win32") {
    execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-xf", archive, "-C", into]);
  } else execFileSync("unzip", ["-q", archive, "-d", into]);
}

describe("sounds", () => {
  const samples = (wav: Uint8Array) => new Int16Array(wav.buffer, 44);

  it("makes the same audible, unclipped files every time", () => {
    const sounds = synthesizeSounds("water");
    expect(sounds.size).toBe(17);
    for (const [name, wav] of sounds) {
      const peak = wavPeak(Buffer.from(wav));
      expect(peak, name).toBeGreaterThan(0.1);
      expect(peak, name).toBeLessThan(0.95);
      expect(Buffer.from(wav.slice(0, 4)).toString()).toBe("RIFF");
    }
    for (const [name, wav] of synthesizeSounds("water")) expect(Buffer.compare(wav, sounds.get(name)!), name).toBe(0);
    expect(synthesizeSounds("none").has("ambience")).toBe(false);
  });

  it("repeats the background sound without a click", () => {
    for (const ambience of ["station", "machines", "water", "wind"] as const) {
      const wave = samples(ambienceFile(ambience));
      let largest = 0;
      for (let i = 1; i < wave.length; i++) largest = Math.max(largest, Math.abs(wave[i]! - wave[i - 1]!));
      expect(Math.abs(wave[0]! - wave.at(-1)!), ambience).toBeLessThanOrEqual(largest);
    }
  });

  it("takes the background sound from the brief", () => {
    const kits = loadForgeKits();
    const ambienceOf = (brief: string) => draftPlan(brief, kits, "x").idea.ambience;
    expect(ambienceOf("Escape a sinking submarine")).toBe("water");
    expect(ambienceOf("Terk edilmiş bir madenden kaç")).toBe("wind");
    expect(ambienceOf("Restart the terminals of a flooded space station")).toBe("water");
    expect(ambienceOf("A silent reactor. Turn two valves.")).toBe("none");
    expect(ambienceOf("Find the keycard")).toBe("station");
  });
});

describe("release archives", () => {
  it("names files after the title", () => {
    expect(fileNameOf("Kayıp Gemi: Son")).toBe("Kayip-Gemi-Son");
    expect(fileNameOf("???")).toBe("Game");
  });

  it("writes a zip that ordinary tools unpack", async () => {
    const [from, to] = [tempDir(), tempDir()];
    mkdirSync(path.join(from, "Assets", "Boş"), { recursive: true });
    writeFileSync(path.join(from, "Assets", "a.txt"), "a".repeat(100_000));
    writeFileSync(path.join(from, "Assets", "Boş", "ş.bin"), Buffer.from([0, 255, 7]));
    writeFileSync(path.join(from, "Assets", "empty"), "");
    const archive = path.join(to, "x.zip");
    await writeZip(archive, [...filesUnder(from, "Assets"), { name: "README.txt", source: Buffer.from("hi") }]);
    unzip(archive, to);
    expect(readFileSync(path.join(to, "Assets", "a.txt"), "utf8")).toHaveLength(100_000);
    expect([...readFileSync(path.join(to, "Assets", "Boş", "ş.bin"))]).toEqual([0, 255, 7]);
    expect(readFileSync(path.join(to, "Assets", "empty"))).toHaveLength(0);
    expect(readFileSync(path.join(to, "README.txt"), "utf8")).toBe("hi");
    expect(existsSync(`${archive}.partial`)).toBe(false);
  });

  /** A project folder, and an adapter whose Unity and game are played by this test. */
  function fakeUnity(gameExitCode: number) {
    const root = tempDir();
    for (const dir of ["Assets/Zoawu/Audio", "Packages", "ProjectSettings", "Library"]) {
      mkdirSync(path.join(root, dir), { recursive: true });
    }
    writeFileSync(path.join(root, "Packages", "manifest.json"), '{"dependencies":{"com.unity.timeline":"1.8.9"}}');
    writeFileSync(path.join(root, "ProjectSettings", "ProjectVersion.txt"), "m_EditorVersion: 6000.4.8f1\n");
    writeFileSync(path.join(root, "Assets", "Zoawu", "Audio", "tick.wav"), synthesizeSounds("none").get("tick")!);
    writeFileSync(path.join(root, "Library", "cache"), "not source");
    const editor = path.join(root, "Unity.exe");
    writeFileSync(editor, "");
    let builtIn = "";
    const adapter = new RealUnityEngineAdapter({
      installations: [{ version: "6000.4.8f1", editorDir: root, editorExe: editor, playbackEngines: [] }],
      runner: async (exe, args) => {
        const done = (exitCode: number) => ({ exitCode, stdout: "", stderr: "", timedOut: false });
        if (/tar\.exe$|^unzip$/.test(exe)) {
          const into = args.at(-1)!;
          unzip(args[1]!, into);
          return done(0);
        }
        if (exe === editor) {
          builtIn = args[args.indexOf("-projectPath") + 1]!;
          expect(existsSync(path.join(builtIn, "Library"))).toBe(false);
          expect(readFileSync(path.join(builtIn, "Assets", "csc.rsp"), "utf8")).toContain(builtIn);
          mkdirSync(path.join(builtIn, "Builds", "Win64", "Game_DoNotShip"), { recursive: true });
          writeFileSync(path.join(builtIn, "Builds", "Win64", "Game_DoNotShip", "symbols"), "x");
          writeFileSync(path.join(builtIn, "Builds", "Win64", "Game.exe"), "game");
          return done(0);
        }
        const shots = args[args.indexOf("-zoawu-playthrough") + 1]!;
        for (const name of ["intro.png", "intro-door.png", "play.png", "ending.png"]) {
          writeFileSync(path.join(shots, name), Buffer.alloc(300_000));
        }
        writeFileSync(path.join(shots, "playthrough.wav"), synthesizeSounds("none").get("tick")!);
        return done(gameExitCode);
      },
    });
    return { root, adapter, builtIn: () => builtIn };
  }
  const details = { title: "Cold Orbit", notices: "Assets\nnone" };

  it("rebuilds the source away from the project and ships that build", async () => {
    const { root, adapter, builtIn } = fakeUnity(0);
    const files = await adapter.exportRelease(new SafePathBroker(root), details);
    expect(files).toEqual(["Release/Cold-Orbit-Source.zip", "Release/Cold-Orbit-Win64.zip"]);
    expect(builtIn().startsWith(root)).toBe(false);
    expect(existsSync(builtIn())).toBe(false);

    const out = tempDir();
    for (const file of files) unzip(path.join(root, file), out);
    expect(readdirSync(path.join(out, "Cold-Orbit")).sort()).toEqual([
      "Assets",
      "Game.exe",
      "NOTICES.txt",
      "Packages",
      "ProjectSettings",
      "README.txt",
    ]);
    // The path of the build folder stays out of the shared source.
    expect(existsSync(path.join(out, "Cold-Orbit", "Assets", "csc.rsp"))).toBe(false);
    expect(readFileSync(path.join(out, "Cold-Orbit", "NOTICES.txt"), "utf8")).toContain("Unity Companion License");
  });

  it("leaves no archive behind when the rebuilt game cannot be finished", async () => {
    const { root, adapter, builtIn } = fakeUnity(1);
    await expect(adapter.exportRelease(new SafePathBroker(root), details)).rejects.toThrow("does not stand on its own");
    expect(readdirSync(path.join(root, "Release"))).toEqual([]);
    expect(existsSync(builtIn())).toBe(false);
  });
});
