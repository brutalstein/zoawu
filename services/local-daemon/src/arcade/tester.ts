import type { ArcadeDesign } from "@zoawu/contracts";
import { chromium, type Browser, type JSHandle, type Page } from "playwright-core";
import { BotRoom, Hands, openAlone, playing, takeControl, type Control, type Look } from "./player.js";

export interface ArcadeTrial {
  /** What is wrong, in words that whoever wrote the game can work from. Empty: it holds. */
  faults: string[];
  /** Said to the person: how far it came and how smoothly it ran. */
  told: string;
  /** What was seen, apart for what the program did, what its own player reached and what only a person can say. */
  proof?: ArcadeProof;
  pictures: Array<{ name: string; jpeg: Buffer }>;
}

export interface ArcadeProof {
  /** It started, drew and did not break on any device, however well or badly it was played. */
  runs: boolean;
  /** The game's own player reached with its hands what doing nothing did not reach. */
  playedItself: boolean;
  /** So often its hands reached the game, over all rounds. */
  hands: number;
  best: { played: number; idle: number };
  /** Levels that it won and that did not win themselves. */
  levels: { won: number[]; of: number };
  /** How far the goals of the design came in the first rounds, as the game counts them. */
  goals: Array<{ stat: string; count: number; of: number }>;
  /** Whether a person can play it and likes to is never found out here. */
  playedByPerson: false;
}

