import type { ArcadeDesign } from "@zoawu/contracts";
import { chromium, type Browser, type Page } from "playwright-core";

/** What the shell of a light game tells about itself. */
interface Look { phase: "title" | "play" | "paused" | "over"; round: number; score: number; level: number; lives: number | null; things: number; calls: number; W: number; H: number }
declare const window: {
  __zw: { ready: boolean; faults: string[]; begin(): void; bot(on: boolean): void; seed(n: number): void; over(): void; look(): Look; frames(): number[] };
};

export interface ArcadeTrial {
  /** What is wrong, in words that whoever wrote the game can work from. Empty: it holds. */
  faults: string[];
  /** Said to the person: how far it came and how smoothly it ran. */
  told: string;
  pictures: Array<{ name: string; jpeg: Buffer }>;
}

const PHONE = { name: "phone", viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const FLAT_PHONE = { ...PHONE, viewport: { width: 892, height: 412 } };
const DESK = { name: "computer", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
/** So long the game plays itself. What works shows itself in this time, and nobody waits minutes for it. */
const PLAYS_MS = 28_000;
const IDLES_MS = 12_000;
/** A phone of the middle class next to a computer. */
const PHONE_SLOWNESS = 4;
const MOST_THINGS = 2_500;

/** Chrome or Edge as it stands on this computer. Windows always has one. */
export async function openBrowser(): Promise<Browser> {
  for (const channel of ["chrome", "msedge"]) {
    const browser = await chromium.launch({ channel }).catch(() => undefined);
    if (browser) return browser;
  }
  throw new Error("A light game is tried in Chrome or Edge, and neither starts on this computer.");
}

const at = (frames: number[], share: number) => [...frames].sort((a, b) => a - b)[Math.floor(frames.length * share)] ?? 0;

/**
 * Plays a light game as hands would: on a slow phone and on a computer, once by its own player and once by nobody.
 * What a game must do whatever it is about is checked here; how it looks is judged from the pictures.
 */
export async function tryArcade(
  html: string,
  design: ArcadeDesign,
  signal: AbortSignal,
  tell: (said: string) => void,
  spans: { plays: number; idles: number; limit?: number } = { plays: PLAYS_MS, idles: IDLES_MS },
  open: () => Promise<Browser> = openBrowser,
): Promise<ArcadeTrial> {
  signal.throwIfAborted();
  const browser = await open();
  if (signal.aborted) {
    await browser.close().catch(() => undefined);
    signal.throwIfAborted();
  }
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("The game froze.")), spans.limit ?? spans.plays * 3 + 30_000).unref();
  const stop = () => void browser.close().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  deadline.signal.addEventListener("abort", stop, { once: true });
  const faults: string[] = [], pictures: ArcadeTrial["pictures"] = [];
  const openPage = async ({ name, ...device }: typeof PHONE | typeof DESK, seed: number) => {
    const context = await browser.newContext(device), page = await context.newPage();
    await context.route("**/*", (route) => route.abort()); // it needs nothing from anywhere
    page.on("console", (said) => said.type() === "error" && faults.push(`On a ${name}, the console says: ${said.text().slice(0, 400)}`));
    await page.setContent(html, { waitUntil: "load" });
    const ready = await page.waitForFunction(() => window.__zw?.ready, undefined, { timeout: 15_000 }).then(() => true, () => false);
    if (!ready) faults.push(`On a ${name}, the game never started. ${(await page.evaluate(() => window.__zw?.faults ?? [])).join("\n")}`);
    else await page.evaluate((n) => window.__zw.seed(n), seed);
    return { page, ready };
  };
  const picture = async (page: Page, name: string) => void pictures.push({ name, jpeg: await page.screenshot({ type: "jpeg", quality: 82 }) });
  const look = (page: Page) => page.evaluate(() => window.__zw.look());

  const played = async (device: typeof PHONE | typeof DESK) => {
    const { page, ready } = await openPage(device, 7);
    if (!ready) return undefined;
    await page.waitForTimeout(500);
    await picture(page, `${device.name}-1-title`);
    const slow = "isMobile" in device ? await page.context().newCDPSession(page) : undefined;
    // A person begins with the button. That it can be reached is a part of the trial.
    await page.locator("#go").click({ timeout: 4000 }).catch(() => faults.push(`On a ${device.name}, the button that starts the game cannot be pressed.`));
    await slow?.send("Emulation.setCPUThrottlingRate", { rate: PHONE_SLOWNESS });
    await page.evaluate(() => (window.__zw.bot(true), window.__zw.frames()));
    let best: Look | undefined, rounds = 0, most = 0, shot = 0;
    const until = Date.now() + spans.plays, step = spans.plays / 4, frames: number[] = [];
    // On a busy computer the clock of a game runs behind. One that got nowhere yet has three times as long to show that it can.
    const nowhere = () => !rounds && (design.scored ? (best?.score ?? 0) <= 0 : (best?.level ?? 1) <= 1);
    while (Date.now() < until || (nowhere() && Date.now() < until + spans.plays * 2)) {
      await page.waitForTimeout(400);
      const now = await look(page);
      most = Math.max(most, now.things);
      if (!best || now.score > best.score || now.level > best.level) best = now;
      frames.push(...(await page.evaluate(() => window.__zw.frames())));
      if (Date.now() > until - spans.plays + step * (shot + 0.6) && now.phase === "play") await picture(page, `${device.name}-${++shot + 1}-play`);
      tell(`${device.name}: score ${now.score}${now.level ? `, level ${now.level}` : ""}`);
      if (now.phase === "over") {
        rounds++;
        if (rounds === 1) (await page.waitForTimeout(900), await picture(page, `${device.name}-9-over`));
        await page.evaluate(() => window.__zw.begin());
        const again = await look(page);
        if (again.phase !== "play" || again.score !== 0) faults.push("After a round ends, a new one does not begin from nothing.");
      }
      if ((await page.evaluate(() => window.__zw.faults.length)) > 0) break;
    }
    for (const text of await page.evaluate(() => window.__zw.faults)) faults.push(`On a ${device.name}: ${text}`);
    await page.context().close();
    return { best, rounds, most, frames: frames.slice(20) };
  };
  const idled = async () => {
    const { page, ready } = await openPage(DESK, 7);
    if (!ready) return undefined;
    await page.evaluate(() => window.__zw.begin());
    let score = 0, over = false;
    for (const until = Date.now() + spans.idles; Date.now() < until && !over; await page.waitForTimeout(300)) {
      const now = await look(page);
      [score, over] = [Math.max(score, now.score), now.phase === "over"];
    }
    await page.context().close();
    return { score, over };
  };

  let cancelAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    const fail = () => reject(signal.aborted ? signal.reason : deadline.signal.reason);
    cancelAbort = () => {
      signal.removeEventListener("abort", fail);
      deadline.signal.removeEventListener("abort", fail);
    };
    if (signal.aborted || deadline.signal.aborted) fail();
    else {
      signal.addEventListener("abort", fail, { once: true });
      deadline.signal.addEventListener("abort", fail, { once: true });
    }
  });
  void aborted.catch(() => undefined);

  try {
    const [phone, desk, idle] = await Promise.race([
      Promise.all([played(design.shape === "portrait" ? PHONE : FLAT_PHONE), played(DESK), idled()]),
      aborted,
    ]);
    signal.throwIfAborted();
    for (const [name, trial] of [["phone", phone], ["computer", desk]] as const) {
      if (!trial) continue;
      if (!trial.best || (trial.best.score <= 0 && trial.best.level <= 1 && !trial.rounds)) faults.push(`On a ${name}, the game's own player got nowhere in ${spans.plays / 1000} seconds: no point, no level, no end. Either bot(Z) does not play well or the game does not answer to hands.`);
      if (design.scored && trial.best && trial.best.score <= 0) faults.push(`On a ${name}, the game's own player made no point in ${trial.rounds + 1} rounds. The start is too hard, the player bot(Z) plays badly, or the score is never told with Z.add or Z.tell.`);
      if (trial.most > MOST_THINGS) faults.push(`On a ${name}, ${trial.most} things are in the scene at once. Things that left the screen must be destroyed or used again.`);
      const slow = at(trial.frames, 0.95);
      if (trial.frames.length > 60 && slow > (name === "phone" ? 40 : 28)) faults.push(`On a ${name}, one picture in twenty takes ${Math.round(slow)} ms and more. Draw less each picture: pictures instead of Graphics that are drawn anew, instances instead of many meshes, fewer lights and particles.`);
    }
    if (design.scored && idle && phone?.best && desk?.best && idle.score > 0 && idle.score >= Math.max(phone.best.score, desk.best.score)) faults.push(`Whoever does nothing gets ${idle.score} points, as many as the game's own player. Points must come from what the person does.`);
    const usual = phone?.frames.length ? Math.round(1000 / Math.max(1, at(phone.frames, 0.5))) : 0;
    const told = `${design.scored ? `Best score ${Math.max(phone?.best?.score ?? 0, desk?.best?.score ?? 0)}` : `Level ${Math.max(phone?.best?.level ?? 0, desk?.best?.level ?? 0)}`} in ${(phone?.rounds ?? 0) + (desk?.rounds ?? 0) + 2} rounds, ${usual} pictures a second on a slowed phone`;
    return { faults: [...new Set(faults)].slice(0, 10), told, pictures: pictures.sort((a, b) => b.name.localeCompare(a.name) * -1) };
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.signal.aborted) {
      return {
        faults: [...new Set([...faults, "The game froze and stopped answering (possible infinite loop in create, update, or bot)."])].slice(0, 10),
        told: "The game froze",
        pictures: pictures.sort((a, b) => a.name.localeCompare(b.name)),
      };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    cancelAbort();
    signal.removeEventListener("abort", stop);
    deadline.signal.removeEventListener("abort", stop);
    await browser.close().catch(() => undefined);
  }
}
