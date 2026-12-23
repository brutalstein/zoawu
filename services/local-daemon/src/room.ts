import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CastIdSchema } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { discoverUnrealInstallations } from "@zoawu/engine-adapters";
import type { z } from "zod";
import type { Removed, Thing, Trash } from "./trash.js";

export const WORKERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "workers");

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
  /** What lies on the desk at first. */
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
    { env: { ...process.env, ZOAWU_ROOM: roomFile }, stdio: "ignore" },
  );

const LEAVE_MS = 30_000;

/**
 * The one editor of this computer: two do not fit in one graphics card. Whoever opens a room gets it,
 * and the room before is put away first. Within a project the editor just walks over.
 */
export class Stage {
  private editor: { process: ChildProcess; projectFile: string; for: Room } | undefined;
  private wanted: Room | undefined;
  private last: Room | undefined;
  private readonly problems = new Map<string, string>();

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
    const before = this.wanted;
    this.wanted = room;
    if (before) rmSync(before.desk, { force: true });
    mkdirSync(room.out, { recursive: true });
    rmSync(path.join(room.out, "state.json"), { force: true });
    if (!this.editor) this.start(room);
    else if (this.editor.projectFile === room.projectFile) this.lay(room);
    else this.hurry(this.editor.process); // it closes, and `gone` opens the other project
  }

  close(room: Room): void {
    rmSync(room.desk, { force: true });
    if (this.wanted?.out !== room.out) return;
    this.wanted = undefined;
    if (this.editor) this.hurry(this.editor.process);
  }

  closeAll(): void {
    if (this.wanted) this.close(this.wanted);
  }

  state(room: Room): "closed" | "opening" | "open" | "closing" {
    if (this.wanted?.out === room.out) return existsSync(path.join(room.out, "state.json")) ? "open" : "opening";
    return this.editor && this.last?.out === room.out ? "closing" : "closed";
  }

  /** The editor has put this room away. */
  async left(room: Room): Promise<void> {
    while (this.state(room) !== "closed") await sleep(200, undefined, { ref: false });
  }

  problem(room: Room): string | null {
    return this.problems.get(room.out) ?? null;
  }

  private lay(room: Room) {
    this.last = room;
    writeFileAtomicSync(room.desk, JSON.stringify(room.empty));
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
    const process = this.openEditor({ projectFile: room.projectFile, log, roomFile: this.roomFile(room), live: this.live() });
    const editor = { process, projectFile: room.projectFile, for: room };
    this.editor = editor;
    this.watched();
    const gone = (problem?: string) => {
      if (this.editor !== editor) return;
      this.editor = undefined;
      const { wanted } = this;
      if (!wanted) return;
      // It was already on its way out when somebody opened the next room.
      const onItsWay = wanted !== editor.for && !existsSync(path.join(wanted.out, "state.json"));
      if (!onItsWay) return this.fell(wanted, problem ?? "The editor closed by itself. Its log is in Saved/Logs.");
      try {
        this.start(wanted);
      } catch (error) {
        this.fell(wanted, error instanceof Error ? error.message : String(error)); // nobody waits for an answer here
      }
    };
    process.once("error", (error) => gone(error.message));
    process.once("exit", () => gone());
  }

  private fell(room: Room, problem: string) {
    this.problems.set(room.out, problem);
    this.wanted = undefined;
    rmSync(room.desk, { force: true });
  }

  /** The worker puts its things away before it leaves. One that hangs is ended after a while. */
  private hurry(process: ChildProcess) {
    setTimeout(() => {
      const needed = this.editor?.process === process && this.wanted?.projectFile === this.editor.projectFile;
      if (process.exitCode === null && !needed) process.kill();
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

  /** Takes it out of the game, with all that was made of it. The editor leaves it first when it is there. */
  remove(projectId: string, id: string, trash: Trash): Removed {
    const root = this.root(projectId);
    const recipe = this.parsed(this.recipeBytes(root, id));
    const files = [`${this.folder}/${id}.json`, `Saved/${this.saved}/${id}`, ...this.belongings(root, id, recipe)];
    this.close(projectId, id);
    return trash.put(root, this.thing(id, recipe), files, this.projectFile(root) ? this.stage.left(this.room(root, id)) : undefined);
  }
  protected abstract thing(id: string, recipe: Recipe): Thing;
  /** What else in the project is only there for this one. */
  protected abstract belongings(root: SafePathBroker, id: string, recipe: Recipe): string[];

  /** What the person at the panel looks at, orders, or takes back. */
  protected lay(projectId: string, id: string, change: (desk: Desk) => unknown): Desk {
    const root = this.root(projectId);
    if (!this.isOpen(root, id)) throw new OrchestratorError(`${this.folder.toUpperCase()}_CLOSED`, `${id} is not open.`);
    const file = path.join(this.outDir(root, id), "desk.json");
    const next = this.deskSchema.parse(change(this.desk(root, id) ?? this.empty));
    writeFileAtomicSync(file, JSON.stringify(next));
    return next;
  }

  status(projectId: string, id: string) {
    const root = this.root(projectId);
    const room = this.projectFile(root) && this.room(root, id);
    const stage = room ? this.stage.state(room) : "closed";
    const file = path.join(this.outDir(root, id), "state.json");
    const state = stage === "open" || stage === "opening" ? readState(file) : null;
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
    return { worker: this.folder, projectFile, recipe: this.recipeFile(root, id), out, desk: path.join(out, "desk.json"), empty: this.empty };
  }
  protected projectFile(root: SafePathBroker): string | undefined {
    const name = readdirSync(root.canonicalRoot).find((f) => f.endsWith(".uproject"));
    return name && path.join(root.canonicalRoot, name);
  }
  protected recipeFile(root: SafePathBroker, id: string): string {
    return root.resolveRelative(`${this.folder}/${CastIdSchema.parse(id)}.json`);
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
