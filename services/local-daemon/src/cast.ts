import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CastDeskSchema, CastRecipeSchema, type CastDesk, type CastRecipe, type CastView } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { revisionOf, Rooms, unreal, WORKERS, type Stage } from "./room.js";
import { voiceProgram, type VoiceProgram } from "./tools.js";

/** Records the lines of a recipe. Tests put their own in place. */
export type Recorder = (input: { recipe: string; voice: VoiceProgram }) => Promise<void>;

export const recordLines: Recorder = ({ recipe, voice }) => {
  // The Python that comes with Unreal, so nobody has to install one. Its folder has the version in its name.
  const shelf = path.join(unreal().rootDir, "Engine", "Binaries", "ThirdParty", "Python3");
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
      (error, _out, stderr) => (error ? reject(new Error(stderr.trim().split("\n").at(-1) || error.message)) : resolve()),
    );
  });
};

/** The people of an Unreal project. */
export class Cast extends Rooms<CastRecipe, CastDesk> {
  protected readonly folder = "cast";
  protected readonly saved = "Cast";
  protected readonly recipe = CastRecipeSchema;
  protected readonly deskSchema = CastDeskSchema;
  protected readonly empty: CastDesk = { view: null, make: {} };
  private readonly recordings = new Map<string, { running: boolean; problem?: string }>();

  constructor(
    engine: ZoawuEngine,
    stage: Stage,
    private readonly homeDir: string,
    private readonly recorder: Recorder = recordLines,
  ) {
    super(engine, stage);
  }

  voice(): VoiceProgram | null {
    return voiceProgram(this.homeDir);
  }

  list(projectId: string) {
    const root = this.root(projectId);
    const voice = this.voice();
    return {
      stage: Boolean(this.projectFile(root)),
      people: this.ids(root).map((id) => ({ id, open: this.isOpen(root, id) })),
      voice: voice && { name: voice.name, license: voice.license },
    };
  }

  /** A new person: somebody of the cast under a new name, or the starter that comes with Zoawu. */
  create(projectId: string, id: string, from?: string): { id: string } {
    const root = this.root(projectId);
    const file = this.recipeFile(root, id);
    if (existsSync(file)) throw new OrchestratorError("CAST_EXISTS", `There is already somebody called ${id}.`);
    const recipe = this.parsed(readFileSync(from ? this.recipeFile(root, from) : path.join(WORKERS, "unreal", "starter.json")));
    recipe.name = `Cast_${id.replaceAll("-", "_")}`;
    this.write(file, recipe);
    return { id };
  }

  read(projectId: string, id: string) {
    const root = this.root(projectId);
    const bytes = this.recipeBytes(root, id);
    const catalog = path.join(this.outDir(root, id), "catalog.json");
    return {
      recipe: this.parsed(bytes),
      revision: revisionOf(bytes),
      catalog: existsSync(catalog) ? (JSON.parse(readFileSync(catalog, "utf8")) as unknown) : null,
      desk: this.desk(root, id),
    };
  }

  ask(projectId: string, id: string, ask: { view?: CastView | undefined; make?: string | undefined; stop?: string | undefined }): CastDesk {
    return this.lay(projectId, id, (desk) => {
      const make = { ...desk.make };
      if (ask.make) make[ask.make] = (desk.make[ask.make] ?? Date.now()) + 1; // never a number that was used before
      if (ask.stop) delete make[ask.stop];
      return { view: ask.view ?? desk.view, make };
    });
  }

  /** Records the lines that changed. The Studio sees the end of it in `status`. */
  record(projectId: string, id: string): Promise<void> {
    const root = this.root(projectId);
    const voice = this.voice();
    if (!voice) throw new OrchestratorError("VOICE_MISSING", "There is no voice program on this computer yet.");
    this.recipeBytes(root, id);
    const key = this.recipeFile(root, id);
    if (this.recordings.get(key)?.running) throw new OrchestratorError("VOICE_BUSY", "A recording is still running.");
    const recording: { running: boolean; problem?: string } = { running: true };
    this.recordings.set(key, recording);
    return Promise.resolve()
      .then(() => this.recorder({ recipe: key, voice }))
      .catch((error: unknown) => {
        recording.problem = `The line was not recorded: ${error instanceof Error ? error.message : String(error)}`;
      })
      .finally(() => {
        recording.running = false;
        if (this.isOpen(root, id)) this.ask(projectId, id, {}); // the editor looks again, and finds the new recording
      });
  }

  override status(projectId: string, id: string) {
    const root = this.root(projectId);
    const recording = this.recordings.get(this.recipeFile(root, id));
    const status = super.status(projectId, id);
    return { ...status, recording: recording?.running ?? false, problem: status.problem ?? recording?.problem ?? null, takes: this.takes(root, id) };
  }

  /** Recordings lie next to the recipes, and the pictures of what can be chosen are there for everybody. */
  protected override place(id: string, name: string): string {
    return name.startsWith("voice/") ? `cast/${name}` : name.startsWith("library/") ? `Saved/Cast/${name}` : super.place(id, name);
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
}
