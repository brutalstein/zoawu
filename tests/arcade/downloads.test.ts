import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { openBrowser } from "../../services/local-daemon/src/arcade/tester.js";
import { design, FLAT } from "../support/arcade.js";
import { fakeEditor, testServices } from "../support/doubles.js";

const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-downloads-"));
const dist = path.resolve("apps/studio-ui/dist");
const files = [["Play Store bundle", "aab"], ["Windows game", "exe"]] as const;
let engine: ZoawuEngine, daemon: StartedDaemon, at: string;

beforeAll(async () => {
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: true });
  const root = path.join(home, "hop");
  const project = engine.createProject({ name: "Hop", root_path: root, engine: { id: "web", version: "1" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
  const arcade = path.join(root, "arcade");
  mkdirSync(path.join(arcade, "out"), { recursive: true });
  writeFileSync(path.join(arcade, "design.json"), JSON.stringify(design()));
  writeFileSync(path.join(arcade, "game.js"), FLAT);
  for (const [, kind] of files) writeFileSync(path.join(arcade, "out", `sky-hop.${kind}`), kind);
  daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine, home), uiDistDir: dist, programs: { openEditor: fakeEditor, bringPlayer: () => undefined } });
  at = `${daemon.url}/v1/projects/${project.project_id}/arcade`;
});

afterAll(async () => {
  await daemon?.close();
  engine?.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

it("lists and serves the two new files through the authenticated arcade route", async () => {
  const options = { headers: { authorization: `Bearer ${daemon.token}` } };
  const state = await fetch(at, options).then((res) => res.json());
  expect(state.files).toEqual(files.map(([, kind]) => ({ kind, name: `sky-hop.${kind}`, bytes: 3 })));
  for (const [, kind] of files) {
    expect((await fetch(`${at}/out/${kind}`)).status).toBe(401);
    const reply = await fetch(`${at}/out/${kind}`, options);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("content-type")).toBe("application/octet-stream");
    expect(await reply.text()).toBe(kind);
  }
});

it.skipIf(!existsSync(path.join(dist, "index.html")))("downloads the new files from their buttons in the Studio", async (test) => {
  const browser = await openBrowser().catch(() => undefined);
  if (!browser) return test.skip();
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.request().url().startsWith(`${daemon.url}/`) ? route.continue() : route.abort());
    await page.goto(daemon.studio);
    for (const [label, kind] of files) {
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 10_000 }),
        page.getByRole("button", { name: new RegExp(label) }).click({ timeout: 10_000 }),
      ]);
      expect(download.suggestedFilename()).toBe(`sky-hop.${kind}`);
      expect(readFileSync((await download.path())!, "utf8")).toBe(kind);
    }
  } finally {
    await browser.close();
  }
});
