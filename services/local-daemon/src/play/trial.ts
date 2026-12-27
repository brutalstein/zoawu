import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, renameSync, rmSync } from "node:fs";
import { killProcessTree, memoryFull } from "@zoawu/engine-adapters";
import { unreal } from "../runtime/room.js";
import { lastDeed } from "./talk.js";

export interface Trial {
  won: boolean;
  /** What the self-player reported. */
  told: string[];
  seconds: number;
  /** How long the pictures took, in milliseconds. */
  pace?: Pace;
}
/** Half of the pictures, 95 and 99 of 100 took no longer than this. */
export interface Pace {
  fps: number;
  usual: number;
  most: number;
  slow: number;
  worst: number;
  frames: number;
}
/** Plays a mission by itself and tells how it went: one of its stories, or straight to the goals with nobody who minds. Tests put their own in place. */
export type Player = (input: { projectFile: string; map: string; name: string; way?: string | undefined; log: string; signal?: AbortSignal | undefined; /** A packed game, which needs no editor. It is played as a person would: at normal speed and in Full HD. */ exe?: string; /** Hears what the self-player does, while it does it. */ tell?: (said: string) => void }) => Promise<Trial>;

const TRIAL_MS = 15 * 60_000;
export const STOP_MS = 5_000;
const LOOK_MS = 1_500;

/** Follows a log that another program writes, from where the last look ended. */
function follow(file: string, tell: (said: string) => void): () => void {
  let at = 0;
  const timer = setInterval(() => {
    let log: number | undefined;
    try {
      log = openSync(file, "r");
      const size = fstatSync(log).size;
      if (size < at) at = 0;
      if (size === at) return;
      const from = Math.max(at, size - 65_536), added = Buffer.alloc(size - from);
      const read = readSync(log, added, 0, added.length, from);
      const chunk = added.subarray(0, read);
      at = from + chunk.lastIndexOf(10) + 1; // half a line is read again when it is whole
      const deed = lastDeed(chunk.toString("utf8"));
      if (deed) tell(deed);
    } catch {
      // It is not there yet, or held for a moment. What counts is read when the game is over.
    } finally {
      if (log !== undefined) closeSync(log);
    }
  }, LOOK_MS);
  return () => clearInterval(timer);
}

export const playUnreal: Player = async ({ projectFile, map, name, way, log, signal, exe, tell }) => {
  signal?.throwIfAborted();
  const began = Date.now(), current = `${log}.${randomUUID()}.log`;
  rmSync(log, { force: true });
  const unfollow = tell && follow(current, tell);
  let aborted = false;
  let failed: string | undefined;
  try {
    failed = await new Promise<string | undefined>((resolve, reject) => {
      const game = spawn(
        exe ?? unreal().editorExe,
        [...(exe ? [map] : [projectFile, map, "-game"]), "-ZwTest", `-ZwFast=${exe ? 1 : 3}`, `-ZwShots=${name}`, ...(way ? [`-ZwWay=${way}`] : ["-ZwGhost"]), "-RenderOffscreen", ...(exe ? ["-ResX=1920", "-ResY=1080"] : ["-ResX=1280", "-ResY=720"]), "-windowed", "-nosplash", "-nosound", "-unattended", `-ExecCmds=r.MotionBlur.Amount 0${exe ? ",t.MaxFPS 0,r.VSync 0" : ""}`, "-LogCmds=LogTemp Verbose", `-abslog=${current}`],
        { stdio: "ignore", detached: process.platform !== "win32" },
      );
      let settled = false;
      let timedOut = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      let stopTimer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = (): void => {
        clearTimeout(trialTimer);
        if (killTimer) clearTimeout(killTimer);
        if (stopTimer) clearTimeout(stopTimer);
        signal?.removeEventListener("abort", onAbort);
      };
      const done = (err?: unknown, message?: string): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err !== undefined) reject(err);
        else resolve(message);
      };
      const kill = (): void => {
        if (killTimer) clearTimeout(killTimer);
        killTimer = killProcessTree(game);
      };
      const onAbort = (): void => {
        aborted = true;
        kill();
        if (!stopTimer) {
          stopTimer = setTimeout(() => done(signal?.reason ?? new Error("Stopped.")), STOP_MS);
          stopTimer.unref();
        }
      };
      const trialTimer: ReturnType<typeof setTimeout> = setTimeout(() => {
        timedOut = true;
        kill();
        if (!stopTimer) {
          stopTimer = setTimeout(() => done(undefined, "The self-player timed out."), STOP_MS);
          stopTimer.unref();
        }
      }, exe ? 2 * TRIAL_MS : TRIAL_MS);
      trialTimer.unref();
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
      game.once("error", (err) => done(err));
      game.once("exit", (code, killed) => {
        if (aborted) done(signal?.reason ?? new Error("Stopped."));
        else if (timedOut) done(undefined, "The self-player timed out.");
        else done(undefined, code === 0 ? undefined : `The self-player exited with ${killed ?? `code ${code}`}.`);
      });
    });
  } catch (error) {
    rmSync(current, { force: true, maxRetries: 5, retryDelay: 50 });
    throw error;
  } finally {
    unfollow?.();
  }
  const text = existsSync(current) ? readFileSync(current, "utf8") : "";
  if (existsSync(current)) renameSync(current, log);
  const trial = readTrial(text, (Date.now() - began) / 1000);
  return failed ? { ...trial, won: false, told: trial.told.length && !trial.won ? trial.told : [...trial.told, failed] } : trial;
};

