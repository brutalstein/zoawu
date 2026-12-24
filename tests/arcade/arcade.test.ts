import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser } from "playwright-core";
import { ArcadeDesignSchema } from "@zoawu/contracts";
import { MemorySecretVault, SafePathBroker, type SecretVault, type ZoawuEngine } from "@zoawu/core";
import { webGame } from "@zoawu/engine-adapters";
import { Arcade, LIGHT_QUESTIONS, type ArcadeHands } from "../../services/local-daemon/src/arcade/arcade.js";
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
  const element = { style: { setProperty() {} }, addEventListener() {}, setAttribute() {}, querySelector: () => ({ style: {} }) };
  const window = { AudioContext: function () { return audio; } };
  const dom = { documentElement: element, getElementById: () => element, addEventListener() {} };
  runInNewContext(scripts[0]! + scripts[2]!.replace("  window.Zoawu =", "  window.play = (name) => { wake(); Z.sound(name); };\n  window.Zoawu ="), {
    window, parent: window, document: dom, atob, innerWidth: 900, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ getPropertyValue: () => "" }),
  });
  return { play: (window as typeof window & { play: (id: string) => void }).play, oscillated, played };
}

const persistentVault = (): SecretVault => Object.assign(new MemorySecretVault(), { backendName: "test-persistent-vault" });

function make(hands: Partial<ArcadeHands> = {}, vault: SecretVault = new MemorySecretVault()) {
  const roots = new Map<string, string>([["p", root]]);
  const engine = {
    getProject: (id: string) => ({ project_id: id }),
    getProjectPathBroker: (id: string) => {
      const dir = roots.get(id) ?? path.join(home, `game-${id}`);
      roots.set(id, dir);
      return new SafePathBroker(dir);
    },
    vault,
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
  return { arcade: new Arcade(engine, home, all), hands: all };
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
    await expect(clash).rejects.toMatchObject({ code: "PLAY_BUSY" });
    await first;
    await queued;
    await vi.waitFor(() => expect(seenMain).toBe("#112233"));
    await vi.waitFor(() => expect(arcade.busy("p")).toBe(false));
    expect(arcade.state("p").design?.colors.main).toBe("#112233");
    expect(arcade.state("p").design?.music.bpm).toBe(originalBpm);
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
