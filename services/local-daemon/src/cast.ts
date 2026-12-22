import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CastDeskSchema,
  CastIdSchema,
  CastRecipeSchema,
  type CastDesk,
  type CastRecipe,
  type CastView,
} from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { discoverUnrealInstallations } from "@zoawu/engine-adapters";

const WORKERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "workers");

export interface VoiceProgram {
  name: string;
  cli: string;
  model: string;
  license: string;
}

/** The two programs of this computer that a cast needs. Tests put their own in place. */
export interface CastTools {
  /** Opens the editor with the worker. It runs until the desk file is gone. */
  openEditor(input: { projectFile: string; log: string; env: Record<string, string> }): ChildProcess;
  record(input: { recipe: string; voice: VoiceProgram }): Promise<void>;
}

export function localCastTools(): CastTools {
  const engine = () => {
    const found = discoverUnrealInstallations()[0];
    if (!found) throw new OrchestratorError("UNREAL_MISSING", "Unreal Engine is not installed on this computer.");
    return found;
  };
  return {
    openEditor: ({ projectFile, log, env }) =>
      spawn(
        engine().editorExe,
        [
          projectFile,
          `-ExecutePythonScript=${path.join(WORKERS, "unreal", "cast.py")}`,
          "-nosplash",
          "-nosound",
          "-unattended",
          "-RenderOffscreen",
          `-abslog=${log}`,
        ],
        { env: { ...process.env, ...env }, stdio: "ignore" },
      ),
    record: ({ recipe, voice }) => {
      // The Python that comes with Unreal, so nobody has to install one. Its folder has the version in its name.
      const shelf = path.join(engine().rootDir, "Engine", "Binaries", "ThirdParty", "Python3");
      const python = ["", ...readdirSync(shelf)].map((v) => path.join(shelf, v, "Win64", "python.exe")).findLast((p) => existsSync(p));
      if (!python) throw new OrchestratorError("PYTHON_MISSING", "The Python of Unreal Engine was not found.");
      return new Promise((resolve, reject) => {
        execFile(
          python,
          [path.join(WORKERS, "voice", "say.py"), recipe],
          {
            env: { ...process.env, ZOAWU_VOICE_CLI: voice.cli, ZOAWU_VOICE_MODEL: voice.model, PYTHONIOENCODING: "utf-8" },
            timeout: 600_000,
            windowsHide: true,
          },
          (error, _out, stderr) =>
            error ? reject(new Error(stderr.trim().split("\n").at(-1) || error.message)) : resolve(),
        );
      });
    },
  };
}

interface Table {
  editor: ChildProcess | undefined;
  /** Asked to go: it still puts the person away. "again" opens a new one when it is gone. */
  leaving: false | true | "again";
  recording: boolean;
  problem: string | undefined;
}

const SERVED: Record<string, string> = { ".png": "image/png", ".mp4": "video/mp4", ".wav": "audio/wav" };
const EMPTY_DESK: CastDesk = { view: null, make: {} };

/**
 * The people of an Unreal project: recipes in `cast/<id>.json`, pictures in `Saved/Cast/<id>/`.
 * The Studio changes the recipe and the desk file; the editor answers in `state.json`.
 */
export class Cast {
  private readonly tables = new Map<string, Table>();

  constructor(
    private readonly engine: ZoawuEngine,
    private readonly homeDir: string,
    private readonly tools: CastTools = localCastTools(),
  ) {}

  /** The voice program, if somebody has put one on this computer: `<home>/tools/voice/voice.json`. */
  voice(): VoiceProgram | null {
    const folder = path.join(this.homeDir, "tools", "voice");
    const file = path.join(folder, "voice.json");
    if (!existsSync(file)) return null;
    const { name, cli, model, license } = JSON.parse(readFileSync(file, "utf8")) as Partial<VoiceProgram>;
    if (!name || !cli || !model) return null;
    const voice = { name, cli: path.resolve(folder, cli), model: path.resolve(folder, model), license: license ?? "unknown" };
    return existsSync(voice.cli) && existsSync(voice.model) ? voice : null;
  }

  list(projectId: string) {
    const root = this.engine.getProjectPathBroker(projectId);
    const folder = root.resolveRelative("cast");
    const people = (existsSync(folder) ? readdirSync(folder) : [])
      .filter((f) => f.endsWith(".json") && CastIdSchema.safeParse(f.slice(0, -5)).success)
      .map((f) => f.slice(0, -5))
      .sort();
    const voice = this.voice();
    return {
      stage: Boolean(this.projectFile(root)),
      people: people.map((id) => ({ id, open: this.isOpen(projectId, id) })),
      voice: voice && { name: voice.name, license: voice.license },
    };
  }

