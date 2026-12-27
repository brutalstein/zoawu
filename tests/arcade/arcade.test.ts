import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser } from "playwright-core";
import { ArcadeDesignSchema } from "@zoawu/contracts";
import { MemorySecretVault, SafePathBroker, type RunEnd, type SecretVault, type ZoawuEngine } from "@zoawu/core";
import { webGame } from "@zoawu/engine-adapters";
import { Arcade, LIGHT_QUESTIONS, type ArcadeHands } from "../../services/local-daemon/src/arcade/arcade.js";
import { Line } from "../../services/local-daemon/src/runtime/line.js";
import { RECIPES, recipesFor } from "../../services/local-daemon/src/arcade/recipes.js";
import { tryArcade, type ArcadeTrial } from "../../services/local-daemon/src/arcade/tester.js";
import { codeProblems, edited, type ArcadeGame } from "../../services/local-daemon/src/arcade/writer.js";
import { design, FLAT } from "../support/arcade.js";

let home: string;
let root: string;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-arcade-"));
  root = path.join(home, "game");
  mkdirSync(root);
});
afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const mind = { tool: "claude" };
const game: ArcadeGame = { design: design(), code: FLAT };
const holds: ArcadeTrial = { faults: [], told: "Best score 7", pictures: [1, 2, 3, 4].map((n) => ({ name: `phone-${n}-${n === 1 ? "title" : "play"}`, jpeg: Buffer.from([n]) })) };
const breaks = (what: string): ArcadeTrial => ({ ...holds, faults: [what] });
const say = (more: string): ArcadeGame => ({ design: design(), code: `${FLAT}\n// ${more}` });
const croak = { id: "croak", caption: "A wet frog croak", seconds: 0.2, fallback: "jump" } as const;
const wav = (seconds: number) => {
  const bytes = Buffer.alloc(44 + seconds * 48_000);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt32LE(0x10001, 20);
  bytes.writeUInt32LE(24_000, 24);
  bytes.writeUInt32LE(48_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
};

function kit(model = "moss.gguf", license = "apache_2_0") {
  const folder = path.join(home, "tools/effects");
  mkdirSync(folder, { recursive: true });
  for (const file of ["server.exe", model]) writeFileSync(path.join(folder, file), "");
  writeFileSync(path.join(folder, "effects.json"), JSON.stringify({ name: "MOSS", cli: "server.exe", model, license }));
}

function player(page: string) {
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
  const oscillated = vi.fn(), played = vi.fn();
  const node = { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; } };
  const audio = {
    state: "running", currentTime: 1,
    createDynamicsCompressor: () => node, createGain: () => node,
    createOscillator: () => ({ ...node, frequency: { setValueAtTime: oscillated, exponentialRampToValueAtTime() {} }, start() {}, stop() {} }),
    decodeAudioData: async (bytes: ArrayBuffer) => Buffer.from(bytes),
    createBufferSource: () => ({ ...node, playbackRate: { value: 1 }, start() { played((this as { buffer?: Buffer }).buffer); } }),
  };
  const element = { dataset: {}, style: { setProperty() {} }, addEventListener() {}, setAttribute() {}, append() {}, replaceChildren() {}, querySelector: () => ({ style: {} }) };
  const window = { AudioContext: function () { return audio; } };
  const dom = { documentElement: element, getElementById: () => element, createElement: () => element, addEventListener() {} };
  runInNewContext(scripts[0]! + scripts[2]!.replace("  window.Zoawu =", "  window.play = (name) => { wake(); Z.sound(name); };\n  window.Zoawu ="), {
    window, parent: window, document: dom, atob, innerWidth: 900, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ getPropertyValue: () => "" }),
  });
  return { play: (window as typeof window & { play: (id: string) => void }).play, oscillated, played };
}

const persistentVault = (): SecretVault => Object.assign(new MemorySecretVault(), { backendName: "test-persistent-vault" });

function make(hands: Partial<ArcadeHands> = {}, vault: SecretVault = new MemorySecretVault(), line = new Line()) {
  const roots = new Map<string, string>([["p", root]]), runs: Array<[task: string, state: RunEnd["state"], by: string]> = [];
  const engine = {
    getProject: (id: string) => ({ project_id: id }),
    getProjectPathBroker: (id: string) => {
      const dir = roots.get(id) ?? path.join(home, `game-${id}`);
      roots.set(id, dir);
      return new SafePathBroker(dir);
    },
    vault,
    zdb: { db: { isOpen: true } },
    beginRun: ({ capability }: { capability: string }) => ({ task_id: capability }),
    endRun: (task: string, end: RunEnd) => void runs.push([task, end.state, end.by]),
  } as unknown as ZoawuEngine;
  const all = {
    ask: vi.fn(async () => LIGHT_QUESTIONS.slice(0, 1)),
    read: vi.fn(async () => "notes"),
    write: vi.fn(async () => game),
    change: vi.fn(async (_: unknown, old: ArcadeGame) => old),
    play: vi.fn(async () => holds),
    android: () => ({ missing: "the Android SDK" }),
    windows: () => ({ missing: "the Windows C# compiler" }),
    ...hands,
  } satisfies ArcadeHands;
  return { arcade: new Arcade(engine, home, all, line), hands: all, runs };
}

