import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CastIdSchema, MissionSchema, SitePlanSchema, type Mission, type SitePlan, type WorldRecipe } from "@zoawu/contracts";
import { buildSite, chooseMoves, chooseSounds, dressPeople, OrchestratorError, stageMission, writeFileAtomicSync, type Goods, type MoveBook, type SafePathBroker, type SiteLook, type SoundBook, type Wardrobe, type ZoawuEngine } from "@zoawu/core";
import { bringPacks, bringPlay, bringPlugins, hasAsset, killProcessTree, memoryFull, packsOf, playBook, RealUnrealEngineAdapter, readUProject } from "@zoawu/engine-adapters";
import { z } from "zod";
import type { MindChoice } from "../runtime/minds.js";
import { Line } from "../runtime/line.js";
import { Runs } from "../runtime/runs.js";
import type { Removed, Trash } from "../runtime/trash.js";
import { unreal, WORKERS } from "../runtime/room.js";
import type { MusicProgram, VoiceProgram } from "../runtime/tools.js";
import type { World } from "../world/world.js";
import { recordVoices, spokenLines, type Speaker } from "./voices.js";
import { HANDS, lastDeed, PLAIN_QUESTIONS, report, say, sayLacking, settled, type Answer, type Question, type Said, type ToolLine } from "./talk.js";
import { keepPaper, noted, openPapers, papersFolder, type Paper } from "./papers.js";
import { recordMusic, stagedMusic, type Composer } from "./music.js";
import { hidePaths } from "./takes.js";
import { inputsOf, keepRecord, madeWith, openRecord, recordFile } from "./record.js";
import { joined, Waiting } from "./waiting.js";
import { recordSounds, stagedSounds, type Foley } from "./things.js";

/** What is kept of a mission in `play/<id>.json`: what was thought of, and what was measured out of it. */
const PlayFileSchema = z.object({
  plan: SitePlanSchema,
  mission: MissionSchema,
  /** The place as it was measured out (`from`) and as it then lay in World (`is`). What a person changed there is told apart by it. */
  laid: z.object({ from: z.string(), is: z.string() }).optional(),
});
/** Knows a place again. What was found in a review is no change of it. */
const markOf = ({ review: _review, ...place }: WorldRecipe) => createHash("sha256").update(JSON.stringify(place)).digest("hex");

/** What turns the recipe of a place into a level. */
const BUILDERS = ["world.py", "nature.py", "house.py"];

/** The way from a brief to a game that is known to work. Whoever has a plan already begins with the place. */
export const PLAY_STEPS = ["plan", "place", "voices", "music", "packs", "plugin", "world", "test", "pack"] as const;
export type PlayStep = (typeof PLAY_STEPS)[number];
/** Takes long and much room, so it is done only when somebody asks for it. */
const ASKED: PlayStep = "pack";
/** Each of these wants the graphics card or the engine for itself. */
const HEAVY: ReadonlySet<PlayStep> = new Set(["voices", "music", "plugin", "world", "test", "pack"]);
export interface Went {
  step: PlayStep;
  seconds: number;
  said: string;
}
export interface Wish {
  ask: string;
  mind: MindChoice;
  /** Files that came with it and were not read yet. What they say goes into `ask`. */
  papers?: string[] | undefined;
}
const mindName = (wish: Wish | undefined) => (wish ? [wish.mind.tool, wish.mind.model].filter(Boolean).join(" ") : "by hand");
/** Writes a plan, or changes the one there is. */
export type Writer = (projectId: string, wish: Wish, plan: SitePlan | undefined, signal: AbortSignal, tell: (said: string) => void) => Promise<SitePlan>;
/** What is still open about a wish. */
export type Asker = (projectId: string, wish: Wish, signal: AbortSignal) => Promise<Question[]>;
/** What the files of a wish say about it. */
export type PaperReader = (projectId: string, wish: Wish, papers: readonly Paper[], signal: AbortSignal) => Promise<string>;
export interface PlayState {
  now: PlayStep | "ask" | null;
  went: Went[];
  problem: string | null;
  /** How far the step is that is being done. */
  doing?: string | undefined;
  /** What was asked for, and of whom. */
  wish?: Wish | undefined;
  /** Which recipe the place was last built from. */
  built?: string | undefined;
  /** Waits for the person to answer. */
  asks?: Question[] | undefined;
  /** What was said and done so far. */
  talk?: Said[] | undefined;
}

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

const PICTURE = /^\d+_[\w-]+\.png$/;
const TRIAL_MS = 15 * 60_000;
const STOP_MS = 5_000;
const LOOK_MS = 1_500;
const TRIES = 2;
const MESH_RETRIES = 3;
const PACK_BYTES = 21n * 2n ** 30n;

function reclaimable(folder: string, device: bigint): bigint {
  const info = lstatSync(folder, { bigint: true, throwIfNoEntry: false });
  if (!info || info.dev !== device || info.isSymbolicLink()) return 0n;
  if (info.isDirectory()) return readdirSync(folder).reduce((bytes, name) => bytes + reclaimable(path.join(folder, name), device), 0n);
  return info.isFile() && info.nlink === 1n ? info.blocks * 512n : 0n;
}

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

