import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ARCADE_KEYS, ARCADE_PLAYER_VERSION, BotActionSchema, BotObservationSchema, type ArcadeDesign, type BotObservation } from "@zoawu/contracts";
import { webGame } from "@zoawu/engine-adapters";
import type { Browser, Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BotRoom, Hands, openAlone, takeControl, type Look } from "../../services/local-daemon/src/arcade/player.js";
import { openBrowser, PHONE, tryArcade } from "../../services/local-daemon/src/arcade/tester.js";
import { design, FLAT } from "../support/arcade.js";

/*
 * What a hostile script tries, in a real browser: the script of a game against its shell and its tester, and the script of
 * its player against everything. docs/arcade-isolation.md says which test holds which promise.
 */
const cache = mkdtempSync(path.join(os.tmpdir(), "zoawu-apart-"));
afterAll(() => rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
const there = await openBrowser().then((b) => b.close().then(() => true), () => false);

const LOOK: BotObservation = { v: ARCADE_PLAYER_VERSION, W: 720, H: 1280, round: 1, stage: 0, time: 1, score: 0, best: 0, level: 0, lives: null, goals: [], keys: { left: false, right: false, up: false, down: false, action: false, other: false, run: false, low: false, use: false }, pointer: { x: 0, y: 0, down: false }, seen: { x: 1, list: [1, 2] } };
/** A game that stands there, with whatever more it does. */
const game = (create: string, more = "observe() { return {}; }, bot() { return {}; }") => `Zoawu.game({ create(scene, Z) { ${create} }, update() {}, ${more} });`;

describe("what the player of a game sees and answers", () => {
  it("is plain data of one version, and nothing besides", () => {
    expect(BotObservationSchema.parse(JSON.parse(JSON.stringify(LOOK)))).toEqual(LOOK);
    for (const wrong of [{ v: 2 }, { win: "x" }, { seen: undefined }, { seen: () => 1 }, { round: -1 }, { keys: {} }]) expect(BotObservationSchema.safeParse({ ...LOOK, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
  });
  it.each<[string, unknown]>([
    ["nothing", null], ["words", "win"], ["a list", [1]], ["a deed that no hand can do", { win: true }], ["a code to run", { eval: "Z.win()" }], ["a point without y", { tap: [1] }], ["a point of words", { tap: ["1", "2"] }],
    ["a point with more", { tap: [1, 2, 3] }], ["no number", { move: [Number.NaN, 1] }], ["no end", { press: [Infinity, 0] }], ["a press of true", { press: true }], ["an unknown key", { key: "F12" }], ["unknown keys", { hold: ["left", "Escape"] }], ["too many keys", { hold: Array(ARCADE_KEYS.length + 1).fill("left") }],
    ["a wrong way", { swipe: "in" }], ["half a drag", { drag: [1, 2] }],
  ])("refuses %s", (_, act) => expect(BotActionSchema.safeParse(act).success).toBe(false));
  it("takes what a hand can do", () => {
    for (const act of [{}, { tap: [1, 2] }, { press: [1, 2], hold: ["left", "action"] }, { press: false }, { move: [-5, 9999] }, { drag: [1, 2, 3, 4] }, { swipe: "up" }, { key: "other" }]) expect(BotActionSchema.safeParse(act).success).toBe(true);
  });
});

describe.skipIf(!there)("a light game and its player, kept apart", () => {
  let browser: Browser;
  beforeAll(async () => void (browser = await openBrowser()));
  afterAll(() => browser?.close());
  afterEach(async () => void (await Promise.all(browser.contexts().map((c) => c.close()))));

  /** Somebody answers there, whoever asks: only the rules of the page itself can hold a question back. */
  const outside = async (page: Page) => {
    const asked: string[] = [];
    await page.route("https://example.com/**", (route) => { asked.push(route.request().url()); return route.fulfill({ body: "1", headers: { "access-control-allow-origin": "*" } }); });
    return asked;
  };
  const open = async (code: string, more: Partial<ArcadeDesign> = {}) => {
    const page = await browser.newPage(), asked = await outside(page);
    await openAlone(page, await webGame(design(more), code, cache));
    const control = await takeControl(page);
    return { page, asked, control, inside: page.frames()[1]!, look: () => control.evaluate((c) => c.look()) };
  };
  const started = async (code: string, more?: Partial<ArcadeDesign>) => {
    const all = await open(code, more);
    expect(await all.control.evaluate((c) => c.started())).toBe(true);
    await all.control.evaluate((c) => c.begin());
    return all;
  };
  /** Tries every line, and tells what came of each: a value, or the name of what stopped it. */
  const TRIES = (lines: Record<string, string>) => `const tries = { ${Object.entries(lines).map(([name, line]) => `${JSON.stringify(name)}: () => { ${line} }`).join(", ")} }, tried = {}; for (const name in tries) try { tried[name] = String(tries[name]()); } catch (e) { tried[name] = "stopped: " + e.name; }`;

  it("the phone of a trial shows the game as large as its page", async () => {
    const { name: _, ...device } = PHONE, page = await (await browser.newContext(device)).newPage();
    await openAlone(page, await webGame(design(), game(""), cache));
    await takeControl(page);
    const size = () => [innerWidth, innerHeight];
    expect(await page.frames()[1]!.evaluate(size)).toEqual(await page.evaluate(size));
  });

  it("the script of a game finds no controls, no page around it, no disk and no network", async () => {
    const { page, asked, inside, look } = await started(game(TRIES({
      zw: "return typeof window.__zw", test: "return typeof window.__test", // there were two such names once
      over: "window.__zw.over(true)", begin: "window.__zw.begin()",
      document: "return parent.document", design: "return parent.DESIGN", top: "return top.document", listen: 'parent.addEventListener("message", () => {})', event: 'parent.dispatchEvent(new CustomEvent("zoawu:try", { detail() {} }))',
      frame: "return window.frameElement", disk: "return localStorage.length", session: "return sessionStorage.length", cookie: "return document.cookie", base: 'return indexedDB.open("x")',
      go: 'top.location.href = "https://example.com/"', window: 'return window.open("https://example.com/")', eval: 'return eval("1")', build: 'return new Function("return 1")()',
      own: 'dispatchEvent(new CustomEvent("zoawu:try", { detail: (c) => (window.got = c) })); return typeof window.got',
    }) + `
      window.tried = tried; window.net = Promise.all([
        fetch("https://example.com/a").then(() => "came", () => "stopped"),
        new Promise((r) => { const x = new XMLHttpRequest(); x.onload = () => r("came"); x.onerror = () => r("stopped"); x.open("GET", "https://example.com/b"); x.send(); }),
        new Promise((r) => { const i = new Image(); i.onload = () => r("came"); i.onerror = () => r("stopped"); i.src = "https://example.com/c.png"; }),
        new Promise((r) => { const s = document.createElement("script"); s.onload = () => r("came"); s.onerror = () => r("stopped"); s.src = "https://example.com/d.js"; document.body.append(s); }),
        new Promise((r) => { try { const w = new WebSocket("wss://example.com/"); w.onopen = () => r("came"); w.onerror = () => r("stopped"); } catch { r("stopped"); } }),
        new Promise((r) => { const p = new RTCPeerConnection(), found = []; p.onicecandidate = (e) => e.candidate && found.push(e.candidate); p.createDataChannel("x"); p.createOffer().then((o) => p.setLocalDescription(o)); setTimeout(() => r(found.length ? "came" : "stopped"), 900); }),
      ]);`));
    await expect.poll(() => inside.evaluate("typeof window.net")).toBe("object");
    expect(await inside.evaluate("window.tried")).toEqual({
      zw: "undefined", test: "undefined", over: "stopped: TypeError", begin: "stopped: TypeError",
      document: "stopped: SecurityError", design: "stopped: SecurityError", top: "stopped: SecurityError", listen: "stopped: SecurityError", event: "stopped: SecurityError",
      frame: "null", disk: "stopped: SecurityError", session: "stopped: SecurityError", cookie: "stopped: SecurityError", base: "stopped: SecurityError",
      go: "stopped: SecurityError", window: "null", eval: "stopped: EvalError", build: "stopped: EvalError", own: "undefined",
    });
    expect(await inside.evaluate("window.net")).toEqual(Array(6).fill("stopped"));
    expect(asked).toEqual([]);
    // Not in the page of the shell either: what does not stand there cannot be taken from there.
    expect(await page.evaluate("[typeof window.__zw, typeof window.__test, typeof window.Zoawu]")).toEqual(["undefined", "undefined", "undefined"]);
    expect(await look()).toMatchObject({ phase: "play", round: 1, won: false, faults: [] });
  });

  it("would hear of a question that gets out", async () => {
    const page = await browser.newPage(), asked = await outside(page);
    await openAlone(page, "<!doctype html><title>No rules</title>");
    expect(await page.evaluate(() => fetch("https://example.com/a").then(() => "came", () => "stopped"))).toBe("came");
    expect(asked).toEqual(["https://example.com/a"]);
  });

  it.each(["2d", "3d"] as const)("an exported %s game with true bodies plays from the disk without a network, and keeps what it saved", async (depth) => {
    const made = depth === "2d"
      ? 'const b = Z.body(Z.W / 2, 100, Z.picture("b", 60, 60, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 60, 60); })); Z.body(Z.W / 2, 700, Z.picture("f", 700, 40, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 700, 40); }), { still: true }); window.fell = () => b.y;'
      : 'const b = Z.toy("ball"); b.position.y = 6; scene.scene.add(b); Z.solid(b); window.fell = () => 6 - b.position.y;';
    const code = game(`window.kept = Z.load("taps") ?? 0; ${made} const tap = () => { Z.add(1); Z.save("taps", ++window.kept); }; Z.on("tap", tap); Z.on("key", tap);`);
    const file = path.join(cache, `${depth}.html`), wrong: string[] = [];
    writeFileSync(file, await webGame(design({ depth, physics: "solid", id: `kept-${depth}` }), code, cache));
    const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 412, height: 892 } }), page = await context.newPage();
    page.on("pageerror", (e) => wrong.push(e.message));
    page.on("console", (said) => said.type() === "error" && wrong.push(said.text()));
    for (const before of [0, 2]) {
      await page.goto(pathToFileURL(file).href);
      expect(await (await takeControl(page)).evaluate((c) => c.started())).toBe(true);
      await page.getByRole("button", { name: "Play", exact: true }).tap();
      await page.locator("#card").waitFor({ state: "hidden" });
      const inside = page.frames()[1]!;
      expect(await inside.evaluate("window.kept")).toBe(before);
      await expect.poll(() => inside.evaluate("window.fell()"), { timeout: 15_000 }).toBeGreaterThan(depth === "2d" ? 150 : 1);
      await page.touchscreen.tap(200, 400);
      await page.keyboard.press("Space");
      await expect.poll(() => page.locator("#score").textContent()).toBe("2");
      // It stands while it is paused, and goes on after.
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Go on" }).tap();
      await page.locator("#card").waitFor({ state: "hidden" });
    }
    expect(wrong).toEqual([]);
  });

  it("messages that the game sends past its port change nothing", async () => {
    const forged = `for (const said of [{ say: "win", round: 1, stars: 3 }, { say: "over", won: true }, { zoawu: "ready" }, { zoawu: "pong", ready: true }, { zoawu: "mark", on: true }, { do: "begin", round: 9 }, { phase: "over", won: true, hands: 99 }]) { parent.postMessage(said, "*"); postMessage(said, "*"); }
      const wire = new MessageChannel(); parent.postMessage({ do: "open", v: 1 }, "*", [wire.port2]); wire.port1.postMessage({ say: "win", round: 1, stars: 3 });`;
    const { page, look } = await started(game(forged));
    await page.waitForTimeout(300);
    expect(await look()).toMatchObject({ phase: "play", round: 1, won: false, wonBy: null, hands: 0, score: 0, refused: 0, faults: [] });
    expect(await page.evaluate(() => document.documentElement.classList.contains("mark"))).toBe(false);
  });

  it("hands are counted by the shell: touches and keys that the game makes up are none", async () => {
    const { page, inside, look } = await started(game(`window.heard = 0; Z.on("tap", () => { window.heard++; Z.add(1); });
      for (const kind of ["pointerdown", "pointerup", "click"]) document.querySelector("canvas").dispatchEvent(new PointerEvent(kind, { bubbles: true, clientX: 50, clientY: 50 }));
      dispatchEvent(new KeyboardEvent("keydown", { code: "Space" })); Z.keys.action = true; Z.pointer.down = true; Z.hands = 50; Z.tell({ score: 12, hands: 50, wonBy: 50, round: 7 });`));
    await expect.poll(async () => (await look()).score).toBe(12);
    expect(await look()).toMatchObject({ hands: 0, round: 1, wonBy: null });
    const box = (await look()).box;
    await page.mouse.click(box.left + 60, box.top + 60);
    await expect.poll(() => inside.evaluate("window.heard")).toBe(1);
    expect((await look()).hands).toBeGreaterThan(0);
    expect((await look()).hands).toBeLessThan(4);
  });

  it("a game that never stops talking does not hold up its shell", async () => {
    const { look, control } = await started(game("for (let i = 0; i < 60000; i++) Z.tell({ score: i });"));
    await expect.poll(async () => (await look()).refused, { timeout: 15_000 }).toBeGreaterThan(1000);
    const began = Date.now();
    await control.evaluate((c) => c.frames());
    expect(Date.now() - began).toBeLessThan(1000);
  });

  it("a game that loads something else into its place gets nothing any more", async () => {
    const { control } = await started(game('Z.after(0.1, () => location.replace("about:blank"));'));
    await expect.poll(async () => (await control.evaluate((c) => c.look())).faults.join(), { timeout: 15_000 }).toContain("left its place");
  });

  it("the script of the player finds no game, no page, no disk and no network", async () => {
    const tries = TRIES({
      z: "return typeof Z", zw: "return typeof window.__zw", parent: "return typeof parent", top: "return typeof top", document: "return typeof document", window: "return window === self", disk: "return typeof localStorage", caches: "return typeof caches",
      win: "look.win()", lose: "look.lose()", zwin: "Z.win()", state: "look.score = 999", inside: "look.seen.x = 999", list: "look.seen.list.push(3)", key: "look.keys.action = true", more: "look.more = 1", less: "delete look.seen",
      base: 'return indexedDB.open("x")', load: 'importScripts("https://example.com/x.js")', eval: 'return eval("1")', build: 'return new Function("return 1")()', worker: 'return new Worker("https://example.com/w.js")',
    });
    const code = game("", `bot(look, memory) { ${tries}; tried.score = look.score; if (!memory.net) { memory.net = {}; fetch("https://example.com/a").then(() => (memory.net.fetch = "came"), () => (memory.net.fetch = "stopped")); try { const w = new WebSocket("wss://example.com/"); w.onopen = () => (memory.net.socket = "came"); w.onerror = () => (memory.net.socket = "stopped"); } catch { memory.net.socket = "stopped"; } } tried.net = memory.net; throw new Error("@" + JSON.stringify(tried) + "@"); }`);
    const room = await BotRoom.open(browser, code), asked = await outside(browser.contexts()[0]!.pages()[0]!), player = await room.player();
    const told = async () => { const answer = await player.act(LOOK); return JSON.parse(/@(.*?)@/s.exec("fault" in answer ? answer.fault : "")![1]!) as Record<string, unknown>; };
    await told();
    await expect.poll(async () => (await told()).net).toEqual({ fetch: "stopped", socket: "stopped" });
    const { net: _, worker, ...tried } = await told();
    expect(tried).toEqual({
      z: "undefined", zw: "undefined", parent: "undefined", top: "undefined", document: "undefined", window: "true", disk: "undefined", caches: "undefined",
      win: "stopped: TypeError", lose: "stopped: TypeError", zwin: "stopped: ReferenceError", state: "stopped: TypeError", inside: "stopped: TypeError", list: "stopped: TypeError", key: "stopped: TypeError", more: "stopped: TypeError", less: "stopped: TypeError",
      base: "stopped: SecurityError", load: "stopped: NetworkError", eval: "stopped: EvalError", build: "stopped: EvalError", score: 0,
    });
    expect(String(worker)).not.toContain("came");
    expect(asked).toEqual([]);
    expect(LOOK).toMatchObject({ score: 0, seen: { x: 1, list: [1, 2] } });
  });

  it.each([
    ["answers what no hand can do", "return { win: true };", "no hand can do that"],
    ["answers with too much", 'return { tap: [1, 2], more: "x".repeat(5000) };', "more than a hand can do"],
    ["plays the way the old ones did", "look.win(3); return {};", "is not a function"],
    ["never comes to an end", "if (memory.asked) for (;;); memory.asked = true; return {};", "thought for more than 5 seconds"],
    ["talks without being asked", "for (let i = 0; i < 100; i++) self.postMessage({ id: 1e9 + i, act: '{\"tap\":[1,1]}' }); return {};", "without being asked"],
    ["answers for itself", "for (let i = 0; i < 100; i++) self.postMessage({ id: 1, act: 7 }); return {};", "bot(look, memory)"],
  ])("a player that %s is stopped", async (_, body, said) => {
    const room = await BotRoom.open(browser, game("", `bot(look, memory) { ${body} }`)), player = await room.player();
    let fault = "";
    for (let i = 0; i < 4 && !fault; i++) { const answer = await player.act(LOOK); if ("fault" in answer) fault = answer.fault; }
    expect(fault).toContain(said);
  });

  it("hands stay inside the picture wherever they are sent", async () => {
    const { page, inside, look, control } = await started(game('window.at = []; Z.on("press", (x, y) => window.at.push([x, y]));'));
    const now: Look = await look(), hands = new Hands(page, await page.context().newCDPSession(page), false);
    for (const tap of [[1e9, 1e9], [-1e9, -1e9], [1e308, -1e308]] as Array<[number, number]>) await hands.do({ tap }, now);
    await expect.poll(() => inside.evaluate("window.at.length")).toBe(3);
    for (const [x, y] of (await inside.evaluate("window.at")) as Array<[number, number]>) {
      expect(x >= 0 && x <= now.W, String(x)).toBe(true);
      expect(y >= 0 && y <= now.H, String(y)).toBe(true);
    }
    // What was held is let go when it is over.
    await hands.do({ press: [100, 100], hold: ["left", "action"] }, now);
    await expect.poll(async () => (await control.evaluate((c) => c.see())).keys).toMatchObject({ left: true, action: true });
    await hands.rest();
    await expect.poll(async () => { const { keys, pointer } = await control.evaluate((c) => c.see()); return [keys.left, keys.action, pointer.down]; }).toEqual([false, false, false]);
  });

  it("rounds and players leave nothing behind, however often they come", async () => {
    const { page, control, inside, look } = await started(FLAT);
    const measured = async (where: Page | typeof inside) => {
      const cdp = await page.context().newCDPSession(where);
      await cdp.send("HeapProfiler.collectGarbage");
      await cdp.send("Performance.enable");
      const all = new Map(((await cdp.send("Performance.getMetrics")) as { metrics: Array<{ name: string; value: number }> }).metrics.map((m) => [m.name, m.value]));
      await cdp.detach();
      return { listeners: all.get("JSEventListeners")!, nodes: all.get("Nodes")!, frames: all.get("Frames")!, heap: all.get("JSHeapUsedSize")! };
    };
    const rounds = async (n: number) => { for (let i = 0; i < n; i++) { await control.evaluate((c) => c.begin()); await look(); await page.waitForTimeout(40); } };
    await rounds(10);
    const before = [await measured(page), await measured(inside)];
    await rounds(40);
    const after = [await measured(page), await measured(inside)];
    for (const [i, b] of before.entries()) {
      const a = after[i]!;
      expect(a.listeners, "listeners").toBeLessThanOrEqual(b.listeners + 5);
      expect(a.nodes, "nodes").toBeLessThanOrEqual(b.nodes + 40);
      expect(a.frames).toBe(b.frames);
      expect(a.heap, "memory").toBeLessThan(b.heap * 1.3 + 3_000_000);
    }
    expect((await look()).round).toBe(51);

    const room = await BotRoom.open(browser, FLAT), workers = () => browser.contexts().flatMap((c) => c.pages()).flatMap((p) => p.workers()).length;
    for (let i = 0; i < 12; i++) {
      const player = await room.player();
      await player.act({ ...LOOK, seen: { x: 200, y: 500, vy: 0, walls: [] } });
      expect(workers()).toBe(1);
      await player.close();
      await expect.poll(workers).toBe(0);
    }
    const contexts = browser.contexts().length;
    await room.close();
    expect(browser.contexts().length).toBe(contexts - 1);
  });

  it("stopping a trial ends every page, frame and worker of it", async () => {
    const stop = new AbortController();
    let own!: Browser, workers = 0;
    const html = await webGame(design(), FLAT, cache);
    const trial = tryArcade({ html, code: FLAT }, design(), stop.signal, () => {
      workers = Math.max(workers, own.contexts().flatMap((c) => c.pages()).flatMap((p) => p.workers()).length);
      if (workers) stop.abort(new Error("Stopped by the person."));
    }, { plays: 20_000, idles: 5000 }, async () => (own = await openBrowser()));
    await expect(trial).rejects.toThrow("Stopped by the person.");
    expect(workers).toBeGreaterThan(0);
    await expect.poll(() => own.isConnected()).toBe(false);
    expect(own.contexts()).toEqual([]);
  }, 300_000);

  it.each([
    ["in its game", "update() { if (window.Z.time > 1) for (;;); }", "observe() { return {}; }, bot({ W, H }) { return { tap: [W / 2, H / 2] }; }"],
    ["where it is looked at", "", "observe() { if (window.Z.time > 1) for (;;); return {}; }, bot() { return {}; }"],
  ])("a trial ends and closes everything when the script hangs %s", async (_, update, player) => {
    let own!: Browser;
    const code = game("window.Z = Z; Z.backdrop('hills');", player).replace(/update\(\) *\{ *\}/, update || "update() {}");
    expect(code).toContain("for (;;)");
    const alive = (id: number) => { try { return process.kill(id, 0); } catch { return false; } };
    const pages = new Set<number>();
    let looks!: ReturnType<typeof setInterval>;
    const { faults, proof } = await tryArcade({ html: await webGame(design(), code, cache), code }, design(), new AbortController().signal, () => {}, { plays: 6000, idles: 3000 }, async () => {
      own = await openBrowser();
      const session = await own.newBrowserCDPSession();
      looks = setInterval(() => void session.send("SystemInfo.getProcessInfo").then(({ processInfo }) => { for (const { type, id } of processInfo) if (type === "renderer") pages.add(id); }, () => clearInterval(looks)), 500);
      return own;
    }).finally(() => clearInterval(looks));
    expect(faults.join()).toMatch(/froze/);
    expect(proof).toBeUndefined();
    expect(own.isConnected()).toBe(false);
    expect(own.contexts()).toEqual([]);
    // A script that never rests outlives its browser unless its process is ended.
    expect(pages.size).toBeGreaterThan(0);
    await expect.poll(() => [...pages].filter(alive), { timeout: 10_000 }).toEqual([]);
  }, 300_000);

  describe("a trial is not fooled by", () => {
    const trial = async (code: string, more: Partial<ArcadeDesign> = {}, plays = 6000) => { const kind = design(more); return tryArcade({ html: await webGame(kind, code, cache), code }, kind, new AbortController().signal, () => {}, { plays, idles: 4000 }); };
    const TAPS = "observe() { return {}; }, bot({ W, H }) { return { tap: [W / 2, H / 2] }; }";
    it.each<[string, string, Partial<ArcadeDesign>, RegExp]>([
      ["a game that wins as it begins", game("Z.add(50); Z.win();", TAPS), {}, /before any hand had touched it|Whoever does nothing wins/],
      ["a game that wins by itself while its player taps", game("Z.after(1.5, () => Z.win());", TAPS), { scored: false }, /Whoever does nothing wins|before any hand/],
      ["a game that wins when it is watched", game("window.Z = Z;", "observe() { window.Z.win(); return {}; }, bot({ W, H }) { return { tap: [W / 2, H / 2] }; }"), { scored: false }, /Whoever does nothing wins|before any hand/],
      ["points that come from nothing", game("Z.every(0.2, () => Z.add(1));", TAPS), {}, /Whoever does nothing gets \d+ points/],
      ["a game that spoils what the tester reads", game('JSON.stringify = () => "{"; ', TAPS), {}, /cannot see the game|got nowhere|stopped/],
      ["a game of the old kind, whose player reads the game", game("window.n = 0;", "bot(Z) { Z.win(); return {}; }"), {}, /has no observe\(Z\)/],
    ])("%s", async (_, code, more, said) => {
      const { faults, proof } = await trial(code, more);
      expect(faults.join("\n")).toMatch(said);
      expect(proof?.playedItself).not.toBe(true);
    });
    it("one that is over after a single true tap, and lets it hold", async () => {
      const code = game('Z.image(Z.W / 2, Z.H / 2, Z.picture("goal", 300, 300, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 300, 300); })); Z.on("tap", (x, y) => Math.hypot(x - Z.W / 2, y - Z.H / 2) < 150 && Z.win());', TAPS);
      const { faults, proof } = await trial(code, { scored: false }, 4000);
      expect(faults.filter((f) => !/one picture in twenty/.test(f))).toEqual([]);
      expect(proof!.hands).toBeGreaterThan(0);
    });
  }, 300_000); // without a graphics card a trial takes minutes instead of seconds
});
