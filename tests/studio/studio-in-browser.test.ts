import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page, type Route } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ToolStatus } from "@zoawu/contracts";
import type { RunProgram } from "../../services/local-daemon/src/library/maker.js";
import { cubeGlb } from "../support/glb.js";
import { ZoawuEngine } from "@zoawu/core";
import { MINDS, type Tool } from "@zoawu/engine-adapters";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { MindProvider } from "@zoawu/providers";
import type { ArcadeHands } from "../../services/local-daemon/src/arcade/arcade.js";
import { skillTools } from "../../services/local-daemon/src/arcade/skills.js";
import { design, FLAT, PROOF } from "../support/arcade.js";
import { atoll } from "../support/atoll.js";
import { fakeEditor, testServices } from "../support/doubles.js";

/*
 * The Studio as a person meets it: the built page in a real browser, on a real daemon, from an empty home.
 * Only the programs of the computer and the mind are stand-ins. A build of the page is needed, so it runs where there is one.
 */
const dist = path.resolve("apps", "studio-ui", "dist");
const wanted = process.env.ZOAWU_TEST_BUILT_UI === "1";
const WISH = "A quiet killer reaches a private island in the Maldives. One target, guards with pistols, many ways to get to him. Third person, realistic.";
const READING = { title: "Low Tide", kind: "Stealth", view: "third", space: "open", people: 3, realism: 3, speech: 2, film: 1, combat: 3 };
const plain = (text: string) => ({ text, picture: "" });
/** What the mind says in the talk: it asks first, then it says how it understood, and once more after a correction. */
const talkOf = (prompt: string) => {
  const light = prompt.includes("one-tap");
  if (prompt.includes("This is your first answer")) {
    return { say: "I have a few questions first.", understood: null, questions: light ? [{ ask: "How does a round go?", options: [plain("Endless"), plain("Level by level")] }]
      : [{ ask: "When does it take place?", options: [{ text: "Midday", picture: "an island at noon" }, { text: "Night", picture: "an island at night" }] }, { ask: "Who is the target?", options: [plain("A broker"), plain("A film star")] }, { ask: "How tense is it?", options: [plain("Calm"), plain("Tense")] }] };
  }
  const shutters = prompt.includes("Person: The shutters are blue.");
  return { say: "", questions: [], understood: { title: light ? "Hop" : "Low Tide", summary: light ? "A bird flies through gaps, by one tap." : "You reach the island and get to one target.", points: [light ? "Nobody else is in it" : `The shutters are ${shutters ? "blue" : "red"}`], mine: ["No film scenes"], picture: "", steps: [{ id: "game", tool: light ? "light-game" : "mission", of: light ? "game" : "mission", name: light ? "Hop" : "Low Tide", ask: "All of it, as it was settled", takes: light ? ["skill-game-feel", "skill-level-design"] : [], after: [], why: "It brings all of it." }] } };
};
const NOTES = "Red shutters, evening light.";
/** Epic's player says it when its own keep-alive finds the stream closed. */
const SOCKET = /^WebSocket is already in CLOSING/;
/** A picture of one point. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SLOW = 30_000;

/** Chrome or Edge as it stands on this computer: nothing is downloaded for a test. */
async function openBrowser(): Promise<Browser | undefined> {
  for (const channel of ["chrome", "msedge"]) {
    const browser = await chromium.launch({ channel }).catch(() => undefined);
    if (browser) return browser;
  }
  return undefined;
}
const browser = wanted || existsSync(path.join(dist, "index.html")) ? await openBrowser() : undefined;

it.runIf(wanted)("has a browser to look with", () => expect(browser).toBeDefined());

const picture = Buffer.from(PIXEL, "base64");
const changes: Array<{ why: string; pictures: number }> = [];
/** The game speaks to the Studio past its shell. */
const FORGED = 'walls = []; for (const to of [parent, parent.parent]) for (const said of [{ zoawu: "fault", text: "forged by the game" }, { zoawu: "mark", x: 0.5, y: 0.5, near: ["forged"], picture: "data:image/jpeg;base64,AAAA" }]) to.postMessage(said, "*");';
let thought!: () => void;
/** The first answer of the talk waits until the test has seen what is shown meanwhile. */
const letThink = new Promise<void>((resolve) => (thought = resolve));
let written!: () => void;
const letWrite = new Promise<void>((resolve) => (written = resolve));
/** Hands that make a light game as soon as the test lets them. */
const LIGHT: Partial<ArcadeHands> = {
  write: async () => (await letWrite, { design: design({ goals: [{ say: "Pass 50 walls", stat: "walls", count: 50 }] }), code: FLAT.replace("Z.add(1);", 'Z.add(1); Z.count("walls");').replace("walls = [];", FORGED) }),
  change: async (_, old, why, __, pictures) => (changes.push({ why, pictures: pictures?.length ?? 0 }), old),
  play: async () => ({ faults: [], told: "Best score 7", proof: PROOF, pictures: [{ name: "phone-2-play", jpeg: picture }] }),
  android: () => ({ missing: "the Android SDK" }),
};