  /** A new person: somebody of the cast under a new name, or the starter that comes with Zoawu. */
  create(projectId: string, id: string, from?: string): { id: string } {
    const root = this.engine.getProjectPathBroker(projectId);
    const file = this.recipeFile(root, id);
    if (existsSync(file)) throw new OrchestratorError("CAST_EXISTS", `There is already somebody called ${id}.`);
    const source = from ? this.recipeFile(root, from) : path.join(WORKERS, "unreal", "starter.json");
    const recipe = CastRecipeSchema.parse(JSON.parse(readFileSync(source, "utf8")));
    recipe.name = `Cast_${id.replaceAll("-", "_")}`;
    this.write(file, recipe);
    return { id };
  }

  read(projectId: string, id: string) {
    const root = this.engine.getProjectPathBroker(projectId);
    const bytes = this.recipeBytes(root, id);
    const catalog = path.join(this.outDir(root, id), "catalog.json");
    return {
      recipe: CastRecipeSchema.parse(JSON.parse(bytes.toString("utf8"))),
      revision: revisionOf(bytes),
      catalog: existsSync(catalog) ? (JSON.parse(readFileSync(catalog, "utf8")) as unknown) : null,
      desk: this.desk(root, id),
    };
  }

  /** Saves a changed recipe. `revision` is the one the change was made on, so nobody's work is written over. */
  save(projectId: string, id: string, revision: string, recipe: unknown): { revision: string } {
    const root = this.engine.getProjectPathBroker(projectId);
    if (revisionOf(this.recipeBytes(root, id)) !== revision) {
      throw new OrchestratorError("CAST_CHANGED", "This person was changed somewhere else in the meantime. Load it again.");
    }
    return { revision: this.write(this.recipeFile(root, id), CastRecipeSchema.parse(recipe)) };
  }

  open(projectId: string, id: string): void {
    const root = this.engine.getProjectPathBroker(projectId);
    const projectFile = this.projectFile(root);
    if (!projectFile) throw new OrchestratorError("NO_STAGE", "A cast needs an Unreal project (.uproject) in the project folder.");
    this.recipeBytes(root, id);
    if (this.isOpen(projectId, id)) {
      const table = this.table(projectId, id);
      if (table.leaving) table.leaving = "again";
      return;
    }
    // Two editors do not fit in one graphics card, and they would write the same assets.
    const busy = this.list(projectId).people.find((p) => p.open);
    if (busy) throw new OrchestratorError("CAST_BUSY", `${busy.id} is open. Close ${busy.id} first.`);
    const out = this.outDir(root, id);
    mkdirSync(out, { recursive: true });
    rmSync(path.join(out, "state.json"), { force: true });
    const desk = this.deskFile(root, id);
    writeFileAtomicSync(desk, JSON.stringify(EMPTY_DESK));
    const table = this.table(projectId, id);
    table.problem = undefined;
    const editor = this.tools.openEditor({
      projectFile,
      log: root.resolveRelative(`Saved/Logs/cast-${id}.log`),
      env: { ZOAWU_RECIPE: this.recipeFile(root, id), ZOAWU_OUT: out, ZOAWU_DESK: desk },
    });
    table.editor = editor;
    const gone = (problem: string | undefined) => {
      if (table.editor !== editor) return;
      const { leaving } = table;
      table.editor = undefined;
      table.leaving = false;
      if (leaving === "again") {
        try {
          this.open(projectId, id);
        } catch (error) {
          table.problem = error instanceof Error ? error.message : String(error); // nobody waits for an answer here
        }
        return;
      }
      if (!leaving) table.problem = problem ?? "The editor closed by itself. Its log is in Saved/Logs.";
      rmSync(desk, { force: true });
    };
    editor.once("error", (error) => gone(error.message));
    editor.once("exit", () => gone(undefined));
  }

  /** The worker leaves when its desk is gone. One that hangs is ended after a while. */
  close(projectId: string, id: string): void {
    const root = this.engine.getProjectPathBroker(projectId);
    rmSync(this.deskFile(root, id), { force: true });
    const table = this.table(projectId, id);
    const { editor } = table;
    if (!editor) return;
    table.leaving = true;
    setTimeout(() => editor.exitCode === null && editor.kill(), 30_000).unref();
  }

  closeAll(): void {
    for (const key of this.tables.keys()) {
      const [projectId, id] = key.split("\n") as [string, string];
      if (this.tables.get(key)?.editor) this.close(projectId, id);
    }
  }

  /** What the person at the panel looks at, orders, or takes back. */
  ask(projectId: string, id: string, ask: { view?: CastView | undefined; make?: string | undefined; stop?: string | undefined }): CastDesk {
    const root = this.engine.getProjectPathBroker(projectId);
    if (!this.isOpen(projectId, id) || this.table(projectId, id).leaving) throw new OrchestratorError("CAST_CLOSED", `${id} is not open.`);
    const desk = this.desk(root, id) ?? EMPTY_DESK;
    const make = { ...desk.make };
    if (ask.make) make[ask.make] = (desk.make[ask.make] ?? Date.now()) + 1; // never a number that was used before
    if (ask.stop) delete make[ask.stop];
    const next = CastDeskSchema.parse({ view: ask.view ?? desk.view, make });
    writeFileAtomicSync(this.deskFile(root, id), JSON.stringify(next));
    return next;
  }

