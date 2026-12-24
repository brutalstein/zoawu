import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CastIdSchema } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { discoverUnrealInstallations, killProcessTree } from "@zoawu/engine-adapters";
import type { z } from "zod";
import type { Removed, Thing, Trash } from "./trash.js";
import { hidePaths } from "../play/takes.js";

export const WORKERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "workers");

export function unreal() {
  const found = discoverUnrealInstallations()[0];
  if (!found) throw new OrchestratorError("UNREAL_MISSING", "Unreal Engine is not installed on this computer.");
  return found;
}

/** The editor sits at one desk at a time: this person of the cast, or that place of the world. */
interface Room {
  worker: string;
  projectFile: string;
  recipe: string;
  out: string;
  desk: string;
  /** What lies on the desk at first, or a function that computes it when the desk is laid. */
  empty: unknown;
  /** Pictures of what can be chosen, for all games of this computer. */
  shelf?: string;
}
/** Opens the editor with the worker. It goes from desk to desk as `roomFile` says, and closes when that desk is gone. */
export type OpenEditor = (input: { projectFile: string; log: string; roomFile: string; live: string }) => ChildProcess;

/** A game made here names MetaHuman as optional, and the editor then leaves it out. So it is asked for by name wherever it is installed. */
function plugins(): string[] {
  const always = ["PythonScriptPlugin", "EditorScriptingUtilities", "PixelStreaming2"];
  const people = path.join(unreal().rootDir, "Engine", "Plugins", "MetaHuman", "MetaHumanCharacter");
  return existsSync(people) ? [...always, "MetaHumanCharacter"] : always;
}

/** What the browser sees of the editor. The picture has this size from start to end: a change of it brings the graphics driver down. */
const PICTURE = { width: 1920, height: 1080 };
const TOOLBAR = 31; // the editor's own bar over the picture, which is not sent

export const openUnreal: OpenEditor = ({ projectFile, log, roomFile, live }) =>
  spawn(
    unreal().editorExe,
    [
      projectFile,
      `-ExecutePythonScript=${path.join(WORKERS, "unreal", "studio.py")}`,
      `-EnablePlugins=${plugins().join(",")}`,
      "-nosplash",
      "-unattended",
      "-RenderOffscreen",
      `-abslog=${log}`,
      `-PixelStreamingConnectionURL=${live}`,
      "-PixelStreamingEditorStartOnLaunch",
      "-PixelStreamingEditorUseRemoteSignallingServer",
      "-PixelStreamingEditorSource=LevelEditorViewport",
      `-EditorPixelStreamingRes=${PICTURE.width}x${PICTURE.height + TOOLBAR}`,
    ],
    { env: { ...process.env, ZOAWU_ROOM: roomFile }, stdio: "ignore", detached: process.platform !== "win32" },
  );

const LEAVE_MS = 30_000;
const STALL_MS = 180_000;

/**
 * The one editor of this computer: two do not fit in one graphics card. Whoever opens a room gets it,
 * and the room before is put away first. Within a project the editor just walks over.
 */
export class Stage {
  private editor: { process: ChildProcess; projectFile: string; leaving: boolean; stopWatch: () => void } | undefined;
  private wanted: Room | undefined;
  private readonly leaving = new Set<string>();
  private readonly problems = new Map<string, string>();
  /** Why nobody else may open a room now. */
  private taken: string | null = null;

  constructor(
    private readonly openEditor: OpenEditor,
    /** The address where the editor sends its picture. */
    private readonly live: () => string,
    /** Does a page show it right now? */
    private readonly isWatched: () => boolean = () => false,
  ) {}

  /** The editor saves the computer's strength while nobody looks at its picture. */
  watched(): void {
    if (this.editor) writeFileAtomicSync(path.join(path.dirname(this.editor.projectFile), "Saved", "zoawu-watched.json"), JSON.stringify(this.isWatched()));
  }

  open(room: Room): void {
    this.problems.delete(room.out);
    if (this.wanted?.out === room.out) return;
    if (this.taken) throw new OrchestratorError("STAGE_TAKEN", this.taken);
    const before = this.wanted;
    this.arrived();
    mkdirSync(room.out, { recursive: true });
    if (this.editor && !this.editor.leaving && this.editor.projectFile === room.projectFile && !this.leaving.has(room.out)) {
      this.lay(room);
    }
    if (before) {
      rmSync(before.desk, { force: true });
      if (this.editor && !this.editor.leaving) this.leaving.add(before.out);
    }
    this.wanted = room;
    if (!this.editor) {
      try {
        this.start(room);
      } catch (error) {
        this.fell(room, error instanceof Error ? error.message : String(error));
        throw error;
      }
    } else if (this.editor.projectFile !== room.projectFile || this.leaving.has(room.out)) {
      this.hurry(this.editor);
    }
  }