let drawn!: () => void;
const held = new Promise<void>((resolve) => (drawn = resolve));
/** The programs of the kits: a picture that waits for the test, and a cube. */
const masks: Buffer[] = [];
let shape = cubeGlb();
let shaped: Promise<void> | undefined;
const make: RunProgram = async (exe, args, _signal, hear) => {
  if (args.includes("--mask")) masks.push(readFileSync(args[args.indexOf("--mask") + 1]!));
  if (exe.includes("pictures")) return held.then(() => writeFileSync(args.at(-1)!, picture));
  for (const line of ["[3/6] sparse-structure flow + decode", "[4/7] shape SLAT flow", "quantized @res1024 -> quantized", "      [flow] [##########..........]  6/12   40.1s  ~40s left"]) hear?.(line);
  await shaped;
  writeFileSync(args[1]!, shape);
};

describe.skipIf(!browser)("the Studio in a browser", () => {
  let home: string;
  let engine: ZoawuEngine;
  let daemon: StartedDaemon;
  let page: Page;
  const faults: string[] = [], prompts: string[] = [], seen: number[] = [];
  const room = async (name: string) => {
    await page.goto(`${daemon.studio}#/${name}`);
    await page.locator("main .loading").waitFor({ state: "detached" });
  };

  beforeAll(async () => {
    home = mkdtempSync(path.join(os.tmpdir(), "zoawu-browser-"));
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    const ready = (id: string, name: string, group: Tool["group"]): Tool => ({ id, name, group, does: "Works.", get: "https://example.com", ...(group === "mind" && { sends: "Your words." }), probe: async () => ({ state: "ready" }) });
    const services = testServices(engine, home, [ready("claude", "Claude", "mind"), ready("unreal", "Unreal Engine", "engine"), ready("web", "Light games", "engine"), ready("metahuman", "MetaHuman", "people"), ...skillTools()]);
    services.prepareProject = async (project) => writeFileSync(path.join(engine.getProjectPathBroker(project.project_id).canonicalRoot, "Game.uproject"), JSON.stringify({ EngineAssociation: "5.9" }));
    services.providers.register(new MindProvider(MINDS.find((m) => m.tool === "claude")!, async (_mind, prompt, schema, { pictures = [] } = {}) => (prompts.push(prompt), seen.push(pictures.length), prompt.includes("This is your first answer") && (await letThink), JSON.stringify(prompt.includes("They attached files") ? { notes: NOTES } : JSON.stringify(schema).includes('"realism"') ? { ...READING, engine: prompt.includes("one-tap") ? "web" : "unreal" } : prompt.startsWith("You talk with a person") ? talkOf(prompt) : atoll()))));
    daemon = await startLocalDaemon({ homeDir: home, engine, services, uiDistDir: dist, programs: { openEditor: fakeEditor, bringPlayer: () => undefined, arcade: LIGHT, make } });

    page = await browser!.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(20_000);
    page.on("pageerror", (error) => faults.push(`page: ${error.message}`));
    page.on("console", (said) => said.type() === "error" && !SOCKET.test(said.text()) && faults.push(`console: ${said.text()}`));
    page.on("response", (answer) => answer.status() >= 400 && faults.push(`${answer.status()} ${answer.request().method()} ${new URL(answer.url()).pathname}`));
  }, SLOW);
  afterAll(async () => {
    await browser?.close();
    await daemon?.close();
    engine?.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, SLOW);

  it("goes from one sentence to a mission that is laid out, and says what stops it", async () => {
    // A mind that sends words away is asked only after the person turned it on.
    await room("tools");
    await page.getByRole("switch", { name: "Use Claude", exact: true }).click();
    await page.getByRole("switch", { name: "Use Claude", exact: true, checked: true }).waitFor();
    await room("new");
    await page.getByLabel("Describe the game").fill(WISH);
    // The files go along: a text as it is, a picture made small.
    await page.locator("input[name=papers]").setInputFiles([
      { name: "Story bible.md", mimeType: "text/markdown", buffer: Buffer.from("The villa has red shutters.") },
      { name: "mood.png", mimeType: "image/png", buffer: Buffer.from(PIXEL, "base64") },
    ]);
    await page.getByRole("list", { name: "Attached files" }).getByRole("listitem").nth(1).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/new.png` });
    // The folder of a new game is the owner's own; here it stays in the home of the test.
    await page.route("**/v1/projects/create", (route) => route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), root_path: path.join(home, "low-tide") }) }));
    // Enter is all it takes, and Shift with it is a new line.
    await page.getByLabel("Describe the game").press("Shift+Enter");
    expect(await page.getByLabel("Describe the game").inputValue()).toBe(`${WISH}\n`);
    await page.getByLabel("Describe the game").press("Enter");

    await page.waitForURL(/#\/play/);
    await page.locator(".chat-said[data-who=you] .paper-names", { hasText: "story-bible.txt" }).waitFor();
    // Whoever waits sees for what, how far it is, and what comes then.
    await page.getByRole("progressbar", { name: "Claude thinks about what you said" }).waitFor();
    await page.getByText("Then it asks what is open").waitFor();
    expect(await page.getByRole("list", { name: "The way to your game" }).locator("[aria-current=step]").innerText()).toBe("We talk");
    if (process.env.ZOAWU_SHOTS) await (await page.waitForTimeout(3000), page).screenshot({ path: `${process.env.ZOAWU_SHOTS}/thinks.png` });
    thought();
    // It asks first: by a press, in other words, or not at all.
    await page.getByRole("heading", { name: "When does it take place?" }).waitFor();
    if (process.env.ZOAWU_SHOTS) await (await page.waitForTimeout(1200), page).screenshot({ path: `${process.env.ZOAWU_SHOTS}/ask.png` });
    await page.getByRole("button", { name: "Night" }).click();
    await page.getByLabel("Your own answer").fill("A retired judge");
    await page.getByLabel("Your own answer").press("Enter");
    await page.getByRole("button", { name: "Enough questions" }).click();
    // Then it says how it understood, is put right, and makes nothing before the yes.
    await page.getByText("The shutters are red").waitFor();
    await page.getByLabel("Your words").fill("The shutters are blue.");
    await page.getByLabel("Your words").press("Enter");
    await page.getByText("The shutters are blue", { exact: true }).waitFor();
    // The plan is shown with it: the tool that is taken, and why.
    expect(await page.locator(".talk-plan li").allInnerTexts()).toEqual([expect.stringMatching(/Low Tide\s+Mission\s+It brings all of it\./)]);
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/understood.png` });
    expect(existsSync(path.join(home, "low-tide", "play", "mission.json"))).toBe(false);
    await page.getByRole("button", { name: "Yes, make it like this" }).click();
    await page.locator(".play-steps li[data-is=done]", { hasText: "Layout" }).waitFor();
    // Nothing was downloaded for this computer: the step that needs it says so, in the place where it stopped.
    await page.locator(".play-steps li[data-is=bad]").waitFor();
    // The plan is read by itself, so its ways can come a moment after the steps.
    await page.locator(".play-ways > li").first().waitFor();
    expect(await page.locator(".play-ways > li").count()).toBe(atoll().stories.length);
    // The chat shows each tool that worked, and what went wrong, and none of it asked a mind.
    await page.locator(".chat-work[data-is=done]", { hasText: "Layout" }).waitFor();
    await page.locator(".chat-work[data-is=bad]").waitFor();
    expect(prompts).toHaveLength(6);
    // Whoever reads the brief says what the game is made with, of what is there.
    expect(prompts[0]).toMatch(/- unreal: [^]*- web: /);
    expect(prompts[0]).not.toContain("- unity: ");
    expect(prompts[1]).toContain("The villa has red shutters.");
    expect(seen).toEqual([0, 1, 0, 0, 0, 0]);
    expect(prompts[3]).toContain("You: When does it take place?\nPerson: Night\nYou: Who is the target?\nPerson: A retired judge");
    expect(prompts[3]).toContain("Ask nothing more");
    expect(prompts[5]).toContain(NOTES);
    expect(prompts[5]).toContain("Settled:\n- The shutters are blue");
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/work.png` });
  }, SLOW);

  it("says how much room things take, and deletes a pack only after the question", async () => {
    const pack = path.join(home, "warehouse", "Content", "Old_Rocks");
    mkdirSync(pack, { recursive: true });
    writeFileSync(path.join(pack, "rock.uasset"), Buffer.alloc(3_000_000));
    await room("tools");
    await page.getByText("1, 3 MB").waitFor();
    await page.getByText("Ready packs for Unreal").click();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/stock.png`, fullPage: true });
    await page.getByRole("button", { name: "Delete Old Rocks" }).click();
    await page.getByText("This frees 3 MB.").waitFor();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(existsSync(pack)).toBe(true);
    await page.getByRole("button", { name: "Delete Old Rocks" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete Old Rocks" }).waitFor({ state: "detached" });
    expect(existsSync(pack)).toBe(false);
  }, SLOW);

  it("measures the room also when the tools and the first answer come at the same moment", async () => {
    const slow = await page.context().newCDPSession(page);
    for (let i = 0; i < 6; i++) {
      let measured!: () => void;
      const both = new Promise<void>((done) => (measured = done));
      await page.route(/\/v1\/tools$/, async (route) => { const response = await route.fetch(); await both; await route.fulfill({ response }); });
      await page.route(/\/v1\/stock$/, async (route) => { const response = await route.fetch(); measured(); await new Promise((done) => setTimeout(done, i * 4)); await route.fulfill({ response }); });
      await slow.send("Emulation.setCPUThrottlingRate", { rate: 12 });
      await page.goto("about:blank");
      await room("tools");
      await page.waitForTimeout(400);
      await slow.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await page.getByText(/^All of it/).waitFor({ timeout: 10_000 });
      await page.unrouteAll({ behavior: "wait" });
    }
    await slow.detach();
  }, SLOW * 2);

  it("shows a kit's size before installing and follows it until it is ready", async () => {
    let starts = 0, polls = 0, ready = false;
    const bytes = 4.1e9;
    const tool: ToolStatus = {
      id: "effects", name: "Sound effects", group: "music", does: "Makes short sounds from a description.",
      state: "missing", get: "https://example.invalid", action: "Install", kit: { bytes },
    };
    const url = /\/v1\/tools(?:\?[^/]*|\/effects\/start)?$/;
    const show = async (route: Route) => {
      if (route.request().method() === "POST") starts++;
      else if (starts) polls++;
      const reply = ready ? { ...tool, state: "ready", action: undefined, note: "MOSS-SoundEffect 2" }
        : starts ? { ...tool, action: undefined, kit: { bytes, progress: { done: bytes / 2 } } }
        : tool;
      await route.fulfill({ json: { tools: [reply] } });
    };
    const kitPage = await browser!.newPage();
    await kitPage.route(url, show);
    try {
      await kitPage.goto(`${daemon.studio}#/tools`);
      const row = kitPage.getByRole("listitem").filter({ hasText: "Sound effects" });
      await row.getByText("4.1 GB download").waitFor();
      expect(starts).toBe(0);
      await row.getByRole("button", { name: "Install" }).click();
      const progress = row.getByRole("progressbar", { name: "Downloading Sound effects" });
      await progress.waitFor();
      await row.getByRole("button", { name: "Stop" }).waitFor();
      expect(await progress.getAttribute("value")).toBe(String(bytes / 2));
      await expect.poll(() => polls, { timeout: 10_000 }).toBeGreaterThan(0);
      ready = true;
      await row.getByText("MOSS-SoundEffect 2").waitFor();
      await progress.waitFor({ state: "detached" });
      expect(starts).toBe(1);
    } finally {
      await kitPage.close();
    }
  }, SLOW);

  it("shows what it understood and which tools it takes, to whoever wants to look first", async () => {
    await room("new");
    await page.getByLabel("Describe the game").fill(WISH);
    await page.getByRole("button", { name: "Look over the tools first" }).click();
    expect(await page.getByLabel("Name of the game").inputValue()).toBe(READING.title);
    await page.getByRole("button", { name: "Create the game" }).waitFor();
  }, SLOW);

  it("tells of the mission in every room that would else look empty, and leads back to it", async () => {
    for (const name of ["game", "cast", "library", "pipeline"]) {
      await room(name);
      // The place has the name of its mission, and may be on the shelf before it.
      await page.locator("section", { has: page.getByRole("heading", { name: "Missions" }) }).getByRole("button", { name: new RegExp(`^${atoll().title}`) }).click();
      await page.waitForURL(/#\/play\/mission$/);
    }
  }, SLOW);

  it("opens every room without a fault, with a name on everything that can be pressed", async () => {
    for (const name of ["game", "world", "cast", "film", "play", "create", "library", "pipeline", "tools", "new"]) {
      await room(name);
      expect(await page.getByText("This room stopped working").count(), name).toBe(0);
      const mute = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button, a, input, select, textarea")]
          .filter((e) => e.offsetWidth && !e.ariaLabel && !e.title && !e.textContent?.trim() && !e.getAttribute("aria-labelledby") && !(e as HTMLInputElement).labels?.length)
          .map((e) => e.outerHTML.slice(0, 120)),
      );
      expect(mute, name).toEqual([]);
      // It slides in from the side, and then nothing sticks out of the window.
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    }
  }, SLOW);

  it("opens the place of the mission in the editor", async () => {
    await room("world");
    await page.getByRole("button", { name: `Open ${atoll().title}` }).click();
    await page.getByRole("button", { name: `Open ${atoll().title}` }).waitFor({ state: "detached" });
  }, SLOW);

  it("makes a model from words in the place, and has it on the shelf when it is done", async () => {
    for (const [id, model] of [["pictures", "model.gguf"], ["shapes", "models"]] as const) {
      mkdirSync(path.join(home, "tools", id, "models"), { recursive: true });
      for (const file of ["app.exe", "model.gguf"]) writeFileSync(path.join(home, "tools", id, file), "x");
      writeFileSync(path.join(home, "tools", id, `${id}.json`), JSON.stringify({ name: id, cli: "app.exe", model, license: "mit" }));
    }
    // The libraries are off here, and the shelf says so. What it asked is no fault.
    await page.route("**/v1/library?*", (route) => route.fulfill({ json: { cards: [] } }));
    await page.getByRole("tab", { name: "Add" }).click();
    await page.getByRole("button", { name: /^Make a model/ }).click();
    await page.getByLabel("What to make").fill("A rusty red fire hydrant, chipped paint");
    await page.getByLabel("Longest side").fill("80");
    await page.getByRole("button", { name: "Make it" }).click();
    await page.locator(".making", { hasText: "Draws a picture of it" }).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/make.png` });
    drawn();
    await page.locator(".cards button", { hasText: "80×80×80 cm" }).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/made.png` });
  }, SLOW);

  it("designs a thing in Create: draws it, changes what is painted, makes the model and puts it into the place", async () => {
    writeFileSync(path.join(home, "tools", "pictures", "changes.gguf"), "x");
    shape = readFileSync("apps/studio-ui/public/kits/fuel_barrel.glb");
    await room("create");
    const shot = async (name: string) => void (process.env.ZOAWU_SHOTS && (await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/${name}.png` })));
    await page.getByLabel("What it is").fill("An old brass diving helmet, dented");
    await page.getByLabel("Longest side").fill("45");
    await shot("design-new");
    expect(await page.getByRole("button", { name: "Make the model" }).isEnabled()).toBe(true);
    await page.getByRole("button", { name: "Draw it" }).click();
    const pictures = page.getByRole("list", { name: "Pictures" }).getByRole("listitem");
    await pictures.first().waitFor();

    await page.getByRole("button", { name: "Paint the part" }).click();
    const sheet = page.locator(".design-picture canvas");
    const box = (await sheet.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await page.getByText("Only what is painted changes.").waitFor();
    await page.getByLabel("What should change").fill("A round window with a copper rim");
    if (process.env.ZOAWU_SHOTS) await page.waitForTimeout(600);
    await shot("design-paint");
    await page.getByRole("button", { name: "Change it", exact: true }).click();
    await pictures.nth(1).waitFor();
    // What was painted went along as black and white, as large as the picture.
    expect(masks).toHaveLength(1);
    expect([masks[0]!.readUInt32BE(16), masks[0]!.readUInt32BE(20)]).toEqual([1024, 1024]);

    // While it is made, the stage says what is done and how far it is, and the picture stays a click away.
    let ready!: () => void;
    shaped = new Promise((resolve) => (ready = resolve));
    await page.getByRole("button", { name: "Make the model" }).click();
    await page.getByText("Works out the fine shape").waitFor();
    const bar = page.getByRole("progressbar", { name: "How far it is" });
    const percent = Number(await bar.getAttribute("aria-valuenow"));
    expect(percent).toBeGreaterThan(10);
    expect(percent).toBeLessThan(40);
    if (process.env.ZOAWU_SHOTS) await page.waitForTimeout(2500);
    await shot("design-making");
    await page.getByRole("radio", { name: "Picture", exact: true }).check({ force: true });
    await bar.waitFor({ state: "detached" });
    ready();
    await page.getByRole("region", { name: "3D view" }).waitFor();
    await page.getByText(/^\d+ × \d+ × 45 cm$/).waitFor();
    await page.getByLabel("Keep its proportions").uncheck();
    await page.getByLabel("Height").fill("60");
    await page.getByRole("button", { name: "Take this size" }).click();
    await page.getByText(/^\d+ × \d+ × 60 cm$/).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.waitForTimeout(1500);
    await shot("design-model");
    await page.getByRole("button", { name: "Put it there" }).click();
    await page.waitForURL(/#\/world$/);
    const placed = () => readdirSync(path.join(home, "low-tide", "world")).map((file) => readFileSync(path.join(home, "low-tide", "world", file), "utf8")).join();
    await expect.poll(placed).toContain("own_an-old-brass-diving-helmet-2");

    // One model goes and comes back, then the whole design goes.
    await room("create");
    await page.getByRole("button", { name: "Remove this model" }).click();
    await page.getByText(/is removed\. It stood once in/).waitFor();
    await page.getByText(/^\d+ × \d+ × 45 cm$/).waitFor();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByText(/^\d+ × \d+ × 60 cm$/).waitFor();
    await shot("design-remove");
    await page.getByRole("button", { name: "Remove this design" }).click();
    await page.getByRole("button", { name: "Draw it" }).waitFor();
    expect(existsSync(path.join(home, "low-tide", "designs", "an-old-brass-diving-helmet"))).toBe(false);
    expect(existsSync(path.join(home, "low-tide", "Scans", "own_an-old-brass-diving-helmet-2"))).toBe(true);
  }, SLOW);

  it("adds a person, and films a scene with them in the place of the mission", async () => {
    await room("cast");
    await page.getByRole("button", { name: "New person" }).first().click();
    const form = page.locator("dialog[open]");
    await form.getByLabel("Name").fill("Night Guard");
    await form.getByRole("button", { name: "Add to the cast" }).click();
    await page.getByRole("region", { name: "Stage" }).waitFor();
    await room("film");
    // An empty wish starts an empty scene, so nobody is asked to write it.
    await page.getByRole("button", { name: "Write it" }).click();
    await page.getByRole("region", { name: "Timeline" }).waitFor();
    await page.reload();
    await page.getByRole("region", { name: "Timeline" }).waitFor();
    await room("cast");
    await page.getByRole("region", { name: "Stage" }).waitFor();
  }, SLOW);

  it("makes a prop, keeps it in the library, takes it out and brings it back", async () => {
    await room("create");
    await page.getByRole("radio", { name: "A kit" }).check({ force: true });
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    await page.getByRole("navigation", { name: "Project props" }).getByRole("button").first().waitFor({ timeout: 20_000 });
    await room("library");
    const props = page.locator("section", { has: page.getByRole("heading", { name: "Props" }) }).locator("li");
    await props.first().waitFor();
    await props.first().getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await props.first().waitFor({ state: "detached" });
    await page.locator(".removed li", { hasText: "Prop, removed" }).getByRole("button", { name: "Bring back" }).click();
    await props.first().waitFor();
  }, SLOW);

  it("gives a model of one's own bones, and shows what it can do", async () => {
    await room("create");
    await page.getByRole("radio", { name: "Your models" }).check({ force: true });
    await page.locator("input[name=model]").setInputFiles({ name: "Red fox.glb", mimeType: "model/gltf-binary", buffer: readFileSync("packages/engine-adapters/vendor/mesh2motion/fox/model.glb") });
    await page.getByRole("heading", { name: "Red fox" }).waitFor();
    await page.getByLabel("Built like").selectOption("fox");
    await page.getByRole("button", { name: "Give it a skeleton" }).click();
    const moves = page.getByRole("group", { name: "Its moves" });
    await moves.getByRole("button", { name: "run" }).click();
    expect(await moves.getByRole("button", { name: "run" }).getAttribute("aria-pressed")).toBe("true");
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/own.png` });
    await page.getByRole("button", { name: "Take the skeleton away" }).click();
    await moves.waitFor({ state: "detached" });
  }, SLOW);

  it("takes a mission out of the game and brings it back with everything", async () => {
    await room("library");
    const missions = page.locator("section", { has: page.getByRole("heading", { name: "Missions" }) }).locator("li");
    await missions.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await missions.waitFor({ state: "detached" });
    await page.locator(".removed li", { hasText: atoll().title }).getByRole("button", { name: "Bring back" }).click();
    await missions.waitFor();
    await room("play");
    await page.getByRole("button", { name: `More for ${atoll().title}` }).waitFor();
  }, SLOW);

  it("renames a game, takes it out of the Studio and brings it back", async () => {
    await room("library");
    const more = () => page.locator("header.top").getByRole("button", { name: /^More for/ }).click();
    await more();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.locator("dialog[open] input").fill("High Tide");
    await page.locator("dialog[open] button[type=submit]").click();
    await page.waitForFunction(() => document.title.includes("High Tide"));
    await more();
    await page.getByRole("menuitem", { name: "Take it out of the Studio" }).click();
    await page.getByRole("heading", { name: "What do you want to make?" }).waitFor();
    expect(existsSync(path.join(home, "low-tide", "Game.uproject"))).toBe(true);
    await page.getByText(/^Games you took out/).click();
    await page.locator(".gone").getByRole("button", { name: "Bring back" }).click();
    await page.waitForFunction(() => document.title.includes("High Tide"));
  }, SLOW);

  it("talks about another mission as well before it makes one, and can be left", async () => {
    await room("play");
    await page.getByRole("button", { name: "New mission" }).first().click();
    const words = page.locator(".chat-write textarea"), before = prompts.length;
    await words.fill("At the lighthouse, by day.");
    await words.press("Enter");
    await page.getByRole("heading", { name: "When does it take place?" }).waitFor();
    expect(prompts.at(-1)).toMatch(/- missions: mission[^]*What was agreed to about this game in earlier talks[^]*The shutters are blue[^]*One more mission for this game: At the lighthouse/);
    await page.getByRole("button", { name: "Leave the talk" }).click();
    await page.locator(".play-steps").waitFor();
    expect(prompts.length).toBe(before + 1);
    expect(existsSync(path.join(home, "low-tide", "Saved", "Play", "mission-2.json"))).toBe(false);
  }, SLOW);

  it("can be used with the keys alone", async () => {
    await room("library");
    await page.reload();
    await page.getByRole("heading", { name: "Library" }).waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
  }, SLOW);

  it("makes a light game from one sentence, and plays it in a closed frame", async () => {
    await room("tools");
    await page.getByRole("switch", { name: "Use Camera", checked: true }).click();
    await page.getByRole("switch", { name: "Use Camera", checked: false }).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/skills.png`, fullPage: true });
    await room("new");
    await page.getByLabel("Describe the game").fill("A 2D one-tap game: a bird through gaps in walls.");
    await page.getByRole("radio", { name: "Light: 2D, casual, mobile" }).check({ force: true });
    await page.getByRole("radio", { name: "Phone", exact: true }).check({ force: true });
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/light-new.png` });
    await page.unroute("**/v1/projects/create");
    await page.route("**/v1/projects/create", (route) => route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), root_path: path.join(home, "hop") }) }));
    await page.getByLabel("Describe the game").press("Enter");
    await page.getByRole("button", { name: "Endless" }).click();
    await page.getByText("Nobody else is in it").waitFor();
    await page.getByRole("button", { name: "Yes, make it like this" }).click();
    await page.getByRole("region", { name: "The game is being made" }).waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/building.png` });
    written();
    const frame = page.frameLocator("iframe[title='Sky Hop']");
    await frame.getByRole("button", { name: "Play", exact: true }).click();
    await frame.locator("#card").waitFor({ state: "hidden" });
    expect(await page.locator("iframe").getAttribute("sandbox")).toBe("allow-scripts");
    expect(await frame.locator("#stage iframe").getAttribute("sandbox")).toBe("allow-scripts");
    await page.getByRole("button", { name: /Web page/ }).waitFor();
    // The page of the game names the skills that went into it, and no other.
    await page.getByText("With these skills: Game feel, Level design. Turn").waitFor();
    // What the game says past its shell is heard by nobody.
    expect(await page.getByText("forged").count()).toBe(0);
    expect(await page.getByRole("list", { name: "Attached files" }).count()).toBe(0);
    if (process.env.ZOAWU_SHOTS) await page.waitForTimeout(1200).then(() => page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/light.png` }));
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Web page/ }).click()]);
    expect(file.suggestedFilename()).toBe("sky-hop.html");
    // The mouse is a finger there, a colour changes at once, and a place that is pointed at goes along as a picture.
    expect(await frame.locator("#finger").evaluate((f) => getComputedStyle(f).display)).toBe("block");
    await page.locator(".arcade-colors input").first().fill("#3a1d5c");
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>(".arcade iframe")?.srcdoc.includes("#3a1d5c"));
    await frame.locator("#card").waitFor({ state: "hidden" }); // it was being played, so it goes on
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "Point", exact: true }).click();
    await frame.locator("html.mark").waitFor();
    await frame.locator("#stage").click({ position: { x: 105, y: 400 } });
    await page.getByRole("list", { name: "Attached files" }).getByRole("listitem").waitFor();
    if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/point.png` });
    await page.getByLabel("Your words").fill("Make it bigger");
    await page.getByLabel("Your words").press("Enter");
    await expect.poll(() => changes.find((c) => c.why.includes("bigger"))).toMatchObject({ pictures: 1, why: expect.stringMatching(/% from the left/) });
    // A light game has one room. The others are for worlds and people.
    expect(await page.getByRole("navigation", { name: "Main" }).getByRole("link").count()).toBe(1);
  }, SLOW);

  it("had no fault on the way that a person did not hear of", () => expect(faults).toEqual([]));

  describe("when Studio work is interrupted", () => {
    let tab: Page;
    let project: string;
    let api: string;
    let scene: string;
    const mission = atoll();
    const played = { now: null, went: [{ step: "place", seconds: 0 }, { step: "test", seconds: 0 }], problem: null, pictures: [] };
    const fail = (route: Route, message: string) => route.fulfill({ status: 503, json: { error: { message } } });
    const go = (name: string) => tab.goto(`${daemon.studio}#/${name}`);
    const call = async (route: string, method: string, body?: unknown) => {
      const response = await fetch(daemon.url + route, {
        method,
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
      });
      expect(response.ok, `${method} ${route}`).toBe(true);
      return response.json();
    };

    beforeAll(async () => {
      const root = path.join(home, "interruptions");
      mkdirSync(root);
      writeFileSync(path.join(root, "Game.uproject"), JSON.stringify({ EngineAssociation: "5.9" }));
      project = engine.adoptProject({ name: "Interruptions", root_path: root, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
      api = `/v1/projects/${project}`;
      scene = `${api}/film/test-scene`;
      await call(`${api}/play`, "POST", { id: "island", plan: mission });
      await call(`${api}/cast`, "POST", { id: "guard" });
      await call(`${api}/film`, "POST", { id: "test-scene", name: "Test scene", place: "island" });
      const { recipe, revision } = await call(scene, "GET");
      await call(scene, "PUT", { revision, recipe: { ...recipe, people: [{ who: "guard", at: [0, 0, 0], turn: 0 }], beats: [{ id: "says", who: "guard", says: "It is late.", feeling: "calm", meaning: "", tension: 0.2, rest: 1 }] } });
    }, SLOW);

    beforeEach(async () => {
      tab = await browser!.newPage({ viewport: { width: 1600, height: 1000 } });
      tab.setDefaultTimeout(7000);
      await tab.addInitScript((id) => localStorage.setItem("zoawu.project", id), project);
    });
    afterEach(async () => {
      await tab?.unrouteAll({ behavior: "ignoreErrors" }); // a request may still be on its way when the test is over
      await tab?.close();
    });

    it.each(["projects", "kits", "mission list", "mission state", "mission plan"])("recovers when loading the %s fails", async (part) => {
      const state = `${api}/play/island/state`;
      const target = { projects: "/v1/projects", kits: "/v1/kits", "mission list": `${api}/play`, "mission state": state, "mission plan": `${api}/play/island` }[part]!;
      await tab.route(daemon.url + state, (route) => route.fulfill({ json: played }));
      let attempts = 0;
      await tab.route(daemon.url + target, (route) => {
        if (++attempts === 1) return fail(route, "The daemon is restarting.");
        return route.fallback();
      });
      await go("play/island");
      await tab.getByText(mission.briefing, { exact: true }).waitFor();
      expect(attempts).toBeGreaterThan(1);
    }, SLOW);

    it.each(["initial connection", "disconnect"])("retries the live viewport after failures during %s", async (when) => {
      // The player emits its usual events without opening a real streamer.
      await tab.route("**/assets/pixelstreamingfrontend-*.js", (route) => route.fulfill({ contentType: "text/javascript", body: `
        export class Config { setFlagEnabled() {} }
        export const Logger = { InitLogging() {} }, LogLevel = {};
        export class PixelStreaming extends EventTarget {
          lost = () => this.dispatchEvent(new Event("webRtcDisconnected"));
          constructor() {
            super();
            window.addEventListener("test-stream-lost", this.lost);
            setTimeout(() => this.dispatchEvent(new Event("playStream")), 0);
          }
          disconnect() { window.removeEventListener("test-stream-lost", this.lost); }
        }
      ` }));
      await tab.route(daemon.url + `${api}/world/island/state`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...await response.json(), status: "ready" } });
      });
      let requests = 0;
      let failures = when === "initial connection" ? 2 : 0;
      await tab.route("**/v1/live", (route) => {
        requests++;
        return failures-- > 0 ? fail(route, "The viewport is restarting.") : route.fulfill({ json: { address: "ws://127.0.0.1" } });
      });
      const seen = tab.locator(".live[data-seen=true]");
      await go("world");
      if (when === "disconnect") {
        await seen.waitFor();
        failures = 2;
        await tab.evaluate(() => dispatchEvent(new Event("test-stream-lost")));
        await seen.waitFor({ state: "detached" });
      }
      await seen.waitFor();
      expect(requests).toBe(when === "disconnect" ? 4 : 3);
    }, SLOW);

    it("asks only for the events that are new", async () => {
      const event = (cursor: number) => ({ cursor, project_id: project, task_id: null, event_type: `thing.${cursor}`, payload: {}, created_at: new Date().toISOString() });
      const asked: string[] = [];
      await tab.route("**/v1/events?**", (route) => {
        const after = new URL(route.request().url()).searchParams.get("after")!;
        asked.push(after);
        return route.fulfill({ json: { events: after === "0" ? [event(1), event(7)] : after === "7" ? [event(8)] : [] } });
      });
      await go("play");
      await expect.poll(() => asked, { timeout: 20_000 }).toContain("8");
      expect(asked.lastIndexOf("0")).toBeLessThan(asked.indexOf("7"));
    }, SLOW);

    it("accepts only one Generate submission while the request is pending", async () => {
      const answer = Promise.withResolvers<void>();
      let requests = 0;
      await tab.route("**/forge", async (route) => {
        requests++;
        await answer.promise;
        await fail(route, "Generation was interrupted.");
      });
      try {
        await go("create");
        await tab.getByRole("radio", { name: "A kit" }).check({ force: true });
        const generate = tab.getByRole("button", { name: "Generate", exact: true });
        await generate.waitFor();
        await tab.locator("form#forge").evaluate((form) => {
          for (let i = 0; i < 2; i++) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await expect.poll(() => requests).toBeGreaterThan(0);
        expect(await tab.getByRole("button", { name: /^Generat/ }).first().isDisabled()).toBe(true);
        answer.resolve();
        await tab.getByText("Generation was interrupted.", { exact: true }).waitFor();
        expect(requests).toBe(1);
        expect(await generate.isEnabled()).toBe(true);
      } finally {
        answer.resolve();
      }
    }, SLOW);

    it.each([["start", "Play"], ["make", "Go on from Layout"]])("accepts only one mission %s action while pending", async (action, label) => {
      await tab.route("**/play/island/state", (route) => route.fulfill({ json: played }));
      const answer = Promise.withResolvers<void>();
      let requests = 0;
      await tab.route(`**/play/island/${action}`, async (route) => {
        requests++;
        await answer.promise;
        await route.fulfill({ json: played });
      });
      try {
        await go("play/island");
        const button = tab.getByRole("button", { name: label, exact: true });
        await button.waitFor();
        await button.evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
        await expect.poll(() => requests).toBeGreaterThan(0);
        expect(await button.isDisabled()).toBe(true);
        const finished = tab.waitForResponse((response) => response.url().endsWith(`/play/island/${action}`));
        answer.resolve();
        await finished;
        if (action === "start") expect(await button.isDisabled()).toBe(true);
        await tab.waitForFunction((text) => [...document.querySelectorAll("button")].some((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text && !b.disabled), label);
        expect(requests).toBe(1);
      } finally {
        answer.resolve();
      }
    }, SLOW);

    it.each(["open", "desk", "restart"])("can order the film again after an interrupted %s", async (interrupted) => {
      const state = await call(`${scene}/state`, "GET");
      await tab.route(`${daemon.url}${scene}/open`, (route) => interrupted === "open"
        ? fail(route, "The scene could not open.")
        : route.fulfill({ json: { ...state, status: "opening" } }));
      let orders = 0;
      await tab.route(`${daemon.url}${scene}/desk`, (route) => {
        orders++;
        return interrupted === "restart" ? route.fulfill({ json: {} }) : fail(route, "The film order was rejected.");
      });
      await go("film");
      const make = tab.getByRole("button", { name: "Make the film" });
      await make.click();
      if (interrupted === "restart") await expect.poll(() => orders).toBe(1);
      else await tab.getByRole("alert").waitFor();
      await make.waitFor();
      expect(orders).toBe(interrupted === "open" ? 0 : 1);
    }, SLOW);

    it("shows the brief error on the first page when both readers fail", async () => {
      await tab.route("**/v1/read", (route) => fail(route, "The brief reader is unavailable."));
      await go("new");
      await tab.getByLabel("Describe the game").fill(WISH);
      await tab.getByRole("button", { name: "Look over the tools first" }).click();
      await tab.getByRole("alert").filter({ hasText: "The brief reader is unavailable." }).waitFor();
    }, SLOW);

    it("shows the error when a GLB cannot be downloaded", async () => {
      await go("create");
      await tab.getByRole("radio", { name: "A kit" }).check({ force: true });
      await tab.getByRole("button", { name: "Generate", exact: true }).click();
      const download = tab.getByRole("button", { name: "Download GLB" });
      await download.waitFor({ timeout: 20_000 });
      let status = 503;
      await tab.route("**/v1/artifacts/**", (route) => route.fulfill({ status }));
      await tab.reload();
      // Give the viewer's request and the later download different errors.
      await tab.getByRole("alert").filter({ hasText: "Artifact request failed (503)" }).waitFor();
      status = 500;
      await download.click();
      await tab.getByRole("alert").filter({ hasText: "Artifact request failed (500)" }).waitFor();
    }, SLOW);

    it.each(["allow", "reload"])("shows the Fab error when %s fails", async (failure) => {
      let allowed = false;
      await tab.route("**/tools/fab/allow", (route) => {
        allowed = true;
        return failure === "allow" ? fail(route, "Fab could not be enabled.") : route.fulfill({ json: { tools: [] } });
      });
      await tab.route("**/cast/guard/clothes", (route) => allowed ? fail(route, "The wardrobe could not reload.") : route.fallback());
      await go("cast");
      await tab.getByRole("tab", { name: "Clothes" }).click();
      await tab.getByRole("button", { name: "Use Fab" }).click();
      await tab.getByRole("alert").filter({ hasText: failure === "allow" ? "Fab could not be enabled." : "The wardrobe could not reload." }).waitFor();
    }, SLOW);

    it("revokes the current mission picture when leaving Play", async () => {
      await tab.route("**/play/island/state", (route) => route.fulfill({ json: { ...played, pictures: ["plain/001_play.png"] } }));
      await tab.route("**/play/island/file/plain/001_play.png", (route) => route.fulfill({
        contentType: "image/png",
        body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1i8AAAAASUVORK5CYII=", "base64"),
      }));
      await go("play/island");
      const picture = tab.getByAltText("What the play test sees");
      await picture.waitFor();
      const url = await picture.getAttribute("src");
      const readable = () => tab.evaluate(async (src) => (await fetch(src!)).ok, url);
      expect(await readable()).toBe(true);
      await tab.getByRole("navigation", { name: "This computer" }).getByRole("link", { name: "Tools" }).click();
      await picture.waitFor({ state: "detached" });
      await expect.poll(() => readable().catch(() => false)).toBe(false);
    }, SLOW);
  });
});