describe("the way of a light game", () => {
  it("plays an own sound by name before and after a local take, and keeps matching orders", async () => {
    const made = vi.fn<NonNullable<ArcadeHands["makeSounds"]>>(async ({ list, program, done }) => {
      for (const order of JSON.parse(readFileSync(list, "utf8")) as Array<{ id: string; seconds: number; rate: number }>) {
        expect(order.rate).toBe(24_000);
        const file = path.join(path.dirname(list), `${order.id}.wav`), bytes = wav(order.seconds);
        writeFileSync(file, bytes);
        writeFileSync(`${file}.json`, JSON.stringify({ ...order, model: path.basename(program.model), license: program.license, sha256: createHash("sha256").update(bytes).digest("hex") }));
        done();
      }
    });
    const code = FLAT.replace('Z.sound("jump")', 'Z.sound("croak")');
    const { arcade } = make({ ask: async () => [], write: async () => ({ design: design({ sounds: [croak] }), code }), makeSounds: made });
    await arcade.wish("p", { ask: "A frog jumps", mind });
    expect(arcade.state("p")).toMatchObject({ problem: null, sounds: { kit: false, made: [] } });
    expect(made).not.toHaveBeenCalled();
    const fallback = player((await arcade.page("p")).toString());
    fallback.play("croak");
    expect(fallback.oscillated).toHaveBeenCalledWith(260, 1);
    expect(fallback.played).not.toHaveBeenCalled();

    kit();
    await arcade.again("p", "export");
    expect(arcade.state("p").sounds).toEqual({ kit: true, made: ["croak"] });
    const html = arcade.file("p", "html").bytes.toString();
    expect(html).toContain('"model":"moss.gguf","license":"apache_2_0","sha256":');
    const custom = player(html);
    custom.play("croak");
    await vi.waitFor(() => expect(custom.played).toHaveBeenCalledWith(wav(0.2)));
    expect(custom.oscillated).not.toHaveBeenCalled();
    expect(arcade.sound("p", "croak").bytes).toEqual(wav(0.2));
    await arcade.again("p", "export");
    expect(made).toHaveBeenCalledTimes(1);
    await arcade.soundsAgain("p");
    expect(made).toHaveBeenCalledTimes(2);
    expect(made.mock.lastCall?.[0].again).toBe(true);

    kit("other.gguf", "unknown");
    await arcade.again("p", "export");
    expect(made).toHaveBeenCalledTimes(3);
    expect((await arcade.page("p")).toString()).toContain('"model":"other.gguf"');
    expect(arcade.file("p", "html").bytes.toString()).not.toContain("window.TAKES=");
    rmSync(path.join(home, "tools/effects/effects.json"));
    expect(arcade.state("p").sounds).toEqual({ kit: false, made: ["croak"] });
  });

  it("keeps sound words inside the page and caps its recordings", async () => {
    const hostile = '</script><script>throw "sound"</script>';
    expect(ArcadeDesignSchema.safeParse(design({ sounds: [{ ...croak, id: hostile }] })).success).toBe(false);
    expect(ArcadeDesignSchema.safeParse(design({ sounds: [{ ...croak, seconds: 3.1 }] })).success).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({ ...croak, id: `frog-${i}`, caption: hostile, seconds: 3 }));
    const look = ArcadeDesignSchema.parse(design({ sounds: six }));
    expect(ArcadeDesignSchema.safeParse(design({ sounds: [...six, croak] })).success).toBe(false);
    const take = { wav: wav(3).toString("base64"), model: hostile, license: "apache_2_0", sha256: "test" };
    const takes = Object.fromEntries(six.map(({ id }) => [id, take]));
    const page = await webGame(look, FLAT, home, takes);
    expect(page.match(/<\/script>/g)).toHaveLength(4);
    expect(page).not.toContain(hostile);
    expect(page).toContain("window.TAKES=");
    expect(Buffer.byteLength(/window\.TAKES=(.*?);<\/script>/.exec(page)![1]!)).toBeLessThanOrEqual(1_500_000);
    takes[six[0]!.id] = { ...take, wav: take.wav.repeat(3) };
    expect(await webGame(look, FLAT, home, takes)).not.toContain("window.TAKES=");
  });

  it("asks first, then writes, plays, looks and packs, and tells all of it", async () => {
    const { arcade, hands, runs } = make();
    arcade.hear("p", { ask: "A jumper", mind });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p")).toMatchObject({ now: null, problem: null, asks: [{ ask: LIGHT_QUESTIONS[0]!.ask }], files: [] });
    await arcade.answered("p", [{ ask: LIGHT_QUESTIONS[0]!.ask, answer: "Level by level" }]);
    expect(hands.write.mock.calls[0]).toMatchObject([{ ask: expect.stringContaining("Level by level") }, {}]);
    const state = arcade.state("p");
    expect(state.went.map((w) => w.step)).toEqual(["write", "try", "look", "export"]);
    expect(runs).toEqual([["arcade.write", "SUCCEEDED", mind.tool], ["arcade.try", "SUCCEEDED", "zoawu"], ["arcade.look", "SUCCEEDED", mind.tool], ["arcade.export", "SUCCEEDED", "zoawu"]]);
    expect(state).toMatchObject({ now: null, problem: null, design: { title: "Sky Hop" }, files: [{ kind: "html", name: "sky-hop.html" }] });
    expect(state.asks).toBeUndefined();
    expect(state.talk!.filter((s) => s.who === "tool").map((s) => s.who === "tool" && [s.step, s.ok])).toEqual([["ask", true], ["write", true], ["try", true], ["look", true], ["export", true]]);
    expect(state.went.at(-1)!.said).toContain("Android SDK");
    // The look is given what a player sees, not the title alone.
    expect(hands.change.mock.calls[0]).toHaveLength(5);
    expect((await arcade.page("p")).toString()).toContain("Sky Hop");
    expect(arcade.file("p", "html").bytes.length).toBeGreaterThan(1_000_000);
    expect(() => arcade.file("p", "apk")).toThrow("not made yet");
    expect(() => arcade.picture("p", "../state.json")).toThrow("no such picture");
  });

  it("shows the picture of a level further on, and has it looked at", async () => {
    const further = "computer-6-play-level-8";
    const { arcade, hands } = make({ play: vi.fn(async () => ({ ...holds, pictures: [...holds.pictures, { name: further, jpeg: Buffer.from([8]) }] })) });
    await arcade.wish("p", { ask: "A frog that jumps", mind });
    await arcade.answered("p", []);
    expect(arcade.pictures("p")).toContain(`${further}.jpg`);
    expect(arcade.picture("p", `${further}.jpg`).bytes).toEqual(Buffer.from([8]));
    expect(hands.change.mock.calls[0]![2]).toContain(further);
  });

  it("has faults put right until it holds, and says so when it does not", async () => {
    let tries = 0;
    const { arcade, hands } = make({ ask: vi.fn(async () => []), play: vi.fn(async () => (++tries < 3 ? breaks("On a phone: it fell") : holds)), change: vi.fn<ArcadeHands["change"]>(async (_, old, why) => why.includes("it fell") ? say(`${tries}`) : old) });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p").problem).toBeNull();
    expect(hands.change.mock.calls[0]![2]).toContain("it fell");

    const never = make({ play: vi.fn(async () => breaks("On a phone: it fell")), change: vi.fn(async () => say("no")) });
    await never.arcade.wish("p", { ask: "Make it red", mind });
    expect(never.arcade.state("p").problem).toContain("still has faults");
    expect(never.runs.map(([task, state]) => [task, state])).toEqual([["arcade.write", "SUCCEEDED"], ["arcade.try", "FAILED"]]);
    expect(never.hands.play).toHaveBeenCalledTimes(4);
    // The broken change must never overwrite the last good game or its built files.
    expect(readFileSync(path.join(root, "arcade", "game.js"), "utf8")).toBe(say("2").code);
    expect(never.arcade.state("p").files).toEqual([expect.objectContaining({ kind: "html" })]);
    // Going on retries the failed change from write instead of re-testing the old game.
    await never.arcade.wish("p", { ask: "Make it blue", mind });
    expect(readFileSync(path.join(root, "arcade", "game.js"), "utf8")).toBe(say("2").code);
    expect(never.arcade.state("p").files).toEqual([expect.objectContaining({ kind: "html" })]);
    never.hands.play.mockImplementation(async () => holds);
    await never.arcade.again("p");
    expect(never.arcade.state("p").problem).toBeNull();
    expect(readFileSync(path.join(root, "arcade", "game.js"), "utf8")).toBe(say("no").code);
  });

  it("gives up a finer look that does not hold, never the game that did", async () => {
    let tries = 0;
    const { arcade } = make({ ask: vi.fn(async () => []), play: vi.fn(async () => (++tries === 1 ? holds : breaks("worse"))), change: vi.fn(async () => say("finer")) });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p").problem).toBeNull();
    expect(readFileSync(path.join(root, "arcade", "game.js"), "utf8")).toBe(FLAT);
    expect(arcade.state("p").files).toHaveLength(1);
  });

  it("goes on when nobody can look at pictures, and with plain questions when nobody can ask", async () => {
    const { arcade } = make({ ask: vi.fn(async () => Promise.reject(new Error("quota"))), change: vi.fn(async () => Promise.reject(new Error("no eyes"))) });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p").asks).toEqual(LIGHT_QUESTIONS);
    await arcade.answered("p", []);
    expect(arcade.state("p")).toMatchObject({ problem: null, went: [{}, {}, { said: expect.stringContaining("no eyes") }, {}] });
  });

  it("does what was said meanwhile right after, as a change of the game", async () => {
    let go!: () => void;
    const { arcade, hands } = make({ ask: vi.fn(async () => []), write: vi.fn(() => new Promise<ArcadeGame>((done) => (go = () => done(game)))) });
    const first = arcade.wish("p", { ask: "A jumper", mind });
    await vi.waitFor(() => expect(go).toBeDefined());
    await arcade.wish("p", { ask: "Make it blue", mind });
    await arcade.wish("p", { ask: "And faster", mind });
    await expect(arcade.answered("p", [])).rejects.toThrow("being made already");
    go();
    await first;
    expect(hands.write).toHaveBeenCalledTimes(1);
    const why = hands.change.mock.calls.map((c) => c[2]).find((w) => w.includes("Make it blue"));
    expect(why).toContain("And faster");
  });

  it("shows a pointed place to whoever changes the game, also at a second try, and never writes it anew", async () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
    let quota = true;
    const { arcade, hands } = make({ ask: vi.fn(async () => []), change: vi.fn(async (_: unknown, old: ArcadeGame, why: string) => { if (why.includes("bigger") && quota) throw new Error("quota"); return old; }) });
    await arcade.wish("p", { ask: "A jumper", mind });
    const names = [arcade.bring("p", "here.jpg", JPEG), arcade.bring("p", "rules.txt", Buffer.from("Slow"))];
    await arcade.wish("p", { ask: "Make it bigger", mind, papers: names });
    expect(arcade.state("p")).toMatchObject({ problem: "quota", files: [{ kind: "html" }], wish: { papers: ["here.jpg"] } });
    quota = false;
    await arcade.again("p");
    expect(arcade.state("p").problem).toBeNull();
    expect(arcade.state("p").wish!.papers).toBeUndefined();
    const bigger = hands.change.mock.calls.filter((c) => c[2].includes("bigger")) as unknown[][];
    expect(bigger.map((c) => c[4])).toEqual([[JPEG], [JPEG]]);
    expect(bigger[1]![2]).toContain("notes");
    expect(hands.read).toHaveBeenCalledTimes(1);
    expect(hands.write).toHaveBeenCalledTimes(1);
  });

  it("takes colours and music by hand at once, and nothing else", async () => {
    const { arcade, hands } = make({ ask: vi.fn(async () => []) });
    await arcade.wish("p", { ask: "A jumper", mind });
    const { version } = arcade.state("p"), asked = hands.change.mock.calls.length;
    await arcade.tune("p", { colors: { main: "#112233" }, music: { bpm: 90 } });
    expect(arcade.state("p")).toMatchObject({ version: version + 1, design: { colors: { main: "#112233", back: design().colors.back }, music: { bpm: 90, mood: "happy" } }, files: [{ kind: "html" }] });
    expect(arcade.file("p", "html").bytes.toString()).toContain("#112233");
    await expect(arcade.tune("p", { colors: { main: "red;}" } })).rejects.toThrow();
    await expect(arcade.tune("p", { id: "other" })).rejects.toThrow();
    expect(hands.change).toHaveBeenCalledTimes(asked);
  });

  it("tries the game and makes its sounds only when nothing else has the computer, and can be stopped while it waits", async () => {
    kit();
    const line = new Line(), free = Promise.withResolvers<void>();
    const sounds = vi.fn<NonNullable<ArcadeHands["makeSounds"]>>(async () => undefined);
    const { arcade, hands } = make({ ask: async () => [], write: async () => ({ design: design({ sounds: [croak] }), code: FLAT }), makeSounds: sounds }, undefined, line);
    const heavy = line.take(new AbortController().signal, () => undefined, () => free.promise);
    const waits = () => vi.waitFor(() => expect(JSON.stringify(arcade.state("p").talk?.at(-1))).toContain("Waits until the computer is done with something else"));
    const wished = arcade.wish("p", { ask: "A frog jumps", mind });
    await waits();
    expect(hands.play).not.toHaveBeenCalled();
    await arcade.stop("p");
    await wished;
    expect(arcade.state("p").problem).toBe("Stopped.");
    const again = arcade.soundsAgain("p");
    await waits();
    expect(sounds).not.toHaveBeenCalled();
    free.resolve();
    await Promise.all([heavy, again]);
    expect(sounds).toHaveBeenCalledOnce();
    await arcade.again("p", "try");
    expect(hands.play).toHaveBeenCalled();
  });

  it("tells what went wrong without the folders of this computer", async () => {
    const { arcade } = make({ ask: async () => [], play: async () => { throw new Error(`EPERM: open '${path.join(root, "arcade", "x.jpg")}' and C:\\Users\\somebody\\tool.exe`); } });
    await arcade.wish("p", { ask: "A frog jumps", mind });
    const told = JSON.stringify(arcade.state("p"));
    expect(told).toContain("EPERM");
    expect(told).toContain("tool.exe");
    expect(told).not.toMatch(/somebody|zoawu-arcade-/);
  });

  it("stops at a word, keeps what there is, and goes on from there", async () => {
    let playing = false;
    const { arcade, hands } = make({ ask: vi.fn(async () => []), play: vi.fn((_: string, __: unknown, signal: AbortSignal) => new Promise<ArcadeTrial>((_, no) => ((playing = true), signal.addEventListener("abort", () => no(signal.reason))))) });
    const work = arcade.wish("p", { ask: "A jumper", mind });
    await vi.waitFor(() => expect(playing).toBe(true));
    await arcade.stop("p");
    await work;
    expect(arcade.state("p")).toMatchObject({ now: null, problem: "Stopped.", went: [{ step: "write" }], design: { id: "sky-hop" } });
    hands.play.mockImplementation(async () => holds);
    await arcade.again("p");
    expect(arcade.state("p")).toMatchObject({ problem: null, went: [{ step: "write" }, { step: "try" }, { step: "look" }, { step: "export" }] });
    expect(hands.write).toHaveBeenCalledTimes(1);
  });

  it("still knows after the daemon ended what was asked for meanwhile, and does it when somebody goes on", async () => {
    const begun = Promise.withResolvers<void>();
    const first = make({ change: vi.fn((_wish, _game, _why, { signal }) => new Promise<never>((_, reject) => (begun.resolve(), signal.addEventListener("abort", () => reject(signal.reason as Error))))) });
    mkdirSync(path.join(root, "arcade"));
    writeFileSync(path.join(root, "arcade", "game.json"), JSON.stringify(game));
    const work = first.arcade.wish("p", { ask: "A jumper", mind });
    await begun.promise;
    await first.arcade.wish("p", { ask: "With frogs", mind });
    await first.arcade.stop();
    await work;
    const asked: string[] = [];
    const { arcade } = make({ change: vi.fn(async ({ ask }) => (asked.push(ask), say(ask))) });
    expect(arcade.state("p")).toMatchObject({ now: null, problem: "Stopped." });
    await arcade.again("p");
    expect([...new Set(asked)]).toEqual(["A jumper", "With frogs"]);
    expect(existsSync(path.join(root, "arcade", "next.json"))).toBe(false);
  });

  it("says after a fall of the daemon that it was stopped, and packs with the same key again", async () => {
    mkdirSync(path.join(root, "arcade"));
    writeFileSync(path.join(root, "arcade", "state.json"), JSON.stringify({ state: { now: "write", went: [], problem: null, wish: { ask: "A jumper", mind } }, version: 0 }));
    const keys: string[] = [];
    const kit = { tools: "", platform: "", level: 36, java: () => "" };
    const { arcade } = make({
      android: () => kit,
      pack: vi.fn(async ({ out, bundle, key }) => {
        keys.push(key.password);
        writeFileSync(out, "apk");
        writeFileSync(bundle!, "aab");
      }),
      windows: () => "csc.exe",
      packWindows: vi.fn(async ({ out }) => writeFileSync(out, "exe")),
    }, persistentVault());
    expect(arcade.state("p")).toMatchObject({ now: null, problem: expect.stringContaining("stopped") });
    await arcade.again("p");
    await arcade.again("p", "export");
    expect(keys[0]!.length).toBeGreaterThan(20);
    expect(keys[1]).toBe(keys[0]);
    expect(arcade.state("p").files.map((f) => f.kind)).toEqual(["html", "apk", "aab", "exe"]);
    expect(arcade.state("p").went.at(-1)?.said).toContain("Windows game (unsigned)");
    expect(JSON.stringify(arcade.state("p"))).not.toContain(keys[0]);
    expect(existsSync(path.join(root, "arcade", "out", "sky-hop.apk"))).toBe(true);
  });

  it("goes on with the game when a file beside it cannot be read any more", async () => {
    const { arcade } = make();
    await arcade.wish("p", { ask: "A frog that jumps", mind });
    await arcade.answered("p", []);
    const at = path.join(root, "arcade");
    const { design: made } = arcade.state("p");
    expect(made).toBeDefined();
    writeFileSync(path.join(at, "state.json"), "{");
    writeFileSync(path.join(at, "game.json"), "{");
    const again = make().arcade;
    expect(again.state("p")).toMatchObject({ design: made, problem: expect.stringContaining("cannot be read") });
    await again.tune("p", { title: "Still here" });
    expect(make().arcade.state("p").design?.title).toBe("Still here");
  });

  it("stays open and says so when nothing of the game can be read any more", async () => {
    const { arcade } = make();
    await arcade.wish("p", { ask: "A frog that jumps", mind });
    await arcade.answered("p", []);
    for (const file of ["game.json", "design.json"]) writeFileSync(path.join(root, "arcade", file), "{");
    writeFileSync(path.join(root, "arcade", "state.json"), JSON.stringify({ state: {}, version: 3 }));
    const { arcade: again } = make();
    expect(again.state("p")).toMatchObject({ design: undefined, files: [], problem: expect.stringContaining("makes a new game in their place") });
    await expect(again.page("p")).rejects.toThrow("no game here yet");
    await again.wish("p", { ask: "A frog that jumps", mind });
    await again.answered("p", []);
    expect(again.state("p")).toMatchObject({ problem: null, design: { title: "Sky Hop" } });
  });

  it("refuses ephemeral or unlocked Android keystores and serializes first-time key creation", async () => {
    const kit = { tools: "", platform: "", level: 36, java: () => "" };
    const keyFile = path.join(home, "keys", "android.p12");

    // 1. Ephemeral vault refuses to create a persistent keystore.
    const packEphemeral = vi.fn(async () => undefined);
    const ephemeral = make({ ask: async () => [], android: () => kit, pack: packEphemeral });
    await ephemeral.arcade.wish("p", { ask: "A jumper", mind });
    expect(ephemeral.arcade.state("p").problem).toMatch(/persistent vault/i);
    expect(packEphemeral).not.toHaveBeenCalled();
    expect(existsSync(keyFile)).toBe(false);

    // 2. An existing keystore without a password in the vault is neither overwritten nor deleted.
    mkdirSync(path.dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, "existing-keystore");
    const packLocked = vi.fn(async () => undefined);
    const locked = make({ ask: async () => [], android: () => kit, pack: packLocked }, persistentVault());
    await locked.arcade.again("p", "export");
    expect(locked.arcade.state("p").problem).toMatch(/not in this computer's vault/i);
    expect(packLocked).not.toHaveBeenCalled();
    expect(readFileSync(keyFile, "utf8")).toBe("existing-keystore");

    // 3. Concurrent first-time exports serialize keystore creation and share one password.
    rmSync(keyFile, { force: true });
    let inFlight = 0;
    let maxInFlight = 0;
    const passwords: string[] = [];
    const firstEntered = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();
    const packConcurrent = vi.fn(async ({ out, bundle, key }: Parameters<NonNullable<ArcadeHands["pack"]>>[0]) => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      passwords.push(key.password);
      try {
        if (passwords.length === 1) {
          firstEntered.resolve();
          await releaseFirst.promise;
        }
        if (!existsSync(key.file)) {
          mkdirSync(path.dirname(key.file), { recursive: true });
          writeFileSync(key.file, "created-once");
        }
        writeFileSync(out, "apk");
        if (bundle) writeFileSync(bundle, "aab");
      } finally {
        inFlight--;
      }
    });
    const both = make({ ask: async () => [], android: () => ({ missing: "the Android SDK" }), pack: packConcurrent }, persistentVault());
    await both.arcade.wish("p", { ask: "First game", mind });
    await both.arcade.wish("q", { ask: "Second game", mind });
    both.hands.android = () => kit;
    const exportP = both.arcade.again("p", "export");
    await firstEntered.promise;
    const exportQ = both.arcade.again("q", "export");
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(maxInFlight).toBe(1);
    releaseFirst.resolve();
    await Promise.all([exportP, exportQ]);
    expect(maxInFlight).toBe(1);
    expect(passwords).toHaveLength(2);
    expect(passwords[1]).toBe(passwords[0]);
    expect(both.arcade.state("p").problem).toBeNull();
    expect(both.arcade.state("q").problem).toBeNull();
  });

  it("blocks concurrent hand tuning and runs a wish queued during tune on the tuned design", async () => {
    let seenMain: string | undefined;
    const { arcade } = make({
      ask: vi.fn(async () => []),
      change: vi.fn(async (_: unknown, old: ArcadeGame, why: string) => {
        if (why.includes("Make it faster")) seenMain = old.design.colors.main;
        return old;
      }),
    });
    await arcade.wish("p", { ask: "A jumper", mind });
    const originalBpm = arcade.state("p").design!.music.bpm;

    const first = arcade.tune("p", { colors: { main: "#112233" } });
    const clash = arcade.tune("p", { music: { bpm: 90 } });
    const queued = arcade.wish("p", { ask: "Make it faster", mind });
    // A wish queued during tune must report active work so the Studio keeps polling.
    expect(arcade.state("p").now).toBe("write");
    await expect(clash).rejects.toMatchObject({ code: "PLAY_BUSY" });
    await first;
    await queued;
    await vi.waitFor(() => expect(seenMain).toBe("#112233"));
    await vi.waitFor(() => expect(arcade.busy("p")).toBe(false));
    expect(arcade.state("p").design?.colors.main).toBe("#112233");
    expect(arcade.state("p").design?.music.bpm).toBe(originalBpm);
  });

  it("keeps interrupted tool cards, joins wishes queued during ask, and resumes interrupted sounds after a restart", async () => {
    // A wish queued during ask joins the first draft, even when there are no questions.
    const askGate = Promise.withResolvers<typeof LIGHT_QUESTIONS>();
    const first = make({ ask: vi.fn(() => askGate.promise), write: vi.fn(async () => game) });
    const pendingAsk = first.arcade.wish("p", { ask: "A jumper", mind });
    await vi.waitFor(() => expect(first.hands.ask).toHaveBeenCalledTimes(1));
    // The started ask card is already persisted on disk in case the daemon stops mid-step.
    const midDisk = JSON.parse(readFileSync(path.join(root, "arcade", "state.json"), "utf8")) as { state: { talk?: Array<{ who: string; step?: string; ok?: boolean }> } };
    expect(midDisk.state.talk?.at(-1)).toMatchObject({ who: "tool", step: "ask" });
    expect(midDisk.state.talk?.at(-1)?.ok).toBeUndefined();
    await first.arcade.wish("p", { ask: "With clouds", mind });
    askGate.resolve([]);
    await pendingAsk;
    expect(first.hands.write.mock.calls[0]?.[0].ask).toContain("A jumper");
    expect(first.hands.write.mock.calls[0]?.[0].ask).toContain("With clouds");

    // After a daemon restart, an unfinished card shows where work stopped.
    const interruptedCard = { at: Date.now(), who: "tool", step: "sounds", tool: "Sound effects", command: "makes the game's own sounds", lines: ["0 of 1 sounds"] };
    const saved = JSON.parse(readFileSync(path.join(root, "arcade", "state.json"), "utf8")) as { state: Record<string, unknown>; version: number };
    writeFileSync(path.join(root, "arcade", "game.json"), JSON.stringify({ design: design({ sounds: [croak] }), code: FLAT }));
    writeFileSync(path.join(root, "arcade", "state.json"), JSON.stringify({ ...saved, state: { ...saved.state, now: "sounds", problem: null, talk: [interruptedCard] } }));
    kit();
    const madeSounds = vi.fn<NonNullable<ArcadeHands["makeSounds"]>>(async () => undefined);
    const restarted = make({ makeSounds: madeSounds });
    const afterRestart = restarted.arcade.state("p");
    expect(afterRestart).toMatchObject({ now: null, problem: "It was stopped before it was done." });
    const lastCard = afterRestart.talk?.at(-1);
    expect(lastCard).toMatchObject({ who: "tool", step: "sounds", ok: false });
    if (lastCard?.who === "tool") expect(lastCard.lines.at(-1)).toBe("It was stopped before it was done.");
    // Going on resumes sound generation instead of re-running the whole play test.
    await restarted.arcade.again("p");
    expect(madeSounds).toHaveBeenCalledTimes(1);
    expect(madeSounds.mock.lastCall?.[0].again).toBe(false);
    expect(restarted.arcade.state("p").talk?.[0]).toMatchObject({ who: "tool", step: "sounds", ok: false });
    expect(restarted.hands.play).not.toHaveBeenCalled();
  });

  it("closes the browser if stopped while opening, and stops a frozen game on its deadline", async () => {
    const closeAborted = vi.fn(async () => undefined);
    const opening = Promise.withResolvers<Browser>();
    const stop = new AbortController();
    const abortedRun = tryArcade(
      "<html></html>",
      design(),
      stop.signal,
      () => undefined,
      { plays: 50, idles: 50, limit: 200 },
      () => opening.promise,
    );
    stop.abort(new Error("Stopped."));
    opening.resolve({ close: closeAborted } as unknown as Browser);
    await expect(abortedRun).rejects.toThrow("Stopped.");
    expect(closeAborted).toHaveBeenCalledTimes(1);

    const closeFrozen = vi.fn(async () => undefined);
    const hungPage = {
      on: () => undefined,
      setContent: async () => undefined,
      waitForFunction: async () => undefined,
      evaluate: () => new Promise<never>(() => undefined),
      context: () => ({ route: async () => undefined, close: async () => undefined, newCDPSession: async () => ({ send: async () => undefined }) }),
      waitForTimeout: async () => undefined,
      screenshot: async () => Buffer.from([1]),
      locator: () => ({ click: async () => undefined }),
    };
    const frozenBrowser = {
      newContext: async () => ({ route: async () => undefined, newPage: async () => hungPage, close: async () => undefined }),
      close: closeFrozen,
    } as unknown as Browser;
    const frozen = await tryArcade(
      "<html></html>",
      design(),
      new AbortController().signal,
      () => undefined,
      { plays: 20, idles: 20, limit: 60 },
      async () => frozenBrowser,
    );
    expect(closeFrozen).toHaveBeenCalled();
    expect(frozen.faults[0]).toMatch(/froze/i);
  });

  it("catches unplayable games and avoids false fails in tryArcade", async () => {
    interface Sim {
      looks: Array<{ phase: "title" | "play" | "paused" | "over"; round: number; won?: boolean; score: number; level: number; peakScore?: number; lives: number | null; things: number; calls: number; W: number; H: number }>;
      faults?: string[];
      frames?: number[];
      drawn?: boolean;
      pageError?: string;
      failAgain?: boolean;
    }
    const baseLook = { phase: "play" as const, round: 1, won: false, score: 5, level: 1, lives: null, things: 10, calls: 2, W: 720, H: 1280 };
    const makeBrowser = (plans: [Sim, Sim, Sim]) => {
      let idx = 0;
      return {
        newContext: async () => {
          const plan = plans[idx++] ?? plans[2];
          let step = 0, clicks = 0;
          let frameBuf: number[] = [];
          const handlers = new Map<string, (arg: unknown) => void>();
          const page = {
            on: (event: string, fn: (arg: unknown) => void) => handlers.set(event, fn),
            setContent: async () => { if (plan.pageError) handlers.get("pageerror")?.(new Error(plan.pageError)); },
            waitForFunction: async () => undefined,
            evaluate: async (fn: unknown) => {
              const src = String(fn);
              if (src.includes("drawn")) return plan.drawn ?? true;
              if (src.includes("faults.length")) return (plan.faults ?? []).length;
              if (src.includes("faults")) return plan.faults ?? [];
              if (src.includes("frames")) { const out = frameBuf; frameBuf = []; return out; }
              if (src.includes("look")) {
                const cur = plan.looks[Math.min(step++, plan.looks.length - 1)] ?? baseLook;
                if (cur.phase === "play") frameBuf.push(...(plan.frames ?? Array.from({ length: 40 }, () => 16)));
                return cur;
              }
              if (src.includes("begin")) { frameBuf.push(250, 260, 270); return undefined; }
              return undefined;
            },
            context: () => ({ route: async () => undefined, close: async () => undefined, newCDPSession: async () => ({ send: async () => undefined }) }),
            waitForTimeout: (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 15))),
            screenshot: async () => { frameBuf.push(240, 250, 260, 270, 280, 290, 300, 310, 320, 330); return Buffer.from([1]); },
            locator: () => ({ click: async () => { if (++clicks >= 2 && plan.failAgain) throw new Error("blocked"); } }),
          };
          return { route: async () => undefined, newPage: async () => page, close: async () => undefined };
        },
        close: async () => undefined,
      } as unknown as Browser;
    };
    const spans = { plays: 35, idles: 20, limit: 5000 };
    const runTrial = async (d: ReturnType<typeof design>, plans: [Sim, Sim, Sim]) => {
      vi.useFakeTimers();
      try {
        const trial = tryArcade("<html></html>", d, new AbortController().signal, () => undefined, spans, async () => makeBrowser(plans));
        await vi.advanceTimersByTimeAsync(200);
        return await trial;
      } finally {
        vi.useRealTimers();
      }
    };

    // False passes caught: blank screen, pageerror, idle fault, passive scoring equal in idle window, unscored instant loss, unclickable Play Again.
    const blank = await runTrial(design(), [
      { looks: [baseLook], drawn: false },
      { looks: [baseLook], drawn: true },
      { looks: [{ ...baseLook, score: 0 }] },
    ]);
    expect(blank.faults.some((f) => /drew nothing/i.test(f))).toBe(true);

    const crashed = await runTrial(design(), [
      { looks: [baseLook], pageError: "ReferenceError: boom" },
      { looks: [baseLook] },
      { looks: [{ ...baseLook, score: 0 }], faults: ["idle crash"] },
    ]);
    expect(crashed.faults.some((f) => f.includes("ReferenceError: boom"))).toBe(true);
    expect(crashed.faults.some((f) => f.includes("While idle: idle crash"))).toBe(true);

    const passive = await runTrial(design(), [
      { looks: [baseLook, { ...baseLook, score: 10 }, { ...baseLook, score: 10 }, { ...baseLook, score: 25 }] },
      { looks: [baseLook, { ...baseLook, score: 10 }, { ...baseLook, score: 10 }, { ...baseLook, score: 25 }] },
      { looks: [{ ...baseLook, score: 10 }] },
    ]);
    expect(passive.faults.some((f) => /Whoever does nothing/.test(f))).toBe(true);

    const instantLoss = await runTrial(design({ scored: false }), [
      { looks: [baseLook, { ...baseLook, phase: "over", score: 0, level: 1, won: false }, { ...baseLook, score: 0, level: 1 }], failAgain: true },
      { looks: [baseLook, { ...baseLook, phase: "over", score: 0, level: 1, won: false }, { ...baseLook, round: 2, score: 0, level: 1 }] },
      { looks: [{ ...baseLook, score: 0 }] },
    ]);
    expect(instantLoss.faults.some((f) => /never won or passed/i.test(f))).toBe(true);
    expect(instantLoss.faults.some((f) => /play again cannot be pressed/i.test(f))).toBe(true);

    // False fails avoided: level up resetting score does not lose best score; screenshot spikes do not fail p95; unscored single-level win passes.
    const levelReset = await runTrial(design(), [
      { looks: [baseLook, { ...baseLook, score: 15, level: 1 }, { ...baseLook, score: 0, level: 2 }] },
      { looks: [baseLook, { ...baseLook, score: 15, level: 1 }, { ...baseLook, score: 0, level: 2 }] },
      { looks: [{ ...baseLook, score: 0 }] },
    ]);
    expect(levelReset.faults).toEqual([]);
    const betweenPolls = { ...baseLook, score: 0, level: 2, peakScore: 15 };
    expect((await runTrial(design(), [{ looks: [betweenPolls] }, { looks: [betweenPolls] }, { looks: [{ ...baseLook, score: 0 }] }])).faults).toEqual([]);

    const oneLevelWin = await runTrial(design({ scored: false }), [
      { looks: [baseLook, { ...baseLook, phase: "over", score: 0, level: 1, won: true }, { ...baseLook, round: 2, score: 0, level: 1 }] },
      { looks: [baseLook, { ...baseLook, phase: "over", score: 0, level: 1, won: true }, { ...baseLook, round: 2, score: 0, level: 1 }] },
      { looks: [{ ...baseLook, score: 0 }] },
    ]);
    expect(oneLevelWin.faults).toEqual([]);
  });
});

