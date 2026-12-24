import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemorySecretVault, SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { Arcade, LIGHT_QUESTIONS, type ArcadeHands } from "../../services/local-daemon/src/arcade/arcade.js";
import { RECIPES, recipesFor } from "../../services/local-daemon/src/arcade/recipes.js";
import type { ArcadeTrial } from "../../services/local-daemon/src/arcade/tester.js";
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

function make(hands: Partial<ArcadeHands> = {}) {
  const engine = { getProject: () => ({ project_id: "p" }), getProjectPathBroker: () => new SafePathBroker(root), vault: new MemorySecretVault() } as unknown as ZoawuEngine;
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
  return { arcade: new Arcade(engine, home, all), hands: all };
}

describe("the way of a light game", () => {
  it("asks first, then writes, plays, looks and packs, and tells all of it", async () => {
    const { arcade, hands } = make();
    arcade.hear("p", { ask: "A jumper", mind });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p")).toMatchObject({ now: null, problem: null, asks: [{ ask: LIGHT_QUESTIONS[0]!.ask }], files: [] });
    await arcade.answered("p", [{ ask: LIGHT_QUESTIONS[0]!.ask, answer: "Level by level" }]);
    expect(hands.write.mock.calls[0]).toMatchObject([{ ask: expect.stringContaining("Level by level") }, {}]);
    const state = arcade.state("p");
    expect(state.went.map((w) => w.step)).toEqual(["write", "try", "look", "export"]);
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

  it("has faults put right until it holds, and says so when it does not", async () => {
    let tries = 0;
    const { arcade, hands } = make({ ask: vi.fn(async () => []), play: vi.fn(async () => (++tries < 3 ? breaks("On a phone: it fell") : holds)), change: vi.fn(async () => say(`${tries}`)) });
    await arcade.wish("p", { ask: "A jumper", mind });
    expect(arcade.state("p").problem).toBeNull();
    expect(hands.change.mock.calls[0]![2]).toContain("it fell");

    const never = make({ play: vi.fn(async () => breaks("On a phone: it fell")), change: vi.fn(async () => say("no")) });
    await never.arcade.wish("p", { ask: "Make it red", mind });
    expect(never.arcade.state("p").problem).toContain("still has faults");
    expect(never.hands.play).toHaveBeenCalledTimes(4);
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
    });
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