const PHONE = { name: "phone", viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const FLAT_PHONE = { ...PHONE, viewport: { width: 892, height: 412 } };
const DESK = { name: "computer", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
/** So long the game plays itself. What works shows itself in this time, and nobody waits minutes for it. */
const PLAYS_MS = 28_000;
const IDLES_MS = 12_000;
/** A level is won in 30 to 90 seconds, and a busy computer gets a little more. So many are tried, spread from the first to the last, two at a time, each next to one that nobody touches. */
const LEVEL_MS = 110_000;
const MOST_LEVELS = 12;
const LEVELS_AT_ONCE = 2;
/** So many seconds nobody touches a game that was won in so many: a little more, for one that wins itself a little later. */
const longer = (seconds: number) => (seconds ? seconds * 1.2 + 1 : 0);
/** A phone of the middle class next to a computer. */
const PHONE_SLOWNESS = 4;
const MOST_THINGS = 2_500;

/** Chrome or Edge as it stands on this computer. Windows always has one. */
export async function openBrowser(): Promise<Browser> {
  for (const channel of ["chrome", "msedge"]) {
    // No rule of a page stops WebRTC, so the browser does: a game under trial finds no way out through it.
    const browser = await chromium.launch({ channel, args: ["--webrtc-ip-handling-policy=disable_non_proxied_udp"] }).catch(() => undefined);
    if (browser) return browser;
  }
  throw new Error("A light game is tried in Chrome or Edge, and neither starts on this computer.");
}

const at = (frames: number[], share: number) => [...frames].sort((a, b) => a - b)[Math.floor(frames.length * share)] ?? 0;

/** What one device showed while the game's own player had it. */
export interface Played {
  bestScore: number; bestLevel: number;
  /** The score when the time was up that whoever does nothing gets too. */
  atIdle: number | undefined;
  won: boolean;
  /** Seconds of the quickest round that was won. */
  wonIn: number | undefined;
  /** It was won before a hand had reached the game. */
  untouched: boolean;
  drew: boolean; drawChecks: number; rounds: number; most: number; frames: number[]; hands: number; refused: number;
  goals: ArcadeProof["goals"];
}
/** The same game, and nobody touches it. */
export interface Idle { score: number; level: number; won: boolean; seconds: number }

/** Doing nothing got nearly as far. The two never run in exactly the same step, so nearly is as good as wholly. */
const NEARLY = 0.9;

/**
 * What the two devices and the untouched game say together. The game tells its score and its end itself, so neither
 * counts alone: a point or a win is one when hands reached the game before it, and when it did not come without them.
 */
export function judged(design: ArcadeDesign, played: { phone?: Played | undefined; computer?: Played | undefined }, idle: Idle | undefined, seconds: number): string[] {
  const faults: string[] = [];
  for (const [name, trial] of Object.entries(played)) {
    if (!trial) continue;
    if (trial.drawChecks > 0 && !trial.drew) faults.push(`On a ${name}, the game drew nothing on the screen.`);
    if (trial.untouched) faults.push(`On a ${name}, the game says that it was won before any hand had touched it. Z.win may only follow from what the player does.`);
    if (trial.refused > 0) faults.push(`On a ${name}, the game sent ${trial.refused} messages that are not in Z, or more at once than anybody sees. Use only what Z gives, and only when something changes.`);
    if (trial.bestScore <= 0 && trial.bestLevel <= 1 && !trial.won && !trial.rounds) faults.push(`On a ${name}, the game's own player got nowhere in ${seconds} seconds: no point, no level, no end. Either bot(look, memory) does not play well, observe(Z) does not show it enough, or the game does not answer to hands.`);
    if (design.scored && trial.bestScore <= 0) faults.push(`On a ${name}, the game's own player made no point in ${trial.rounds + 1} rounds. The start is too hard, bot(look, memory) plays badly or sees too little, or the score is never told with Z.add or Z.tell.`);
    if (!design.scored && trial.rounds > 0 && trial.bestLevel <= 1 && !trial.won) faults.push(`On a ${name}, the game's own player never won or passed the first level in ${trial.rounds} rounds.`);
    if (trial.most > MOST_THINGS) faults.push(`On a ${name}, ${trial.most} things are in the scene at once. Things that left the screen must be destroyed or used again.`);
    const slow = at(trial.frames, 0.95);
    if (trial.frames.length > 60 && slow > (name === "phone" ? 40 : 28)) faults.push(`On a ${name}, one picture in twenty takes ${Math.round(slow)} ms and more. Draw less each picture: pictures instead of Graphics that are drawn anew, instances instead of many meshes, fewer lights and particles.`);
  }
  if (!idle) return faults;
  const same = played.computer?.atIdle;
  if (idle.won) faults.push(`Whoever does nothing wins after ${Math.round(idle.seconds)} seconds. A round must be won by what the person does.`);
  else if (design.scored && same !== undefined && idle.score > 0 && idle.score >= same * NEARLY) faults.push(`Whoever does nothing gets ${idle.score} points, and the game's own player ${same} in the same time. Points must come from what the person does.`);
  else if (!design.scored && !design.levels && played.computer && !played.computer.won && played.computer.bestLevel > 1 && idle.level >= played.computer.bestLevel) faults.push(`Whoever does nothing comes to level ${idle.level}, as far as the game's own player.`);
  return faults;
}

/**
 * Plays a light game as hands would: on a slow phone and on a computer, once by its own player and once by nobody.
 * What a game must do whatever it is about is checked here; how it looks is judged from the pictures. The game, its player
 * and whoever judges them stand apart: docs/arcade-isolation.md says how.
 */
export async function tryArcade(
  { html, code }: { html: string; code: string },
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
  const limit = spans.limit ?? spans.plays * 5 + 40_000;
  const hangMs = Math.min(10_000, limit);
  const deadline = new AbortController();
  let timer = setTimeout(() => deadline.abort(new Error("The game froze.")), limit).unref();
  const stop = () => void browser.close().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  deadline.signal.addEventListener("abort", stop, { once: true });
  // A frozen game never answers its shell, so any single question that hangs past hangMs fails fast.
  const watch = <T>(work: Promise<T>): Promise<T> => {
    const hang = setTimeout(() => deadline.abort(new Error("The game froze.")), hangMs).unref();
    return work.finally(() => clearTimeout(hang));
  };
  const faults: string[] = [], pictures: ArcadeTrial["pictures"] = [];
  let room: Promise<BotRoom> | undefined;
  const openPage = async ({ name, ...device }: typeof PHONE | typeof DESK, seed: number) => {
    const context = await browser.newContext(device), page = await context.newPage();
    page.on("console", (said) => said.type() === "error" && faults.push(`On a ${name}, the console says: ${said.text().slice(0, 400)}`));
    page.on("pageerror", (error) => faults.push(`On a ${name}: ${String(error.message || error).slice(0, 400)}`));
    await watch(openAlone(page, html)); // it needs nothing from anywhere
    const control = await watch(takeControl(page));
    let late: ReturnType<typeof setTimeout> | undefined;
    const ready = await Promise.race([control.evaluate((c) => c.started()), new Promise<false>((no) => (late = setTimeout(no, Math.min(15_000, limit), false)))]);
    clearTimeout(late);
    if (ready) await watch(control.evaluate((c, n) => c.seed(n), seed));
    else faults.push(`On a ${name}, the game never started. ${(await page.locator("#fault").textContent({ timeout: 1000 }).catch(() => "")) ?? ""}`.trim());
    return { page, control, ready };
  };
  const picture = async (page: Page, name: string) => void pictures.push({ name, jpeg: await watch(page.screenshot({ type: "jpeg", quality: 82 })) });
  const look = (control: JSHandle<Control>) => watch(control.evaluate((c) => c.look()));
  const frames = (control: JSHandle<Control>) => watch(control.evaluate((c) => c.frames()));
  /** Whether there is anything to see, from outside: what the browser shows, without the screens of the shell. */
  const draws = async (page: Page, control: JSHandle<Control>) => {
    const shot = await watch(page.screenshot({ type: "jpeg", quality: 60, scale: "css", style: "#ui{visibility:hidden!important}" }));
    return watch(control.evaluate((c, jpeg) => c.drawn(jpeg), shot.toString("base64")));
  };
  /** Its own player takes the game into its hands. */
  const handOver = async (page: Page, control: JSHandle<Control>, name: string, touch: boolean) => {
    const player = await watch((await watch((room ??= BotRoom.open(browser, code)))).player());
    const play = playing(control, player, new Hands(page, await page.context().newCDPSession(page), touch), (fault) => faults.push(`On a ${name}: ${fault}`));
    return async () => { await play.stop(); await player.close().catch(() => undefined); };
  };

  const played = async (device: typeof PHONE | typeof DESK): Promise<Played | undefined> => {
    const { page, control, ready } = await openPage(device, 7);
    if (!ready) return void (await page.context().close());
    await page.waitForTimeout(500);
    await picture(page, `${device.name}-1-title`);
    // A person begins with the button. That it can be reached is a part of the trial.
    const clicked = await page.locator("#go").click({ timeout: 4000 }).then(() => true, () => false);
    const first = clicked ? await look(control) : undefined;
    if (!first || first.round < 1 || first.phase === "title") {
      faults.push(`On a ${device.name}, the button that starts the game cannot be pressed.`);
      return void (await page.context().close());
    }
    const phone = "isMobile" in device;
    // The frame of the game may run in a process of its own, which is slowed by itself.
    if (phone) for (const where of [page, ...page.frames().slice(1)]) {
      const slow = await page.context().newCDPSession(where).catch(() => undefined);
      await slow?.send("Emulation.setCPUThrottlingRate", { rate: PHONE_SLOWNESS });
    }
    const handsOff = await handOver(page, control, device.name, phone);
    await frames(control);
    const level = (now: Look) => (design.levels ? now.stage : now.peakLevel);
    const seen: Played = { bestScore: first.peakScore, bestLevel: level(first), atIdle: undefined, won: false, wonIn: undefined, untouched: false, drew: false, drawChecks: 0, rounds: 0, most: 0, frames: [], hands: 0, refused: 0, goals: [] };
    let shot = 0, before = 0;
    const started = Date.now(), until = started + spans.plays, step = spans.plays / 4;
    const idleUntil = started + spans.idles;
    // On a busy computer the clock of a game runs behind. One that got nowhere yet has three times as long to show that it can.
    const nowhere = () => !seen.rounds && (design.scored ? seen.bestScore <= 0 : seen.bestLevel <= 1 && !seen.won);
    while (Date.now() < until || (design.scored && seen.atIdle === undefined && Date.now() < idleUntil) || (nowhere() && Date.now() < until + spans.plays * 2)) {
      const left = idleUntil - Date.now();
      await page.waitForTimeout(seen.atIdle === undefined && left > 0 ? Math.min(400, left) : 400);
      const now = await look(control);
      Object.assign(seen, { most: Math.max(seen.most, now.things), bestScore: Math.max(seen.bestScore, now.peakScore), bestLevel: Math.max(seen.bestLevel, level(now)), hands: before + now.hands, refused: now.refused, goals: now.goals });
      if (seen.atIdle === undefined && Date.now() >= idleUntil) seen.atIdle = seen.bestScore;
      seen.frames.push(...(await frames(control)));
      if (!seen.drew && seen.drawChecks < 3 && (now.phase === "play" || now.phase === "over")) {
        seen.drawChecks++;
        seen.drew = await draws(page, control);
        await frames(control);
      }
      if (shot < 4 && Date.now() > started + step * (shot + 0.6) && now.phase === "play") {
        await picture(page, `${device.name}-${++shot + 1}-play`);
        // Discard the compositor stall caused by taking a screenshot.
        await frames(control);
      }
      tell(`${device.name}: score ${now.score}${now.level ? `, level ${now.level}` : ""}`);
      if (now.faults.length || faults.some((f) => f.includes("bot(look, memory)"))) break;
      // Its player may have pressed the pause of the shell, as anybody can.
      if (now.phase === "paused") await page.locator("#go").click({ timeout: 4000 }).catch(() => undefined);
      if (now.phase === "over") {
        seen.rounds++;
        before += now.hands;
        if (now.won) {
          seen.won = true;
          seen.wonIn = Math.min(seen.wonIn ?? Infinity, now.seconds);
          if (!now.wonBy) seen.untouched = true;
        }
        if (seen.rounds === 1) {
          await page.waitForTimeout(900);
          await picture(page, `${device.name}-9-over`);
          await page.locator("#go").click({ timeout: 4000 }).catch(() => faults.push(`On a ${device.name}, the button to play again cannot be pressed.`));
        } else {
          await watch(control.evaluate((c) => c.begin()));
        }
        await frames(control);
        if ((await look(control)).round <= now.round) faults.push("After a round ends, a new one does not begin.");
      }
    }
    await handsOff();
    for (const text of (await look(control)).faults) faults.push(`On a ${device.name}: ${text}`);
    await page.context().close();
    return { ...seen, frames: seen.frames.slice(20) };
  };
  /** Nobody touches it: as long as the others need for their points, and longer than they needed for a win. */
  const idled = async (others: Promise<Array<Played | undefined>>): Promise<Idle | undefined> => {
    const { page, control, ready } = await openPage(DESK, 7);
    if (!ready) return void (await page.context().close());
    let needs: number | undefined;
    void others.then((all) => (needs = Math.max(0, ...all.map((p) => longer(p?.wonIn ?? 0)))), () => (needs = 0));
    await watch(control.evaluate((c) => c.begin()));
    const until = Date.now() + spans.idles, idle: Idle = { score: 0, level: 0, won: false, seconds: 0 };
    for (;;) {
      // It is asked what it shows as well, or a game could tell by that question whether somebody plays.
      const now = await watch(control.evaluate((c) => c.see())), left = until - Date.now();
      Object.assign(idle, { won: now.won, seconds: now.seconds });
      if (left > -400) Object.assign(idle, { score: Math.max(idle.score, now.peakScore), level: Math.max(idle.level, now.peakLevel) });
      if (now.phase === "over" || now.faults.length || (left <= 0 && needs !== undefined && now.seconds >= needs)) {
        for (const text of now.faults) faults.push(`While idle: ${text}`);
        break;
      }
      await page.waitForTimeout(left > 0 ? Math.min(400, left) : 400);
    }
    await page.context().close();
    return idle;
  };
  const levelsWon: number[] = [];
  let levelHands = 0;
  /** The first minute shows the first level only. What cannot be won further on, or wins itself there, would be found by the person. */
  const levelled = async (levels: number) => {
    const count = Math.min(levels, MOST_LEVELS), left = Array.from({ length: count }, (_, i) => 1 + Math.round((i * (levels - 1)) / (count - 1)));
    const most = spans.level ?? LEVEL_MS;
    clearTimeout(timer);
    timer = setTimeout(() => deadline.abort(new Error("The game froze.")), Math.ceil(count / LEVELS_AT_ONCE) * (longer(most / 1000) * 1000 + 30_000)).unref();
    const play = async (level: number) => {
      const [{ page, control, ready }, alone] = await Promise.all([openPage(DESK, 7), openPage(DESK, 7)]);
      const begin = () => watch(control.evaluate((c, n) => c.begin(n), level));
      let won = false, wonBy = 0, wonIn = 0, lost = 0, score = 0, broken: string[] = [], shown = level < levels;
      if (ready && alone.ready) {
        await Promise.all([begin(), watch(alone.control.evaluate((c, n) => c.begin(n), level))]);
        const until = Date.now() + most, handsOff = await handOver(page, control, `computer in level ${level}`, false), known = faults.length;
        while (!won && !broken.length && faults.length === known && lost < 3 && Date.now() < until) {
          await page.waitForTimeout(400);
          const now = await look(control);
          score = Math.max(score, now.peakScore);
          broken = now.faults;
          if (!shown && now.phase === "play" && until - Date.now() < most * 0.9) shown = (await picture(page, `computer-6-play-level-${level}`), true);
          if (now.phase === "paused" && !broken.length) await page.locator("#go").click({ timeout: 4000 }).catch(() => undefined);
          if (now.phase !== "over") continue;
          ({ won, seconds: wonIn } = now);
          wonBy = now.wonBy ?? 0;
          levelHands += now.hands;
          if (!won && ++lost < 3) await begin();
        }
        await handsOff();
        for (const text of broken) faults.push(`In level ${level}: ${text}`);
        if (!won && !broken.length) faults.push(`Level ${level}: the game's own player lost ${lost} times and never won it in ${Math.round(most / 1000)} seconds, with ${score} points at best. Either the level cannot be won in 30 to 90 seconds, or bot(look, memory) gets stuck in what is new there, or observe(Z) does not show it.`);
        let nobody = await watch(alone.control.evaluate((c) => c.see()));
        while (won && nobody.phase === "play" && nobody.seconds < longer(wonIn)) {
          await alone.page.waitForTimeout(400);
          nobody = await watch(alone.control.evaluate((c) => c.see()));
        }
        if (won && !wonBy) faults.push(`Level ${level} says that it was won before any hand had touched it. Z.win may only follow from what the player does.`);
        else if (won && nobody.won) faults.push(`Level ${level}: whoever does nothing wins it after ${Math.round(nobody.seconds)} seconds. A level must be won by what the person does.`);
        else if (won) levelsWon.push(level);
      }
      tell(`level ${level}: ${won ? "won" : "not won"}`);
      await Promise.all([page.context().close(), alone.page.context().close()]);
    };
    await Promise.all(Array.from({ length: LEVELS_AT_ONCE }, async () => { for (let next = left.shift(); next; next = left.shift()) await play(next); }));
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
    const both = Promise.all([played(design.shape === "portrait" ? PHONE : FLAT_PHONE), played(DESK)]);
    const [[phone, desk], idle] = await Promise.race([Promise.all([both, idled(both)]), aborted]);
    signal.throwIfAborted();
    const whole = Boolean(phone?.drew && desk?.drew && idle) && faults.every((f) => /observe\(Z\)|bot\(look, memory\)/.test(f));
    faults.push(...judged(design, { phone, computer: desk }, idle, spans.plays / 1000));
    const usual = phone?.frames.length ? Math.round(1000 / Math.max(1, at(phone.frames, 0.5))) : 0;
    const levels = !faults.length && (design.levels ?? 0) > 1 ? await Promise.race([levelled(design.levels!), aborted]) : 0;
    const good = !faults.length, best = Math.max(phone?.bestScore ?? 0, desk?.bestScore ?? 0), hands = (phone?.hands ?? 0) + (desk?.hands ?? 0) + levelHands;
    const told = `${design.scored ? `Best score ${best}, ${idle?.score ?? 0} without a hand` : `Level ${Math.max(phone?.bestLevel ?? 0, desk?.bestLevel ?? 0)}`} in ${(phone?.rounds ?? 0) + (desk?.rounds ?? 0) + 2} rounds, ${usual} pictures a second on a slowed phone${levels && good ? `, ${levels === design.levels ? "all " : ""}${levels} levels won` : ""}. Its own player did this with ${hands} moves; whether it is fun, only a person can say`;
    const proof: ArcadeProof = {
      runs: whole && !faults.some((f) => f.startsWith("In level")), playedItself: good, hands,
      best: { played: best, idle: idle?.score ?? 0 }, levels: { won: levelsWon.sort((a, b) => a - b), of: design.levels ?? 0 }, goals: desk?.goals ?? [], playedByPerson: false,
    };
    return { faults: [...new Set(faults)].slice(0, 10), told, proof, pictures: pictures.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.signal.aborted) {
      return {
        faults: [...new Set([...faults, "The game froze and stopped answering (possible infinite loop in create, update, or observe)."])].slice(0, 10),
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
