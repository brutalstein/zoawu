/**
 * Live T2 proof of light games: asks the true daemon for them as the Studio does, and a mind of a subscription writes them.
 * Nothing here writes, plays or repairs a game itself. Needs a signed-in Claude or Codex, and Chrome or Edge.
 *
 * Needs `pnpm build` first.
 *
 *   pnpm t2:light-games <home> make <name>    a new game, from the words in WISHES
 *   pnpm t2:light-games <home> again <name>   an earlier game: played again, its player put right, its files made anew
 *   pnpm t2:light-games <home> check <name>   the finished files, without the daemon
 *   pnpm t2:light-games <home> preview <name> the game as the Studio shows it
 *
 * Each writes <home>/<name>.<what>.json, without a key, a token or a folder of this computer.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { ArcadeEvidenceSchema, ArcadeExportsSchema } from "../packages/contracts/dist/index.js";
import { WindowsDpapiVault, ZoawuEngine } from "../packages/core/dist/index.js";
import { arcadeRuntime, run } from "../packages/engine-adapters/dist/index.js";
import { BotRoom, Hands, playing, takeControl } from "../services/local-daemon/src/arcade/player.js";
import type { ArcadeView } from "../services/local-daemon/src/arcade/arcade.js";
import { createLocalServices, startLocalDaemon } from "../services/local-daemon/src/index.js";

const WISHES: Record<string, { tool: string; view: string; kind: string; ask: string }> = {
  "2d": { tool: "claude", view: "side", kind: "Arcade", ask: "A 2D game for phone and PC, level by level: a lighthouse keeper at night turns the beam to guide small boats through rocks into the harbour before the fog closes in. 6 levels, each with something new. One finger or the arrow keys are enough." },
  "3d": { tool: "codex", view: "third", kind: "Arcade", ask: "A 3D game for phone and PC, level by level: a snowplough clears a winding mountain road, pushes snow over the edge, picks up stranded skiers and must not slide off the bends. 5 levels, each with something new. Steer with a finger or the arrow keys." },
};

const [homeGiven, what, name] = process.argv.slice(2);
if (!homeGiven || !name || !["make", "again", "check", "preview"].includes(what ?? "")) throw new Error("Say a folder, one of make, again, check and preview, and the name of a game.");
const home = path.resolve(homeGiven), dir = path.join(home, name, "arcade");
// Claude Code gives its own session to what it starts. The program of the subscription must begin one itself.
for (const key of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|MCP_)/.test(key)) delete process.env[key];

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));
const read = (file: string): unknown => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const plain = (text: string) => text.replaceAll(home, "<home>").replaceAll(home.replaceAll("\\", "/"), "<home>");
const keep = (record: object) => writeFileSync(path.join(home, `${name}.${what}.json`), plain(JSON.stringify(record, null, 2)));

async function studio() {
  mkdirSync(home, { recursive: true });
  const engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false, vault: new WindowsDpapiVault(path.join(home, "vault")) });
  const daemon = await startLocalDaemon({ homeDir: home, engine, services: createLocalServices(engine, home), uiDistDir: path.resolve("apps/studio-ui/dist") } as never);
  return { daemon, end: async () => { await daemon.close(); engine.close(); } };
}

async function byDaemon() {
  const { daemon, end } = await studio();
  const call = async <T>(to: string, body?: object): Promise<T> => {
    const answer = await fetch(daemon.url + to, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    if (!answer.ok) throw new Error(`${to}: ${answer.status} ${await answer.text()}`);
    return (await answer.json()) as T;
  };
  const began = Date.now(), log: Array<{ second: number; line: string }> = [], answers: Array<{ ask: string; answer: string }> = [];
  const note = (line: string) => {
    if (log.at(-1)?.line === line) return;
    log.push({ second: Math.round((Date.now() - began) / 1000), line });
    console.log(`${name} ${log.at(-1)!.second}s ${line}`);
  };
  try {
    let id: string, before: object | undefined;
    if (what === "make") {
      const { tool, view, kind, ask } = WISHES[name!]!;
      await call(`/v1/tools/${tool}/allow`, { on: true });
      const reading = { title: name, kind, view, space: "open", people: 0, realism: 0, speech: 0, film: 0, combat: 0 };
      const { project } = await call<{ project: { project_id: string } }>("/v1/projects/create", { name, root_path: path.join(home, name!), engine: { id: "web", version: "probe-required" }, privacy: "hybrid-consent", budget: { currency: "USD", max_micros: 0 }, brief: ask, toolset: { reading, picks: { engine: "web" } } });
      id = project.project_id;
      await call(`/v1/projects/${id}/arcade/wish`, { ask, tool });
    } else {
      const { projects } = await call<{ projects: Array<{ project_id: string; name: string }> }>("/v1/projects");
      id = projects.find((p) => p.name === name)!.project_id;
      const now = await call<ArcadeView>(`/v1/projects/${id}/arcade`);
      before = { design: now.design?.id, files: now.files, outdated: now.outdated, tested: now.tested, script: sha256(readFileSync(path.join(dir, "game.js"))) };
      await call(`/v1/tools/${now.wish!.mind.tool}/allow`, { on: true });
      await call(`/v1/projects/${id}/arcade/make`, { from: "export" });
    }
    for (;;) {
      await pause(2000);
      const now = await call<ArcadeView>(`/v1/projects/${id}/arcade`);
      const card = now.talk?.findLast((said) => said.who === "tool");
      if (card?.who === "tool") note(`${card.step} by ${card.tool}: ${(card.lines.at(-1) ?? card.command).split("\n")[0]}`);
      if (now.asks?.length && !now.now) {
        for (const { ask, options } of now.asks) answers.push({ ask, answer: options[0]! });
        await call(`/v1/projects/${id}/arcade/make`, { answers });
        continue;
      }
      if (now.now) continue;
      const code = existsSync(path.join(dir, "game.js")) ? readFileSync(path.join(dir, "game.js"), "utf8") : "";
      keep({
        what, at: new Date(began).toISOString(), seconds: Math.round((Date.now() - began) / 1000), asked: now.wish?.ask, by: now.wish?.mind, answers, before,
        runtime: arcadeRuntime(), problem: now.problem, steps: now.went, design: now.design, script: { lines: code.split("\n").length, sha256: sha256(code) },
        skills: now.skills, tested: now.tested, outdated: now.outdated, files: now.files, evidence: read(path.join(dir, "evidence.json")), made: read(path.join(dir, "out", "made.json")),
        cards: now.talk?.flatMap((said) => (said.who === "tool" ? [{ step: said.step, tool: said.tool, seconds: said.seconds, ok: said.ok, said: said.lines.at(-1) }] : [])), log,
      });
      note(now.problem ?? `ready: ${now.files.map((f) => f.name).join(", ")}`);
      return;
    }
  } finally {
    await end();
  }
}

/** Opens the Studio as a person does, presses play in its frame, and looks at it. */
async function inStudio() {
  const { daemon, end } = await studio(), browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors: string[] = [], asked: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (said) => said.type() === "error" && errors.push(said.text()));
    page.on("request", (r) => !r.url().startsWith(daemon.url) && !/^(data|blob|about):/.test(r.url()) && asked.push(r.url()));
    const { projects } = (await (await fetch(`${daemon.url}/v1/projects`, { headers: { authorization: `Bearer ${daemon.token}` } })).json()) as { projects: Array<{ project_id: string; name: string }> };
    await page.addInitScript((id) => void (window === top && localStorage.setItem("zoawu.project", id)), projects.find((p) => p.name === name)!.project_id);
    await page.goto(daemon.studio);
    const game = page.locator("iframe").first().contentFrame();
    await game.locator("#go").click({ timeout: 30_000 });
    const level = game.locator("#panel button:not([disabled])").first();
    await level.click({ timeout: 2000 }).catch(() => undefined); // a game without levels begins at once
    await pause(3000);
    await page.screenshot({ path: path.join(home, `${name}.preview.png`) });
    keep({ what, at: new Date().toISOString(), runtime: arcadeRuntime(), begun: await game.locator("#card").isHidden(), score: await game.locator("#score").textContent(), errors, askedFromOutside: asked });
    console.log(readFileSync(path.join(home, `${name}.preview.json`), "utf8"));
  } finally {
    await browser.close();
    await end();
  }
}