describe("the game runtime and Studio room", () => {
  async function runtime(more: Partial<ReturnType<typeof design>> = {}, opts: {
    width?: number;
    height?: number;
    dpr?: number;
    coarse?: boolean;
    takes?: Record<string, { wav: string; model: string; license: string; sha256: string }>;
    refuseWrites?: boolean;
    decodeGate?: Promise<Buffer>;
    blankCanvas?: boolean;
    pads?: Array<{ connected: boolean; buttons: Array<{ pressed: boolean }>; axes: number[] }>;
  } = {}) {
    const page = await webGame(design({ ...more, depth: "2d" }), FLAT, home, opts.takes);
    const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
    const oscillated = vi.fn(), played = vi.fn(), suspended = vi.fn(), resumed = vi.fn(), disconnected = vi.fn(), resized = vi.fn(), rendered = vi.fn();
    let audioCount = 0;
    const audio = {
      state: "running",
      currentTime: 1,
      sampleRate: 24_000,
      suspend: () => { audio.state = "suspended"; suspended(); return Promise.resolve(); },
      resume: () => { audio.state = "running"; resumed(); return Promise.resolve(); },
      createDynamicsCompressor: () => ({ connect() { return this; } }),
      createGain: () => ({ gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; }, disconnect: disconnected }),
      createOscillator: () => ({ type: "sine", frequency: { setValueAtTime: oscillated, exponentialRampToValueAtTime() {} }, connect() { return this; }, start() {}, stop() {} }),
      createBuffer: (_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBiquadFilter: () => ({ type: "bandpass", frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() { return this; } }),
      decodeAudioData: (bytes: ArrayBuffer) => opts.decodeGate ?? Promise.resolve(Buffer.from(bytes)),
      createBufferSource: () => ({ buffer: null as Buffer | { getChannelData(): Float32Array } | null, playbackRate: { value: 1 }, connect() { return this; }, start() { if (Buffer.isBuffer(this.buffer)) played(this.buffer); } }),
    };
    const makeEl = (id: string) => {
      const classes = new Set<string>(), listeners = new Map<string, Array<(e: unknown) => void>>(), props: Record<string, string> = {}, attrs: Record<string, string> = {};
      let html = "", padButtons: Array<ReturnType<typeof makeEl>> = [];
      const el = {
        id, hidden: false, inert: false, textContent: "", tagName: id === "go" ? "BUTTON" : "DIV",
        dataset: {} as Record<string, string>,
        style: { setProperty: (k: string, v: string) => { props[k] = v; }, width: "", height: "", visibility: "", background: "", translate: "", whiteSpace: "" },
        props, attrs, classes,
        classList: {
          add: (...c: string[]) => c.forEach((n) => classes.add(n)),
          remove: (...c: string[]) => c.forEach((n) => classes.delete(n)),
          toggle: (c: string, on?: boolean) => (on === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : on ? classes.add(c) : classes.delete(c)),
          contains: (c: string) => classes.has(c),
        },
        addEventListener: (type: string, fn: (e: unknown) => void) => { const list = listeners.get(type) ?? []; list.push(fn); listeners.set(type, list); },
        dispatch: (type: string, e: unknown = {}) => { for (const fn of listeners.get(type) ?? []) fn(e); },
        setAttribute: (k: string, v: string) => { attrs[k] = v; },
        setPointerCapture() {}, blur() {}, focus() {}, offsetWidth: 100,
        firstElementChild: id === "stage" ? { style: { width: "", height: "" }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 1120 }) } : null,
        querySelector: () => ({ textContent: "", style: {} }),
        querySelectorAll: (sel: string) => (sel === "button.on" ? padButtons.filter((b) => b.classes.has("on")) : padButtons),
        append() {}, replaceChildren() {},
        get innerHTML() { return html; },
        set innerHTML(v: string) {
          html = v;
          if (id === "pad") {
            padButtons = [...v.matchAll(/data-key="(\w+)"/g)].map((m) => {
              const btn = makeEl(`pad-${m[1]}`);
              btn.dataset.key = m[1]!;
              return btn;
            });
          }
        },
        onpointerdown: undefined as ((e: unknown) => void) | undefined,
        onpointerup: undefined as ((e: unknown) => void) | undefined,
        onpointercancel: undefined as ((e: unknown) => void) | undefined,
        onlostpointercapture: undefined as ((e: unknown) => void) | undefined,
        onclick: undefined as (() => void) | undefined,
      };
      return el;
    };
    const elements = new Map<string, ReturnType<typeof makeEl>>();
    const getEl = (id: string) => { let e = elements.get(id); if (!e) { e = makeEl(id); elements.set(id, e); } return e; };
    const rootEl = makeEl("root");
    const winListeners = new Map<string, Array<(e: unknown) => void>>();
    const docListeners = new Map<string, Array<(e: unknown) => void>>();
    let nowMs = 1000, rafCb: ((t: number) => void) | undefined;
    const dom = {
      hidden: false,
      activeElement: null as { tagName?: string } | null,
      documentElement: rootEl,
      getElementById: getEl,
      hasFocus: () => true,
      addEventListener: (t: string, fn: (e: unknown) => void) => { const list = docListeners.get(t) ?? []; list.push(fn); docListeners.set(t, list); },
      createElement: (tag: string) => tag === "canvas" ? {
        width: 64, height: 64,
        getContext: () => ({
          drawImage() {},
          getImageData: () => {
            const data = new Uint8ClampedArray(64 * 64 * 4);
            if (!opts.blankCanvas) data[4] = 255;
            return { data };
          },
        }),
      } : makeEl(tag),
    };
    const stored = new Map<string, string>();
    const localStorage = {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => { if (opts.refuseWrites) throw new Error("QuotaExceededError"); stored.set(k, v); },
    };
    const THREE = {
      WebGLRenderer: class { domElement = { style: {} }; shadowMap = {}; info = { render: { calls: 1 } }; setPixelRatio() {} setSize(w: number, h: number) { resized(w, h); } render(_scene: unknown, camera: { position: { x: number } }) { rendered(camera.position.x); } },
      Scene: class { children: unknown[] = []; add() {} remove() {} traverse() {} },
      PerspectiveCamera: class { position = { x: 0, y: 0, z: 0, set() {} }; scale = { x: 1, y: 1, z: 1 }; lookAt() {} },
      Color: class { clone() { return this; } lerp() { return this; } multiplyScalar() { return this; } *[Symbol.iterator]() { yield* [0, 0, 0]; } }, Fog: class {},
      SphereGeometry: class { attributes = { position: { count: 0 } }; setAttribute() {} dispose() {} }, Float32BufferAttribute: class {}, Mesh: class {},
      PMREMGenerator: class { fromScene() { return { texture: null }; } dispose() {} },
      HemisphereLight: class {},
      DirectionalLight: class { position = { set() {} }; target = { position: { set() {} } }; shadow = { mapSize: { set() {} }, camera: {} }; },
      Matrix4: class { makeScale() { return this; } setPosition() { return this; } },
      Vector3: class { x = 0; y = 0; z = 0; set() { return this; } project() { return this; } },
      BoxGeometry: class { dispose() {} }, MeshBasicMaterial: class { dispose() {} },
      InstancedMesh: class { count = 0; instanceMatrix = { needsUpdate: false }; setMatrixAt() {} dispose() {} },
    };
    const windowObj: Record<string, unknown> = {
      name: "",
      AudioContext: function () { audioCount++; return audio; },
    };
    const timeouts = new Set<ReturnType<typeof setTimeout>>(), intervals = new Set<ReturnType<typeof setInterval>>();
    const trackedTimeout = (fn: () => void, ms?: number) => { const h = setTimeout(fn, ms).unref(); timeouts.add(h); return h; };
    const trackedInterval = (fn: () => void, ms?: number) => { const h = setInterval(fn, ms).unref(); intervals.add(h); return h; };
    const ctx: Record<string, unknown> = {
      window: windowObj, parent: windowObj, document: dom, localStorage, navigator: { getGamepads: () => opts.pads ?? [] }, THREE, atob,
      performance: { now: () => nowMs },
      requestAnimationFrame: (cb: (t: number) => void) => { rafCb = cb; },
      setTimeout: trackedTimeout, clearTimeout: (h: ReturnType<typeof setTimeout>) => { timeouts.delete(h); clearTimeout(h); },
      setInterval: trackedInterval, clearInterval: (h: ReturnType<typeof setInterval>) => { intervals.delete(h); clearInterval(h); },
      innerWidth: opts.width ?? 720, innerHeight: opts.height ?? 1280, devicePixelRatio: opts.dpr ?? 1,
      addEventListener: (t: string, fn: (e: unknown) => void) => { const list = winListeners.get(t) ?? []; list.push(fn); winListeners.set(t, list); },
      matchMedia: (q: string) => ({ matches: q.includes("coarse") ? Boolean(opts.coarse) : false }),
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    };
    const patched = scripts[0]! + `window.DESIGN.depth = ${JSON.stringify(more.depth ?? "2d")};` + scripts[2]!.replace("  window.Zoawu =", "  window.__test = { Z, wake, pause, resume, over, begin, fault, K, W, H, STEP };\n  window.Zoawu =");
    runInNewContext(patched, ctx);
    const dispatchWin = (t: string, e: unknown = {}) => { for (const fn of winListeners.get(t) ?? []) fn(e); };
    const dispatchDoc = (t: string, e: unknown = {}) => { for (const fn of docListeners.get(t) ?? []) fn(e); };
    const close = () => { for (const h of timeouts) clearTimeout(h); for (const h of intervals) clearInterval(h); };
    return {
      window: windowObj as { Zoawu: { game: (def: unknown) => void }; __zw: { ready: boolean; faults: string[]; begin: () => void; drawn: () => Promise<boolean>; frames: () => number[]; look: () => { phase: string } }; __test: { Z: Record<string, unknown>; wake: () => void; pause: () => void; resume: () => void; over: (won: boolean) => void; begin: () => void; fault: (e: unknown) => void; K: number; W: number; H: number; STEP: number } },
      dom, ctx, getEl, rootEl, audio, audioCount: () => audioCount, oscillated, played, suspended, resumed, disconnected, resized, rendered,
      stored, dispatchWin, dispatchDoc, setNow: (t: number) => { nowMs = t; }, raf: (t: number) => { nowMs = t; rafCb?.(t); }, close,
    };
  }

  it("steps at a fixed 60 Hz rate on a 300 Hz screen and resets cleanly after the tab was hidden", async () => {
    const env = await runtime({ depth: "3d" });
    try {
      const dts: number[] = [];
      env.window.Zoawu.game({ create() {}, update(_w: unknown, _Z: unknown, dt: number) { dts.push(dt); } });
      await vi.waitFor(() => expect(env.window.__zw.ready).toBe(true));
      env.window.__zw.begin();
      // Ten 300 Hz frames (33.33 ms total) execute exactly two 1/60 s fixed simulation steps.
      env.raf(1000);
      for (let i = 1; i <= 10; i++) env.raf(1000 + (i * 10) / 3);
      expect(dts).toHaveLength(2);
      expect(dts[0]).toBeCloseTo(1 / 60, 5);
      expect(dts[1]).toBeCloseTo(1 / 60, 5);
      // Hiding the tab pauses, suspends audio, and prevents a 5-second jump or frame spike on return.
      env.window.__test.wake();
      env.dom.hidden = true;
      env.dispatchDoc("visibilitychange");
      expect(env.window.__zw.look().phase).toBe("paused");
      expect(env.suspended).toHaveBeenCalledTimes(1);
      expect(env.disconnected).toHaveBeenCalled();
      env.dom.hidden = false;
      env.dispatchDoc("visibilitychange");
      env.window.__test.resume();
      expect(env.resumed).toHaveBeenCalledTimes(1);
      env.raf(6033.333);
      expect(dts).toHaveLength(2);
      expect(Math.max(0, ...env.window.__zw.frames())).toBeLessThan(100);
      env.raf(6050);
      expect(dts).toHaveLength(3);
    } finally {
      env.close();
    }
  });

  it.each([60, 144, 300])("draws smooth motion at %i Hz and keeps the old update arguments", async (hz) => {
    const env = await runtime({ depth: "3d" });
    try {
      let steps = 0;
      env.window.Zoawu.game({ create() {}, update(w: { camera: { position: { x: number } } }, Z: { W: number }, dt: number) {
        expect(Z.W).toBe(720);
        expect(w.camera.position.x).toBeCloseTo(steps / 60, 9);
        steps++;
        w.camera.position.x += dt;
      } });
      await vi.waitFor(() => expect(env.window.__zw.ready).toBe(true));
      env.window.__zw.begin();
      for (let i = 0; i <= hz; i++) env.raf(1000 + i * 1000 / hz);
      expect(env.window.__zw.faults).toEqual([]);
      expect(steps).toBe(60);
      const lead = Math.ceil(hz / 60);
      for (let i = lead + 1; i <= hz; i++) expect(env.rendered.mock.calls[i]![0] - env.rendered.mock.calls[i - 1]![0]).toBeCloseTo(1 / hz, 9);
    } finally {
      env.close();
    }
  });

  it("shows a thing that is put elsewhere there at once, not on its way", async () => {
    const env = await runtime({ depth: "3d" });
    try {
      let step = 0;
      env.window.Zoawu.game({ create() {}, update(w: { camera: { position: { x: number } } }) { w.camera.position.x = ++step % 2 ? 0 : 30; } });
      await vi.waitFor(() => expect(env.window.__zw.ready).toBe(true));
      env.window.__zw.begin();
      for (let i = 0; i <= 60; i++) env.raf(1000 + (i * 1000) / 144);
      expect(step).toBeGreaterThan(20);
      expect(new Set(env.rendered.mock.calls.map((c) => Math.round(c[0] as number)))).toEqual(new Set([0, 30]));
    } finally {
      env.close();
    }
  });

  it("handles keys, mouse and multi-finger touch together, leaving the screen, and sound limits", async () => {
    const gate = Promise.withResolvers<Buffer>();
    const env = await runtime({ sounds: [croak] }, { coarse: true, takes: { croak: { wav: wav(0.2).toString("base64"), model: "m", license: "apache_2_0", sha256: "h" } }, decodeGate: gate.promise });
    try {
      const Z = env.window.__test.Z as { keys: Record<string, boolean>; pointer: { x: number; y: number; down: boolean }; on: (k: string, fn: (...a: unknown[]) => void) => void; pad: (n: string[]) => void; sound: (n: string) => void };
      env.window.__zw.begin();
      // Sound never starts before a user gesture.
      Z.sound("tap");
      expect(env.audioCount()).toBe(0);

      // Keys from two bindings stay held until both release.
      env.dispatchWin("keydown", { code: "ArrowLeft", repeat: false, preventDefault() {} });
      env.dispatchWin("keydown", { code: "KeyA", repeat: false, preventDefault() {} });
      expect(env.audioCount()).toBe(1);
      env.dispatchWin("keyup", { code: "KeyA" });
      expect(Z.keys.left).toBe(true);
      env.dispatchWin("keyup", { code: "ArrowLeft" });
      expect(Z.keys.left).toBe(false);

      // Multi-finger: holding a pad button with finger 1 while tapping the stage with finger 2 (isPrimary: false).
      const taps: unknown[][] = [];
      Z.on("tap", (x, y) => taps.push([x, y]));
      Z.pad(["left"]);
      const padBtn = env.getEl("pad").querySelectorAll("button")[0]!;
      padBtn.onpointerdown?.({ pointerId: 1, isPrimary: true, preventDefault() {} });
      expect(Z.keys.left).toBe(true);
      const stage = env.getEl("stage");
      stage.dispatch("pointerdown", { pointerId: 2, isPrimary: false, pointerType: "touch", button: 0, clientX: 200, clientY: 300 });
      stage.dispatch("pointerup", { pointerId: 2, isPrimary: false, pointerType: "touch", button: 0, clientX: 200, clientY: 300 });
      expect(taps).toHaveLength(1);
      // Right mouse click is ignored; finger leaving the screen clamps coordinates and never fires a bogus tap.
      stage.dispatch("pointerdown", { pointerId: 9, isPrimary: true, pointerType: "mouse", button: 2, clientX: 100, clientY: 100 });
      expect(Z.pointer.down).toBe(false);
      stage.dispatch("pointerdown", { pointerId: 3, isPrimary: true, pointerType: "touch", button: 0, clientX: 100, clientY: 100 });
      stage.dispatch("pointermove", { pointerId: 3, isPrimary: true, pointerType: "touch", clientX: -500, clientY: 5000 });
      expect(Z.pointer.x).toBe(0);
      expect(Z.pointer.y).toBe(env.window.__test.H);
      stage.dispatch("pointercancel", { pointerId: 3, isPrimary: true, clientX: -500, clientY: 5000 });
      expect(Z.pointer.down).toBe(false);
      expect(taps).toHaveLength(1);
      env.dispatchWin("blur");
      expect(Z.keys.left).toBe(false);

      // Sound never piles up: 12 simultaneous voices cap the 13th, and un-decoded custom sounds coalesce to one play.
      for (const s of ["tap", "coin", "good", "pop", "hit", "boom", "whoosh", "shoot", "power", "step", "slide", "clink"]) Z.sound(s);
      env.oscillated.mockClear();
      Z.sound("jump");
      expect(env.oscillated).not.toHaveBeenCalledWith(260, 1);
      env.audio.currentTime = 2;
      Z.sound("jump");
      expect(env.oscillated).toHaveBeenCalledWith(260, 2);
      for (let i = 0; i < 5; i++) { env.audio.currentTime += 0.05; Z.sound("croak"); }
      gate.resolve(wav(0.2));
      await vi.waitFor(() => expect(env.played).toHaveBeenCalledTimes(1));
      expect(env.played).toHaveBeenCalledWith(wav(0.2));

      Z.on("drag", () => env.window.__test.over(true));
      stage.dispatch("pointerdown", { pointerId: 4, isPrimary: true, pointerType: "mouse", button: 0, clientX: 100, clientY: 100 });
      stage.dispatch("pointermove", { pointerId: 4, isPrimary: true, pointerType: "mouse", clientX: 200, clientY: 100 });
      expect(env.window.__zw.look().phase).toBe("over");
      expect(env.window.__zw.faults).toEqual([]);
    } finally {
      env.close();
    }
  });

  it("opens level by level, keeps the stars, and is played with a gamepad", async () => {
    const pad = { connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })), axes: [0, 0] };
    const env = await runtime({ levels: 3, depth: "3d" }, { pads: [pad] });
    try {
      const Z = env.window.__test.Z as { stage: number; win: (stars?: number) => void; lose: () => void; keys: Record<string, boolean> };
      const zw = env.window.__zw as typeof env.window.__zw & { back: () => boolean };
      env.window.Zoawu.game({ create() {}, update() {} });
      await vi.waitFor(() => expect(zw.ready).toBe(true));
      const phase = () => zw.look().phase;
      zw.begin();
      expect(Z.stage).toBe(1);
      Z.lose();
      zw.begin();
      expect(Z.stage).toBe(1); // what was lost is played again
      Z.win(2);
      zw.begin();
      expect(Z.stage).toBe(2);
      Z.win(9);
      expect(JSON.parse(env.stored.get(`${design().id}.stars`)!)).toEqual([2, 3]);
      expect(zw.back()).toBe(true);
      expect(phase()).toBe("title");
      expect(zw.back()).toBe(false);
      zw.begin();
      expect(Z.stage).toBe(3); // the menu does not lose the next one

      env.raf(2000);
      pad.axes[0] = -1; env.raf(2016);
      expect(Z.keys.left).toBe(true);
      pad.axes[0] = 0; env.raf(2032);
      expect(Z.keys.left).toBe(false);
      pad.buttons[9]!.pressed = true; env.raf(2048);
      expect(phase()).toBe("paused");
      env.raf(2064);
      expect(phase()).toBe("paused"); // held is not pressed again
      pad.buttons[9]!.pressed = false; env.raf(2080);
      pad.buttons[9]!.pressed = true; env.raf(2096);
      expect(phase()).toBe("play");
      expect(zw.faults).toEqual([]);
    } finally {
      env.close();
    }
  });

  it("keeps best score when storage refuses writes, renders sharply on dense/zero screens, and surfaces faults and blank draws", async () => {
    const dense = await runtime({ shape: "landscape", pixel: true }, { width: 1440, height: 900, dpr: 2, refuseWrites: true, blankCanvas: true });
    const zero = await runtime({ depth: "3d" }, { width: 0, height: 0, blankCanvas: true });
    const noStart = await runtime();
    try {
      expect(dense.window.__test.K).toBe(2.5);
      expect(dense.rootEl.classes.has("pixel")).toBe(true);
      // Storage refuses setItem while getItem returns null: best score still stays for the session.
      const Z = dense.window.__test.Z as { add: (n: number) => void; best: number };
      dense.window.__zw.begin();
      Z.add(42);
      dense.window.__test.over(false);
      expect(Z.best).toBe(42);
      // Standalone fault shows #fault banner and stops play.
      dense.window.__zw.begin();
      Z.add(17);
      dense.window.__test.fault(new Error("broken step"));
      expect(dense.getEl("fault").hidden).toBe(false);
      expect(dense.getEl("fault").textContent).toContain("broken step");
      expect(dense.window.__zw.look().phase).toBe("paused");
      dense.window.__test.resume();
      expect(dense.window.__zw.look()).toMatchObject({ phase: "play", round: 2, score: 17 });

      expect(Number.isFinite(zero.window.__test.W) && zero.window.__test.W > 0).toBe(true);
      expect(Number.isFinite(zero.window.__test.H) && zero.window.__test.H > 0).toBe(true);
      zero.window.Zoawu.game({ create() {}, update() {} });
      await vi.waitFor(() => expect(zero.window.__zw.ready).toBe(true));
      expect(await zero.window.__zw.drawn()).toBe(false);
      // Load without Zoawu.game reports a fault.
      noStart.dispatchWin("load");
      expect(noStart.window.__zw.faults[0]).toMatch(/did not start/i);
    } finally {
      dense.close();
      zero.close();
      noStart.close();
    }
  });

  it("fixes phone preview sizing, accessibility, freeze watchdog, and restart notices in the Studio room", () => {
    const arcadeCss = readFileSync("apps/studio-ui/src/arcade/arcade.css", "utf8");
    const arcadeTsx = readFileSync("apps/studio-ui/src/arcade/Arcade.tsx", "utf8");
    const chatTsx = readFileSync("apps/studio-ui/src/play/Chat.tsx", "utf8");
    const partsTsx = readFileSync("apps/studio-ui/src/shared/parts.tsx", "utf8");
    const shellCss = readFileSync("packages/engine-adapters/templates/web-game/shell.css", "utf8");
    // Phone preview fits inside its container without collapsing landscape or distorting portrait.
    expect(arcadeCss).toContain(".arcade-fit");
    expect(arcadeCss).toMatch(/\.arcade-device\[data-on="phone"\]\s*\{[^}]*min\(100cqw, calc\(100cqh \* 9 \/ 19\.5\)\)/);
    expect(arcadeCss).toMatch(/\.arcade-device\[data-on="phone"\]\[data-shape="landscape"\]\s*\{[^}]*min\(100cqw, calc\(100cqh \* 19\.5 \/ 9\)\)/);
    expect(arcadeCss).not.toMatch(/\.arcade-device\s*\{[^}]*container-type:\s*size/);
    // Keyboard, screen reader, frozen iframe watchdog, and daemon reconnect handling in Arcade/Chat/Slider.
    expect(arcadeTsx).toContain('role="toolbar" aria-label="Game preview"');
    expect(arcadeTsx).toContain('<legend className="only-heard">Look and sound</legend>');
    expect(arcadeTsx).toContain("The game did not start or froze.");
    expect(arcadeTsx).toContain("settled(UNREACHABLE)");
    expect(arcadeTsx).toContain('event.key !== "Escape"');
    expect(chatTsx).toContain("It was stopped before it was done.");
    expect(partsTsx).toContain('querySelector("input")?.disabled');
    // Notch-safe pad, scrollable landscape card, and pixelated canvas CSS.
    expect(shellCss).toContain(".pixel #stage canvas { image-rendering: pixelated; }");
    expect(shellCss).toMatch(/#pad\s*\{[^}]*safe-area-inset-left/);
    expect(shellCss).toMatch(/#card\s*\{[^}]*overflow-y:\s*auto/);
  });
});

