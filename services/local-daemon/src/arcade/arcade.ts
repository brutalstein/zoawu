import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ARCADE_EVIDENCE_VERSION, ARCADE_FILES, ARCADE_PLAYER_VERSION, ArcadeDesignSchema, ArcadeEvidenceSchema, ArcadeExportsSchema, type ArcadeDesign, type ArcadeEvidence, type ArcadeExports, type Project } from "@zoawu/contracts";
import { OrchestratorError, writeFileAtomicSync, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { arcadeRuntime, findAndroid, findWindows, newKeyPassword, packAndroid, packWindows, webGame } from "@zoawu/engine-adapters";
import { keepPaper, noted, openPapers, type Paper } from "../play/papers.js";
import { z } from "zod";
import type { Wish } from "../play/play.js";
import { joined, Waiting } from "../play/waiting.js";
import { report, say, type Said, type ToolLine } from "../play/talk.js";
import { hidePaths } from "../play/takes.js";
import type { Foley } from "../play/things.js";
import type { Line } from "../runtime/line.js";
import { Runs } from "../runtime/runs.js";
import { program } from "../runtime/tools.js";
import { copied, goodsOf, smaller, type GameModels } from "./models.js";
import { SCANS, type Skill } from "./skills.js";
import { arcadeSounds, makeArcadeSounds, soundsForPage } from "./sounds.js";
import type { ArcadeTrial } from "./tester.js";
import { FAULTS, LOOK, type ArcadeAsk, type ArcadeGame } from "./writer.js";

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
/** Names a game by all that somebody can change in it. */
const hashOf = (root: SafePathBroker, { design, code }: ArcadeGame) => {
  const goods = goodsOf(design), made = goods.length ? copied(root) : {};
  return sha256(JSON.stringify([ArcadeDesignSchema.parse(design), code, ...goods.map((id) => made[id] ?? null)]));
};
/** A record that cannot be read, or is of another version, says nothing. */
const read = <T>(file: string, shape: z.ZodType<T>): T | undefined => {
  try {
    return shape.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
};

/** What lies in the folder for the person, of which game, the file to open first. */
const PackedSchema = z.strictObject({ runtime: z.string(), game: z.string(), names: z.array(z.string()).min(1) });
const CoverSchema = z.strictObject({ of: z.string(), picture: z.string().startsWith("data:image/") });

/** The way from a wish to a light game that is known to work, on a phone and on a computer. */
export const ARCADE_STEPS = ["write", "try", "look", "export"] as const;
export type ArcadeStep = (typeof ARCADE_STEPS)[number];
const HANDS: Record<ArcadeStep, readonly [tool: string, command: string]> = {
  write: ["", "writes the game"],
  try: ["zoawu", "plays it on a phone and a computer"],
  look: ["", "looks at the pictures as a player"],
  export: ["zoawu", "gets the game ready to play here"],
};
type FileKind = (typeof ARCADE_FILES)[number];
export interface ArcadeState {
  now: ArcadeStep | "sounds" | null;
  went: Array<{ step: ArcadeStep; seconds: number; said: string }>;
  problem: string | null;
  wish?: Wish | undefined;
  talk?: Said[] | undefined;
  retryWrite?: true;
  /** The skills that were told to whoever wrote this game, by name. */
  skills?: string[] | undefined;
}
export interface ArcadeView extends ArcadeState {
  design?: ArcadeDesign | undefined;
  /** Grows with every change of the game, so that the page knows when to load it anew. */
  version: number;
  /** What can be taken along. */
  files: Array<{ kind: FileKind; name: string; bytes: number }>;
  /** Files that lie there from an earlier game or an earlier runtime. They are not given out, and are made anew at a word. */
  outdated: FileKind[];
  /** The finished game as it lies ready in a folder of its own, the file to open first. */
  packed?: { folder: string; names: string[] };
  /** Whether this very game held in a trial with this very runtime. */
  tested: boolean;
  sounds?: { kit: boolean; made: string[] };
}
/** Everything around the maker that thinks, plays or runs a program. Tests put their own in place. */
export interface ArcadeHands {
  read(project: Project, wish: Wish, papers: readonly Paper[], signal: AbortSignal): Promise<string>;
  write(wish: Wish, input: ArcadeAsk): Promise<ArcadeGame>;
  change(wish: Wish, game: ArcadeGame, why: string, input: ArcadeAsk, pictures?: readonly Buffer[]): Promise<ArcadeGame>;
  play(page: { html: string; code: string }, design: ArcadeDesign, signal: AbortSignal, tell: (said: string) => void): Promise<ArcadeTrial>;
  /** The skills that are on now. */
  skills?(): readonly Skill[];
  /** What the owner made in Create, and the ready scans of the libraries. */
  models?: Pick<GameModels, "offered" | "stock" | "copies">;
  makeSounds?: Foley;
  android?: typeof findAndroid;
  pack?: typeof packAndroid;
  windows?: typeof findWindows;
  packWindows?: typeof packWindows;
  shrink?: typeof smaller;
  /** Shows a file in its folder, on the screen of this computer. */
  show?(file: string): void;
  /** A picture from words. Nobody who draws is there: nothing. */
  draw?(project: Project, words: string, signal: AbortSignal): Promise<Buffer> | undefined;
}

const { colors, music, title } = ArcadeDesignSchema.shape;
const TuneSchema = z.strictObject({ colors: colors.partial(), music: music.partial(), title }).partial();
const HOME = "arcade";
/** In the folder of the project, where the person finds it. */
const PACKAGE = "Package";
/** What a game is called on the disk. */
const fileName = ({ title, id }: ArcadeDesign) => title.replace(/[<>:"/\\|?*\p{Cc}]/gu, "").replace(/[. ]+$/, "").trim().replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, "") || id;
/** The file that somebody who wants to play opens first. */
const firstOf = ({ only, shape }: ArcadeDesign): FileKind[] => (only || shape === "landscape" ? ["exe", "apk", "html", "aab"] : ["apk", "exe", "html", "aab"]);
const showFile = (file: string) => {
  const [exe, args] = process.platform === "win32" ? ["explorer.exe", [`/select,"${file}"`]] as const : process.platform === "darwin" ? ["open", ["-R", file]] as const : ["xdg-open", [path.dirname(file)]] as const;
  spawn(exe, args, { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).on("error", () => undefined).unref();
};
const ID = "game";
const REPAIRS = 3;
const STOP_MS = 5_000;
interface Run {
  end: AbortController;
  over: Promise<void>;
}

/** The light game of a project: from words to a page that plays anywhere, and apps to take along. */
export class Arcade {
  private readonly running = new Map<string, Run>();
  private readonly talks = new Map<string, Said[]>();
  /** What the person said while work went on. It is done right after. */
  private readonly next = new Waiting((projectId) => this.root(projectId).resolveRelative(`${HOME}/next.json`));
  /** Serializes first-time Android keystore creation across projects. */
  private keying: Promise<void> = Promise.resolve();

  private readonly runs: Runs;

  constructor(private readonly engine: ZoawuEngine, private readonly home: string, private readonly hands: ArcadeHands, private readonly line: Line) {
    this.runs = new Runs(engine, "arcade");
  }

  busy = (projectId: string): boolean => this.running.has(projectId);

  state(projectId: string): ArcadeView {
    const root = this.root(projectId), kept = this.kept(root), game = this.game(root);
    const rawTalk = this.talks.get(projectId) ?? kept.state.talk;
    const state: ArcadeState = { ...kept.state, talk: rawTalk };
    // Whoever asks for something now would lay a new game over these files.
    const unreadable = !game && !this.busy(projectId) && existsSync(root.resolveRelative(`${HOME}/design.json`));
    if (unreadable) state.problem ??= "The files of this game cannot be read any more. They lie in its folder under arcade. What you ask for now makes a new game in their place.";
    if (kept.lost && !unreadable) state.problem = "What was said about this game cannot be read any more. The game itself is still there.";
    const queued = this.next.has(projectId, ID);
    if (state.now && !this.busy(projectId)) {
      const stopped = state.problem ?? "It was stopped before it was done.";
      Object.assign(state, { now: null, problem: stopped });
      // A tool card left open when the daemon stopped shows that it was cut short instead of looking stuck.
      if (rawTalk?.some((s) => s.who === "tool" && s.ok === undefined)) {
        state.talk = rawTalk.map((s) => (s.who === "tool" && s.ok === undefined ? { ...s, ok: false, lines: s.lines.at(-1) === stopped ? s.lines : [...s.lines, stopped] } : s));
      }
    } else if (queued && !this.busy(projectId)) {
      state.problem ??= "What you asked for last is not done yet.";
    } else if (queued) {
      state.now ??= "write";
    }
    const design = game?.design;
    const effects = this.effects(design);
    const sounds = design?.sounds?.length ? { kit: Boolean(effects), made: arcadeSounds(root, design, effects).map(({ id }) => id) } : undefined;
    const packed = game && this.packed(root, game);
    return { ...state, version: kept.version, design, ...(game ? this.out(root, game) : { files: [], outdated: [] }), ...(packed && { packed }), tested: Boolean(game && this.tested(root, game)), ...(sounds && { sounds }) };
  }

  /** The game as the page shows it: it is played there in a closed frame. */
  async page(projectId: string): Promise<Buffer> {
    const root = this.root(projectId), game = this.game(root);
    if (!game) throw new OrchestratorError("ARCADE_NOT_FOUND", "There is no game here yet.");
    return Buffer.from(await this.html(projectId, game));
  }

  sound(projectId: string, id: string): { bytes: Buffer; type: string } {
    const root = this.root(projectId), design = this.game(root)?.design;
    const take = design && arcadeSounds(root, design, this.effects(design)).find((take) => take.id === id);
    if (!take) throw new OrchestratorError("ARCADE_NOT_FOUND", "This sound was not made yet.");
    return { bytes: take.wav, type: "audio/wav" };
  }

  async soundsAgain(projectId: string, regenerate = true): Promise<void> {
    if (this.busy(projectId)) throw new OrchestratorError("PLAY_BUSY", "The game is being changed already.");
    const root = this.root(projectId), game = this.game(root), effects = this.effects(game?.design);
    if (!game || !effects || !this.hands.makeSounds) return;
    const make = this.hands.makeSounds;
    await this.run(projectId, async (signal) => {
      const state: ArcadeState = { ...this.kept(root).state, now: "sounds", problem: null, talk: this.talk(projectId) };
      this.keep(root, state);
      try {
        await this.card(root, state, "sounds", "Sound effects", "makes the game's own sounds", async (tell) => [
          (await makeArcadeSounds(root, game.design, effects, (order) => this.alone(signal, tell, () => make(order)), signal, tell, regenerate)) ?? "The sounds are ready.", undefined,
        ], signal);
        if (existsSync(root.resolveRelative(`${HOME}/out/${game.design.id}.html`))) {
          const html = await this.html(projectId, game, true);
          signal.throwIfAborted();
          this.keepPage(root, game, html);
        }
      } catch (error) {
        state.problem = signal.aborted ? "Stopped." : this.plain(root, error);
      }
      state.now = !signal.aborted && this.next.has(projectId, ID) ? "write" : null;
      this.keep(root, state, true);
    });
  }

  file(projectId: string, kind: string): { bytes: Buffer; type: string } {
    const root = this.root(projectId), game = this.game(root), all = game && this.out(root, game), found = all?.files.find((f) => f.kind === kind);
    if (!found && all?.outdated.some((old) => old === kind)) throw new OrchestratorError("ARCADE_OUTDATED", "This file is from an earlier version. Make the files again first.");
    if (!found) throw new OrchestratorError("ARCADE_NOT_FOUND", "This was not made yet.");
    const bytes = readFileSync(root.resolveRelative(`${HOME}/out/${found.name}`));
    if (sha256(bytes) !== this.made(root)?.files[found.kind]?.sha256) throw new OrchestratorError("ARCADE_OUTDATED", "This file is not the one that was made. Make the files again first.");
    return { bytes, type: kind === "apk" ? "application/vnd.android.package-archive" : "application/octet-stream" };
  }

  pictures(projectId: string): string[] {
    const at = this.root(projectId).resolveRelative(`${HOME}/shots`);
    return existsSync(at) ? readdirSync(at).filter((n) => /^[a-z]+-\d-[a-z]+(?:-level-\d+)?\.jpg$/.test(n)).sort() : [];
  }
  picture(projectId: string, name: string): { bytes: Buffer; type: string } {
    if (!this.pictures(projectId).includes(name)) throw new OrchestratorError("ARCADE_NOT_FOUND", "There is no such picture.");
    return { bytes: readFileSync(this.root(projectId).resolveRelative(`${HOME}/shots/${name}`)), type: "image/jpeg" };
  }

  bring = (projectId: string, name: string, bytes: Buffer): string => keepPaper(this.root(projectId), ID, name, bytes);

  hear(projectId: string, wish: Wish): void {
    const talk = this.talk(projectId);
    say(talk, { at: Date.now(), who: "you", text: wish.ask, ...(wish.papers?.length && { papers: wish.papers }) });
    const root = this.root(projectId);
    this.keep(root, { ...this.kept(root).state, talk });
  }

  /** Words of the person: the first ones make the game, later ones change it. */
  async wish(projectId: string, wish: Wish): Promise<void> {
    if (this.busy(projectId)) return this.next.add(projectId, ID, wish);
    await this.run(projectId, (signal) => this.make(projectId, "write", wish, signal));
  }

  /** Colours, music and title by hand: seen at once, and no mind is asked. */
  async tune(projectId: string, change: unknown): Promise<void> {
    if (this.busy(projectId)) throw new OrchestratorError("PLAY_BUSY", "The game is being changed already.");
    const root = this.root(projectId), game = this.game(root);
    if (!game) throw new OrchestratorError("ARCADE_NOT_FOUND", "There is no game here yet.");
    const { colors, music, title } = TuneSchema.parse(change), { design } = game;
    const next = { ...game, design: ArcadeDesignSchema.parse({ ...design, title: title ?? design.title, colors: { ...design.colors, ...colors }, music: { ...design.music, ...music } }) };
    let over!: () => void;
    const run: Run = { end: new AbortController(), over: new Promise((resolve) => (over = resolve)) };
    this.running.set(projectId, run);
    try {
      const html = await this.html(projectId, next, true);
      run.end.signal.throwIfAborted();
      this.keepGame(root, next);
      this.keepPage(root, next, html);
      this.keep(root, this.kept(root).state, true);
    } finally {
      const queued = !run.end.signal.aborted ? this.next.take(projectId, ID) : undefined;
      this.running.delete(projectId);
      this.next.drop(projectId, ID);
      over();
      // A wish queued during tune runs afterwards without holding PUT /design open.
      if (queued) void this.wish(projectId, queued).catch(() => undefined);
    }
  }

  /** Once more from where it stopped, or from a step that somebody names. */
  async again(projectId: string, from?: ArcadeStep): Promise<void> {
    if (this.busy(projectId)) throw new OrchestratorError("PLAY_BUSY", "The game is being made already.");
    const { wish, went, design, talk, retryWrite } = this.state(projectId);
    const last = talk?.findLast((s) => s.who === "tool");
    if (!from && design && last?.who === "tool" && last.step === "sounds" && last.ok !== true && this.effects(design) && this.hands.makeSounds) return this.soundsAgain(projectId, false);
    if (!wish) throw new OrchestratorError("PLAY_NO_WISH", "Nothing was asked for yet.");
    await this.run(projectId, (signal) => this.make(projectId, (retryWrite ? "write" : from) ?? ARCADE_STEPS.find((s) => !went.some((w) => w.step === s)) ?? "try", undefined, signal, from === "export"));
  }

  async stop(projectId?: string): Promise<void> {
    const all = [...this.running].filter(([id]) => projectId === undefined || id === projectId);
    if (projectId === undefined) this.next.close();
    for (const [id, { end }] of all) (this.next.drop(id, ID), end.abort());
    await Promise.race([Promise.all(all.map(([, { over }]) => over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  private root = (projectId: string): SafePathBroker => this.engine.getProjectPathBroker(projectId);
  /** What goes wrong is told without the folders of this computer. */
  private plain = (root: SafePathBroker, error: unknown): string => hidePaths(error instanceof Error ? error.message : String(error), [root.canonicalRoot, this.home]);
  /** The graphics card does one thing at a time, here and in every other room. */
  private alone = <T>(signal: AbortSignal, tell: (said: string) => void, work: () => Promise<T>): Promise<T> => this.line.take(signal, () => tell("Waits until the computer is done with something else"), work);
  private effects = (design?: ArcadeDesign) => design?.sounds?.length && this.hands.makeSounds ? program(this.home, "effects") : null;
  private html = async (projectId: string, game: ArcadeGame, release = false) => {
    const root = this.root(projectId);
    return webGame(game.design, game.code, path.join(this.home, "tools", "web"), soundsForPage(arcadeSounds(root, game.design, this.effects(game.design)), release), { ...await this.hands.models?.copies(root, projectId, game.design), cover: this.cover(root, game.design) });
  };
  private talk(projectId: string): Said[] {
    const talk = this.talks.get(projectId) ?? this.state(projectId).talk ?? [];
    this.talks.set(projectId, talk);
    return talk;
  }

  private kept(root: SafePathBroker): { state: ArcadeState; version: number; lost?: boolean } {
    const file = root.resolveRelative(`${HOME}/state.json`), none = { state: { now: null, went: [], problem: null }, version: 0 };
    if (!existsSync(file)) return none;
    try {
      const kept = JSON.parse(readFileSync(file, "utf8")) as { state: ArcadeState; version: number };
      if (!Array.isArray(kept.state.went)) return { ...none, lost: true };
      return kept;
    } catch {
      return { ...none, lost: true };
    }
  }
  private keep(root: SafePathBroker, state: ArcadeState, grown = false): void {
    mkdirSync(root.resolveRelative(HOME), { recursive: true });
    writeFileAtomicSync(root.resolveRelative(`${HOME}/state.json`), JSON.stringify({ state, version: this.kept(root).version + (grown ? 1 : 0) }));
  }

  private game(root: SafePathBroker): ArcadeGame | undefined {
    const whole = root.resolveRelative(`${HOME}/game.json`);
    if (existsSync(whole)) {
      try {
        const parsed = JSON.parse(readFileSync(whole, "utf8")) as { design?: unknown; code?: unknown };
        if (typeof parsed.code === "string") return { design: ArcadeDesignSchema.parse(parsed.design), code: parsed.code };
      } catch {
        // The same game lies next to it in two files.
      }
    }
    const [design, code] = ["design.json", "game.js"].map((name) => root.resolveRelative(`${HOME}/${name}`));
    if (!existsSync(design!) || !existsSync(code!)) return undefined;
    try {
      return { design: ArcadeDesignSchema.parse(JSON.parse(readFileSync(design!, "utf8"))), code: readFileSync(code!, "utf8") };
    } catch {
      return undefined; // `state` says so
    }
  }
  private keepGame(root: SafePathBroker, { design, code }: ArcadeGame): void {
    // Drop stale builds first so a crash mid-save never leaves old binaries beside a new game.
    rmSync(root.resolveRelative(`${HOME}/out`), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    mkdirSync(root.resolveRelative(HOME), { recursive: true });
    writeFileAtomicSync(root.resolveRelative(`${HOME}/game.json`), JSON.stringify({ design, code }));
    writeFileAtomicSync(root.resolveRelative(`${HOME}/design.json`), JSON.stringify(design, null, 2));
    writeFileAtomicSync(root.resolveRelative(`${HOME}/game.js`), code);
  }
  /** What the files beside the game were made of, or nothing for those from before that was written down. */
  private made(root: SafePathBroker): ArcadeExports | undefined {
    return read(root.resolveRelative(`${HOME}/out/made.json`), ArcadeExportsSchema);
  }
  private keepMade = (root: SafePathBroker, made: ArcadeExports) => writeFileAtomicSync(root.resolveRelative(`${HOME}/out/made.json`), JSON.stringify(made, null, 2));
  /** Apps carry this page in them. When it is another one than before, they are not given out until they are made again. */
  private keepPage(root: SafePathBroker, game: ArcadeGame, html: string): void {
    mkdirSync(root.resolveRelative(`${HOME}/out`), { recursive: true });
    const bytes = Buffer.from(html), page = { sha256: sha256(bytes), bytes: bytes.length }, before = this.made(root), same = before?.files.html?.sha256 === page.sha256;
    writeFileAtomicSync(root.resolveRelative(`${HOME}/out/${game.design.id}.html`), html);
    this.keepMade(root, { v: 1, runtime: arcadeRuntime(), game: hashOf(root, game), files: { ...(same && before.files), html: page } });
  }
  /** The picture behind the title, or nothing as long as nobody drew it. */
  private cover(root: SafePathBroker, { cover }: ArcadeDesign): string | undefined {
    const kept = cover && read(root.resolveRelative(`${HOME}/cover.json`), CoverSchema);
    return kept && kept.of === cover ? kept.picture : undefined;
  }
  private async drawCover(projectId: string, root: SafePathBroker, design: ArcadeDesign, signal: AbortSignal, tell: (said: string) => void): Promise<void> {
    if (!design.cover || this.cover(root, design)) return;
    try {
      const drawing = this.hands.draw?.(this.engine.getProject(projectId), `Key art for the title screen of a game, painted as a large studio would commission it: ${design.cover} The picture is ${design.shape === "portrait" ? "tall, 9 to 16" : "wide, 16 to 9"}, and all that matters stands near its middle. ${design.front === "cinema" ? "The left third is dark and calm" : "The upper third is calm"}, for a title that is laid over it later. No words, no letters, no logo, no frame.`, signal);
      if (!drawing) return;
      tell("Draws the cover");
      const picture = await (this.hands.shrink ?? smaller)(await drawing, 1920);
      writeFileAtomicSync(root.resolveRelative(`${HOME}/cover.json`), JSON.stringify({ of: design.cover, picture }));
    } catch (error) {
      signal.throwIfAborted();
      tell(`Goes on without a cover: ${this.plain(root, error)}`);
    }
  }
  /** Lays the finished game into a folder of its own, under its title. */
  private lay(root: SafePathBroker, game: ArcadeGame): string[] {
    const { files } = this.out(root, game), kept = root.resolveRelative(`${HOME}/packed.json`), name = fileName(game.design);
    const names = firstOf(game.design).filter((kind) => files.some((f) => f.kind === kind)).map((kind) => `${name}.${kind}`);
    mkdirSync(root.resolveRelative(PACKAGE), { recursive: true });
    for (const old of read(kept, PackedSchema)?.names ?? []) if (!names.includes(old)) rmSync(root.resolveRelative(`${PACKAGE}/${old}`), { force: true });
    for (const one of names) copyFileSync(root.resolveRelative(`${HOME}/out/${game.design.id}${path.extname(one)}`), root.resolveRelative(`${PACKAGE}/${one}`));
    writeFileAtomicSync(kept, JSON.stringify({ runtime: arcadeRuntime(), game: hashOf(root, game), names }));
    return names;
  }
  private packed(root: SafePathBroker, game: ArcadeGame): ArcadeView["packed"] {
    const packed = read(root.resolveRelative(`${HOME}/packed.json`), PackedSchema);
    if (packed?.game !== hashOf(root, game) || packed.runtime !== arcadeRuntime() || !packed.names.every((name) => existsSync(root.resolveRelative(`${PACKAGE}/${name}`)))) return undefined;
    return { folder: root.resolveRelative(PACKAGE), names: packed.names };
  }
  show(projectId: string): void {
    const root = this.root(projectId), game = this.game(root), packed = game && this.packed(root, game);
    if (!packed) throw new OrchestratorError("ARCADE_NOT_FOUND", "This game was not packed yet.");
    (this.hands.show ?? showFile)(path.join(packed.folder, packed.names[0]!));
  }
  /** The icon on the desktop. It is drawn once and stays; whoever wants another one puts it in its place. */
  private async icon(projectId: string, root: SafePathBroker, { kind, tagline }: ArcadeDesign, signal: AbortSignal, tell: (said: string) => void): Promise<Buffer | undefined> {
    const file = root.resolveRelative(`${HOME}/icon.png`);
    if (existsSync(file)) return readFileSync(file);
    try {
      const drawing = this.hands.draw?.(this.engine.getProject(projectId), `The app icon of a computer game: ${kind}. ${tagline} One strong subject, large and in the middle, readable at the size of a fingernail, filling the square to its edges. No words, no letters, no frame.`, signal);
      if (!drawing) return undefined;
      tell("Draws the icon");
      const picture = await drawing;
      writeFileAtomicSync(file, picture);
      return picture;
    } catch {
      signal.throwIfAborted();
      return undefined; // then it has the mark
    }
  }
  private keepApp(root: SafePathBroker, { id }: ArcadeDesign, kind: FileKind): void {
    const file = root.resolveRelative(`${HOME}/out/${id}.${kind}`), made = this.made(root);
    if (!made || !existsSync(file)) return;
    const bytes = readFileSync(file);
    this.keepMade(root, { ...made, files: { ...made.files, [kind]: { sha256: sha256(bytes), bytes: bytes.length } } });
  }
  /** A trial speaks for the game that was tried, in the runtime in which it was tried. */
  private tested(root: SafePathBroker, game: ArcadeGame): boolean {
    const seen = read(root.resolveRelative(`${HOME}/evidence.json`), ArcadeEvidenceSchema);
    return Boolean(seen?.holds && seen.game === hashOf(root, game) && seen.runtime === arcadeRuntime());
  }
  private keepEvidence(root: SafePathBroker, game: ArcadeGame, { faults, proof }: ArcadeTrial, began: number): void {
    const evidence: ArcadeEvidence = {
      v: ARCADE_EVIDENCE_VERSION, id: game.design.id, at: new Date(began).toISOString(), seconds: Math.round((Date.now() - began) / 100) / 10,
      game: hashOf(root, game), runtime: arcadeRuntime(), player: ARCADE_PLAYER_VERSION, holds: !faults.length && Boolean(proof), faults: faults.map((f) => this.plain(root, f)),
      // A game that froze let nobody see anything.
      ...(proof ?? { browser: "", runs: false, playedItself: false, hands: 0, devices: {}, idle: null, levels: { of: game.design.levels ?? 0, tried: [], won: [] }, goals: [], playedByPerson: false }),
    };
    mkdirSync(root.resolveRelative(HOME), { recursive: true });
    writeFileAtomicSync(root.resolveRelative(`${HOME}/evidence.json`), JSON.stringify(ArcadeEvidenceSchema.parse(evidence), null, 2));
  }
  /** What can be taken along, and what only lies there. A file counts when it was made of this game in this runtime. */
  private out(root: SafePathBroker, game: ArcadeGame): Pick<ArcadeView, "files" | "outdated"> {
    const made = this.made(root), fresh = made && made.runtime === arcadeRuntime() && made.game === hashOf(root, game), files: ArcadeView["files"] = [], outdated: FileKind[] = [];
    for (const kind of ARCADE_FILES) {
      const name = `${game.design.id}.${kind}`, info = statSync(root.resolveRelative(`${HOME}/out/${name}`), { throwIfNoEntry: false });
      if (!info?.isFile()) continue;
      if (fresh && made.files[kind]?.bytes === info.size) files.push({ kind, name, bytes: info.size });
      else outdated.push(kind);
    }
    return { files, outdated };
  }

  /** One work at a time for a game. What was said meanwhile follows at once. */
  private async run(projectId: string, work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.talk(projectId);
    let over!: () => void;
    const run: Run = { end: new AbortController(), over: new Promise((resolve) => (over = resolve)) };
    this.running.set(projectId, run);
    try {
      await work(run.end.signal);
      for (let wish = this.next.take(projectId, ID); wish && !run.end.signal.aborted; wish = this.next.take(projectId, ID)) {
        const root = this.root(projectId), { wish: open } = this.kept(root).state;
        const nextWish = !this.game(root) && open ? joined(open, wish) : wish;
        await this.make(projectId, "write", nextWish, run.end.signal);
      }
    } finally {
      this.running.delete(projectId);
      this.next.drop(projectId, ID);
      over();
    }
  }

  private async card<T>(root: SafePathBroker, state: ArcadeState, step: ToolLine["step"], tool: string, command: string, work: (tell: (said: string) => void) => Promise<[said: string, answer: T]>, signal: AbortSignal): Promise<T> {
    const card: ToolLine = { at: Date.now(), who: "tool", step, tool, command, lines: [] };
    say(state.talk!, card);
    this.keep(root, state);
    const done = (ok: boolean, line: string) => {
      report(card, line);
      Object.assign(card, { ok, seconds: Math.round((Date.now() - card.at) / 1000) });
    };
    try {
      const [said, answer] = await work((line) => card.ok === undefined && report(card, line));
      signal.throwIfAborted();
      done(true, said);
      return answer;
    } catch (error) {
      done(false, signal.aborted ? "Stopped." : this.plain(root, error));
      throw error;
    }
  }

  /**
   * The files are read once. From then on what they say is a part of the wish. Pictures of a change are not put into words:
   * whoever changes the game sees them.
   */
  private async readPapers(projectId: string, state: ArcadeState, signal: AbortSignal, changes = false): Promise<Buffer[]> {
    const { papers: names, ...wish } = state.wish!;
    const all = names?.length ? openPapers(this.root(projectId), ID, names) : [];
    const pictures = changes ? all.flatMap((p) => ("picture" in p && p.picture ? [p.picture] : [])) : [];
    const papers = pictures.length ? all.filter((p) => !("picture" in p && p.picture)) : all;
    if (!papers.length) return pictures;
    const root = this.root(projectId);
    const notes = await this.card(root, state, "papers", wish.mind.tool, "reads what you attached", async () => [`${papers.length} ${papers.length === 1 ? "file" : "files"} read`, await this.hands.read(this.engine.getProject(projectId), wish, papers, signal)], signal);
    // The pictures stay named until the change is made, so that a second try has them too.
    state.wish = { ...wish, ask: noted(wish.ask, notes), ...(pictures.length && { papers: all.filter((p) => !papers.includes(p)).map((p) => p.name) }) };
    return pictures;
  }

  /** `pack`: the person says that the game is done. Then the programs are made as well, and it is laid ready. */
  private async make(projectId: string, from: ArcadeStep, wish: Wish | undefined, signal: AbortSignal, pack = false): Promise<void> {
    const root = this.root(projectId), project = this.engine.getProject(projectId), before = this.kept(root).state, first = ARCADE_STEPS.indexOf(from);
    const state: ArcadeState = { now: from, went: before.went.filter((w) => ARCADE_STEPS.indexOf(w.step) < first), problem: null, wish: wish ?? before.wish, talk: this.talk(projectId), skills: before.skills };
    if (!state.wish) throw new OrchestratorError("PLAY_NO_WISH", "Nothing was asked for yet.");
    let game = this.game(root), pictures: Buffer[] = [];
    // An already-tested game stays on disk until a requested change also holds.
    let heldDraft = first === 0 && Boolean(game && (before.retryWrite || before.went.some((w) => w.step === "try")));
    if (heldDraft) state.retryWrite = true;
    let told: string[] = [];
    const take = (next: ArcadeGame) => {
      game = next;
      state.skills = [...new Set([...(state.skills ?? []), ...told])];
      this.keepGame(root, next);
      this.keep(root, state, true);
    };
    const input = (tell: (said: string) => void): ArcadeAsk => ({ project, signal, tell, models: this.hands.models?.offered(projectId) ?? [] });
    /** For work on the game itself. Putting a fault right needs no craft, and shall change nothing else. */
    const skilled = async (tell: (said: string) => void): Promise<ArcadeAsk> => {
      const { takes } = state.wish!, skills = (this.hands.skills?.() ?? []).filter(({ id }) => !takes || takes.includes(id));
      told = skills.map(({ name }) => name);
      return { ...input(tell), skills, takes, stock: takes && !takes.includes(SCANS) && !game?.design.assets ? undefined : await stock(tell) };
    };
    /** Without a library a game is still made, of shapes, and the person knows why. */
    const stock = async (tell: (said: string) => void) => {
      if (game?.design.depth === "2d") return undefined;
      try {
        return await this.hands.models?.stock(projectId);
      } catch (error) {
        tell(`Goes on without ready things: ${this.plain(root, error)}`);
        return undefined;
      }
    };

    /** Plays it, and has what was found put right, until it holds. */
    const holds = async (tell: (said: string) => void, draftOnly = false): Promise<ArcadeTrial> => {
      for (let i = 0; ; i++) {
        let began = 0;
        const trial = await this.alone(signal, tell, async () => (began = Date.now(), this.hands.play({ html: await this.html(projectId, game!), code: game!.code }, game!.design, signal, tell)));
        signal.throwIfAborted();
        if (!trial.faults.length || !draftOnly) {
          this.shots(root, trial);
          this.keepEvidence(root, game!, trial, began);
        }
        if (!trial.faults.length) return trial;
        if (i === REPAIRS) throw new Error(`The game still has faults:\n${trial.faults.slice(0, 3).join("\n")}`);
        tell(`Puts right: ${trial.faults[0]!.split("\n")[0]!.slice(0, 120)}`);
        const fixed = await this.hands.change(state.wish!, game!, FAULTS(trial.faults), input(tell));
        if (draftOnly) game = fixed;
        else take(fixed);
      }
    };
    const steps: Record<ArcadeStep, (tell: (said: string) => void) => Promise<string>> = {
      write: async (tell) => {
        const next = game ? await this.hands.change(state.wish!, game, `The person who plays it says:\n${state.wish!.ask}\n\n${pictures.length ? "They sent the pictures along. A ring in one marks the place that they mean.\n\n" : ""}Do that, and what follows from it.`, await skilled(tell), pictures) : await this.hands.write(state.wish!, await skilled(tell));
        signal.throwIfAborted();
        if (goodsOf(next.design).length) await this.hands.models?.copies(root, projectId, next.design, { fresh: true, tell });
        if (heldDraft) game = next;
        else {
          const { papers: _, ...done } = state.wish!;
          state.wish = done;
          take(next);
        }
        return `${next.design.title}: ${next.design.kind}`;
      },
      try: async (tell) => {
        await this.drawCover(projectId, root, game!.design, signal, tell);
        const trial = await holds(tell, heldDraft);
        if (heldDraft) {
          take(game!);
          heldDraft = false;
          delete state.retryWrite;
          const { papers: _, ...done } = state.wish!;
          state.wish = done;
        }
        return trial.told;
      },
      look: async (tell) => {
        const good = game!, names = this.pictures(projectId).filter((n) => /play/.test(n)).filter((n) => /-[246]-/.test(n)).slice(0, 5);
        let better: ArcadeGame;
        try {
          better = await this.hands.change(state.wish!, good, LOOK(names), await skilled(tell), names.map((n) => this.picture(projectId, n).bytes));
        } catch (error) {
          signal.throwIfAborted();
          return `Nobody could look at the pictures: ${this.plain(root, error)}`; // the game holds without it
        }
        if (better.code === good.code && JSON.stringify(better.design) === JSON.stringify(good.design)) return "It looks right as it is";
        game = better;
        try {
          const trial = await holds(tell, true);
          take(game);
          return `Polished. ${trial.told}`;
        } catch (error) {
          // What held before is not given up for a finer look.
          game = good;
          signal.throwIfAborted();
          tell(this.plain(root, error).split("\n")[0]!);
          return "The polish did not hold, so the game stays as it was";
        }
      },
      export: async (tell) => {
        told = []; // what a look brought that was not kept
        if (!this.tested(root, game!)) {
          await this.drawCover(projectId, root, game!.design, signal, tell);
          tell("Plays it first: this game was not tried yet as it is now");
          const before = game!;
          await holds(tell, true);
          if (game !== before) take(game!);
        }
        const { design } = game!, effects = this.effects(design);
        if (effects && this.hands.makeSounds) {
          const said = await makeArcadeSounds(root, design, effects, (order) => this.alone(signal, tell, () => this.hands.makeSounds!(order)), signal, tell);
          if (said) {
            tell(said);
            this.keep(root, state, true);
          }
        }
        if (design.models?.length) tell("Your own models go along: give the game to others only when they are yours to give");
        const html = await this.html(projectId, game!, true);
        const laid = (made: readonly string[]) => (signal.throwIfAborted(), [...made, `It lies ready: open ${this.lay(root, game!)[0]}`].join(". "));
        const target = (kind: FileKind) => root.resolveRelative(`${HOME}/out/${design.id}.${kind}`);
        this.keepPage(root, game!, html);
        if (!pack) return "It can be played here now. When you are content with it, pack it: then it becomes a program of its own";
        const made = [design.only ? "Web page for every computer" : "Web page for every phone and computer"];
        const csc = (this.hands.windows ?? findWindows)();
        if (typeof csc === "string") {
          tell("Builds the unsigned Windows game");
          await (this.hands.packWindows ?? packWindows)({ csc, design, projectId, html, icon: await this.icon(projectId, root, design, signal, tell), out: target("exe"), signal });
          this.keepApp(root, design, "exe");
          made.push("Windows game (unsigned)");
        } else made.push(`A Windows game needs ${csc.missing}`);
        if (design.only) return laid(made);
        const kit = (this.hands.android ?? findAndroid)();
        if ("missing" in kit) return laid([...made, `An Android app and Play Store bundle need ${kit.missing}`]);
        tell("Builds and signs the Android app and Play Store bundle");
        const { vault } = this.engine, name = "android.key";
        const keyFile = path.join(this.home, "keys", "android.p12");
        const keptPassword = vault.get(name);
        if (existsSync(keyFile) && !keptPassword) {
          throw new OrchestratorError("ANDROID_KEY_LOCKED", "The Android signing key exists, but its password is not in this computer's vault.");
        }
        if (!existsSync(keyFile) && vault.backendName === "memory-test-vault") {
          throw new OrchestratorError("ANDROID_KEY_VAULT", "Android signing needs a persistent vault on this computer so the key password is not lost on restart.");
        }
        const password = keptPassword ?? newKeyPassword();
        if (!keptPassword) vault.set(name, password);
        const runPack = async () => {
          await (this.hands.pack ?? packAndroid)({ kit, design, projectId, html, out: target("apk"), bundle: target("aab"), key: { file: keyFile, password }, signal });
          for (const kind of ["apk", "aab"] as const) this.keepApp(root, design, kind);
        };
        if (!existsSync(keyFile)) {
          const prev = this.keying;
          let release!: () => void;
          this.keying = prev.then(() => new Promise<void>((resolve) => (release = resolve)));
          await prev;
          try {
            signal.throwIfAborted();
            await runPack();
          } finally {
            release();
          }
        } else {
          await runPack();
        }
        return laid([...made, "Android app and Play Store bundle (signed with your Android key)"]);
      },
    };

    this.keep(root, state);
    let close: ReturnType<Runs["begin"]> | undefined, by = "";
    try {
      if (first === 0) pictures = await this.readPapers(projectId, state, signal, Boolean(game));
      for (const step of ARCADE_STEPS.slice(first)) {
        state.now = step;
        this.keep(root, state);
        const began = Date.now(), [tool, command] = HANDS[step];
        if (step !== "write" && !game) throw new OrchestratorError("ARCADE_NOT_FOUND", "There is no game here yet.");
        by = tool || [state.wish.mind.tool, state.wish.mind.model].filter(Boolean).join(" ");
        close = this.runs.begin(projectId, ID, step, ARCADE_STEPS[ARCADE_STEPS.indexOf(step) - 1]);
        const said = await this.card(root, state, step, tool || state.wish.mind.tool, step === "write" && game ? "changes the game" : pack ? "packs the game" : command, async (tell) => {
          const said = await steps[step](tell);
          return [said, said];
        }, signal);
        // Only now, when the new ones are there. What could not be made again here would be from the old runtime.
        if (pack) for (const kind of this.out(root, game!).outdated) rmSync(root.resolveRelative(`${HOME}/out/${game!.design.id}.${kind}`), { force: true });
        state.went.push({ step, seconds: Math.round((Date.now() - began) / 1000), said });
        close({ state: "SUCCEEDED", said, by });
        close = undefined;
      }
    } catch (error) {
      state.problem = signal.aborted ? "Stopped." : this.plain(root, error);
      close?.({ state: signal.aborted ? "CANCELED" : "FAILED", said: state.problem, by });
    }
    state.now = !signal.aborted && this.next.has(projectId, ID) ? "write" : null;
    this.keep(root, state);
  }

  private shots(root: SafePathBroker, { pictures }: ArcadeTrial): void {
    const at = root.resolveRelative(`${HOME}/shots`);
    const stageRel = `${HOME}/.shots.${randomBytes(4).toString("hex")}.tmp`;
    const staging = root.resolveRelative(stageRel);
    mkdirSync(staging, { recursive: true });
    try {
      for (const { name, jpeg } of pictures) writeFileAtomicSync(root.resolveRelative(`${stageRel}/${name}.jpg`), jpeg);
      rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      renameSync(staging, at);
    } catch (error) {
      rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      throw error;
    }
  }
}