const playUnreal: Player = async ({ projectFile, map, name, way, log, signal, exe, tell }) => {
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

const openUnreal = (projectFile: string, map: string) => new Promise<void>((resolve, reject) => {
  const game = spawn(unreal().editorExe, [projectFile, map, "-game", "-fullscreen", "-nosplash"], { stdio: "ignore", detached: true });
  game.once("spawn", resolve);
  game.once("error", (error) => reject(new OrchestratorError("PLAY_NOT_OPENED", `The game could not be opened: ${hidePaths(error.message)}`)));
  game.unref();
});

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
const PACE_MS = 1000 / 60;
const paceOf = (told: readonly string[]): Pace | undefined => {
  const line = told.findLast((t) => t.includes(" pace: "));
  const of = (what: string) => Number(new RegExp(`\\b${what}=([\\d.]+)`).exec(line ?? "")?.[1]);
  const pace = { fps: of("fps"), usual: of("usual"), most: of("most"), slow: of("slow"), worst: of("worst"), frames: of("frames") };
  return Object.values(pace).every(Number.isFinite) ? pace : undefined;
};
const sayPace = (pace: Pace | undefined): string =>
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

/** The missions of a game: each is played in the place of the same name. */
export class Plays {
  private readonly running = new Map<string, { readonly end: AbortController; over: Promise<void> }>();
  /** Taken out, while an open game may still hold files of them. */
  private readonly removing = new Set<string>();
  private readonly doing = new Map<string, string>();
  private readonly talks = new Map<string, Said[]>();
  /** What was asked for while something else was being made. */
  private readonly next = new Waiting((projectId, id) => `${this.stateFile(this.root(projectId), id).slice(0, -5)}.next.json`);
  private inLine = 0;
  private readonly runs: Runs;

  constructor(
    private readonly engine: ZoawuEngine,
    private readonly world: World,
    /** The packs of this computer lie here: an Unreal project of their own. */
    private readonly store: string,
    private readonly write: Writer,
    private readonly voices: { program: () => { voice: VoiceProgram; ear: VoiceProgram | null } | null; speak: Speaker },
    private readonly music: { program: () => MusicProgram | null; compose: Composer; effects: () => VoiceProgram | null; make: Foley },
    private readonly play: Player = playUnreal,
    private readonly adapter = () => new RealUnrealEngineAdapter(),
    private readonly launch = openUnreal,
    private readonly asker: Asker = () => Promise.resolve(PLAIN_QUESTIONS),
    private readonly reader: PaperReader = (_projectId, _wish, papers) => Promise.resolve(papers.map((p) => ("text" in p ? p.text : p.name)).join("\n")),
    /** Those who have the computer for a heavy step, or wait for it, one behind the other. */
    private readonly line = new Line(),
  ) {
    this.runs = new Runs(engine, "play");
  }

  list(projectId: string) {
    const root = this.root(projectId);
    const idsOf = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => CastIdSchema.safeParse(id).success);
    const ids = [...new Set([...idsOf(root.resolveRelative("play")), ...idsOf(root.resolveRelative("Saved/Play"))])].filter((id) => !this.removing.has(this.key(projectId, id))).sort();
    return ids.map((id) => {
      const state = this.state(projectId, id);
      if (existsSync(this.fileOf(root, id))) {
        const plan = this.readable(projectId, id)?.plan;
        // One broken file must not take the other missions out of sight.
        if (!plan) return { id, title: id, people: 0, stories: 0, picture: undefined, ...state, problem: "The file of this mission cannot be read. It was changed by hand or comes from another version. Put it right, or remove the mission." };
        return { id, title: plan.title, people: plan.people.length, stories: plan.stories.length, picture: this.pictures(projectId, id).at(-1), ...state };
      }
      const title = state.wish?.ask.trim().split(/\r?\n/)[0]?.slice(0, 48) || "New mission";
      return { id, title, people: 0, stories: 0, picture: undefined, ...state };
    });
  }

  read(projectId: string, id: string): z.infer<typeof PlayFileSchema> {
    const file = this.fileOf(this.root(projectId), id);
    if (!existsSync(file)) throw new OrchestratorError("PLAY_NOT_FOUND", `There is no mission called ${id}.`);
    return PlayFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  }

  /** A mission whose file was changed by hand, or comes from another version, may not be readable any more. */
  private readable(projectId: string, id: string): z.infer<typeof PlayFileSchema> | undefined {
    try {
      return this.read(projectId, id);
    } catch {
      return undefined;
    }
  }

  /** The plan that stood before the last new one, if there is one. */
  hasEarlier = (projectId: string, id: string): boolean => existsSync(this.earlierOf(this.root(projectId), id));

  /** Goes back to the plan before. The two change places, so the same step also undoes itself. */
  back(projectId: string, id: string): void {
    if (this.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    this.notLeaving(projectId, id);
    if (!this.hasEarlier(projectId, id)) throw new OrchestratorError("PLAY_NO_EARLIER", "There is no plan before this one.");
    const root = this.root(projectId);
    const { plan } = PlayFileSchema.parse(JSON.parse(readFileSync(this.earlierOf(root, id), "utf8")));
    const current = this.readCurrentBytes(root, id);
    this.layPlan(projectId, id, plan);
    this.saveEarlier(root, id, current);
  }

  private readCurrentBytes(root: SafePathBroker, id: string): Buffer | undefined {
    const now = this.fileOf(root, id);
    return existsSync(now) ? readFileSync(now) : undefined;
  }

  private saveEarlier(root: SafePathBroker, id: string, bytes: Buffer | undefined): void {
    if (!bytes) return;
    mkdirSync(root.resolveRelative("play/earlier"), { recursive: true });
    writeFileAtomicSync(this.earlierOf(root, id), bytes);
  }

  /** Measures a plan out into a place and its mission, and lays both down. */
  lay(projectId: string, id: string, plan: SitePlan): Mission {
    if (this.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    this.notLeaving(projectId, id);
    return this.layPlan(projectId, id, plan).mission;
  }

  /** What a person changed in the place by hand stays: in it as long as the plan is the same, and next to it when a new one takes its room. */
  private layPlan(projectId: string, id: string, plan: SitePlan): { mission: Mission; kept: string } {
    const root = this.root(projectId);
    const look = (playBook("looks") as Record<string, SiteLook>)[plan.land.look]!;
    const { recipe, mission } = buildSite(plan, id, look, playBook("goods") as Goods);
    const from = markOf(recipe), places = this.world.list(projectId).places.map((p) => p.id);
    let laid = this.readable(projectId, id)?.laid, kept = "";
    if (places.includes(id)) {
      const { recipe: before, revision } = this.world.read(projectId, id);
      const own = laid && markOf(before) !== laid.is;
      if (own && laid!.from === from) kept = "What you changed in it stays";
      else {
        this.world.save(projectId, id, revision, recipe);
        const is = markOf(this.world.read(projectId, id).recipe);
        // Of a place that nobody kept a mark of, only its difference is known.
        if (own ?? markOf(before) !== is) {
          let copy: string, n = 1;
          do copy = `${id.slice(0, 32)}-kept${n++ > 1 ? `-${n - 1}` : ""}`; while (places.includes(copy));
          this.world.create(projectId, copy, { ...before, name: `${before.name.slice(0, 50)} (kept)` });
          kept = `The place as it was before is kept in World as ${copy}`;
        }
        laid = { from, is };
      }
    } else {
      this.world.create(projectId, id, recipe);
      laid = { from, is: markOf(this.world.read(projectId, id).recipe) };
    }
    mkdirSync(root.resolveRelative("play"), { recursive: true });
    writeFileAtomicSync(this.fileOf(root, id), `${JSON.stringify({ plan, mission, laid }, null, 1)}\n`);
    return { mission, kept };
  }

  state(projectId: string, id: string): PlayState {
    const file = this.stateFile(this.root(projectId), id);
    const kept = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as PlayState) : { now: null, went: [], problem: null };
    const state: PlayState = { ...kept, talk: this.talks.get(this.key(projectId, id)) ?? kept.talk };
    // Nobody works on it any more when the daemon was closed in the middle.
    const key = this.key(projectId, id), doing = this.doing.get(key);
    if (state.now && !this.running.has(key)) return { ...state, now: null, built: state.now === "world" ? undefined : state.built, problem: state.problem ?? "It was stopped before it was done." };
    if (!state.problem && !this.running.has(key) && this.next.has(projectId, id)) return { ...state, problem: "What you asked for last is not done yet." };
    return doing ? { ...state, doing } : state;
  }

  /** What the self-player saw on its last ways, the newest last: `<way>/<picture>`. */
  pictures(projectId: string, id: string): string[] {
    const folder = this.root(projectId).resolveRelative("Saved/Play");
    if (!existsSync(folder)) return [];
    const stories = this.readable(projectId, id)?.mission.stories ?? [];
    return ["plain", ...stories.map((s) => s.id)]
      .flatMap((way) => {
        const at = path.join(folder, `${id}-${way}`);
        return existsSync(at) ? readdirSync(at).filter((f) => PICTURE.test(f)).map((f) => ({ name: `${way}/${f}`, made: statSync(path.join(at, f)).mtimeMs })) : [];
      })
      .sort((a, b) => a.made - b.made)
      .map((p) => p.name);
  }

  picture(projectId: string, id: string, name: string): { bytes: Buffer; type: string } {
    const [way = "", file = ""] = name.split("/");
    const at = PICTURE.test(file) && this.root(projectId).resolveRelative(`Saved/Play/${CastIdSchema.parse(id)}-${CastIdSchema.parse(way)}/${file}`);
    if (!at || !existsSync(at)) throw new OrchestratorError("PLAY_NOT_FOUND", "There is no such picture.");
    return { bytes: readFileSync(at), type: "image/png" };
  }

  /** Opens the game for a person, in a window of its own that lives on without the daemon. */
  async start(projectId: string, id: string): Promise<void> {
    const root = this.root(projectId);
    if (this.running.has(this.key(projectId, id))) throw new OrchestratorError("PLAY_BUSY", `${id} is still being made.`);
    if (!hasAsset(root)(`/Game/Zoawu/Worlds/${CastIdSchema.parse(id)}`, "umap")) throw new OrchestratorError("PLAY_NOT_BUILT", "The place is not built yet.");
    this.world.close(projectId, id);
    await this.launch(readUProject(root.canonicalRoot).fullPath, `/Game/Zoawu/Worlds/${id}`);
  }

  stop(projectId: string, id: string): void {
    this.next.drop(projectId, id);
    this.running.get(this.key(projectId, id))?.end.abort();
  }

  /** Lets go of what is being made, in one game or in all of them, and waits briefly for cleanup. */
  async stopAll(projectId?: string): Promise<void> {
    if (projectId === undefined) this.next.close();
    const all = [...this.running].filter(([key]) => projectId === undefined || key.startsWith(`${projectId}/`)).map(([key, work]) => {
      const [project, id] = key.split("/") as [string, string];
      this.next.drop(project, id);
      return work;
    });
    for (const { end } of all) end.abort();
    await Promise.race([Promise.all(all.map(({ over }) => over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  busy = (projectId: string, id: string): boolean => this.running.has(this.key(projectId, id));

  /** Takes a mission out of the game, with its voices and pictures. The place it was played in stays. */
  remove(projectId: string, id: string, trash: Trash): Removed {
    const root = this.root(projectId), key = this.key(projectId, id);
    if (this.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is still being made. Stop it first.`);
    this.notLeaving(projectId, id);
    const hasPlan = existsSync(this.fileOf(root, id));
    if (!hasPlan && !existsSync(this.stateFile(root, id))) throw new OrchestratorError("PLAY_NOT_FOUND", `There is no mission called ${id}.`);
    const { name, files } = hasPlan
      ? (() => {
          const file = this.readable(projectId, id);
          const seen = ["plain", ...(file?.mission.stories.map((s) => s.id) ?? [])].map((way) => `Saved/Play/${id}-${way}`);
          return { name: file?.plan.title ?? id, files: [`play/${id}.json`, `play/earlier/${id}.json`, `Saved/Play/${id}.json`, recordFile(id), `Content/Zoawu/Play/${id}.json`, `Content/Zoawu/Play/${id}`, papersFolder(id), ...seen] };
        })()
      : { name: this.state(projectId, id).wish?.ask.trim().split(/\r?\n/)[0]?.slice(0, 48) || "New mission", files: [`Saved/Play/${id}.json`, papersFolder(id)] };
    const removed = trash.put(root, { what: "mission", of: id, name }, files);
    this.talks.delete(key);
    this.next.drop(projectId, id);
    this.removing.add(key);
    const left = () => this.removing.delete(key);
    void trash.settled(removed.id).then(left, left);
    return removed;
  }

  private beginRun(key: string) {
    let over!: () => void;
    const run = { end: new AbortController(), over: () => over() };
    this.running.set(key, { get end() { return run.end; }, over: new Promise<void>((resolve) => (over = resolve)) });
    return run;
  }

  /** Finds out what a wish leaves open, and waits for the answers. When nothing is open, it begins. */
  async ask(projectId: string, id: string, wish: Wish): Promise<PlayState> {
    const key = this.key(projectId, id);
    if (this.running.has(key)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    const root = this.root(projectId);
    this.notLeaving(projectId, id);
    const before = this.state(projectId, id);
    const talk = this.talkOf(projectId, id);
    sayLacking(talk, wish.ask, "unreal");
    const run = this.beginRun(key);
    const state: PlayState = { ...before, now: "ask", problem: null, wish, asks: undefined, talk };
    let card: ToolLine | undefined;
    let asks: Question[] = [];
    try {
      try {
        this.keep(root, id, state);
        wish = await this.readPapers(projectId, id, wish, talk, run.end.signal);
        state.wish = wish;
        card = this.begin(talk, "ask", wish.mind.tool, "asks what is open");
        this.keep(root, id, state);
        asks = await this.asker(projectId, wish, run.end.signal);
        run.end.signal.throwIfAborted();
        this.finish(card, true, asks.length ? `${asks.length} ${asks.length === 1 ? "question" : "questions"}` : "Everything is said");
      } catch (error) {
        const stopped = run.end.signal.aborted, wrong = stopped ? "Stopped." : this.plain(root, error);
        if (card) this.finish(card, false, wrong);
        // The person can still be asked: the questions that always fit cost nothing. But files that were not read are not passed over.
        if (stopped || !card) state.problem = wrong;
        else asks = PLAIN_QUESTIONS;
      }
      const queued = this.next.take(projectId, id);
      if (queued && !run.end.signal.aborted) {
        wish = joined(wish, queued);
        state.wish = wish;
      }
      state.asks = asks.length ? asks : undefined;
      if (!state.asks && !state.problem) {
        this.keep(root, id, state);
        return await this.makeLoop(projectId, id, "plan", wish, run, state);
      }
      state.now = null;
      this.keep(root, id, state);
      if (queued && run.end.signal.aborted) {
        // Sent after stop while asking was still winding down.
        run.end = new AbortController();
        return await this.makeLoop(projectId, id, "plan", queued, run, state);
      }
      return state;
    } finally {
      this.running.delete(key);
      this.doing.delete(key);
      this.next.drop(projectId, id);
      run.over();
    }
  }

  /** The wish that was asked about, with the answers. Those that were left out are up to the writer. */
  answered(projectId: string, id: string, answers: readonly Answer[]): Wish {
    if (this.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    this.notLeaving(projectId, id);
    const before = this.state(projectId, id);
    if (!before.wish || !before.asks) throw new OrchestratorError("PLAY_NO_QUESTION", "Nothing is asked at the moment.");
    const talk = this.talkOf(projectId, id);
    for (const { ask, answer } of answers) {
      say(talk, { at: Date.now(), who: "zoawu", text: ask });
      say(talk, { at: Date.now(), who: "you", text: answer });
    }
    if (answers.length < before.asks.length) say(talk, { at: Date.now(), who: "you", text: answers.length ? "The rest is up to you." : "Decide for me." });
    const next = { ...before.wish, ask: settled(before.wish.ask, answers) };
    // Clear asks on disk right away so a duplicate submit cannot replay them or lose answers across a restart.
    this.keep(this.root(projectId), id, { ...before, wish: next, asks: undefined, talk });
    return next;
  }

  /** Words of the person, as they stand in the chat. */
  hear(projectId: string, id: string, text: string, papers: readonly string[] = []): void {
    say(this.talkOf(projectId, id), { at: Date.now(), who: "you", text, ...(papers.length && { papers: [...papers] }) });
  }

  /** Takes in a file that belongs to a wish which is about to be said. */
  bring(projectId: string, id: string, name: string, bytes: Buffer): string {
    this.notLeaving(projectId, id);
    return keepPaper(this.root(projectId), CastIdSchema.parse(id), name, bytes);
  }

  /** Puts what the files say into the wish. They are read once, by whoever writes the plan. */
  private async readPapers(projectId: string, id: string, wish: Wish, talk: Said[], signal: AbortSignal): Promise<Wish> {
    const { papers, ...rest } = wish;
    if (!papers?.length) return wish;
    const card = this.begin(talk, "papers", wish.mind.tool, "reads what you attached");
    try {
      report(card, papers.join(", "));
      const notes = await this.reader(projectId, wish, openPapers(this.root(projectId), id, papers), signal);
      signal.throwIfAborted();
      this.finish(card, true, `${papers.length} ${papers.length === 1 ? "file" : "files"} read`);
      return { ...rest, ask: noted(wish.ask, notes) };
    } catch (error) {
      this.finish(card, false, signal.aborted ? "Stopped." : this.plain(this.root(projectId), error));
      throw error;
    }
  }

  /** Asked for while something is being made: it comes after that. */
  later(projectId: string, id: string, wish: Wish): void {
    this.next.add(projectId, id, wish);
  }

  /** Goes the whole way from the plan to a mission that was played to its end, or from the step that is asked for, and then does what was asked for meanwhile. */
  async make(projectId: string, id: string, from: PlayStep = "place", wish?: Wish): Promise<PlayState> {
    const key = this.key(projectId, id);
    if (this.running.has(key)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    this.notLeaving(projectId, id);
    if (from !== "plan") this.read(projectId, id);
    const before = this.state(projectId, id);
    const run = this.beginRun(key);
    // Left from a daemon that ended: new words are done together with it, without any it comes after what is made now.
    const left = wish && this.next.take(projectId, id);
    if (left) wish = joined(left, wish!);
    try {
      return await this.makeLoop(projectId, id, from, wish, run, before);
    } finally {
      this.running.delete(key);
      this.doing.delete(key);
      this.next.drop(projectId, id);
      run.over();
    }
  }

  private async makeLoop(projectId: string, id: string, from: PlayStep, wish: Wish | undefined, run: { end: AbortController }, before: PlayState): Promise<PlayState> {
    let state = await this.makeOnce(projectId, id, from, wish, run.end, before);
    for (let next = this.next.take(projectId, id); next; next = this.next.take(projectId, id)) {
      if (run.end.signal.aborted) run.end = new AbortController();
      state = await this.makeOnce(projectId, id, "plan", next, run.end, state);
    }
    if (state.now !== null) {
      state.now = null;
      this.keep(this.root(projectId), id, state);
    }
    return state;
  }

  private async makeOnce(projectId: string, id: string, from: PlayStep, wish: Wish | undefined, end: AbortController, before: PlayState): Promise<PlayState> {
    const key = this.key(projectId, id), root = this.root(projectId);
    const first = PLAY_STEPS.indexOf(from);
    const state: PlayState = { now: null, went: before.went.filter((w) => PLAY_STEPS.indexOf(w.step) < first), problem: null, wish: wish ?? before.wish, built: before.built, talk: this.talkOf(projectId, id) };
    const keep = () => this.keep(root, id, state);
    let card: ToolLine | undefined, close: ReturnType<Runs["begin"]> | undefined;
    try {
      if (from === "plan" && state.wish?.papers?.length) {
        state.now = "plan";
        keep();
        state.wish = await this.readPapers(projectId, id, state.wish, state.talk!, end.signal);
      }
      for (const step of PLAY_STEPS.slice(first).filter((s) => s === from || s !== ASKED)) {
        state.now = step;
        this.doing.delete(key);
        const began = Date.now(), [tool, command] = HANDS[step];
        card = this.begin(state.talk!, step, tool || (state.wish?.mind.tool ?? "unknown"), command);
        const recipe = step === "world" ? BUILDERS.reduce((hash, file) => hash.update(readFileSync(path.join(WORKERS, "unreal", file))), createHash("sha256").update(JSON.stringify(this.world.read(projectId, id).recipe))).digest("hex") : "";
        // A place that did not change, nor what builds it, is not built again, unless somebody asks for just that.
        const stands = step === "world" && from !== "world" && state.built === recipe && hasAsset(root)(`/Game/Zoawu/Worlds/${id}`, "umap");
        if (step === "world" && !stands) state.built = undefined;
        keep();
        close = this.runs.begin(projectId, id, step, PLAY_STEPS[PLAY_STEPS.indexOf(step) - 1]);
        const said = stands ? "as it was" : HEAVY.has(step) ? await this.alone(projectId, id, step, end.signal) : await this.steps[step](projectId, id, end.signal);
        end.signal.throwIfAborted();
        if (recipe) state.built = recipe;
        state.went.push({ step, seconds: Math.round((Date.now() - began) / 1000), said });
        this.finish(card, true, said);
        close({ state: "SUCCEEDED", said, by: this.doneBy(root, step, state.wish), input_hashes: this.hashesOf(root, id, step, state.built) });
        close = undefined;
      }
    } catch (error) {
      state.problem = end.signal.aborted ? "Stopped." : this.plain(root, error);
      const step = state.now as PlayStep;
      close?.({ state: end.signal.aborted ? "CANCELED" : "FAILED", said: state.problem, by: this.doneBy(root, step, state.wish), input_hashes: this.hashesOf(root, id, step, state.built) });
      if (card) this.finish(card, false, state.problem);
    } finally {
      this.doing.delete(key);
      state.now = this.next.has(projectId, id) ? "plan" : null;
      keep();
    }
    return state;
  }

  private doneBy(root: SafePathBroker, step: PlayStep, wish: Wish | undefined): string {
    if (step === "plan") return mindName(wish);
    if (step === "voices") return this.voices.program()?.voice.name ?? "zoawu";
    if (step === "music") return [this.music.program()?.name, this.music.effects()?.name].filter(Boolean).join(", ") || "zoawu";
    return HANDS[step][0] === "unreal" ? `unreal ${readUProject(root.canonicalRoot).engineAssociation}` : "zoawu";
  }

  /** What was played, by content. The steps before it have nothing yet that could be told apart. */
  private hashesOf(root: SafePathBroker, id: string, step: PlayStep, built = ""): string[] {
    return step === "test" || step === "pack" ? Object.values(inputsOf(root, id, built, "")).filter((hash) => /^[a-f0-9]{64}$/.test(hash)) : [];
  }

  private talkOf(projectId: string, id: string): Said[] {
    const key = this.key(projectId, id);
    const talk = this.talks.get(key) ?? this.state(projectId, id).talk ?? [];
    this.talks.set(key, talk);
    return talk;
  }

  private keep(root: SafePathBroker, id: string, state: PlayState): void {
    const file = this.stateFile(root, id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(state));
  }

  private begin(talk: Said[], step: ToolLine["step"], tool: string, command: string): ToolLine {
    const card: ToolLine = { at: Date.now(), who: "tool", step, tool, command, lines: [] };
    say(talk, card);
    return card;
  }

  private finish(card: ToolLine, ok: boolean, line: string): void {
    report(card, line);
    card.ok = ok;
    card.seconds = Math.max(0, Math.round((Date.now() - card.at) / 1000));
  }

  /** Nothing is run for this step after all. */
  private without(projectId: string, id: string): void {
    const card = this.talkOf(projectId, id).findLast((s) => s.who === "tool");
    if (card?.who === "tool") card.command = "";
  }

  /** How far a step is, for whoever looks. */
  private tell(key: string, line: string): void {
    if (!this.running.has(key)) return;
    this.doing.set(key, line);
    const card = this.talks.get(key)?.findLast((s) => s.who === "tool");
    if (card?.who === "tool" && card.ok === undefined) report(card, line);
  }

  /** Two missions may be made at once, but only one of them does something heavy. */
  private async alone(projectId: string, id: string, step: PlayStep, signal: AbortSignal): Promise<string> {
    const key = this.key(projectId, id);
    this.inLine++;
    try {
      return await this.line.take(signal, () => this.tell(key, "Waits until the computer is done with something else"), async () => {
        this.doing.delete(key);
        const why = `${this.read(projectId, id).plan.title} is being made, and that takes the whole computer. Wait until it is done, or stop it in Play.`;
        await this.world.reserve(why, step === "world" ? () => { if (!signal.aborted) this.world.open(projectId, id); } : undefined);
        signal.throwIfAborted();
        return await this.steps[step](projectId, id, signal);
      });
    } finally {
      if (this.inLine === 1) this.world.release();
      this.inLine--;
    }
  }

  private readonly steps: Record<PlayStep, (projectId: string, id: string, signal: AbortSignal) => Promise<string>> = {
    plan: async (projectId, id, signal) => {
      const { wish } = this.state(projectId, id);
      if (!wish) throw new OrchestratorError("PLAY_NO_WISH", "Say first what the mission should be.");
      const root = this.root(projectId);
      const old = existsSync(this.fileOf(root, id)) ? this.read(projectId, id).plan : undefined;
      const plan = await this.write(projectId, wish, old, signal, (said) => this.tell(this.key(projectId, id), said));
      signal.throwIfAborted();
      const current = this.readCurrentBytes(root, id);
      const { kept } = this.layPlan(projectId, id, plan);
      this.saveEarlier(root, id, current);
      return `${plan.title}: ${plan.buildings.length} buildings, ${plan.people.length} people, ${plan.stories.length} stories${kept && `. ${kept}`}`;
    },
    place: async (projectId, id) => {
      const { mission: { people, things }, kept } = this.layPlan(projectId, id, this.read(projectId, id).plan);
      return `${people.length} people, ${things.length} things${kept && `. ${kept}`}`;
    },
    voices: async (projectId, id, signal) => {
      const program = this.voices.program();
      if (!program) return this.without(projectId, id), "no voice program on this computer, so only words are shown";
      return recordVoices(this.root(projectId), id, this.read(projectId, id).mission, this.voices.speak, { ...program, signal, tell: (said) => this.tell(this.key(projectId, id), said) });
    },
    music: async (projectId, id, signal) => {
      const program = this.music.program(), effects = this.music.effects();
      if (!program && !effects) return this.without(projectId, id), "no music program on this computer; existing cues are kept";
      const root = this.root(projectId), { mission } = this.read(projectId, id), tell = (said: string) => this.tell(this.key(projectId, id), said), made: string[] = [];
      if (program) made.push(await recordMusic(root, id, mission, program, this.music.compose, signal, tell));
      if (effects) made.push(await recordSounds(root, id, mission, effects, this.music.make, signal, tell));
      return made.join(" · ");
    },
    packs: async (projectId, id) => {
      const root = this.root(projectId), adapter = this.adapter();
      adapter.bringPlayer(root);
      const recipe = this.world.read(projectId, id).recipe, { mission } = this.read(projectId, id);
      const missing = bringPacks(root, this.store, packsOf(recipe, mission));
      if (missing.length) throw new OrchestratorError("PACKS_MISSING", `Not on this computer yet: ${missing.join(", ")}.`);
      // A move or a sound that is not here has others that stand in for it.
      bringPacks(root, this.store, packsOf(playBook("moves"), playBook("sounds")));
      const people = playBook("people") as Wardrobe;
      return this.stage(root, id, mission, bringPlugins(root, this.store, people.packs).length ? undefined : people);
    },
    plugin: async (projectId, id, signal) => {
      const root = this.root(projectId), project = readUProject(root.canonicalRoot);
      this.world.close(projectId, id); // the editor holds the plugin while it is open
      await this.world.gone(projectId, id);
      signal.throwIfAborted();
      const { packs } = playBook("people") as Wardrobe;
      bringPlay(root, id, packs.filter((p) => existsSync(root.resolveRelative(`Plugins/${p}/${p}.uplugin`))));
      const { errors } = await this.adapter().buildCppEditor(root.canonicalRoot, signal);
      if (errors.length) throw new OrchestratorError("PLUGIN_BROKEN", errors.slice(0, 5).join("\n"));
      return project.projectName;
    },
    world: async (projectId, id, signal) => {
      try {
        for (;;) {
          signal.throwIfAborted();
          const s: { status: string; problem: string | null; failed: Record<string, string>; ways?: boolean; owed?: string[]; missing?: string[]; missing_retries?: number; built?: [number, number]; log?: string[] } = this.world.status(projectId, id);
          if (s.problem) throw new Error(s.problem);
          if (s.status === "closed") throw new Error("Unreal was closed before the place was built.");
          if (s.status === "failed") throw new Error(s.log?.at(-1) ?? "The place could not be built.");
          const [lost] = Object.entries(s.failed);
          if (lost) throw new Error(`${lost[0]} did not come: ${lost[1]}`);
          if (s.missing?.length && (s.missing_retries ?? 0) >= MESH_RETRIES) throw new Error(`Missing static meshes for pieces ${s.missing.join(", ")}.`);
          if (s.status === "ready" && s.ways && !s.owed?.length && !s.missing?.length) return `${s.built?.[1] ?? 0} pieces`;
          if (s.built?.[1]) this.tell(this.key(projectId, id), `${s.built[0]} of ${s.built[1]} pieces stand`);
          await sleep(1000, undefined, { signal });
        }
      } finally {
        this.world.close(projectId, id);
        await this.world.gone(projectId, id);
      }
    },
    test: async (projectId, id, signal) => {
      const root = this.root(projectId), { mission } = this.read(projectId, id);
      const { fullPath, engineAssociation } = readUProject(root.canonicalRoot);
      const record = openRecord(root, id, inputsOf(root, id, this.state(projectId, id).built ?? "", engineAssociation));
      record.made_with = this.madeWith(projectId, id);
      let again = 0, before = 0;
      const lost: string[] = [], ways = [undefined, ...mission.stories.map((s) => s.id)];
      for (const way of ways) {
        const name = `${id}-${way ?? "plain"}`;
        // Won in a run that did not get to its end, and nothing has changed since.
        if (record.trials[way ?? "plain"]) {
          before++;
          continue;
        }
        // Somebody may come round the corner at the worst moment, as with any player: a story that can be won is won when it is begun again.
        let trial: Trial;
        for (let tries = 1; ; tries++) {
          signal.throwIfAborted();
          this.tell(this.key(projectId, id), `Way ${ways.indexOf(way) + 1} of ${ways.length}${tries > 1 ? ", tried again" : ""}`);
          rmSync(root.resolveRelative(`Saved/Play/${name}`), { recursive: true, force: true });
          trial = await this.play({ projectFile: fullPath, map: `/Game/Zoawu/Worlds/${id}`, name, way, log: root.resolveRelative(`Saved/Logs/play-${name}.log`), signal, tell: (said) => this.tell(this.key(projectId, id), said) });
          if (trial.won && tries > 1) again++;
          if (trial.won) {
            record.trials[way ?? "plain"] = { at: new Date().toISOString(), seconds: trial.seconds, tries, end: trial.told.findLast((t) => t.startsWith("end ")) ?? "", ...(trial.pace && { pace: trial.pace }) };
            keepRecord(root, id, record);
          }
          if (trial.won || tries === TRIES) break;
        }
        if (!trial.won) lost.push(`${way ?? "plain"}: ${trial.told.at(-1) ?? "it did not start"}`);
      }
      if (lost.length) throw new OrchestratorError("PLAY_LOST", `The self-player could not end it.\n${lost.join("\n")}`);
      keepRecord(root, id, { ...record, done: true });
      return `${ways.length} ways played to the end${before ? `, ${before} of them before this run` : ""}${again ? `, ${again} of them at the second try` : ""}`;
    },
    pack: async (projectId, id, signal) => {
      const root = this.root(projectId), { fullPath, projectName, engineAssociation } = readUProject(root.canonicalRoot), folder = `Builds/${id}`;
      if (!hasAsset(root)(`/Game/Zoawu/Worlds/${id}`, "umap")) throw new OrchestratorError("PLAY_NOT_BUILT", "The place is not built yet.");
      const free = () => {
        const { bavail, bsize } = statfsSync(root.canonicalRoot, { bigint: true });
        return bavail * bsize;
      };
      const noSpace = () => new OrchestratorError("PACK_NO_SPACE", "Not enough disk space to cook and pack this game. Free at least 21 GiB on the project drive.");
      const available = free();
      if (available < PACK_BYTES && available + reclaimable(root.resolveRelative(folder), statSync(root.canonicalRoot, { bigint: true }).dev) < PACK_BYTES) throw noSpace();
      this.world.close(projectId, id);
      await this.world.gone(projectId, id);
      signal.throwIfAborted();
      const { packs } = playBook("people") as Wardrobe;
      bringPlay(root, id, packs.filter((p) => existsSync(root.resolveRelative(`Plugins/${p}/${p}.uplugin`)))); // the game begins with this mission
      rmSync(root.resolveRelative(folder), { recursive: true, force: true });
      if (free() < PACK_BYTES) throw noSpace();
      const { rights_blockers: rights } = this.engine.exportAuditReport(projectId);
      const { passed, outputTail } = await this.adapter().packageWindowsBuild({ pathBroker: root, archiveRelativeDir: folder, release: !rights.length, signal });
      signal.throwIfAborted();
      if (!passed) throw new OrchestratorError("PACK_BROKEN", outputTail.split("\n").filter((l) => /error/i.test(l)).slice(-5).join("\n") || outputTail.slice(-500));
      this.tell(this.key(projectId, id), "The packed game plays itself");
      const exe = root.resolveRelative(`${folder}/Windows/${projectName}/Binaries/Win64/${projectName}.exe`);
      const trial = await this.play({ projectFile: fullPath, map: `/Game/Zoawu/Worlds/${id}`, name: `${id}-packed`, log: root.resolveRelative(`Saved/Logs/play-${id}-packed.log`), signal, exe });
      if (!trial.won) throw new OrchestratorError("PLAY_LOST", `The packed game could not be ended: ${trial.told.at(-1) ?? "it did not start"}`);
      const played = `${folder}/Windows, played to the end: ${sayPace(trial.pace)}`;
      writeFileAtomicSync(root.resolveRelative(`${folder}/pace.json`), `${JSON.stringify({ profile: { width: 1920, height: 1080, speed: 1, build: "Development", most_ms: PACE_MS }, made_of: inputsOf(root, id, this.state(projectId, id).built ?? "", engineAssociation), made_with: this.madeWith(projectId, id), seconds: trial.seconds, pace: trial.pace ?? null, kept: trial.pace ? trial.pace.most <= PACE_MS : null }, null, 2)}\n`);
      if (!rights.length) return played;
      // Whoever finds the folder later sees it too.
      writeFileAtomicSync(root.resolveRelative(`${folder}/Windows/PRIVATE TEST ONLY.txt`), `This build is only for your own tests, and the version for players was not made. Do not sell it or give it away: these things have no commercial rights.\r\n\r\n${rights.map((r) => `- ${r}`).join("\r\n")}\r\n`);
      return `${played}. Private test only, ${rights.length} ${rights.length === 1 ? "thing has" : "things have"} no commercial rights: ${rights[0]}`;
    },
  };

  /** The packs that the place and the mission as it was staged name, which is what is played. */
  private madeWith(projectId: string, id: string) {
    const root = this.root(projectId), staged = root.resolveRelative(`Content/Zoawu/Play/${id}.json`);
    const used = packsOf(this.world.read(projectId, id).recipe, existsSync(staged) ? JSON.parse(readFileSync(staged, "utf8")) : null);
    return madeWith(root, id, mindName(this.state(projectId, id).wish), used, (playBook("people") as Wardrobe).packs);
  }

  /** Lays the mission where the plugin looks for it. */
  private stage(root: SafePathBroker, id: string, mission: Mission, people: Wardrobe | undefined): string {
    const { hero } = mission;
    const all = [
      // First, so that the player gets the face that fits best, and the same one in every outfit.
      ...mission.outfits.map((o) => ({ ...hero, id: `hero ${o.id}`, face: hero.person, outfit: o.id, free: false })),
      ...mission.people.map((p) => ({ ...p, free: p.role === "guest" })),
    ];
    const moves = chooseMoves(playBook("moves") as MoveBook, (asset) => hasAsset(root)(asset));
    const sounds = chooseSounds(playBook("sounds") as SoundBook, "sea", (asset) => hasAsset(root)(asset));
    const target = root.resolveRelative(`Content/Zoawu/Play/${id}.json`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileAtomicSync(target, JSON.stringify(stageMission(mission, { bodies: {}, hero: {}, ...(people && { dress: dressPeople(all, mission.outfits, people) }), moves, sounds, lines: spokenLines(root, id, mission), music: stagedMusic(root, id, mission, this.music.program()), things: stagedSounds(root, id, mission, this.music.effects()) })));
    return `${people ? "dressed people" : "people without clothes (their pack is not on this computer)"}, ${Object.keys(moves.ways).length} ways to walk, ${Object.keys(moves.acts).length} acts, ${Object.keys(sounds.named).length} sounds`;
  }

  notLeaving(projectId: string, id: string) {
    if (this.removing.has(this.key(projectId, id))) throw new OrchestratorError("PLAY_REMOVING", `The files of ${id} are still being put away. Try again in a moment.`);
  }

  private plain(root: SafePathBroker, error: unknown): string {
    return hidePaths(error instanceof Error ? error.message : String(error), [root.canonicalRoot, this.store, WORKERS]);
  }

  private key = (projectId: string, id: string) => `${projectId}/${id}`;
  private root = (projectId: string) => this.engine.getProjectPathBroker(projectId);
  private earlierOf = (root: SafePathBroker, id: string) => root.resolveRelative(`play/earlier/${CastIdSchema.parse(id)}.json`);
  private fileOf = (root: SafePathBroker, id: string) => root.resolveRelative(`play/${CastIdSchema.parse(id)}.json`);
  private stateFile = (root: SafePathBroker, id: string) => root.resolveRelative(`Saved/Play/${CastIdSchema.parse(id)}.json`);
}