/** What was given out: the same page in every file, and a page that plays from the disk without a network and keeps what it should. */
async function byHand() {
  const made = ArcadeExportsSchema.parse(read(path.join(dir, "out", "made.json"))), evidence = ArcadeEvidenceSchema.parse(read(path.join(dir, "evidence.json")));
  const file = (kind: string) => path.join(dir, "out", `${evidence.id}.${kind}`), html = readFileSync(file("html")), files: Record<string, object> = {};
  for (const [kind, said] of Object.entries(made.files)) {
    const bytes = readFileSync(file(kind));
    let carries: boolean | undefined;
    if (kind === "exe") carries = bytes.includes(html);
    if (kind === "apk" || kind === "aab") {
      const at = path.join(home, `${name}.${kind}.unpacked`), inside = kind === "apk" ? "assets/game.html" : "base/assets/game.html";
      mkdirSync(at, { recursive: true });
      const { ok, err } = await run({ exe: path.join(process.env.SystemRoot!, "System32", "tar.exe"), args: [] }, ["-xf", file(kind), "-C", at, inside]); // the tar of Windows reads zip files, that of Git does not
      if (!ok) throw new Error(err);
      carries = readFileSync(path.join(at, inside)).equals(html);
    }
    files[kind] = { bytes: bytes.length, sha256: sha256(bytes), asWrittenDown: sha256(bytes) === said.sha256, ...(carries !== undefined && { carriesThePage: carries }) };
  }

  const asked: string[] = [], code = (read(path.join(dir, "game.json")) as { code: string }).code;
  const profile = path.join(home, `${name}.profile`), address = pathToFileURL(file("html")).href;
  const open = async () => {
    const context = await chromium.launchPersistentContext(profile, { channel: "chrome", viewport: { width: 1280, height: 800 } }), page = await context.newPage();
    page.on("request", (r) => !/^(file|data|blob|about):/.test(r.url()) && asked.push(r.url()));
    await page.goto(address);
    const control = await takeControl(page);
    await control.evaluate((c) => c.started());
    return { context, page, control, kept: () => page.evaluate("Object.fromEntries(Object.entries(localStorage))") as Promise<Record<string, string>> };
  };
  const first = await open(), faults: string[] = [], room = await BotRoom.open(first.context.browser()!, code);
  await first.page.locator("#go").click();
  const levels = first.page.locator("#panel button:not([disabled])"); // a game with levels shows them first
  if ((await first.control.evaluate((c) => c.look())).phase === "title" && (await levels.count())) await levels.first().click();
  const player = await room.player(), hands = new Hands(first.page, await first.page.context().newCDPSession(first.page), false);
  const play = playing(first.control, player, hands, (fault) => faults.push(fault));
  let last = await first.control.evaluate((c) => c.look());
  for (const until = Date.now() + 120_000; Date.now() < until && !faults.length && last.phase !== "over"; ) {
    await pause(500);
    last = await first.control.evaluate((c) => c.look());
    if (last.hands > 20 && !existsSync(path.join(home, `${name}.check.png`))) await first.page.screenshot({ path: path.join(home, `${name}.check.png`) });
  }
  await play.stop();
  await pause(1500);
  const kept = await first.kept();
  await first.context.close();
  const second = await open(), again = await second.kept();
  await second.page.screenshot({ path: path.join(home, `${name}.reopened.png`) });
  const runtime = await second.page.locator('meta[name="zoawu-runtime"]').getAttribute("content");
  await second.context.close();
  keep({
    what, at: new Date().toISOString(), runtime, files,
    fromDisk: { round: { phase: last.phase, won: last.won, stage: last.stage, score: last.peakScore, hands: last.hands, seconds: Math.round(last.seconds) }, faults: [...last.faults, ...faults], askedFromTheNetwork: asked, kept: Object.keys(kept), theSameAfterOpeningAgain: JSON.stringify(kept) === JSON.stringify(again) },
  });
  console.log(readFileSync(path.join(home, `${name}.check.json`), "utf8"));
}

await (what === "check" ? byHand() : what === "preview" ? inStudio() : byDaemon());
