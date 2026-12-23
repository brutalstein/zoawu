import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { MINDS, type Tool } from "@zoawu/engine-adapters";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { MindProvider } from "@zoawu/providers";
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

describe.skipIf(!browser)("the Studio in a browser", () => {
  let home: string;
  let engine: ZoawuEngine;
  let daemon: StartedDaemon;
  let page: Page;
  const faults: string[] = [];
  const room = async (name: string) => {
    await page.goto(`${daemon.url}/#/${name}`);
    await page.locator("main .loading").waitFor({ state: "detached" });
  };

  beforeAll(async () => {
    home = mkdtempSync(path.join(os.tmpdir(), "zoawu-browser-"));
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    const ready = (id: string, name: string, group: Tool["group"]): Tool => ({ id, name, group, does: "Works.", get: "https://example.com", ...(group === "mind" && { sends: "Your words." }), probe: async () => ({ state: "ready" }) });
    const services = testServices(engine, home, [ready("claude", "Claude", "mind"), ready("unreal", "Unreal Engine", "engine"), ready("metahuman", "MetaHuman", "people")]);
    services.prepareProject = async (project) => writeFileSync(path.join(engine.getProjectPathBroker(project.project_id).canonicalRoot, "Game.uproject"), JSON.stringify({ EngineAssociation: "5.9" }));
    let asked = 0;
    services.providers.register(new MindProvider(MINDS.find((m) => m.tool === "claude")!, async () => JSON.stringify(asked++ ? atoll() : READING)));
    daemon = await startLocalDaemon({ homeDir: home, engine, services, uiDistDir: dist, programs: { openEditor: fakeEditor, bringPlayer: () => undefined } });

    page = await browser!.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(10_000);
    page.on("pageerror", (error) => faults.push(`page: ${error.message}`));
    page.on("console", (said) => said.type() === "error" && faults.push(`console: ${said.text()}`));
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
    await page.getByRole("switch", { name: "Use Claude" }).click();
    await page.getByRole("switch", { name: "Use Claude", checked: true }).waitFor();
    await room("new");
    await page.getByLabel("Describe the game").fill(WISH);
    await page.getByRole("button", { name: "Continue" }).click();
    expect(await page.getByLabel("Name of the game").inputValue()).toBe(READING.title);
    await page.locator("input[name=root]").fill(path.join(home, "low-tide"));
    await page.getByRole("button", { name: "Create the game" }).click();

    await page.waitForURL(/#\/play/);
    await page.locator(".play-steps li[data-is=done]", { hasText: "Layout" }).waitFor();
    // Nothing was downloaded for this computer: the step that needs it says so, in the place where it stopped.
    await page.locator(".play-steps li[data-is=bad]").waitFor();
    expect(await page.locator(".play-ways > li").count()).toBe(atoll().stories.length);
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
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    await page.getByRole("navigation", { name: "Project props" }).getByRole("button").first().waitFor({ timeout: 20_000 });
    await room("library");
    const props = page.locator("section", { has: page.getByRole("heading", { name: "Props" }) }).locator("li");
    await props.first().waitFor();
    await props.first().getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await props.first().waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Bring back" }).first().click();
    await props.first().waitFor();
  }, SLOW);

  it("takes a mission out of the game and brings it back with everything", async () => {
    await room("library");
    const missions = page.locator("section", { has: page.getByRole("heading", { name: "Missions" }) }).locator("li");
    await missions.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await missions.waitFor({ state: "detached" });
    await page.locator("section", { has: page.getByRole("heading", { name: "Removed" }) }).getByRole("button", { name: "Bring back" }).first().click();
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

  it("can be used with the keys alone", async () => {
    await room("library");
    await page.reload();
    await page.getByRole("heading", { name: "Library" }).waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
  }, SLOW);

  it("had no fault on the way that a person did not hear of", () => expect(faults).toEqual([]));
});
