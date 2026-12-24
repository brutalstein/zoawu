import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ambienceFile, draftPlan, PolicyBroker, SafePathBroker, synthesizeSounds, wordFile } from "@zoawu/core";
import { type CameraRecord, fileNameOf, filesUnder, proveCamera, proveSubtitles, RealUnityEngineAdapter, wavPeak, writeZip } from "@zoawu/engine-adapters";
import { loadForgeKits } from "@zoawu/providers";
import { scanPage, studioReleaseBlockers } from "../../packages/core/src/orchestration/release-rights.js";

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
  } else execFileSync("unzip", ["-qo", archive, "-d", into]);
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
  it("names uncleared World surfaces, growth assets and Play voices", () => {
    const root = new SafePathBroker(tempDir());
    const write = (file: string, value: string) => {
      const dest = root.resolveRelative(file);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, value);
    };
    const at = [0, 0, 0];
    write("world/island.json", JSON.stringify({
      name: "Island", sky: { sun_height: 30, sun_bearing: 0, clouds: 0, fog: 0, rain: 0, wet: 0, wind: 0, wind_bearing: 0, exposure: 0, warmth: 6500 },
      pieces: [
        { id: "ground", what: "land", at, size: [100, 100], layers: { sand: "cleared-sand", soil: "uncleared-soil", rock: "uncleared-rock" } },
        { id: "house", what: "house", at, drawing: {}, of: { wall: { surface: "uncleared-wall" } } },
        { id: "trees", what: "grow", at, on: "ground", size: [100, 100], every: 40, kinds: [{ asset: "/Game/Tree", skins: { 0: "/Game/Bark" } }] },
      ],
    }));
    write("Scans/cleared-sand/source.json", JSON.stringify({ source: scanPage("cleared-sand"), license: "cc0" }));
    const voice = "Content/Zoawu/Play/mission";
    for (const name of ["unknown.wav", "restricted.wav", "cleared.wav", "changed.wav"]) write(`${voice}/${name}`, name);
    write(`${voice}/restricted.wav.json`, JSON.stringify({ license: "non_commercial" }));
    write(`${voice}/cleared.wav.json`, JSON.stringify({ license: "commercial", sha256: createHash("sha256").update("cleared.wav").digest("hex") }));
    write(`${voice}/changed.wav.json`, JSON.stringify({ license: "commercial", sha256: "old" }));
    const blockers = studioReleaseBlockers(root, new PolicyBroker());
    expect(blockers).toHaveLength(8);
    for (const name of ["uncleared-soil", "uncleared-rock", "uncleared-wall", "/Game/Tree", "/Game/Bark", "unknown.wav", "restricted.wav", "changed.wav"]) {
      expect(blockers).toContainEqual(expect.stringContaining(name));
    }
  });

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
    mkdirSync(path.join(root, "Assets", "Zoawu", "Cinematics"), { recursive: true });
    writeFileSync(
      path.join(root, "Assets", "Zoawu", "Cinematics", "intro-camera.json"),
      JSON.stringify({ length_s: 5.6, shots: [{ name: "intro-1-room", subject: "room" }, { name: "intro-2-door", subject: "door" }, { name: "intro-3-player", subject: "player" }] }),
    );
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
        for (const name of ["intro-1-room.png", "intro-2-door.png", "play.png", "ending.png"]) {
          writeFileSync(path.join(shots, name), Buffer.alloc(300_000));
        }
        writeFileSync(path.join(shots, "playthrough.wav"), synthesizeSounds("none").get("tick")!);
        return done(gameExitCode);
      },
    });
    return { root, adapter, builtIn: () => builtIn };
  }
  const details = { title: "Cold Orbit", notices: "Assets\nnone" };

  it("measures the subtitles the packaged game showed against the word file", () => {
    const cue = { line: "l1", speaker: "Control", at_s: 1, length_s: 2, text: "Two\nrows." };
    const words = wordFile("en", true, [], [
      { id: "intro", cues: [cue] },
      { id: "goal_g1", cues: [{ ...cue, text: "Done." }] },
    ]);
    const seen = { scene: "intro", line: "l1", speaker: "Control", text: cue.text, due_s: 1, shown_s: 1.016, left_s: 3, fits: true };
    const prove = (change: Partial<typeof seen>, cut = ["goal_g1"]) =>
      proveSubtitles(words, { language: "en", size: "large", shown: [{ ...seen, ...change }], cut });
    expect(prove({})).toMatchObject({ shown: 1, planned: 2, worst_delay_ms: 16, problems: [] });
    expect(prove({ shown_s: 1.2 }).problems[0]).toMatch(/200 ms off/);
    expect(prove({ left_s: 1.3 }).problems[0]).toMatch(/too soon/);
    expect(prove({ speaker: "" }).problems[0]).toMatch(/speaker/);
    expect(prove({ fits: false }).problems[0]).toMatch(/fit/);
    expect(prove({ text: "Else" }).problems[0]).toMatch(/never on screen/);
    expect(prove({}, []).problems[0]).toMatch(/"Done." was never/);
    expect(prove({}, ["intro", "goal_g1"]).problems[0]).toMatch(/intro was cut/);
  });

  it("finds the cut, the jerk, the black picture and the changed world a player would notice", () => {
    /** 60 frames a second: a scene of 2 s that blends into play, then the same twice more. */
    const record = (): CameraRecord => {
      const take = (name: string, shares: (t: number) => number) =>
        Array.from({ length: 240 }, (_, i) => {
          const t = i / 60;
          const half = (t * 10 * Math.PI) / 360; // 10 degrees a second
          return {
            ...{ take: name, phase: "", dt: 1 / 60, share: shares(t), light: 0.2, change: 0.01 },
            at: { x: t, y: 1.7, z: 0 },
            turn: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
          };
        });
      const things = [{ name: "story", values: [1, 0, 90] }, { name: "/Crate", values: [1, 2, 0, 3] }, { name: "/Crate", values: [1, 5, 0, 3] }];
      return {
        frames: [
          ...take("Watched", (t) => (t < 2 ? 1 : t < 2.8 ? 0.5 : 0)),
          ...take("Reloaded", () => 0),
          ...take("Skipped", (t) => (t < 1 ? 1 : t > 3 ? 1 : 0)),
        ],
        // Unity loads things of one name in any order.
        worlds: ["Watched", "Reloaded", "Skipped"].map((name, i) => ({ take: name, things: structuredClone(i ? [...things].reverse() : things) })),
      };
    };
    const prove = (change: (r: CameraRecord) => void = () => undefined, length_s = 2.8) => {
      const r = record();
      change(r);
      return proveCamera(r, { length_s });
    };
    expect(prove()).toMatchObject({ handovers: 3, worst_step_cm: 0, same_world: ["Watched", "Reloaded", "Skipped"], things: 3, problems: [] });
    expect(prove().unbroken_s).toBeCloseTo(2.8, 1);
    expect(prove((r) => (r.frames[100]!.at.x += 0.06)).problems.join(" ")).toMatch(/jumped by 12.0 cm \(Watched, 1\.7. s\).*only/s);
    expect(prove((r) => (r.frames[130]!.turn = { x: 0, y: 1, z: 0, w: 0 })).problems[0]).toMatch(/jerked/);
    expect(prove((r) => (r.frames[121]!.light = 0)).problems).toEqual([expect.stringMatching(/black/)]);
    expect(prove((r) => r.frames.slice(50, 54).forEach((f) => (f.change = 0))).problems).toEqual([expect.stringMatching(/stood still/)]);
    expect(prove(undefined, 60).problems[0]).toMatch(/60.0 s long, but only 2.8/);
    expect(prove((r) => (r.worlds[2]!.things[1]!.values[1] = 2.5)).problems).toEqual(["Watched and Skipped left different worlds: /Crate."]);
    expect(prove((r) => (r.worlds[1]!.things[2]!.values[2] = 89.95)).problems).toEqual([]);
    expect(prove((r) => r.worlds.pop()).problems[0]).toMatch(/did not compare/);
  });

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

  it("blocks Unity release for unknown or excluded packages in manifest.json or packages-lock.json", async () => {
    // Unknown top-level package in manifest.json
    const a = fakeUnity(0);
    writeFileSync(
      path.join(a.root, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.timeline": "1.8.9", "com.example.mystery": "1.0.0" } }),
    );
    await expect(a.adapter.exportRelease(new SafePathBroker(a.root), details)).rejects.toThrow(/com\.example\.mystery.*unknown license/i);
    expect(existsSync(path.join(a.root, "Release"))).toBe(false);

    // Transitive unknown package only in packages-lock.json
    const b = fakeUnity(0);
    writeFileSync(
      path.join(b.root, "Packages", "packages-lock.json"),
      JSON.stringify({
        dependencies: {
          "com.unity.timeline": { version: "1.8.9" },
          "com.example.transitive": { version: "2.0.0" },
        },
      }),
    );
    await expect(b.adapter.exportRelease(new SafePathBroker(b.root), details)).rejects.toThrow(/com\.example\.transitive.*unknown license/i);
    expect(existsSync(path.join(b.root, "Release"))).toBe(false);

    // Excluded package source even under a known package ID or in packages-lock.json
    const c = fakeUnity(0);
    writeFileSync(
      path.join(c.root, "Packages", "packages-lock.json"),
      JSON.stringify({
        dependencies: {
          "com.coplaydev.unity-mcp": { version: "https://github.com/IvanMurzak/Unity-MCP.git" },
        },
      }),
    );
    await expect(c.adapter.exportRelease(new SafePathBroker(c.root), details)).rejects.toThrow(/excluded/i);
    expect(existsSync(path.join(c.root, "Release"))).toBe(false);

    // Table-listed packages and built-in com.unity.modules.* pass even with packages-lock.json
    const d = fakeUnity(0);
    writeFileSync(
      path.join(d.root, "Packages", "packages-lock.json"),
      JSON.stringify({
        dependencies: {
          "com.unity.timeline": { version: "1.8.9" },
          "com.unity.cloud.gltfast": { version: "6.22.0" },
          "com.unity.modules.audio": { version: "1.0.0" },
        },
      }),
    );
    expect(await d.adapter.exportRelease(new SafePathBroker(d.root), details)).toEqual([
      "Release/Cold-Orbit-Source.zip",
      "Release/Cold-Orbit-Win64.zip",
    ]);
  });
});
