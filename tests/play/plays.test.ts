import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync, utimesSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runProgram } from "../../services/local-daemon/src/library/maker.js";
import type { MusicCue, WorldRecipe } from "@zoawu/contracts";
import { SafePathBroker, SecurityPathError, ZoawuEngine, type ThingSound } from "@zoawu/core";
import { bringPacks, bringPlay, memoryFull, packsOf, playBook, settle, RealUnrealEngineAdapter } from "@zoawu/engine-adapters";
import { recordLines } from "../../services/local-daemon/src/film/recordings.js";
import { Plays, type Asker, type PaperReader, type Writer } from "../../services/local-daemon/src/play/play.js";
import { readTrial, type Player } from "../../services/local-daemon/src/play/trial.js";
import { playRoute } from "../../services/local-daemon/src/routes/play.js";
import { Trash } from "../../services/local-daemon/src/runtime/trash.js";
import { speakLines, spokenLines, type Speaker } from "../../services/local-daemon/src/play/voices.js";
import { composeMusic, type Composer } from "../../services/local-daemon/src/play/music.js";
import { hidePaths, recordTakes } from "../../services/local-daemon/src/play/takes.js";
import { makeSounds, type Foley } from "../../services/local-daemon/src/play/things.js";
import { musicProgram, program } from "../../services/local-daemon/src/runtime/tools.js";
import type { World } from "../../services/local-daemon/src/world/world.js";
import { atoll } from "../support/atoll.js";

vi.mock("node:child_process", async (original) => {
  const processes = await original<typeof import("node:child_process")>();
  return { ...processes, spawn: vi.fn(processes.spawn) };
});
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, statfsSync: vi.fn(fs.statfsSync), lstatSync: vi.fn(fs.lstatSync) };
});
vi.mock("../../services/local-daemon/src/film/recordings.js", async (original) => ({
  ...await original<typeof import("../../services/local-daemon/src/film/recordings.js")>(), python: () => process.execPath,
}));
vi.mock("../../services/local-daemon/src/runtime/room.js", async (original) => ({
  ...await original<typeof import("../../services/local-daemon/src/runtime/room.js")>(), unreal: () => ({ rootDir: home }),
}));