/** What the plugin measures of everybody's body, and how much of it still looks right. A trial runs at three times the speed, so that these are wider than what a person sees. */
const BODY_LIMITS = { slide: 120, ground: 2, grip: 2, aim: 5, jerks: 20 };
/** Seconds that all people together may break a law of every world (ZwLaws), and leaps by their number. Whoever squeezes through a crowd is no fault. */
const LAW_LIMITS = { floats: 5, lost: 5, inside: 10, shares: 10, leaps: 2, falls: 5, torn: 0 };
const over = (line: string, limits: Record<string, number>) =>
  Object.entries(limits).filter(([what, most]) => Number(new RegExp(`${what}=([\\d.]+)`).exec(line)?.[1] ?? 0) > most).map(([what, most]) => `${what} is over ${most}`);
/** A body that hangs on something pulls its joints apart. */
const LIMB_STRETCH = 1.15;
const clumsy = (told: string[]) =>
  told.flatMap((line) => {
    const lies = /^(\S+) lies: above=(\S+) stretch=(\S+) speed=(\S+)/.exec(line);
    if (lies) return Number(lies[3]) > LIMB_STRETCH ? [`${lies[1]} lies badly: the limbs are ${lies[3]} times as long`] : [];
    if (line.includes(" laws: ")) return over(line, LAW_LIMITS).map((what) => `The laws of the world are broken: ${what}`);
    const who = /(others move|hero moves): /.exec(line)?.[1];
    if (!who) return [];
    const wrong = over(line, BODY_LIMITS);
    return wrong.length ? [`${who} badly: ${wrong.join(", ")}`] : [];
  });

/** What a packed mission has to keep: 60 pictures a second in 95 of 100 of them. */
export const PACE_MS = 1000 / 60;
const paceOf = (told: readonly string[]): Pace | undefined => {
  const line = told.findLast((t) => t.includes(" pace: "));
  const of = (what: string) => Number(new RegExp(`\\b${what}=([\\d.]+)`).exec(line ?? "")?.[1]);
  const pace = { fps: of("fps"), usual: of("usual"), most: of("most"), slow: of("slow"), worst: of("worst"), frames: of("frames") };
  return Object.values(pace).every(Number.isFinite) ? pace : undefined;
};
export const sayPace = (pace: Pace | undefined): string =>
  pace ? `${Math.round(pace.fps)} pictures a second in Full HD, 95 of 100 within ${pace.most} ms${pace.most > PACE_MS ? `: slower than the ${PACE_MS.toFixed(1)} ms of a steady 60` : ""}` : "how fast it ran was not measured";

/** The lines that the plugin wrote about the trial. */
export function readTrial(log: string, seconds: number): Trial {
  const told = [...log.matchAll(/ZoawuPlay (.+)$/gm)].map((m) => m[1]!.trim());
  const faults = [...log.matchAll(/(?:Zoawu: |Fatal error|Assertion failed).*$/gm)].map((m) => m[0].trim());
  faults.push(...clumsy(told));
  // Unreal writes much about memory. Only this line ends a game.
  const full = /^.*out of video memory.*$/im.exec(log);
  if (full) faults.push(memoryFull(full[0])!);
  const pace = paceOf(told);
  return { won: faults.length === 0 && told.some((t) => /^end won=1/.test(t)), told: [...told, ...faults].slice(-60), seconds: Math.round(seconds), ...(pace && { pace }) };
}
