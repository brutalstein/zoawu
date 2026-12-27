import type { ArcadeDesign } from "@zoawu/contracts";
import { chromium, type Browser, type Page } from "playwright-core";

/** What the shell of a light game tells about itself. */
interface Look { phase: "title" | "play" | "paused" | "over"; round: number; won?: boolean; score: number; level: number; peakScore?: number; peakLevel?: number; lives: number | null; things: number; calls: number; W: number; H: number }
declare const window: {
  __zw: { ready: boolean; faults: string[]; begin(level?: number): void; bot(on: boolean): void; seed(n: number): void; over(): void; drawn?: () => Promise<boolean>; look(): Look; frames(): number[] };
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
/** A level is won in 30 to 90 seconds, and a busy computer gets a little more. So many are tried, spread from the first to the last, three at a time. */
const LEVEL_MS = 110_000;
const MOST_LEVELS = 12;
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
  spans: { plays: number; idles: number; limit?: number; level?: number } = { plays: PLAYS_MS, idles: IDLES_MS },
  open: () => Promise<Browser> = openBrowser,
): Promise<ArcadeTrial> {
  signal.throwIfAborted();
  const browser = await open();
  if (signal.aborted) {
    await browser.close().catch(() => undefined);
    signal.throwIfAborted();
  }
  const limit = spans.limit ?? spans.plays * 3 + 30_000;
  const hangMs = Math.min(10_000, limit);
  const deadline = new AbortController();
  let timer = setTimeout(() => deadline.abort(new Error("The game froze.")), limit).unref();
  const stop = () => void browser.close().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  deadline.signal.addEventListener("abort", stop, { once: true });
  // An infinite loop locks the page thread, so any single browser call that hangs past hangMs fails fast.
  const watch = <T>(work: Promise<T>): Promise<T> => {
    const hang = setTimeout(() => deadline.abort(new Error("The game froze.")), hangMs).unref();
    return work.finally(() => clearTimeout(hang));
  };
  const faults: string[] = [], pictures: ArcadeTrial["pictures"] = [];
  const openPage = async ({ name, ...device }: typeof PHONE | typeof DESK, seed: number) => {
    const context = await browser.newContext(device), page = await context.newPage();
    await context.route("**/*", (route) => route.abort()); // it needs nothing from anywhere
    page.on("console", (said) => said.type() === "error" && faults.push(`On a ${name}, the console says: ${said.text().slice(0, 400)}`));
    page.on("pageerror", (error) => faults.push(`On a ${name}: ${String(error.message || error).slice(0, 400)}`));
    await watch(page.setContent(html, { waitUntil: "load" }));
    const ready = await page.waitForFunction(() => window.__zw?.ready, undefined, { timeout: Math.min(15_000, limit) }).then(() => true, () => false);
    if (!ready) faults.push(`On a ${name}, the game never started. ${(await watch(page.evaluate(() => window.__zw?.faults ?? []))).join("\n")}`);
    else await watch(page.evaluate((n) => window.__zw.seed(n), seed));
    return { page, ready };
  };
  const picture = async (page: Page, name: string) => void pictures.push({ name, jpeg: await watch(page.screenshot({ type: "jpeg", quality: 82 })) });
  const look = (page: Page) => watch(page.evaluate(() => window.__zw.look()));

  const played = async (device: typeof PHONE | typeof DESK) => {
    const { page, ready } = await openPage(device, 7);
    if (!ready) return undefined;
    await page.waitForTimeout(500);
    await picture(page, `${device.name}-1-title`);
    const slow = "isMobile" in device ? await page.context().newCDPSession(page) : undefined;
    // A person begins with the button. That it can be reached is a part of the trial.
    const clicked = await page.locator("#go").click({ timeout: 4000 }).then(() => true, () => false);
    const first = clicked ? await look(page) : undefined;
    if (!first || first.round < 1 || first.phase === "title") {
      faults.push(`On a ${device.name}, the button that starts the game cannot be pressed.`);
      await page.context().close();
      return undefined;
    }
    await slow?.send("Emulation.setCPUThrottlingRate", { rate: PHONE_SLOWNESS });
    await watch(page.evaluate(() => (window.__zw.bot(true), window.__zw.frames())));
    let bestScore = first.peakScore ?? first.score, bestLevel = first.peakLevel ?? first.level, atIdle: number | undefined;
    let won = Boolean(first.won), drew = false, drawChecks = 0, rounds = 0, most = 0, shot = 0;
    const started = Date.now(), until = started + spans.plays, step = spans.plays / 4, frames: number[] = [];
    const idleUntil = started + spans.idles;
    // On a busy computer the clock of a game runs behind. One that got nowhere yet has three times as long to show that it can.
    const nowhere = () => !rounds && (design.scored ? bestScore <= 0 : bestLevel <= 1 && !won);
    while (Date.now() < until || (design.scored && atIdle === undefined && Date.now() < idleUntil) || (nowhere() && Date.now() < until + spans.plays * 2)) {
      const left = idleUntil - Date.now();
      await page.waitForTimeout(atIdle === undefined && left > 0 ? Math.min(400, left) : 400);
      const now = await look(page);
      most = Math.max(most, now.things);
      bestScore = Math.max(bestScore, now.peakScore ?? now.score);
      bestLevel = Math.max(bestLevel, now.peakLevel ?? now.level);
      if (atIdle === undefined && Date.now() >= idleUntil) atIdle = bestScore;
      if (now.won) won = true;
      frames.push(...(await watch(page.evaluate(() => window.__zw.frames()))));
      if (!drew && drawChecks < 3 && (now.phase === "play" || now.phase === "over")) {
        drawChecks++;
        if ((await watch(page.evaluate(() => window.__zw.drawn?.() ?? true))) !== false) drew = true;
        await watch(page.evaluate(() => window.__zw.frames()));
      }
      if (shot < 4 && Date.now() > started + step * (shot + 0.6) && now.phase === "play") {
        await picture(page, `${device.name}-${++shot + 1}-play`);
        // Discard the compositor stall caused by taking a screenshot.
        await watch(page.evaluate(() => window.__zw.frames()));
      }
      tell(`${device.name}: score ${now.score}${now.level ? `, level ${now.level}` : ""}`);
      if (now.phase === "over") {
        rounds++;
        if (now.won) won = true;
        if (rounds === 1) {
          await page.waitForTimeout(900);
          await picture(page, `${device.name}-9-over`);
          await page.locator("#go").click({ timeout: 4000 }).catch(() => faults.push(`On a ${device.name}, the button to play again cannot be pressed.`));
        } else {
          await watch(page.evaluate(() => window.__zw.begin()));
        }
        await watch(page.evaluate(() => window.__zw.frames()));
        const again = await look(page);
        if (again.round <= now.round) faults.push("After a round ends, a new one does not begin.");
      }
      if ((await watch(page.evaluate(() => window.__zw.faults.length))) > 0) break;
    }
    for (const text of await watch(page.evaluate(() => window.__zw.faults))) faults.push(`On a ${device.name}: ${text}`);
    await page.context().close();
    return { bestScore, bestLevel, atIdle, won, drew, drawChecks, rounds, most, frames: frames.slice(20) };
  };
  const idled = async () => {
    const { page, ready } = await openPage(DESK, 7);
    if (!ready) return undefined;
    await watch(page.evaluate(() => window.__zw.begin()));
    let score = 0;
    const until = Date.now() + spans.idles;
    for (;;) {
      const now = await look(page);
      score = Math.max(score, now.peakScore ?? now.score);
      const left = until - Date.now();
      if (left <= 0 || now.phase === "over" || (await watch(page.evaluate(() => window.__zw.faults.length))) > 0) break;
      await page.waitForTimeout(Math.min(400, left));
    }
    for (const text of await watch(page.evaluate(() => window.__zw.faults))) faults.push(`While idle: ${text}`);
    await page.context().close();
    return { score };
  };
  /** The first minute shows the first level only. What cannot be won further on would be found by the person. */
  const levelled = async (levels: number) => {
    const count = Math.min(levels, MOST_LEVELS), left = Array.from({ length: count }, (_, i) => 1 + Math.round((i * (levels - 1)) / (count - 1)));
    const most = spans.level ?? LEVEL_MS;
    clearTimeout(timer);
    timer = setTimeout(() => deadline.abort(new Error("The game froze.")), Math.ceil(count / 3) * (most + 20_000)).unref();
    const play = async (level: number) => {
      const { page, ready } = await openPage(DESK, 7);
      if (!ready) return;
      const begin = () => watch(page.evaluate((n) => (window.__zw.bot(true), window.__zw.begin(n)), level));
      await begin();
      const until = Date.now() + most;
      let won = false, lost = 0, score = 0, broken = false, shown = level < levels;
      while (!won && !broken && lost < 3 && Date.now() < until) {
        await page.waitForTimeout(400);
        const now = await look(page);
        score = Math.max(score, now.peakScore ?? now.score);
        broken = (await watch(page.evaluate(() => window.__zw.faults.length))) > 0;
        if (!shown && now.phase === "play" && until - Date.now() < most * 0.9) shown = (await picture(page, `computer-6-play-level-${level}`), true);
        if (now.phase !== "over") continue;
        won = Boolean(now.won);
        if (!won && ++lost < 3) await begin();
      }
      for (const text of await watch(page.evaluate(() => window.__zw.faults))) faults.push(`In level ${level}: ${text}`);
      if (!won && !broken) faults.push(`Level ${level}: the game's own player lost ${lost} times and never won it in ${Math.round(most / 1000)} seconds, with ${score} points at best. Either the level cannot be won in 30 to 90 seconds, or bot(Z) gets stuck in what is new there.`);
      tell(`level ${level}: ${won ? "won" : "not won"}`);
      await page.context().close();
    };
    await Promise.all([0, 1, 2].map(async () => { for (let next = left.shift(); next; next = left.shift()) await play(next); }));
    return count;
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
      if (trial.drawChecks > 0 && !trial.drew) faults.push(`On a ${name}, the game drew nothing on the screen.`);
      if (trial.bestScore <= 0 && trial.bestLevel <= 1 && !trial.won && !trial.rounds) faults.push(`On a ${name}, the game's own player got nowhere in ${spans.plays / 1000} seconds: no point, no level, no end. Either bot(Z) does not play well or the game does not answer to hands.`);
      if (design.scored && trial.bestScore <= 0) faults.push(`On a ${name}, the game's own player made no point in ${trial.rounds + 1} rounds. The start is too hard, the player bot(Z) plays badly, or the score is never told with Z.add or Z.tell.`);
      if (!design.scored && trial.rounds > 0 && trial.bestLevel <= 1 && !trial.won) faults.push(`On a ${name}, the game's own player never won or passed the first level in ${trial.rounds} rounds.`);
      if (trial.most > MOST_THINGS) faults.push(`On a ${name}, ${trial.most} things are in the scene at once. Things that left the screen must be destroyed or used again.`);
      const slow = at(trial.frames, 0.95);
      if (trial.frames.length > 60 && slow > (name === "phone" ? 40 : 28)) faults.push(`On a ${name}, one picture in twenty takes ${Math.round(slow)} ms and more. Draw less each picture: pictures instead of Graphics that are drawn anew, instances instead of many meshes, fewer lights and particles.`);
    }
    const playedAtIdle = desk?.atIdle;
    if (design.scored && idle && playedAtIdle !== undefined && idle.score > 0 && idle.score >= playedAtIdle) faults.push(`Whoever does nothing gets ${idle.score} points, as many as the game's own player. Points must come from what the person does.`);
    const usual = phone?.frames.length ? Math.round(1000 / Math.max(1, at(phone.frames, 0.5))) : 0;
    const levels = !faults.length && (design.levels ?? 0) > 1 ? await Promise.race([levelled(design.levels!), aborted]) : 0;
    const told = `${design.scored ? `Best score ${Math.max(phone?.bestScore ?? 0, desk?.bestScore ?? 0)}` : `Level ${Math.max(phone?.bestLevel ?? 0, desk?.bestLevel ?? 0)}`} in ${(phone?.rounds ?? 0) + (desk?.rounds ?? 0) + 2} rounds, ${usual} pictures a second on a slowed phone${levels && !faults.length ? `, ${levels === design.levels ? "all " : ""}${levels} levels won` : ""}`;
    return { faults: [...new Set(faults)].slice(0, 10), told, pictures: pictures.sort((a, b) => a.name.localeCompare(b.name)) };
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