describe("the script of a light game", () => {
  it("is changed only where the words stand once", () => {
    expect(edited("a b a", [{ find: "b", put: "$& c" }])).toEqual({ code: "a $& c a", wrong: [] });
    expect(edited("a b a", [{ find: "a", put: "x" }, { find: "z", put: "x" }])).toMatchObject({ code: "a b a", wrong: [expect.stringContaining("more than once"), expect.stringContaining("not stand")] });
  });
  it("is read before it is tried", async () => {
    expect(await codeProblems(game)).toEqual([]);
    expect((await codeProblems({ ...game, code: `${FLAT}\nlet = ;` }))[0]).toContain("Line");
    expect(await codeProblems({ code: "const update = 1;", design: design({ art: ["no-such-thing"], goals: [{ say: "Ten stars", stat: "stars", count: 10 }] }) })).toEqual([
      expect.stringContaining("never called"), expect.stringContaining("no bot"), expect.stringContaining("no ready picture"), expect.stringContaining("never shows it"), expect.stringContaining('Z.count("stars")'),
    ]);
  });
  it("begins from what is known of its kind, in English and Turkish", () => {
    const first = (wish: string) => recipesFor(wish)[0]?.kind;
    expect(first("An endless runner in a neon city")).toBe("endless runner");
    expect(first("Şeker eşleştirme oyunu")).toBe("match and merge puzzle");
    expect(first("Kule savunma oyunu")).toBe("tower defence");
    expect(first("Yılan oyunu yap")).toBe("snake, grow and eat");
    expect(recipesFor("Something quiet")).toEqual([]);
    expect(recipesFor(RECIPES.map((r) => r.kind).join(" ")).length).toBe(2);
  });
});