let home: string;
let root: string;
let store: string;
let broker: SafePathBroker;
let foley: Foley = makeSounds;
const diskWith = (gib: bigint) => ({ type: 0n, bsize: 4096n, blocks: 100n * 2n ** 18n, bfree: gib * 2n ** 18n, bavail: gib * 2n ** 18n, files: 0n, ffree: 0n });
beforeEach(() => {
  vi.mocked(statfsSync).mockReturnValue(diskWith(21n));
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-play-"));
  [root, store] = [path.join(home, "game"), path.join(home, "warehouse")];
  mkdirSync(root);
  mkdirSync(store);
  writeFileSync(path.join(root, "Game.uproject"), JSON.stringify({ EngineAssociation: "5.9", Plugins: [{ Name: "Water", Enabled: false }] }));
  broker = new SafePathBroker(root);
});
afterEach(() => {
  vi.mocked(spawn).mockReset();
  vi.mocked(statfsSync).mockReset();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

it.each(["voice", "music", "effects", "film"] as const)("waits for the %s worker to close when stopped", async (kind) => {
  if (kind === "film" || kind === "effects") {
    mkdirSync(path.join(home, "Engine", "Binaries", "ThirdParty", "Python3", "Win64"), { recursive: true });
    writeFileSync(path.join(home, "Engine", "Binaries", "ThirdParty", "Python3", "Win64", "python.exe"), "");
  }
  const worker = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValueOnce(worker as unknown as ChildProcess);
  const end = new AbortController(), input = { list: "list.json", signal: end.signal, done: () => undefined };
  const work = kind === "effects" ? makeSounds({ ...input, program: { name: "Test", cli: "v", model: "m", license: "MIT" } }) : kind === "voice" ? speakLines({ ...input, voice: { name: "Test", cli: "v", model: "m", license: "MIT" }, ear: null }) :
    kind === "music" ? composeMusic({ ...input, program: { name: "Test", python: "python", root: ".", model: "m", license: "MIT" } }) :
      recordLines({ recipe: "list.json", voice: { name: "Test", cli: "v", model: "m", license: "MIT" }, signal: end.signal });
  const finished = vi.fn();
  void work.then(finished, finished);
  end.abort();
  try {
    expect(vi.mocked(spawn).mock.calls[0]?.[1]).toEqual(["-B", expect.stringContaining("audio_worker.py"), expect.stringContaining(kind === "film" ? "say.py" : kind === "voice" ? "lines.py" : kind === "effects" ? "effects.py" : "compose.py"), "list.json"]);
    expect(vi.mocked(spawn).mock.calls[0]?.[2]).toMatchObject({ stdio: ["pipe", "pipe", "pipe"] });
    expect(worker.stdin.writableEnded).toBe(true);
    await Promise.resolve();
    expect(finished).not.toHaveBeenCalled();
  } finally {
    worker.emit("exit", 1);
    worker.emit("close", 1);
    await expect(work).rejects.toThrow();
  }
});

it("rejects immediately when an audio worker fails to spawn without emitting close, and hides local paths", async () => {
  const worker = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValueOnce(worker as unknown as ChildProcess);
  const work = speakLines({ list: path.join(root, "lines.json"), voice: { name: "Test", cli: "v", model: "m", license: "MIT" }, ear: null, signal: new AbortController().signal, done: () => undefined });
  worker.emit("error", new Error("spawn C:\\Users\\alice\\Python\\python.exe ENOENT"));
  await expect(work).rejects.toThrow("spawn python.exe ENOENT");
});

it("says a full graphics card in plain words, whatever the program calls it", async () => {
  const worker = Object.assign(new EventEmitter(), { pid: 1, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValueOnce(worker as unknown as ChildProcess);
  const work = composeMusic({ list: "list.json", program: { name: "Test", python: "python", root: ".", model: "m", license: "MIT" }, signal: new AbortController().signal, done: () => undefined });
  worker.stderr.emit("data", Buffer.from("torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB.\nSee the documentation\n"));
  worker.emit("close", 1);
  await expect(work).rejects.toThrow(/^The memory of the graphics card or the computer is full/);
  await expect(runProgram(process.execPath, ["-e", "console.error('load failed: out of device memory'); process.exit(1)"], new AbortController().signal)).rejects.toThrow(/^The memory of the graphics card/);
  for (const said of ["ggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory", "model requires more system memory (12 GiB) than is available", "std::bad_alloc", "failed to allocate buffer"]) expect(memoryFull(said)).toBeTruthy();
  for (const said of ["memory: 8 GiB free", "The music program stopped."]) expect(memoryFull(said)).toBeUndefined();
});

const pack = (name: string) => {
  mkdirSync(path.join(store, "Content", name, "Meshes"), { recursive: true });
  writeFileSync(path.join(store, "Content", name, "Meshes", "Chair.uasset"), name);
};

describe("what a game is given to play missions", () => {
  it("links the packs that its data names, and tells which are nowhere", () => {
    expect(packsOf({ a: "/Game/Resort/Meshes/Chair", b: ["/Game/Zoawu/Own/Thing", "/Engine/Basic"] }, "/Game/Boats/Boat.Boat")).toEqual(["Boats", "Resort"]);
    pack("Resort");
    expect(bringPacks(broker, store, ["Boats", "Resort"])).toEqual(["Boats"]);
    const [from, to] = [path.join(store, "Content/Resort/Meshes/Chair.uasset"), path.join(root, "Content/Resort/Meshes/Chair.uasset")];
    expect(statSync(to).ino).toBe(statSync(from).ino);
    expect(bringPacks(broker, store, ["Resort"])).toEqual([]);
  });

  it("sets ini lines once, replaces a key and keeps what stands there", () => {
    mkdirSync(path.join(root, "Config"));
    writeFileSync(path.join(root, "Config/A.ini"), "[One]\r\nKey=1\r\nOther=2\r\n\r\n[Two]\r\nKey=9\r\n");
    const wanted = { One: ["Key=3", "+List=a"], Three: ["New=1"] };
    settle(broker, "Config/A.ini", wanted);
    const once = readFileSync(path.join(root, "Config/A.ini"), "utf8");
    expect(once).toBe("[One]\n+List=a\nKey=3\nOther=2\n\n[Two]\nKey=9\n\n[Three]\nNew=1\n");
    settle(broker, "Config/A.ini", wanted);
    expect(readFileSync(path.join(root, "Config/A.ini"), "utf8")).toBe(once);
  });

  it("puts the plugin and its settings in, as often as wanted", () => {
    bringPlay(broker, "atoll");
    const read = () => ["Game.uproject", "Config/DefaultEngine.ini", "Config/DefaultGame.ini"].map((f) => readFileSync(path.join(root, f), "utf8"));
    const once = read(), old = path.join(root, "Plugins/ZoawuPlay/Source/ZoawuPlay/ZwOld.cpp");
    writeFileSync(old, "");
    bringPlay(broker, "atoll");
    expect(existsSync(old)).toBe(false);
    expect(read()).toEqual(once);
    expect(JSON.parse(once[0]!).Plugins).toEqual(["Water", "ZoawuPlay", "GeometryScripting"].map((Name) => ({ Name, Enabled: true })));
    expect(once[1]).toContain("GameDefaultMap=/Game/Zoawu/Worlds/atoll.atoll");
    expect(once[1]).toMatch(/\[SystemSettings\][^[]*r\.DynamicRes\.MaxScreenPercentage=67/);
    expect(existsSync(path.join(root, "Plugins/ZoawuPlay/ZoawuPlay.uplugin"))).toBe(true);
  });
});

describe("a trial", () => {
  const line = (text: string) => `[2026.12.23-06.27.38:450][345]LogTemp: Display: ZoawuPlay ${text}`;
  it("is won only when it was ended without a fault", () => {
    expect(readTrial([line("begin people=2"), line("end won=1 seconds=80")].join("\r\n"), 80.4)).toEqual({ won: true, told: ["begin people=2", "end won=1 seconds=80"], seconds: 80 });
    expect(readTrial(line("end won=0"), 1).won).toBe(false);
    expect(readTrial(`${line("end won=1")}\nFatal error: [File:x]`, 1).won).toBe(false);
    expect(readTrial(`${line("begin people=2")}\nLogRHI: Error: Out of video memory trying to allocate a rendering resource`, 1)).toMatchObject({ won: false, told: ["begin people=2", expect.stringMatching(/^The memory of the graphics card/)] });
    expect(readTrial("", 1)).toEqual({ won: false, told: [], seconds: 1 });
  });
  it("tells how long the pictures took", () => {
    const { pace } = readTrial([line("test 80.1 pace: fps=78.2 usual=12.4 most=15.9 slow=22.0 worst=61.0 game=5.1 draw=6.0 gpu=11.8 frames=9000"), line("end won=1")].join("\n"), 1);
    expect(pace).toEqual({ fps: 78.2, usual: 12.4, most: 15.9, slow: 22, worst: 61, frames: 9000 });
    // A plugin of before does not know all of it: nothing is made up.
    expect(readTrial(line("test 80.1 pace: fps=78.2 usual=12.4 slow=22.0 worst=61.0 frames=9000"), 1)).not.toHaveProperty("pace");
  });
  it("is not won by somebody who skates over the ground or holds a weapon askew", () => {
    const moves = (hero: string) => readTrial([line("end won=1"), line("test 54.4 others move: slide=0.91 ground=0.00 grip=0.00 aim=0.00 jerks=0.34 frames=17763"), line(`test 54.4 hero moves: ${hero}`)].join("\n"), 1);
    expect(moves("slide=55.63 ground=0.00 grip=0.00 aim=0.12 jerks=1.75 frames=573").won).toBe(true);
    const bad = moves("slide=260.93 ground=0.17 grip=0.00 aim=9.00 jerks=3.25 frames=615");
    expect(bad.won).toBe(false);
    expect(bad.told.at(-1)).toBe("hero moves badly: slide is over 120, aim is over 5");
    const laws = (lost: string) => readTrial([line("end won=1"), line(`test 54.4 laws: floats=0.0 lost=${lost} inside=0.3 shares=2.0 leaps=0.0 falls=0.0`)].join("\n"), 60);
    expect(laws("0.0").won).toBe(true);
    expect(laws("41.5")).toMatchObject({ won: false, told: expect.arrayContaining(["The laws of the world are broken: lost is over 5"]) as string[] });
  });
  it("is not won where a body that fell is pulled apart", () => {
    const lies = (stretch: string) => readTrial([line("end won=1"), line(`iso-lindqvist lies: above=14 stretch=${stretch} speed=7`)].join("\n"), 1);
    expect(lies("0.87").won).toBe(true);
    expect(lies("1.40")).toMatchObject({ won: false, told: expect.arrayContaining(["iso-lindqvist lies badly: the limbs are 1.40 times as long"]) as string[] });
  });
});

describe("a mission on its way from a plan to a game", () => {
  let engine: ZoawuEngine;
  let projectId: string;
  let recipes: Map<string, WorldRecipe>;
  let asked: Array<string | undefined>;
  let status: Record<string, unknown>;
  const worldStatus = vi.fn(() => status);
  let errors: string[];
  let speaks: boolean;
  /** Says everything in the list but what somebody shouts for help. */
  const speak: Speaker = async ({ list, done }) => {
    for (const { file, says } of (JSON.parse(readFileSync(list, "utf8")) as { lines: Array<{ file: string; says: string }> }).lines) {
      if (file.endsWith("-help.wav")) continue;
      writeFileSync(path.join(path.dirname(list), file), "RIFF");
      writeFileSync(path.join(path.dirname(list), `${file}.json`), JSON.stringify({ says }));
      done();
    }
  };
  const plays = (player?: Player | null, write: Writer = async () => atoll(), compose: Composer = async () => undefined, compiler?: RealUnrealEngineAdapter, asker?: Asker, reader?: PaperReader) => {
    const world = {
      list: () => ({ places: [...recipes.keys()].map((id) => ({ id })) }),
      create: (_: string, id: string, recipe: WorldRecipe) => recipes.set(id, recipe),
      save: (_: string, id: string, __: string, recipe: WorldRecipe) => recipes.set(id, recipe),
      read: (_: string, id: string) => ({ recipe: recipes.get(id), revision: "r" }),
      open: () => undefined,
      close: () => undefined,
      gone: async () => undefined,
      reserve: async (_: string, open?: () => void) => open?.(),
      release: () => undefined,
      status: () => worldStatus(),
    } as unknown as World;
    const adapter = { bringPlayer: () => undefined, buildCppEditor: async () => ({ errors }), packageWindowsBuild: async () => ({ passed: !errors.length, outputTail: `Cooking\n${errors.join("\n")}` }) } as unknown as RealUnrealEngineAdapter;
    const winner: Player = async ({ way }) => (asked.push(way), { won: true, told: ["end won=1"], seconds: 1 });
    return new Plays(engine, world, store, write, { program: () => (speaks ? { voice: { name: "Test", cli: "v", model: "m", license: "MIT" }, ear: null } : null), speak }, { program: () => musicProgram(home), compose, effects: () => program(home, "effects"), make: foley }, player === null ? undefined : player ?? winner, () => compiler ?? adapter, undefined, asker, reader);
  };
  const stock = () => {
    packsOf(playBook("goods"), playBook("looks")).forEach(pack);
    for (const [, asset] of JSON.stringify(playBook("moves")).matchAll(/"\/Game\/([^".]+)/g)) {
      mkdirSync(path.dirname(path.join(store, "Content", asset!)), { recursive: true });
      writeFileSync(path.join(store, "Content", `${asset}.uasset`), "");
    }
  };

  beforeEach(() => {
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    projectId = engine.adoptProject({ name: "Play test", root_path: root, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
    [recipes, asked, errors, speaks] = [new Map(), [], [], false];
    status = { status: "ready", problem: null, failed: {}, ways: true, owed: [], built: [7, 7] };
  });
  afterEach(() => { worldStatus.mockReset(); engine.close(); });

  it("goes every step, and is played plainly and by each of its stories", async () => {
    stock();
    const all = plays();
    const mission = all.lay(projectId, "atoll", atoll());
    const state = await all.make(projectId, "atoll");
    expect(state.problem).toBeNull();
    expect(state.went.map((w) => w.step)).toEqual(["place", "voices", "music", "packs", "plugin", "world", "test"]);
    expect(state.went.find((w) => w.step === "music")?.said).toMatch(/no music program/);
    expect(asked).toEqual([undefined, ...mission.stories.map((s) => s.id)]);
    expect(JSON.parse(readFileSync(path.join(root, "Content/Zoawu/Play/atoll.json"), "utf8")).People).toHaveLength(mission.people.length);
    expect(JSON.parse(readFileSync(path.join(root, "Content/Zoawu/Play/atoll.json"), "utf8")).Moves.Ways).toHaveProperty("unarmed");
    expect(all.list(projectId)).toMatchObject([{ id: "atoll", title: "Still Water", now: null, problem: null }]);
  });

  it("keeps the plan before a new one, and goes back to it and forth again", async () => {
    stock();
    const all = plays(undefined, async () => ({ ...atoll(), title: "Another Tide" }));
    all.lay(projectId, "atoll", atoll());
    expect(all.hasEarlier(projectId, "atoll")).toBe(false);
    expect(() => all.back(projectId, "atoll")).toThrow(/no plan before/);
    await all.make(projectId, "atoll", "plan", { ask: "Another tide", mind: { tool: "claude" } });
    for (const title of ["Still Water", "Another Tide"]) {
      all.back(projectId, "atoll");
      expect(all.read(projectId, "atoll").plan.title).toBe(title);
    }
    expect(all.list(projectId)).toHaveLength(1);
  });

  it("gives everybody the recordings that are there, and the words alone where one is missing", async () => {
    stock();
    speaks = true;
    const all = plays();
    const mission = all.lay(projectId, "atoll", atoll());
    const said = (await all.make(projectId, "atoll", "voices")).went[0]!.said;
    expect(said).toMatch(new RegExp(`^${mission.people.length} voices, \\d+ of \\d+ lines$`));
    const people = JSON.parse(readFileSync(path.join(root, "Content/Zoawu/Play/atoll.json"), "utf8")).People as Array<{ Id: string; Barks: Array<{ Of: string; Says: string; Voice: string }> }>;
    const barks = people.flatMap((p) => p.Barks.map((b) => ({ ...b, id: p.Id })));
    expect(barks.length).toBeGreaterThan(0);
    for (const b of barks) expect([b.Says.length > 0, b.Voice]).toEqual([true, b.Of === "help" ? "" : `atoll/${b.id}-${b.Of}.wav`]);
  });

  it("records a sha256 with Play voices for commercial release rights and regenerates cached takes lacking it", () => {
    const dir = path.join(root, "Content/Zoawu/Play/atoll");
    mkdirSync(dir, { recursive: true });
    const voice = { seed: 7, instruction: "calm", pitch: [120, 180] };
    const line = { file: "idris-greeting.wav", voice: "idris", says: "Good evening.", how: "calm" };
    const list = path.join(dir, "lines.json");
    writeFileSync(list, JSON.stringify({ voices: { idris: voice }, lines: [line] }));
    const wav = path.join(dir, line.file);
    writeFileSync(wav, "RIFF-stale");
    writeFileSync(`${wav}.json`, JSON.stringify({ says: line.says, how: line.how, voice, license: "mit", used: true, heard: 1 }));

    const script = [
      "import array, contextlib, math, sys",
      "sys.path.insert(0, sys.argv[1])",
      "import lines",
      "calls = []",
      "class FakeSpeaker(lines.Speaker):",
      "    def __init__(self, voices): self.voices, self.port = voices, 0",
      "    def ready(self): pass",
      "    def end(self): pass",
      "    def say(self, text, seed, **how):",
      "        calls.append(text)",
      "        return array.array('h', [int(4000 * math.sin(2 * math.pi * 150 * i / 24000)) for i in range(24000)])",
      "lines.Speaker = FakeSpeaker",
      "lines.urllib.request.urlopen = lambda *a, **k: contextlib.nullcontext()",
      "lines.main(sys.argv[2])",
      "print('CALLS:' + str(len(calls)))",
    ].join("\n");
    const env = { ...process.env, ZOAWU_VOICE_LICENSE: "mit" };
    delete env.ZOAWU_EAR_CLI;
    const run = () => {
      for (const exe of ["python", "python3"]) {
        const out = spawnSync(exe, ["-B", "-c", script, path.resolve("workers/voice"), list], { encoding: "utf8", env, timeout: 15_000 });
        if ((out.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") return out;
      }
      return undefined;
    };

    const first = run();
    expect(first?.status, first?.stderr).toBe(0);
    expect(first?.stdout).toContain("CALLS:2");
    const slip = JSON.parse(readFileSync(`${wav}.json`, "utf8")) as { license: string; sha256?: string; used: boolean };
    expect(slip.used).toBe(true);
    expect(slip.license).toBe("mit");
    expect(slip.sha256).toBe(createHash("sha256").update(readFileSync(wav)).digest("hex"));
    const voiceBlockers = engine.exportAuditReport(projectId).rights_blockers.filter((reason) => reason.startsWith("Voice recording"));
    expect(voiceBlockers).toEqual([]);

    const second = run();
    expect(second?.status, second?.stderr).toBe(0);
    expect(second?.stdout).toContain("CALLS:0");
  });

  it("stages made and kept cues even when one fails, and checks their release rights", async () => {
    stock();
    const folder = path.join(home, "tools/music");
    mkdirSync(path.join(folder, "ace/acestep"), { recursive: true });
    writeFileSync(path.join(folder, "ace/acestep/inference.py"), "");
    writeFileSync(path.join(folder, "python.exe"), "");
    writeFileSync(path.join(folder, "music.json"), JSON.stringify({ name: "ACE-Step", python: "python.exe", root: "ace", model: "acestep-v15-turbo", license: "MIT" }));
    const made: string[] = [];
    const all = plays(undefined, undefined, async ({ list, program, done }) => {
      expect(program).toMatchObject({ license: "mit", python: path.join(folder, "python.exe") });
      for (const cue of JSON.parse(readFileSync(list, "utf8")) as MusicCue[]) {
        if (cue.id === "tense") continue;
        const file = path.join(path.dirname(list), `${cue.id}.wav`);
        if (!existsSync(file)) {
          made.push(cue.id);
          writeFileSync(file, "RIFF");
          const sha256 = createHash("sha256").update("RIFF").digest("hex");
          writeFileSync(`${file}.json`, JSON.stringify({ ...cue, model: program.model, license: program.license, sha256 }));
        }
        done();
      }
      throw new Error("tense: audio is silent");
    });
    all.lay(projectId, "atoll", atoll());
    const make = () => all.make(projectId, "atoll", "music");
    expect(await make()).toMatchObject({ problem: null, went: expect.arrayContaining([{ step: "music", seconds: expect.any(Number), said: "4 of 5 cues (0 kept) · tense: audio is silent" }]) });
    expect((await make()).went[0]?.said).toContain("4 of 5 cues (4 kept)");
    expect(made).toEqual(["calm", "hunted", "won", "lost"]);
    const staged = () => JSON.parse(readFileSync(path.join(root, "Content/Zoawu/Play/atoll.json"), "utf8")).Music;
    expect(staged()).toEqual(Object.fromEntries(made.map((id) => [id, `atoll/music/${id}.wav`])));
    const blockers = () => engine.exportAuditReport(projectId).rights_blockers.filter((reason) => reason.startsWith("Music recording"));
    expect(blockers()).toEqual([]);
    const take = path.join(root, "Content/Zoawu/Play/atoll/music/calm.wav");
    const slip = JSON.parse(readFileSync(`${take}.json`, "utf8"));
    writeFileSync(`${take}.json`, JSON.stringify({ ...slip, license: "unknown" }));
    expect(blockers()).toEqual([expect.stringContaining("calm.wav has no verified commercial-use rights")]);
    writeFileSync(`${take}.json`, JSON.stringify(slip));
    writeFileSync(take, "changed");
    expect(blockers()).toHaveLength(1);
    expect((await make()).problem).toBeNull();
    expect(staged()).not.toHaveProperty("calm");
  });

  it("gives things sounds of their own without a music program, and checks their release rights", async () => {
    stock();
    const folder = path.join(home, "tools/effects");
    mkdirSync(folder, { recursive: true });
    for (const file of ["server.exe", "moss.gguf"]) writeFileSync(path.join(folder, file), "");
    writeFileSync(path.join(folder, "effects.json"), JSON.stringify({ name: "MOSS", cli: "server.exe", model: "moss.gguf", license: "apache_2_0" }));
    let made = 0;
    foley = async ({ list, program, done }) => {
      for (const order of JSON.parse(readFileSync(list, "utf8")) as ThingSound[]) {
        const file = path.join(path.dirname(list), `${order.id}.wav`);
        if (!existsSync(file)) {
          made++;
          writeFileSync(file, "RIFF");
          writeFileSync(`${file}.json`, JSON.stringify({ ...order, model: path.basename(program.model), license: program.license, sha256: createHash("sha256").update("RIFF").digest("hex") }));
        }
        done();
      }
    };
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    expect((await all.make(projectId, "atoll", "music")).problem).toBeNull();
    expect(made).toBeGreaterThan(1);
    const things = () => (JSON.parse(readFileSync(path.join(root, "Content/Zoawu/Play/atoll.json"), "utf8")) as { Things: Array<{ Id: string; Kind: string; UseSound: string; WorkSound: string }> }).Things;
    const traps = things().filter((t) => t.Kind === "trap");
    expect(traps.length).toBeGreaterThan(0);
    for (const t of traps) expect([t.UseSound, t.WorkSound]).toEqual([`atoll/sounds/${t.Id}-use.wav`, `atoll/sounds/${t.Id}-works.wav`]);
    expect((await all.make(projectId, "atoll", "music")).went[0]?.said).toBe(`${made} of ${made} sounds (${made} kept)`);
    const blockers = () => engine.exportAuditReport(projectId).rights_blockers.filter((reason) => reason.startsWith("Sound "));
    expect(blockers()).toEqual([]);
    writeFileSync(path.join(root, `Content/Zoawu/Play/${traps[0]!.UseSound}`), "changed");
    expect(blockers()).toHaveLength(1);
    // Without the program, what it made is still heard.
    rmSync(folder, { recursive: true });
    await all.make(projectId, "atoll", "music");
    expect(things().find((t) => t.Id === traps[0]!.Id)).toMatchObject({ UseSound: "", WorkSound: `atoll/sounds/${traps[0]!.Id}-works.wav` });
  });

  it("asks what is open, begins with the answers, and does afterwards what was wished for meanwhile", async () => {
    stock();
    const wished: string[] = [], mind = { tool: "claude" };
    const all: Plays = plays(undefined, async (_, { ask }) => {
      if (wished.push(ask) === 1) all.later(projectId, "atoll", { ask: "Make it night", mind });
      return atoll();
    });
    const asked = await all.ask(projectId, "atoll", { ask: "An island", mind });
    expect(asked).toMatchObject({ now: null, went: [], problem: null, wish: { ask: "An island" } });
    expect(asked.asks!.length).toBeGreaterThan(1);
    expect(all.state(projectId, "atoll").asks).toEqual(asked.asks);
    const state = await all.make(projectId, "atoll", "plan", all.answered(projectId, "atoll", [{ ask: "When?", answer: "At dusk" }]));
    expect(wished).toEqual(["An island\n\nSettled with the person:\n- When? At dusk", "Make it night"]);
    expect(state.problem).toBeNull();
    expect(() => all.answered(projectId, "atoll", [])).toThrow(/Nothing is asked/);
    const { talk } = all.state(projectId, "atoll");
    expect(talk!.filter((t) => t.who === "tool").map((t) => t.who === "tool" && [t.step, t.ok])).toEqual(expect.arrayContaining([["ask", true], ["plan", true], ["test", true]]));
  });
  it("begins with a wish, and changes the plan that is there with the next one", async () => {
    stock();
    const heard: Array<string | undefined> = [];
    const all = plays(undefined, async (_, { ask }, plan) => (heard.push(plan?.title), { ...atoll(), title: ask }));
    expect((await all.make(projectId, "atoll", "plan")).problem).toMatch(/Say first/);
    const state = await all.make(projectId, "atoll", "plan", { ask: "Low Tide", mind: { tool: "claude" } });
    expect(state).toMatchObject({ problem: null, wish: { ask: "Low Tide" } });
    expect(state.went.map((w) => w.step)).toEqual(["plan", "place", "voices", "music", "packs", "plugin", "world", "test"]);
    await all.make(projectId, "atoll", "plan");
    expect(heard).toEqual([undefined, "Low Tide"]);
  });

  it("stops at what is missing or broken and says so; goes on from the step that is asked for", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    expect((await all.make(projectId, "atoll")).problem).toMatch(/^Not on this computer yet: /);
    stock();
    errors = ["ZwGame.cpp(1): error"];
    expect((await all.make(projectId, "atoll", "packs")).problem).toBe("ZwGame.cpp(1): error");
    errors = [];
    status = { ...status, failed: { rock: "no such scan" } };
    const state = await all.make(projectId, "atoll", "plugin");
    expect(state.problem).toBe("rock did not come: no such scan");
    expect(state.went.map((w) => w.step)).toEqual(["place", "voices", "music", "packs", "plugin"]);
  });

  it("keeps what a person changed in the place: in it while the plan is the same, and next to it when a new plan takes its room", async () => {
    stock();
    const all = plays(undefined, async () => ({ ...atoll(), land: { ...atoll().land, hour: 9 } }));
    all.lay(projectId, "atoll", atoll());
    const mine = { ...recipes.get("atoll")!, name: "Mine" };
    recipes.set("atoll", mine);
    expect((await all.make(projectId, "atoll", "place")).went[0]!.said).toMatch(/What you changed in it stays$/);
    expect(recipes.get("atoll")).toBe(mine);
    const { went } = await all.make(projectId, "atoll", "plan", { ask: "In the morning", mind: { tool: "claude" } });
    expect(went.find((w) => w.step === "plan")!.said).toMatch(/kept in World as atoll-kept$/);
    expect(recipes.get("atoll-kept")).toMatchObject({ name: "Mine (kept)", pieces: mine.pieces });
    expect([...recipes.keys()]).toEqual(["atoll", "atoll-kept"]);
    expect(went.find((w) => w.step === "place")!.said).not.toMatch(/kept|stays/);
  });

  it("still knows after the daemon ended what was asked for meanwhile, and does it when somebody goes on", async () => {
    stock();
    let begun = () => {};
    const started = new Promise<void>((done) => (begun = done));
    const all = plays(({ signal }) => new Promise((_, reject) => (begun(), signal!.addEventListener("abort", () => reject(signal!.reason)))));
    all.lay(projectId, "atoll", atoll());
    const work = all.make(projectId, "atoll", "test");
    await started;
    for (const ask of ["More fog", "A dog"]) all.later(projectId, "atoll", { ask, mind: { tool: "claude" } });
    await all.stopAll();
    expect((await work).problem).toBe("Stopped.");
    const wishes: string[] = [];
    const next = plays(undefined, async (_, { ask }) => (wishes.push(ask), atoll()));
    expect(next.state(projectId, "atoll")).toMatchObject({ now: null, problem: "Stopped." });
    expect(wishes).toEqual([]); // nothing begins by itself
    expect(await next.make(projectId, "atoll", "test")).toMatchObject({ now: null, problem: null });
    expect(wishes).toEqual(["More fog\nA dog"]);
    // Whoever says stop wants none of it.
    next.later(projectId, "atoll", { ask: "Rain", mind: { tool: "claude" } });
    next.stop(projectId, "atoll");
    expect(next.state(projectId, "atoll").problem).toBeNull();
  });

  it("marks a packed game as a private test while something in it has no commercial rights", async () => {
    const release: unknown[] = [];
    const packer = { packageWindowsBuild: async (input: { release?: boolean }) => (release.push(input.release), { passed: true, outputTail: "" }) } as unknown as RealUnrealEngineAdapter;
    const all = plays(undefined, undefined, undefined, packer);
    all.lay(projectId, "atoll", atoll());
    mkdirSync(path.join(root, "Content/Zoawu/Worlds"), { recursive: true });
    writeFileSync(path.join(root, "Content/Zoawu/Worlds/atoll.umap"), "");
    const note = path.join(root, "Builds/atoll/Windows/PRIVATE TEST ONLY.txt");
    const rights = vi.spyOn(engine, "exportAuditReport").mockReturnValue({ rights_blockers: ["Voice: non_commercial"] } as never);
    expect((await all.make(projectId, "atoll", "pack")).went.at(-1)!.said).toMatch(/Private test only, 1 thing has no commercial rights: Voice/);
    expect(readFileSync(note, "utf8")).toContain("- Voice: non_commercial");
    rights.mockReturnValue({ rights_blockers: [] } as never);
    expect((await all.make(projectId, "atoll", "pack")).went.at(-1)!.said).toBe("Builds/atoll/Windows, played to the end: how fast it ran was not measured");
    expect(existsSync(note)).toBe(false);
    // The version for players is made only of what may be handed on.
    expect(release).toEqual([false, true]);
  });

  it("does not build a place again that did not change, unless asked for just that", async () => {
    stock();
    const all = plays(), map = path.join(root, "Content/Zoawu/Worlds/atoll.umap");
    const world = async (from?: "world") => (await all.make(projectId, "atoll", from)).went.find((w) => w.step === "world")!.said;
    all.lay(projectId, "atoll", atoll());
    expect(await world()).toBe("7 pieces");
    mkdirSync(path.dirname(map), { recursive: true });
    writeFileSync(map, "");
    expect(await world()).toBe("as it was");
    expect(await world("world")).toBe("7 pieces");
    all.lay(projectId, "atoll", { ...atoll(), land: { ...atoll().land, hour: 9 } });
    expect(await world()).toBe("7 pieces");
  });

  it("waits for missing meshes to come back before failing the world step", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    worldStatus.mockReturnValueOnce({ ...status, ways: false, owed: ["bench"], missing: ["bench"] });
    const built = await all.make(projectId, "atoll", "world");
    expect(built.problem).toBeNull();
    expect(built.went.find((w) => w.step === "world")?.said).toBe("7 pieces");
  });

  it("fails the world step and names missing pieces after retrying", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    status = { ...status, ways: false, owed: ["bench", "gate"], missing: ["bench", "gate"], missing_retries: 3 };
    worldStatus.mockReturnValueOnce({ ...status, missing_retries: 2 });
    const built = await all.make(projectId, "atoll", "world");
    expect(built.problem).toMatch(/missing.*bench.*gate/i);
    expect(worldStatus.mock.calls.length).toBeGreaterThan(1);
    expect(built.built).toBeUndefined();
  });

  it("fails the world step when missing-mesh retries are exhausted even if the editor stays working", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    status = { ...status, status: "working", ways: false, owed: ["bench"], missing: ["bench"], missing_retries: 3 };
    const built = await all.make(projectId, "atoll", "world");
    expect(built.problem).toMatch(/missing.*bench/i);
    expect(built.built).toBeUndefined();
  });

  it("will rebuild after an interrupted rebuild leaves a map behind", async () => {
    stock();
    const all = plays(), map = path.join(root, "Content/Zoawu/Worlds/atoll.umap");
    all.lay(projectId, "atoll", atoll());
    const built = await all.make(projectId, "atoll", "world");
    expect(built.built).toBeTruthy();
    mkdirSync(path.dirname(map), { recursive: true });
    writeFileSync(map, "partial map");
    status = { ...status, problem: "Editor crashed during rebuild" };
    expect((await all.make(projectId, "atoll", "world")).problem).toBe("Editor crashed during rebuild");
    status = { ...status, problem: null };
    const rebuild = async () => (await plays().make(projectId, "atoll", "place")).went.find((w) => w.step === "world")?.said;
    expect(await rebuild()).toBe("7 pieces");

    writeFileSync(path.join(root, "Saved/Play/atoll.json"), JSON.stringify({ ...built, now: "world" }));
    expect(await rebuild()).toBe("7 pieces");
  });

  it("passes stop through to the plugin compiler's command runner", async () => {
    let commandSignal: AbortSignal | undefined;
    let begun!: () => void, finish!: () => void;
    const started = new Promise<void>((resolve) => (begun = resolve));
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const compiler = new RealUnrealEngineAdapter({
      installations: [{ version: "5.9", rootDir: home, editorExe: "editor", editorCmdExe: "editor-cmd", buildScript: "build", runUatScript: "package" }],
      runner: async (_exe, _args, { signal }) => {
        commandSignal = signal;
        begun();
        await finished;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    const all = plays(undefined, undefined, undefined, compiler);
    all.lay(projectId, "atoll", atoll());
    const work = all.make(projectId, "atoll", "plugin");
    await Promise.race([started, work.then((state) => { throw new Error(state.problem ?? "The compiler did not start."); })]);
    all.stop(projectId, "atoll");
    finish();
    expect((await work).problem).toBe("Stopped.");
    expect(commandSignal?.aborted).toBe(true);
  });

  it("lets a mission be retried after its unreadable state is repaired", async () => {
    const all = plays(), file = path.join(root, "Saved/Play/atoll.json");
    all.lay(projectId, "atoll", atoll());
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "{");
    await expect(all.make(projectId, "atoll", "test")).rejects.toThrow(SyntaxError);
    writeFileSync(file, JSON.stringify({ now: null, went: [], problem: null }));
    expect((await all.make(projectId, "atoll", "test")).problem).toBeNull();
  });

  it("rejects a replacement plan while the same mission is being played", async () => {
    let begun!: () => void, finish!: () => void;
    const started = new Promise<void>((resolve) => (begun = resolve));
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const all = plays(async () => {
      begun();
      await finished;
      return { won: true, told: [], seconds: 1 };
    });
    all.lay(projectId, "atoll", atoll());
    const work = all.make(projectId, "atoll", "test");
    await started;
    try {
      expect(() => all.lay(projectId, "atoll", { ...atoll(), title: "Replacement" })).toThrow(/being made/);
      expect(all.read(projectId, "atoll").plan.title).toBe("Still Water");
    } finally {
      finish();
      await work;
    }
  });

  it("shows the other missions when the file of one cannot be read, and lets that one be removed", () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    all.lay(projectId, "broken", atoll());
    writeFileSync(path.join(root, "play/broken.json"), JSON.stringify({ plan: {}, mission: {} }));
    expect(all.list(projectId).map((m) => [m.id, m.title, m.problem])).toEqual([["atoll", atoll().title, null], ["broken", "broken", expect.stringContaining("cannot be read")]]);
    all.remove(projectId, "broken", new Trash());
    expect(all.list(projectId).map((m) => m.id)).toEqual(["atoll"]);
  });

  it("shows the other missions when the state of one cannot be read, and lets that one be removed", () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    all.lay(projectId, "broken", atoll());
    mkdirSync(path.join(root, "Saved/Play"), { recursive: true });
    for (const id of ["broken", "lost"]) writeFileSync(path.join(root, `Saved/Play/${id}.json`), "{");
    expect(all.list(projectId).map((m) => [m.id, m.problem])).toEqual([["atoll", null], ["broken", expect.stringContaining("cannot be read")], ["lost", expect.stringContaining("cannot be read")]]);
    for (const id of ["broken", "lost"]) all.remove(projectId, id, new Trash());
    expect(all.list(projectId).map((m) => m.id)).toEqual(["atoll"]);
  });

  it("packs a game only when asked, and calls it packed when the packed one was won", async () => {
    const tried: Array<string | undefined> = [];
    const all = plays(async ({ exe }) => (tried.push(exe), { won: true, told: [], seconds: 1 }));
    all.lay(projectId, "atoll", atoll());
    expect((await all.make(projectId, "atoll", "test")).went.map((w) => w.step)).toEqual(["test"]);
    expect(tried.every((exe) => exe === undefined)).toBe(true);
    expect((await all.make(projectId, "atoll", "pack")).problem).toMatch(/not built/);
    mkdirSync(path.join(root, "Content/Zoawu/Worlds"), { recursive: true });
    writeFileSync(path.join(root, "Content/Zoawu/Worlds/atoll.umap"), "");
    errors = ["LogCook: Error: no such thing"];
    expect((await all.make(projectId, "atoll", "pack")).problem).toBe("LogCook: Error: no such thing");
    errors = [];
    const state = await all.make(projectId, "atoll", "pack");
    expect([state.problem, state.went.map((w) => w.step)]).toEqual([null, ["test", "pack"]]);
    expect(state.went.at(-1)?.said).toBe("Builds/atoll/Windows, played to the end: how fast it ran was not measured");
    vi.spyOn(engine, "exportAuditReport").mockReturnValueOnce({ rights_blockers: ["Voice recording a.wav has no verified commercial-use rights"] } as ReturnType<typeof engine.exportAuditReport>);
    expect((await all.make(projectId, "atoll", "pack")).went.at(-1)?.said).toContain("Private test only, 1 thing has no commercial rights: Voice recording a.wav");
    expect(tried.at(-1)).toMatch(/Builds.atoll.Windows.Game.Binaries.Win64.Game\.exe$/);
  });

  it("holds a packed game to a steady 60 pictures a second, and says so when it is slower", async () => {
    let most = 15.9;
    const all = plays(async () => ({ won: true, told: [], seconds: 240, pace: { fps: 78.2, usual: 12.4, most, slow: 22, worst: 61, frames: 9000 } }));
    all.lay(projectId, "atoll", atoll());
    mkdirSync(path.join(root, "Content/Zoawu/Worlds"), { recursive: true });
    writeFileSync(path.join(root, "Content/Zoawu/Worlds/atoll.umap"), "");
    const kept = () => (JSON.parse(readFileSync(path.join(root, "Builds/atoll/pace.json"), "utf8")) as { kept: boolean }).kept;
    expect((await all.make(projectId, "atoll", "pack")).went.at(-1)!.said).toMatch(/end: 78 pictures a second in Full HD, 95 of 100 within 15.9 ms$/);
    expect(kept()).toBe(true);
    most = 19.3;
    expect((await all.make(projectId, "atoll", "pack")).went.at(-1)!.said).toMatch(/slower than the 16.7 ms of a steady 60$/);
    expect(kept()).toBe(false);
  });

  it("cannot win a new packed trial with the previous trial's log or status", async () => {
    const all = plays(null);
    all.lay(projectId, "atoll", atoll());
    const state = path.join(root, "Saved/Play/atoll.json"), log = path.join(root, "Saved/Logs/play-atoll-packed.log"), map = path.join(root, "Content/Zoawu/Worlds/atoll.umap");
    for (const file of [state, log, map]) mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(state, JSON.stringify({ now: null, went: [{ step: "pack", seconds: 1, said: "played to the end" }], problem: null }));
    writeFileSync(log, "LogTemp: Display: ZoawuPlay end won=1\n");
    writeFileSync(map, "");
    const finish = (code: number, currentLog?: string) => vi.mocked(spawn).mockImplementationOnce((_, args) => {
      const game = new EventEmitter(), trialLog = (args as string[]).find((arg) => arg.startsWith("-abslog="))!.slice(8);
      if (currentLog) writeFileSync(trialLog, currentLog);
      else writeFileSync(log, "LogTemp: Display: ZoawuPlay end won=1\n");
      queueMicrotask(() => game.emit("exit", code, null));
      return game as ChildProcess;
    });
    finish(0);
    const result = await all.make(projectId, "atoll", "pack");
    expect(result).toMatchObject({ problem: expect.stringMatching(/could not be ended/) });
    expect(result.went).toEqual([]);
    const won = "LogTemp: Display: ZoawuPlay end won=1\n";
    finish(1, won);
    expect(await all.make(projectId, "atoll", "pack")).toMatchObject({ problem: expect.stringMatching(/exited with code 1/), went: [] });
    finish(0, won);
    expect((await all.make(projectId, "atoll", "pack")).problem).toBeNull();
    expect(readFileSync(log, "utf8")).toBe(won);
  });

  it("reclaims the previous build when that makes room to cook", async () => {
    const all = plays(), map = path.join(root, "Content/Zoawu/Worlds/atoll.umap");
    all.lay(projectId, "atoll", atoll());
    mkdirSync(path.dirname(map), { recursive: true });
    writeFileSync(map, "");
    const previous = path.join(root, "Builds/atoll/Windows/previous.pak");
    mkdirSync(path.dirname(previous), { recursive: true });
    writeFileSync(previous, "old build");
    const stat = vi.mocked(lstatSync).getMockImplementation()!;
    vi.mocked(lstatSync).mockImplementation(((file, options) => {
      const info = stat(file, options);
      // The temporary folder may have a short name (RUNNER~1), which the project folder has not.
      return path.basename(String(file)) === "previous.pak" && typeof info?.size === "bigint" ? Object.assign(info, { size: 2n ** 31n, blocks: 2n ** 22n }) : info;
    }) as typeof lstatSync);
    try {
      vi.mocked(statfsSync).mockReturnValueOnce(diskWith(20n)).mockReturnValueOnce(diskWith(22n));
      expect(await all.make(projectId, "atoll", "pack")).toMatchObject({ problem: null });
      expect(existsSync(previous)).toBe(false);
    } finally {
      vi.mocked(lstatSync).mockImplementation(stat);
    }
  });

  it("reports low disk space before running the cook", async () => {
    const runner = vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }));
    const adapter = new RealUnrealEngineAdapter({
      installations: [{ version: "5.9", rootDir: home, editorExe: "editor", editorCmdExe: "editor-cmd", buildScript: "build", runUatScript: "package" }], runner,
    });
    const all = plays(undefined, undefined, undefined, adapter), map = path.join(root, "Content/Zoawu/Worlds/atoll.umap");
    all.lay(projectId, "atoll", atoll());
    mkdirSync(path.dirname(map), { recursive: true });
    writeFileSync(map, "");
    const previous = path.join(root, "Builds/atoll/previous-build.txt");
    mkdirSync(path.dirname(previous), { recursive: true });
    writeFileSync(previous, "previous build");
    vi.mocked(statfsSync).mockReturnValueOnce(diskWith(20n));
    expect(await all.make(projectId, "atoll", "pack")).toMatchObject({ problem: expect.stringMatching(/disk space.*21 GiB/i) });
    expect(runner).not.toHaveBeenCalled();
    expect(readFileSync(previous, "utf8")).toBe("previous build");
  });

  it("gives the computer to one mission at a time, and lets go of one that is stopped while it waits", async () => {
    let [now, most] = [0, 0];
    let begun!: () => void, end!: () => void;
    const [playing, over] = [new Promise<void>((resolve) => (begun = resolve)), new Promise<void>((resolve) => (end = resolve))];
    const all = plays(async () => {
      most = Math.max(most, ++now);
      begun();
      await over;
      now--;
      return { won: true, told: [], seconds: 1 };
    });
    for (const id of ["one", "two", "three"]) all.lay(projectId, id, atoll());
    const [one, two, three] = ["one", "two", "three"].map((id) => all.make(projectId, id, "test"));
    await playing;
    expect(all.state(projectId, "two").doing).toMatch(/^Waits until the computer is done/);
    all.stop(projectId, "two");
    expect((await two!).problem).toBe("Stopped.");
    end();
    expect([(await one!).problem, (await three!).problem, most]).toEqual([null, null, 1]);
  });

  it("goes on with the ways that were not won yet, as long as nothing has changed", async () => {
    let tried: string[] = [], stopAt = 2;
    const all: Plays = plays(async ({ way = "plain", signal }) => {
      if (tried.push(way) === stopAt) all.stop(projectId, "atoll");
      signal?.throwIfAborted();
      return { won: true, told: ["end won=1 seconds=80"], seconds: 1 };
    });
    const ways = ["plain", ...all.lay(projectId, "atoll", atoll()).stories.map((s) => s.id)];
    const rules = path.join(root, "Plugins/ZoawuPlay/Source/Rules.cpp"), record = path.join(root, "Saved/Play/atoll.record.json");
    const test = async (at = 0) => ((tried = []), (stopAt = at), (await all.make(projectId, "atoll", "test")).went.at(-1)?.said);
    await test(2);
    expect(JSON.parse(readFileSync(record, "utf8"))).toMatchObject({ done: false, trials: { plain: { tries: 1, end: "end won=1 seconds=80" } } });
    expect(await test()).toBe(`${ways.length} ways played to the end, 1 of them before this run`);
    expect(tried).toEqual(ways.slice(1));
    // Whoever asks again when all is won wants all of it again.
    await test();
    expect(tried).toEqual(ways);
    // With other rules of play the old wins say nothing.
    await test(2);
    mkdirSync(path.dirname(rules), { recursive: true });
    writeFileSync(rules, "// changed");
    await test();
    expect(tried).toEqual(ways);
    // A record that cannot be read costs work, not the mission.
    await test(2);
    writeFileSync(record, "{");
    await test();
    expect(tried).toEqual(ways);
  });

  it("tells which models and packs a mission was made with", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    const put = (file: string, text: string) => (mkdirSync(path.dirname(path.join(root, file)), { recursive: true }), writeFileSync(path.join(root, file), text));
    const [plugin] = (playBook("people") as { packs: string[] }).packs, home = "Content/Zoawu/Play/atoll";
    put(`${home}.json`, JSON.stringify({ Chair: "/Game/Resort/Chair.Chair" }));
    put("Content/Resort/Chair.uasset", "chair");
    put(`Plugins/${plugin}/${plugin}.uplugin`, `\uFEFF${JSON.stringify({ Version: 3, VersionName: "1.4" })}`);
    for (const [file, slip] of [["ada-1", { license: "MIT", model: "calm.gguf" }], ["ada-2", { license: "MIT", model: "calm.gguf" }], ["ada-3", { license: "MIT" }], ["music/calm", { license: "Apache-2.0", model: "acestep" }]] as const) {
      put(`${home}/${file}.wav`, "RIFF");
      put(`${home}/${file}.wav.json`, JSON.stringify(slip));
    }
    put(`${home}/ada-4.wav.json`, JSON.stringify({ license: "MIT", model: "never heard", used: false }));
    interface Made { mind: string; recordings: unknown[]; packs: Array<{ name: string; version: string }> }
    const test = async () => {
      await all.make(projectId, "atoll", "test");
      return (JSON.parse(readFileSync(path.join(root, "Saved/Play/atoll.record.json"), "utf8")) as { made_with: Made }).made_with;
    };
    const versionOf = (made: Made, name: string) => made.packs.find((p) => p.name === name)?.version;
    const made = await test();
    expect(made.mind).toBe("by hand");
    expect(made.recordings).toEqual([
      { of: "voices", model: "calm.gguf", license: "MIT", files: 2 },
      { of: "voices", model: "unknown", license: "MIT", files: 1 },
      { of: "music", model: "acestep", license: "Apache-2.0", files: 1 },
    ]);
    expect([versionOf(made, "Resort"), versionOf(made, plugin!)]).toEqual([expect.stringMatching(/^sha256:[a-f0-9]{64}$/), "1.4"]);
    put("Content/Resort/Chair.uasset", "another chair");
    expect(versionOf(await test(), "Resort")).not.toBe(versionOf(made, "Resort"));
  });

  it("writes every step into the record that the departments use, with what was played as evidence", async () => {
    stock();
    let wins = true;
    const all = plays(async () => ({ won: wins, told: ["stuck at the pier"], seconds: 1 }));
    all.lay(projectId, "atoll", atoll());
    await all.make(projectId, "atoll");
    const tasks = () => Object.fromEntries(engine.listTasks(projectId).map((t) => [t.capability, t]));
    expect(Object.values(tasks()).map((t) => [t.capability, t.state])).toEqual(["place", "voices", "music", "packs", "plugin", "world", "test"].map((s) => [`play.${s}`, "SUCCEEDED"]));
    const played = tasks()["play.test"]!, proof = () => engine.exportAuditReport(projectId).evidence.filter((e) => e.task_id === played.task_id);
    expect(played.depends_on).toEqual([tasks()["play.world"]!.task_id]);
    expect(proof()).toMatchObject([{ passed: true, engine_or_provider_version: "unreal 5.9", cost_micros: 0, summary: expect.stringMatching(/ways played to the end$/) }]);
    expect(proof()[0]!.input_hashes.length).toBeGreaterThan(0);
    wins = false;
    await all.make(projectId, "atoll", "test");
    expect(tasks()["play.test"]).toMatchObject({ task_id: played.task_id, state: "FAILED", attempt: 2, error_message: expect.stringContaining("stuck at the pier") });
    expect(proof().map((e) => e.passed)).toEqual([true, false]);
    // What comes after a step that was done again rests on something that is no longer there.
    errors = ["ZwMind.cpp: error"];
    await all.make(projectId, "atoll", "plugin");
    expect([tasks()["play.plugin"]!.state, tasks()["play.world"]!.stale]).toEqual(["FAILED", true]);
  });

  it("does not call a mission done that the self-player lost", async () => {
    const all = plays(async ({ way }) => ({ won: !way, told: ["stuck at the pier"], seconds: 1 }));
    const [story] = all.lay(projectId, "atoll", atoll()).stories;
    expect((await all.make(projectId, "atoll", "test")).problem).toContain(`${story!.id}: stuck at the pier`);
    // Bad luck happens to everybody once, and it is said.
    const tried = new Set<string>();
    rmSync(path.join(root, "Saved/Play/atoll.record.json"));
    const unlucky = plays(async ({ way = "" }) => ({ won: tried.size === tried.add(way).size, told: [], seconds: 1 }));
    expect((await unlucky.make(projectId, "atoll", "test")).went.at(-1)!.said).toMatch(/^(\d+) ways played to the end, \1 of them at the second try$/);
  });

  it("shows what the self-player saw, and nothing else that lies on this computer", async () => {
    const all = plays();
    all.lay(projectId, "atoll", atoll());
    const shot = (way: string, name: string, made: number) => {
      const file = path.join(root, `Saved/Play/atoll-${way}`, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, name);
      utimesSync(file, made, made);
    };
    shot("last-order", "001_play.png", 20);
    shot("plain", "002_end.png", 10);
    shot("plain", "notes.txt", 30);
    shot("somewhere", "001_play.png", 40);
    expect(all.pictures(projectId, "atoll")).toEqual(["plain/002_end.png", "last-order/001_play.png"]);
    expect(all.picture(projectId, "atoll", "plain/002_end.png").bytes.toString()).toBe("002_end.png");
    for (const name of ["plain/notes.txt", "../x/001_play.png", "plain/../../game.uproject"]) expect(() => all.picture(projectId, "atoll", name)).toThrow();
    await expect(all.start(projectId, "atoll")).rejects.toThrow(/not built/);
  });

  it("can be stopped, is made by one at a time, and does not seem busy after the daemon went", async () => {
    let begun = () => {};
    const started = new Promise<void>((done) => (begun = done));
    const all = plays(({ signal }) => new Promise((_, reject) => (begun(), signal!.addEventListener("abort", () => reject(signal!.reason)))));
    all.lay(projectId, "atoll", atoll());
    const work = all.make(projectId, "atoll", "test");
    await started;
    await expect(all.make(projectId, "atoll")).rejects.toMatchObject({ code: "PLAY_BUSY" });
    expect(plays().state(projectId, "atoll")).toMatchObject({ now: null, problem: "It was stopped before it was done." });
    all.stop(projectId, "atoll");
    expect(await work).toMatchObject({ now: null, problem: "Stopped." });
    expect(() => all.read(projectId, "nowhere")).toThrow(/no mission/);
    // Whoever closes the Studio, or takes the game out of it, leaves nothing running behind.
    const again = all.make(projectId, "atoll", "test");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await all.stopAll("another-game");
    expect(all.busy(projectId, "atoll")).toBe(true);
    expect(() => all.remove(projectId, "atoll", new Trash())).toThrow(/Stop it first/);
    await all.stopAll(projectId);
    expect([all.busy(projectId, "atoll"), (await again).problem]).toEqual([false, "Stopped."]);
    expect(() => all.read(projectId, "../x")).toThrow();
  });

  it("lists missions being asked about, recovers them after a restart, and blocks duplicate answers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const mind = { tool: "claude" };
    const all = plays(undefined, undefined, undefined, undefined, async () => {
      await gate;
      return [{ ask: "When?", options: ["Day", "Night"] }];
    });
    all.hear(projectId, "harbour", "A harbour at night");
    const asking = all.ask(projectId, "harbour", { ask: "A harbour at night", mind });
    expect(all.list(projectId)).toMatchObject([{ id: "harbour", title: "A harbour at night", people: 0, now: "ask" }]);
    // A fresh Plays sees the daemon restart while asking, with wish and talk preserved.
    expect(plays().list(projectId)).toMatchObject([{ id: "harbour", now: null, problem: "It was stopped before it was done." }]);
    expect(plays().state(projectId, "harbour")).toMatchObject({ now: null, wish: { ask: "A harbour at night" }, problem: "It was stopped before it was done." });
    release();
    await asking;
    expect(all.list(projectId)).toMatchObject([{ id: "harbour", now: null, asks: [{ ask: "When?", options: ["Day", "Night"] }] }]);
    // Answers clear asks on disk immediately so a second submit fails even before make() runs, and survive a restart.
    const wish = all.answered(projectId, "harbour", [{ ask: "When?", answer: "Night" }]);
    expect(wish.ask).toContain("- When? Night");
    expect(() => all.answered(projectId, "harbour", [{ ask: "When?", answer: "Day" }])).toThrow(/Nothing is asked/);
    expect(plays().state(projectId, "harbour")).toMatchObject({ wish });
    expect(plays().state(projectId, "harbour").asks).toBeUndefined();
    const trash = new Trash();
    all.remove(projectId, "harbour", trash);
    expect(all.list(projectId)).toEqual([]);
    await trash.settled();
  });

  it("empties queued wishes during ask, holds busy across chained runs, and scopes stopAll queues to one project", async () => {
    stock();
    const mind = { tool: "claude" };
    // 1. Queued wish while asking folds into state.wish and empties the queue when questions come back.
    let finishAsk!: () => void;
    const askGate = new Promise<void>((resolve) => (finishAsk = resolve));
    const withQuestions = plays(undefined, undefined, undefined, undefined, async () => {
      await askGate;
      return [{ ask: "Guards?", options: ["Light", "Heavy"] }];
    });
    const pendingAsk = withQuestions.ask(projectId, "dock", { ask: "Old dock", mind });
    withQuestions.later(projectId, "dock", { ask: "In the rain", mind });
    finishAsk();
    const askedState = await pendingAsk;
    expect(askedState.wish?.ask).toBe("Old dock\nIn the rain");
    // Answering runs plan once — the queued wish was already folded in and emptied.
    const runs: string[] = [];
    const afterRestart = plays(undefined, async (_, { ask }) => (runs.push(ask), atoll()));
    await afterRestart.make(projectId, "dock", "plan", afterRestart.answered(projectId, "dock", [{ ask: "Guards?", answer: "Heavy" }]));
    expect(runs).toEqual(["Old dock\nIn the rain\n\nSettled with the person:\n- Guards? Heavy"]);

    // 2. When ask returns no questions, stopAll waits through the chained make without a busy gap.
    let planStarted!: () => void, planDone!: () => void;
    const inPlan = new Promise<void>((resolve) => (planStarted = resolve));
    const holdPlan = new Promise<void>((resolve) => (planDone = resolve));
    const direct = plays(
      undefined,
      async (_, __, ___, signal) => {
        planStarted();
        await holdPlan;
        signal.throwIfAborted();
        return atoll();
      },
      undefined,
      undefined,
      async () => [],
    );
    const work = direct.ask(projectId, "pier", { ask: "Everything is settled", mind });
    await inPlan;
    expect(direct.busy(projectId, "pier")).toBe(true);
    const stopping = direct.stopAll(projectId);
    planDone();
    await stopping;
    expect((await work).problem).toBe("Stopped.");
    expect(direct.busy(projectId, "pier")).toBe(false);

    // 3. stopAll for another project does not wipe this project's queued follow-up.
    let firstStarted!: () => void, releaseFirst!: () => void;
    const started = new Promise<void>((resolve) => (firstStarted = resolve));
    const hold = new Promise<void>((resolve) => (releaseFirst = resolve));
    const seenWishes: string[] = [];
    const queued = plays(undefined, async (_, { ask }) => {
      seenWishes.push(ask);
      if (seenWishes.length === 1) { firstStarted(); await hold; }
      return atoll();
    });
    const making = queued.make(projectId, "hotel", "plan", { ask: "First wish", mind });
    await started;
    queued.later(projectId, "hotel", { ask: "Second wish", mind });
    await queued.stopAll("other-project");
    releaseFirst();
    await making;
    expect(seenWishes).toEqual(["First wish", "Second wish"]);
  });

  it("ignores late tell updates after a run ends and lets playRoute retry plan without a mission file", async () => {
    stock();
    let lateTell!: (said: string) => void;
    const all = plays(undefined, async (_, __, ___, ____, tell) => {
      lateTell = tell;
      return atoll();
    });
    await all.make(projectId, "villa", "plan", { ask: "A villa", mind: { tool: "claude" } });
    lateTell("Should not stick");
    expect(all.state(projectId, "villa").doing).toBeUndefined();
    expect(all.state(projectId, "villa").talk?.findLast((s) => s.who === "tool")?.lines).not.toContain("Should not stick");

    // playRoute: POST /make { from: "plan" } works on a mission whose plan failed before play/<id>.json existed,
    // and POST /ask without words goes on with the wish that stands, and does not duplicate the user's message.
    const jobs: Promise<unknown>[] = [];
    const failOnce = vi.fn<Asker>().mockImplementationOnce(async (_, __, signal) => {
      await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      return [];
    }).mockResolvedValueOnce([{ ask: "When?", options: ["Day", "Night"] }]);
    const routed = plays(undefined, undefined, undefined, undefined, failOnce);
    const route = playRoute(routed, (_p, work) => { jobs.push(work.catch(() => undefined)); });
    const call = async (method: string, pathname: string, body?: unknown) => {
      const stream = new PassThrough();
      stream.end(body === undefined ? "" : JSON.stringify(body));
      let status = 0, text = "";
      const res = { writeHead(code: number) { status = code; return this; }, end(chunk = "") { text = String(chunk); return this; } } as unknown as ServerResponse;
      await route(Object.assign(stream, { method, headers: {} }) as unknown as IncomingMessage, res, new URL(`http://127.0.0.1${pathname}`));
      return { status, body: text ? JSON.parse(text) : undefined };
    };
    await call("POST", `/v1/projects/${projectId}/play/cliff/ask`, { ask: "A cliff house", tool: "claude" });
    await call("POST", `/v1/projects/${projectId}/play/cliff/stop`);
    await Promise.all(jobs.splice(0));
    await call("POST", `/v1/projects/${projectId}/play/cliff/ask`, {});
    await Promise.all(jobs.splice(0));
    expect(routed.state(projectId, "cliff").talk?.filter((s) => s.who === "you")).toHaveLength(1);
    const makeRes = await call("POST", `/v1/projects/${projectId}/play/cliff/make`, { from: "plan" });
    await Promise.all(jobs.splice(0));
    expect(makeRes.status).toBe(202);
    expect(routed.read(projectId, "cliff").plan.title).toBe("Still Water");
  });

  it("reads the files of a wish once, and plans from what they say", async () => {
    stock();
    const wishes: string[] = [];
    const read = vi.fn<PaperReader>().mockRejectedValueOnce(new Error("no use left")).mockResolvedValue("The villa is red.");
    const all = plays(undefined, async (_, wish) => (wishes.push(wish.ask), atoll()), undefined, undefined, async (_, wish) => (wishes.push(wish.ask), []), read);
    const name = all.bring(projectId, "villa", "Görev Tanımı.pdf", Buffer.from("Red villa."));
    expect(name).toBe("gorev-tanimi.txt");
    const wish = { ask: "A villa", mind: { tool: "claude" }, papers: [name] };

    // What was not read is not passed over: nothing is asked and nothing is planned without it.
    await all.ask(projectId, "villa", wish).catch(() => undefined);
    expect(all.state(projectId, "villa")).toMatchObject({ problem: "no use left", wish: { papers: [name] } });
    expect(wishes).toEqual([]);

    await all.ask(projectId, "villa", all.state(projectId, "villa").wish!);
    const { talk, wish: now } = all.state(projectId, "villa");
    expect(now?.papers).toBeUndefined();
    expect(talk?.filter((s) => s.who === "tool" && s.step === "papers")).toHaveLength(2);
    expect(wishes.length).toBeGreaterThan(0);
    for (const ask of wishes) expect(ask).toContain("The villa is red.");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("preserves existing packed build and skips opening Unreal when stopped during close or reserve", async () => {
    let releaseGone!: () => void, goneStarted!: () => void;
    const goneGate = new Promise<void>((resolve) => (releaseGone = resolve));
    const goneHit = new Promise<void>((resolve) => (goneStarted = resolve));
    let releaseReserve!: () => void, reserveStarted!: () => void;
    const reserveGate = new Promise<void>((resolve) => (releaseReserve = resolve));
    const reserveHit = new Promise<void>((resolve) => (reserveStarted = resolve));
    const opened = vi.fn();
    const customWorld = {
      list: () => ({ places: [...recipes.keys()].map((id) => ({ id })) }),
      create: (_: string, id: string, recipe: WorldRecipe) => recipes.set(id, recipe),
      save: (_: string, id: string, __: string, recipe: WorldRecipe) => recipes.set(id, recipe),
      read: (_: string, id: string) => ({ recipe: recipes.get(id), revision: "r" }),
      open: opened,
      close: () => undefined,
      gone: async () => { goneStarted(); await goneGate; },
      reserve: async (_: string, open?: () => void) => { reserveStarted(); await reserveGate; open?.(); },
      release: () => undefined,
      status: () => status,
    } as unknown as World;
    const adapter = { bringPlayer: () => undefined, buildCppEditor: async () => ({ errors: [] }), packageWindowsBuild: vi.fn(async () => ({ passed: true, outputTail: "" })) } as unknown as RealUnrealEngineAdapter;
    const all = new Plays(engine, customWorld, store, async () => atoll(), { program: () => null, speak }, { program: () => null, compose: async () => undefined, effects: () => null, make: foley }, async () => ({ won: true, told: ["end won=1"], seconds: 1 }), () => adapter);
    all.lay(projectId, "atoll", atoll());
    const map = path.join(root, "Content/Zoawu/Worlds/atoll.umap"), existing = path.join(root, "Builds/atoll/Windows/existing.pak");
    for (const file of [map, existing]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "keep"); }

    const packing = all.make(projectId, "atoll", "pack");
    await reserveHit;
    releaseReserve();
    await goneHit;
    all.stop(projectId, "atoll");
    releaseGone();
    expect((await packing).problem).toBe("Stopped.");
    expect(existsSync(existing)).toBe(true);
    expect(adapter.packageWindowsBuild).not.toHaveBeenCalled();

    const reserveGate2 = new Promise<void>((resolve) => (releaseReserve = resolve));
    const reserveHit2 = new Promise<void>((resolve) => (reserveStarted = resolve));
    const worldCustom = { ...customWorld, reserve: async (_: string, open?: () => void) => { reserveStarted(); await reserveGate2; open?.(); } } as unknown as World;
    const all2 = new Plays(engine, worldCustom, store, async () => atoll(), { program: () => null, speak }, { program: () => null, compose: async () => undefined, effects: () => null, make: foley }, async () => ({ won: true, told: ["end won=1"], seconds: 1 }), () => adapter);
    const building = all2.make(projectId, "atoll", "world");
    await reserveHit2;
    all2.stop(projectId, "atoll");
    releaseReserve();
    expect((await building).problem).toBe("Stopped.");
    expect(opened).not.toHaveBeenCalled();
  });

  it("keeps the earlier plan if back fails, blocks duplicate remove while settling, tolerates corrupt voice slips, rejects unsafe take ids and hides local paths", async () => {
    const all = plays();
    const mission = all.lay(projectId, "atoll", atoll());
    // 1. Corrupt earlier plan fails back() without overwriting play/earlier/atoll.json.
    const earlier = path.join(root, "play/earlier/atoll.json");
    mkdirSync(path.dirname(earlier), { recursive: true });
    const badEarlier = JSON.stringify({ plan: { ...atoll(), hero: { ...atoll().hero, start: "missing-ground" } }, mission });
    writeFileSync(earlier, badEarlier);
    expect(() => all.back(projectId, "atoll")).toThrow(/no ground/);
    expect(readFileSync(earlier, "utf8")).toBe(badEarlier);

    // 2. Corrupt voice receipt is ignored rather than crashing spokenLines.
    const voiceDir = path.join(root, "Content/Zoawu/Play/atoll");
    mkdirSync(voiceDir, { recursive: true });
    const firstBark = spokenLines(broker, "atoll", mission).find((l) => l.of)!;
    const wav = path.join(voiceDir, `${firstBark.person}-${firstBark.of}.wav`);
    writeFileSync(wav, "RIFF");
    writeFileSync(`${wav}.json`, "{");
    expect(() => spokenLines(broker, "atoll", mission)).not.toThrow();
    expect(spokenLines(broker, "atoll", mission).find((l) => l.person === firstBark.person && l.of === firstBark.of)?.file).toBeUndefined();

    // 3. recordTakes never swallows SecurityPathError.
    await expect(recordTakes({ root: broker, at: "atoll/sounds", orders: [{ id: "../escape" }], by: {} }, "sounds", async () => undefined, new AbortController().signal, () => undefined)).rejects.toThrow(SecurityPathError);

    // 4. Local computer paths are stripped from reported problems while Unreal and relative paths stay readable.
    expect(hidePaths("ENOENT: open 'C:\\Users\\alice\\game\\Saved\\Play\\atoll.json'", ["C:\\Users\\alice\\game"])).toBe("ENOENT: open 'Saved\\Play\\atoll.json'");
    expect(hidePaths("Failed to load /Game/Zoawu/Worlds/atoll from /Users/alice/secret/tool.py")).toBe("Failed to load /Game/Zoawu/Worlds/atoll from tool.py");
    errors = ["C:\\Users\\alice\\MyGame\\Plugins\\ZoawuPlay\\Source\\ZoawuPlay\\ZwGame.cpp(12): error C2065"];
    const failed = await all.make(projectId, "atoll", "plugin");
    expect(failed.problem).toBe("ZwGame.cpp(12): error C2065");

    // 5. A second remove() while the first is still moving files throws PLAY_REMOVING.
    const trash = new Trash();
    all.remove(projectId, "atoll", trash);
    expect(() => all.remove(projectId, "atoll", trash)).toThrow(/still being put away/);
    await trash.settled();
  });
});