  /** Records the lines that changed. The Studio sees the end of it in `status`. */
  record(projectId: string, id: string): Promise<void> {
    const root = this.engine.getProjectPathBroker(projectId);
    const voice = this.voice();
    if (!voice) throw new OrchestratorError("VOICE_MISSING", "There is no voice program on this computer yet.");
    this.recipeBytes(root, id);
    const table = this.table(projectId, id);
    if (table.recording) throw new OrchestratorError("VOICE_BUSY", "A recording is still running.");
    table.recording = true;
    table.problem = undefined;
    return Promise.resolve()
      .then(() => this.tools.record({ recipe: this.recipeFile(root, id), voice }))
      .catch((error: unknown) => {
        table.problem = `The line was not recorded: ${error instanceof Error ? error.message : String(error)}`;
      })
      .finally(() => {
        table.recording = false;
        if (this.isOpen(projectId, id)) this.ask(projectId, id, {}); // the editor looks again, and finds the new recording
      });
  }

  status(projectId: string, id: string) {
    const root = this.engine.getProjectPathBroker(projectId);
    const { recording, problem, leaving } = this.table(projectId, id);
    const file = path.join(this.outDir(root, id), "state.json");
    const open = this.isOpen(projectId, id);
    const state = open && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : null;
    return {
      ...state,
      status: !open ? "closed" : leaving === "again" ? "opening" : leaving ? "closing" : (state?.status ?? "opening"),
      revision: revisionOf(this.recipeBytes(root, id)),
      recording,
      problem: problem ?? null,
      takes: this.takes(root, id),
    };
  }

  /** A picture, film or recording of this person, or a picture of the library. */
  file(projectId: string, id: string, name: string): { bytes: Buffer; type: string } {
    const root = this.engine.getProjectPathBroker(projectId);
    const type = SERVED[path.extname(name).toLowerCase()];
    if (!type) throw new OrchestratorError("CAST_FILE_NOT_FOUND", "Only pictures, films and recordings are served.");
    const folder = name.startsWith("voice/") ? "cast" : name.startsWith("library/") ? "Saved/Cast" : `Saved/Cast/${CastIdSchema.parse(id)}`;
    const file = root.resolveRelative(`${folder}/${name}`);
    if (!existsSync(file)) throw new OrchestratorError("CAST_FILE_NOT_FOUND", `There is no ${name}.`);
    return { bytes: readFileSync(file), type };
  }

  /** What exists on disk of each shot and line, with a time that changes when it is made again. */
  private takes(root: SafePathBroker, id: string): Record<string, number> {
    const recipe = JSON.parse(this.recipeBytes(root, id).toString("utf8")) as CastRecipe;
    const files = [
      ...recipe.shots.map((s) => [`${s.name}.${s.film ? "mp4" : "png"}`, path.join(this.outDir(root, id), `${s.name}.${s.film ? "mp4" : "png"}`)]),
      ...Object.values(recipe.motions ?? {}).flatMap((m) => (m.speech ? [[m.speech.file, root.resolveRelative(`cast/${m.speech.file}`)]] : [])),
    ] as Array<[string, string]>;
    return Object.fromEntries(files.filter(([, file]) => existsSync(file)).map(([name, file]) => [name, statSync(file).mtimeMs]));
  }

  private table(projectId: string, id: string): Table {
    const key = `${projectId}\n${id}`;
    let table = this.tables.get(key);
    if (!table) this.tables.set(key, (table = { editor: undefined, leaving: false, recording: false, problem: undefined }));
    return table;
  }

  private isOpen(projectId: string, id: string): boolean {
    return Boolean(this.table(projectId, id).editor);
  }

  private projectFile(root: SafePathBroker): string | undefined {
    const name = readdirSync(root.canonicalRoot).find((f) => f.endsWith(".uproject"));
    return name && path.join(root.canonicalRoot, name);
  }
  private recipeFile(root: SafePathBroker, id: string): string {
    return root.resolveRelative(`cast/${CastIdSchema.parse(id)}.json`);
  }
  private outDir(root: SafePathBroker, id: string): string {
    return root.resolveRelative(`Saved/Cast/${CastIdSchema.parse(id)}`);
  }
  private deskFile(root: SafePathBroker, id: string): string {
    return path.join(this.outDir(root, id), "desk.json");
  }
  private desk(root: SafePathBroker, id: string): CastDesk | null {
    const file = this.deskFile(root, id);
    return existsSync(file) ? CastDeskSchema.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
  }
  private recipeBytes(root: SafePathBroker, id: string): Buffer {
    const file = this.recipeFile(root, id);
    if (!existsSync(file)) throw new OrchestratorError("CAST_NOT_FOUND", `There is nobody called ${id} in this project.`);
    return readFileSync(file);
  }
  private write(file: string, recipe: CastRecipe): string {
    const bytes = Buffer.from(`${JSON.stringify(recipe, null, 1)}\n`);
    writeFileAtomicSync(file, bytes);
    return revisionOf(bytes);
  }
}

function revisionOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}
