import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CastDeskSchema, CastRecipeSchema, FabIdSchema, type CastDesk, type CastRecipe, type CastView } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { revisionOf, Rooms, unreal, WORKERS, type Stage } from "./room.js";
import { voiceProgram, type Tools, type VoiceProgram } from "./tools.js";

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

const voicesOf = (recipe: CastRecipe) => Object.values(recipe.motions ?? {}).flatMap((m) => (m.speech ? [m.speech.file] : []));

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
    private readonly tools?: Tools,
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
      people: this.ids(root).map((id) => ({ id, open: this.isOpen(root, id), picture: this.newest(root, id), face: this.leading(root, id) })),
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

  protected thing(id: string) {
    return { what: "person" as const, of: id, name: id };
  }
  protected belongings(root: SafePathBroker, id: string, recipe: CastRecipe) {
    const others = this.ids(root).filter((other) => other !== id).map((other) => this.parsed(this.recipeBytes(root, other)));
    const heard = new Set(others.flatMap(voicesOf));
    return [
      ...(others.some((other) => other.name === recipe.name) ? [] : [`Content/Zoawu/Cast/${recipe.name}.uasset`]),
      ...voicesOf(recipe).filter((file) => !heard.has(file)).flatMap((file) => [`cast/${file}`, `cast/${file}.json`]),
    ];
  }

  read(projectId: string, id: string) {
    const root = this.root(projectId);
    const bytes = this.recipeBytes(root, id);
    const catalog = [this.outDir(root, id), this.shelf].map((dir) => path.join(dir, "catalog.json")).find((file) => existsSync(file));
    return {
      recipe: this.parsed(bytes),
      revision: revisionOf(bytes),
      catalog: catalog ? (JSON.parse(readFileSync(catalog, "utf8")) as unknown) : null,
      desk: this.desk(root, id),
    };
  }

  ask(projectId: string, id: string, ask: { view?: CastView | undefined; make?: string | undefined; stop?: string | undefined }): CastDesk {
    return this.lay(projectId, id, (desk) => {
      const make = { ...desk.make };
      if (ask.make) make[ask.make] = (desk.make[ask.make] ?? Date.now()) + 1; // never a number that was used before
      if (ask.stop) delete make[ask.stop];
      return { ...desk, view: ask.view ?? desk.view, make };
    });
  }

  /** The clothes that this computer has, and what was last found on Fab. */
  clothes(projectId: string, id: string) {
    const read = <T>(file: string, none: T) => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : none);
    return {
      on: this.barred(projectId) === null,
      cards: Object.values(read<Record<string, unknown>>(path.join(this.shelf, "clothes.json"), {})),
      found: read<unknown>(path.join(this.outDir(this.root(projectId), id), "fab.json"), null),
    };
  }

  /** Looks for clothes on Fab, fetches a piece that is free, or opens Epic's sign-in. The open editor does it. */
  shop(projectId: string, id: string, ask: { look?: { words: string; more: boolean } | undefined; fetch?: string | undefined; sign?: boolean | undefined }): CastDesk {
    const barred = this.barred(projectId);
    if (barred) throw barred;
    return this.lay(projectId, id, (desk) => {
      const n = Date.now();
      return {
        ...desk,
        fab: {
          ...desk.fab,
          ...(ask.look && { look: { n, ...ask.look } }),
          ...(ask.fetch && { fetch: { ...desk.fab?.fetch, [FabIdSchema.parse(ask.fetch)]: n } }),
          ...(ask.sign && { sign: n }),
        },
      };
    });
  }

  private barred(projectId: string): OrchestratorError | null {
    if (!this.tools?.allowed().has("fab")) return new OrchestratorError("TOOL_OFF", "Fab is off. Turn it on, and ready clothes come from there.");
    if (this.engine.offlineMode || this.engine.getProject(projectId).privacy === "local-only") {
      return new OrchestratorError("PROJECT_LOCAL", "This game is set to stay on this computer, so nothing is fetched for it. Change that in Tools.");
    }
    return null;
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

  /** Recordings lie next to the recipes. */
  protected override place(id: string, name: string): string {
    return name.startsWith("voice/") ? `cast/${name}` : super.place(id, name);
  }
  protected override room(root: SafePathBroker, id: string) {
    return { ...super.room(root, id), shelf: this.shelf };
  }
  /** The pictures of what can be chosen are the same in every game, and taken once. */
  private get shelf() {
    return path.join(this.homeDir, "library", "cast");
  }
  override file(projectId: string, id: string, name: string) {
    const chosen = /^library\/([A-Za-z0-9_-]+\.png)$/.exec(name)?.[1];
    const file = chosen && path.join(this.shelf, chosen);
    return file && existsSync(file) ? { bytes: readFileSync(file), type: "image/png" } : super.file(projectId, id, name);
  }

  private leading(root: SafePathBroker, id: string): string | null {
    const mix = Object.entries(this.parsed(this.recipeBytes(root, id)).face?.mix ?? {});
    return mix.sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
  }

  /** The last picture of somebody, to know them by while they are not on the stage. */
  private newest(root: SafePathBroker, id: string): { file: string; made: number } | null {
    const dir = this.outDir(root, id);
    const made = (existsSync(dir) ? readdirSync(dir) : [])
      .filter((file) => file.endsWith(".png") && !["view-next.png", "portrait.png"].includes(file))
      .map((file) => ({ file, made: statSync(path.join(dir, file)).mtimeMs }));
    return made.sort((a, b) => b.made - a.made)[0] ?? null;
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