  close(room: Room): void {
    try {
      rmSync(room.desk, { force: true });
    } catch {
      // An unmounted project drive cannot delete the desk file; still hurry the editor out.
    }
    if (this.wanted?.out !== room.out) return;
    this.wanted = undefined;
    if (this.editor) {
      this.leaving.add(room.out);
      this.hurry(this.editor);
    }
  }

  /** Closes whatever room belongs to this project folder without touching disk when none is open. */
  closeProject(rootDir: string): void {
    const key = (dir: string) => (process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir));
    const projectDir = key(rootDir);
    if (this.wanted && key(path.dirname(this.wanted.projectFile)) === projectDir) this.close(this.wanted);
    else if (this.editor && key(path.dirname(this.editor.projectFile)) === projectDir) this.hurry(this.editor);
  }

  /** Puts every room away and keeps the computer for one work, which may `open` a room of its own. */
  async reserve(why: string, open?: () => void): Promise<void> {
    this.taken = why;
    await this.closeAll();
    this.taken = null;
    open?.();
    this.taken = why;
  }
  release(): void {
    this.taken = null;
  }

  async closeAll(): Promise<void> {
    if (this.wanted) this.close(this.wanted);
    const forceAt = Date.now() + LEAVE_MS;
    const giveUpAt = forceAt + 5_000;
    let forced = false;
    while (this.editor) {
      if (!forced && Date.now() >= forceAt) {
        forced = true;
        killProcessTree(this.editor.process);
      }
      if (Date.now() >= giveUpAt) {
        this.editor.stopWatch();
        this.editor = undefined;
        this.leaving.clear();
        break;
      }
      await sleep(100, undefined, { ref: false });
    }
  }

  state(room: Room): "closed" | "opening" | "open" | "closing" {
    const arrived = this.arrived();
    if (this.wanted?.out === room.out) return arrived ? "open" : "opening";
    return this.leaving.has(room.out) ? "closing" : "closed";
  }

  private arrived(): boolean {
    const ready = !!this.wanted && !!this.editor && !this.editor.leaving && readState(path.join(this.wanted.out, "state.json")) !== null;
    if (ready) this.leaving.clear(); // the worker announces its new room after leaving the old one
    return ready;
  }

  /** The editor has put this room away. */
  async left(room: Room): Promise<void> {
    while (this.state(room) !== "closed") await sleep(200, undefined, { ref: false });
  }

  problem(room: Room): string | null {
    const problem = this.problems.get(room.out);
    return problem ? hidePaths(problem) : null;
  }

  private lay(room: Room) {
    rmSync(path.join(room.out, "state.json"), { force: true });
    const empty = typeof room.empty === "function" ? (room.empty as () => unknown)() : room.empty;
    writeFileAtomicSync(room.desk, JSON.stringify(empty));
    writeFileAtomicSync(
      this.roomFile(room),
      JSON.stringify({ worker: room.worker, ZOAWU_RECIPE: room.recipe, ZOAWU_OUT: room.out, ZOAWU_DESK: room.desk, ZOAWU_SHELF: room.shelf }),
    );
  }

  private roomFile(room: Room) {
    return path.join(path.dirname(room.projectFile), "Saved", "zoawu-room.json");
  }

  private start(room: Room) {
    this.lay(room);
    const log = path.join(path.dirname(room.projectFile), "Saved", "Logs", "zoawu-studio.log");
    const pulse = path.join(path.dirname(log), "..", "zoawu-heartbeat");
    rmSync(pulse, { force: true });
    const process = this.openEditor({ projectFile: room.projectFile, log, roomFile: this.roomFile(room), live: this.live() });
    const editor: NonNullable<Stage["editor"]> = { process, projectFile: room.projectFile, leaving: false, stopWatch: () => undefined };
    this.editor = editor;
    let alive = Date.now();
    let stalled = false;
    const watch = setInterval(() => {
      if (editor.leaving || stalled) return;
      try {
        alive = Math.max(alive, statSync(pulse, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      } catch {
        // A file the editor cannot publish is also a missed heartbeat.
      }
      if (Date.now() - alive > STALL_MS) {
        stalled = true;
        killProcessTree(process);
      }
    }, 1000).unref();
    editor.stopWatch = () => clearInterval(watch);
    const gone = (problem?: string) => {
      if (this.editor !== editor) return;
      clearInterval(watch);
      this.editor = undefined;
      this.leaving.clear();
      const { wanted } = this;
      if (!wanted) return;
      if (!editor.leaving) return this.fell(wanted, problem ?? (stalled ? "The editor stopped responding. Its log is in Saved/Logs." : "The editor closed by itself. Its log is in Saved/Logs."));
      try {
        this.start(wanted);
      } catch (error) {
        this.fell(wanted, error instanceof Error ? error.message : String(error)); // nobody waits for an answer here
      }
    };
    process.on("error", (error) => {
      if (!process.pid) gone(error.message);
      else if (this.wanted) this.problems.set(this.wanted.out, error.message);
    });
    process.once("exit", () => gone());
    this.watched();
  }

  private fell(room: Room, problem: string) {
    this.problems.set(room.out, problem);
    this.wanted = undefined;
    rmSync(room.desk, { force: true });
  }

  /** The worker puts its things away before it leaves. One that hangs is ended after a while. */
  private hurry(editor: NonNullable<Stage["editor"]>) {
    if (editor.leaving) return;
    editor.leaving = true;
    setTimeout(() => {
      if (this.editor === editor) killProcessTree(editor.process);
    }, LEAVE_MS).unref();
  }
}

const SERVED: Record<string, string> = { ".png": "image/png", ".mp4": "video/mp4", ".wav": "audio/wav" };

/**
 * Things of an Unreal project that are made from a recipe while somebody watches: recipes in `<folder>/<id>.json`,
 * pictures in `Saved/<Folder>/<id>/`. The Studio changes the recipe and the desk file; the editor answers in `state.json`.
 */
export abstract class Rooms<Recipe, Desk> {
  protected abstract readonly folder: string;
  protected abstract readonly saved: string;
  protected abstract readonly recipe: z.ZodType<Recipe>;
  protected abstract readonly deskSchema: z.ZodType<Desk>;
  protected abstract readonly empty: Desk;
  private readonly removing = new Set<string>();

  constructor(
    protected readonly engine: ZoawuEngine,
    protected readonly stage: Stage,
  ) {}

  ids(root: SafePathBroker): string[] {
    const folder = root.resolveRelative(this.folder);
    return (existsSync(folder) ? readdirSync(folder) : [])
      .filter((f) => f.endsWith(".json") && CastIdSchema.safeParse(f.slice(0, -5)).success)
      .map((f) => f.slice(0, -5))
      .sort();
  }

  /** Saves a changed recipe. `revision` is the one the change was made on, so nobody's work is written over. */
  save(projectId: string, id: string, revision: string, recipe: unknown): { revision: string } {
    const root = this.root(projectId);
    if (revisionOf(this.recipeBytes(root, id)) !== revision) {
      throw new OrchestratorError(`${this.folder.toUpperCase()}_CHANGED`, `${id} was changed somewhere else in the meantime. Load it again.`);
    }
    return { revision: this.write(this.recipeFile(root, id), this.recipe.parse(recipe)) };
  }

  open(projectId: string, id: string): void {
    const root = this.root(projectId);
    this.parsed(this.recipeBytes(root, id));
    this.stage.open(this.room(root, id));
  }

  close(projectId: string, id: string): void {
    const root = this.root(projectId);
    if (this.projectFile(root)) this.stage.close(this.room(root, id));
  }

  /** The computer for one work alone: see `Stage`. */
  reserve = (why: string, open?: () => void): Promise<void> => this.stage.reserve(why, open);
  release = (): void => this.stage.release();

  /** The editor has saved it and gone. */
  async gone(projectId: string, id: string): Promise<void> {
    const root = this.root(projectId);
    if (this.projectFile(root)) await this.stage.left(this.room(root, id));
  }

  /** Takes it out of the game, with all that was made of it. The editor leaves it first when it is there. */
  remove(projectId: string, id: string, trash: Trash): Removed {
    const root = this.root(projectId);
    this.recipeBytes(root, id); // it has to be there, but need not be readable
    const recipe = this.readable(root, id);
    const files = [`${this.folder}/${id}.json`, `Saved/${this.saved}/${id}`, ...this.belongings(root, id, recipe)];
    this.close(projectId, id);
    const file = this.recipeFile(root, id);
    const removed = trash.put(root, this.thing(id, recipe), files, this.projectFile(root) ? this.stage.left(this.room(root, id)) : undefined);
    this.removing.add(file);
    const release = () => this.removing.delete(file);
    void trash.settled(removed.id).then(release, release);
    return removed;
  }
  protected abstract thing(id: string, recipe: Recipe | undefined): Thing;
  /** What else in the project is only there for this one. */
  protected abstract belongings(root: SafePathBroker, id: string, recipe: Recipe | undefined): string[];

  /** What the person at the panel looks at, orders, or takes back. */
  protected lay(projectId: string, id: string, change: (desk: Desk) => unknown): Desk {
    const root = this.root(projectId);
    const file = path.join(this.outDir(root, id), "desk.json");
    if (!this.isOpen(root, id) || !existsSync(file)) throw new OrchestratorError(`${this.folder.toUpperCase()}_CLOSED`, `${id} has no active editor desk.`);
    const next = this.deskSchema.parse(change(this.desk(root, id) ?? this.empty));
    writeFileAtomicSync(file, JSON.stringify(next));
    return next;
  }

  status(projectId: string, id: string) {
    const root = this.root(projectId);
    const room = this.projectFile(root) && this.room(root, id);
    const stage = room ? this.stage.state(room) : "closed";
    const file = path.join(this.outDir(root, id), "state.json");
    const state = stage === "open" ? readState(file) : null;
    return {
      ...state,
      status: stage === "open" ? String(state?.status ?? "opening") : stage,
      revision: revisionOf(this.recipeBytes(root, id)),
      problem: room ? this.stage.problem(room) : null,
    };
  }

  /** A picture, film or recording that was made here. */
  file(projectId: string, id: string, name: string): { bytes: Buffer; type: string } {
    const type = SERVED[path.extname(name).toLowerCase()];
    if (!type) throw new OrchestratorError(`${this.folder.toUpperCase()}_FILE_NOT_FOUND`, "Only pictures, films and recordings are served.");
    const file = this.root(projectId).resolveRelative(this.place(CastIdSchema.parse(id), name));
    if (!existsSync(file)) throw new OrchestratorError(`${this.folder.toUpperCase()}_FILE_NOT_FOUND`, `There is no ${name}.`);
    return { bytes: readFileSync(file), type };
  }

  protected place(id: string, name: string): string {
    return `Saved/${this.saved}/${id}/${name}`;
  }

  protected root(projectId: string): SafePathBroker {
    return this.engine.getProjectPathBroker(projectId);
  }
  protected isOpen(root: SafePathBroker, id: string): boolean {
    return Boolean(this.projectFile(root)) && ["open", "opening"].includes(this.stage.state(this.room(root, id)));
  }
  protected room(root: SafePathBroker, id: string): Room {
    const projectFile = this.projectFile(root);
    if (!projectFile) throw new OrchestratorError("NO_STAGE", "This needs an Unreal project (.uproject) in the project folder.");
    const out = this.outDir(root, id);
    for (const file of ["Saved/zoawu-room.json", "Saved/zoawu-watched.json", "Saved/zoawu-heartbeat", "Saved/Logs/zoawu-studio.log"]) root.resolveRelative(file);
    return { worker: this.folder, projectFile, recipe: this.recipeFile(root, id), out, desk: root.resolveRelative(this.place(id, "desk.json")), empty: this.empty };
  }
  protected projectFile(root: SafePathBroker): string | undefined {
    const name = readdirSync(root.canonicalRoot).find((f) => f.endsWith(".uproject"));
    return name && root.resolveRelative(name);
  }
  protected recipeFile(root: SafePathBroker, id: string): string {
    return root.resolveRelative(`${this.folder}/${CastIdSchema.parse(id)}.json`);
  }
  protected newRecipeFile(root: SafePathBroker, id: string): string {
    const file = this.recipeFile(root, id);
    if (this.removing.has(file)) throw new OrchestratorError("ROOM_REMOVING", `${id} is still being moved to trash.`);
    return file;
  }
  protected outDir(root: SafePathBroker, id: string): string {
    return root.resolveRelative(`Saved/${this.saved}/${CastIdSchema.parse(id)}`);
  }
  protected desk(root: SafePathBroker, id: string): Desk | null {
    const file = path.join(this.outDir(root, id), "desk.json");
    return existsSync(file) ? this.deskSchema.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
  }
  protected recipeBytes(root: SafePathBroker, id: string): Buffer {
    const file = this.recipeFile(root, id);
    if (!existsSync(file)) throw new OrchestratorError(`${this.folder.toUpperCase()}_NOT_FOUND`, `There is no ${id} in this project.`);
    return readFileSync(file);
  }
  protected parsed(bytes: Buffer): Recipe {
    return this.recipe.parse(JSON.parse(bytes.toString("utf8")));
  }
  /** For lists: one file that cannot be read must not take the others out of sight. */
  protected readable(root: SafePathBroker, id: string): Recipe | undefined {
    try {
      return this.parsed(this.recipeBytes(root, id));
    } catch {
      return undefined;
    }
  }
  protected write(file: string, recipe: Recipe): string {
    const bytes = Buffer.from(`${JSON.stringify(recipe, null, 1)}\n`);
    writeFileAtomicSync(file, bytes);
    return revisionOf(bytes);
  }
}

function readState(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null; // not there yet, or the editor replaces it at this moment
  }
}

export function revisionOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}
