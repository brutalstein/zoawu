import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CastDeskSchema, CastRecipeSchema, FabIdSchema, type CastDesk, type CastMotion, type CastRecipe, type CastView } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import type { Garment } from "./person.js";
import type { Recordings } from "../film/recordings.js";
import { revisionOf, Rooms, WORKERS, type Stage } from "../runtime/room.js";
import { voiceProgram, type Tools, type VoiceProgram } from "../runtime/tools.js";

const voicesOf = (recipe: CastRecipe) => Object.values(recipe.motions ?? {}).flatMap((m) => (m.speech ? [m.speech.file] : []));

/** The people of an Unreal project. */
export class Cast extends Rooms<CastRecipe, CastDesk> {
  protected readonly folder = "cast";
  protected readonly saved = "Cast";
  protected readonly recipe = CastRecipeSchema;
  protected readonly deskSchema = CastDeskSchema;
  protected readonly empty: CastDesk = { view: null, make: {} };

  constructor(
    engine: ZoawuEngine,
    stage: Stage,
    private readonly homeDir: string,
    private readonly recordings: Recordings,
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
    const file = this.newRecipeFile(root, id);
    if (existsSync(file)) throw new OrchestratorError("CAST_EXISTS", `There is already somebody called ${id}.`);
    const recipe = this.parsed(readFileSync(from ? this.recipeFile(root, from) : path.join(WORKERS, "unreal", "starter.json")));
    recipe.name = `Cast_${id.replaceAll("-", "_")}`;
    this.write(file, this.recipe.parse(recipe));
    return { id };
  }

  /** Check the whole set before writing. A retry can finish a partly copied set. */
  addRecipes(projectId: string, people: readonly { id: string; recipe: CastRecipe }[]): string[] {
    const root = this.root(projectId);
    const owners = new Map(this.ids(root).map((id) => [this.readable(root, id)?.name.toLowerCase(), id]));
    const pending = people.flatMap(({ id, recipe }) => {
      const file = this.recipeFile(root, id);
      const owner = owners.get(recipe.name.toLowerCase());
      if ((owner && owner !== id) || (existsSync(file) && JSON.stringify(this.parsed(readFileSync(file))) !== JSON.stringify(recipe))) {
        throw new OrchestratorError("CAST_EXISTS", `There is already somebody called ${owner ?? id}.`);
      }
      return existsSync(file) ? [] : [{ file, recipe }];
    });
    for (const { file, recipe } of pending) this.write(file, recipe);
    return people.map(({ id }) => id);
  }

  protected thing(id: string) {
    return { what: "person" as const, of: id, name: id };
  }
  protected belongings(root: SafePathBroker, id: string, recipe: CastRecipe | undefined) {
    const others = this.ids(root).filter((other) => other !== id).map((other) => this.readable(root, other));
    // What a person needs whose file cannot be read is not known, so that nothing shared is taken along.
    if (!recipe || !others.every((other) => other !== undefined)) return [];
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
      if (ask.make || ask.view) {
        const { recipe } = this.read(projectId, id);
        if (ask.make && !recipe.shots.some((shot) => shot.name === ask.make)) throw new OrchestratorError("CAST_SHOT_NOT_FOUND", `There is no shot named ${ask.make}.`);
        if (ask.view && (!Object.hasOwn(recipe.looks, ask.view.look) || (ask.view.motion && !Object.hasOwn(recipe.motions ?? {}, ask.view.motion)))) {
          throw new OrchestratorError("CAST_VIEW_UNKNOWN", "The view refers to a light or a motion that no longer exists.");
        }
      }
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

  /** Every piece that lies on this computer, for whoever dresses somebody. */
  wardrobe(): Garment[] {
    const file = path.join(this.shelf, "clothes.json");
    const cards = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, { name: string; pieces?: Garment[] }>) : {};
    return Object.entries(cards).flatMap(([from, { name, pieces = [] }]) =>
      pieces.map((piece) => ({ ...piece, from, name: pieces.length === 1 ? name.replace(/^MetaHuman /, "") : piece.name })),
    );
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
    const recipe = this.parsed(this.recipeBytes(root, id));
    this.recordings.checkDestinations(root, voicesOf(recipe).map((file) => `cast/${file}`));
    const key = this.recipeFile(root, id);
    return this.recordings.begin(key, this.voice(), () => key, () => {
      if (this.isOpen(root, id) && this.desk(root, id)) this.ask(projectId, id, {}); // the editor looks again, and finds the new recording
    });
  }

  isRecording = (projectId: string, id: string): boolean => this.recordings.of(this.recipeFile(this.root(projectId), id)).running;
  stopRecording = (projectId: string, id: string): void => this.recordings.stop(this.recipeFile(this.root(projectId), id));

  override status(projectId: string, id: string) {
    const root = this.root(projectId);
    const recording = this.recordings.of(this.recipeFile(root, id));
    const status = super.status(projectId, id);
    return { ...status, recording: recording.running, recording_waits: recording.waits, problem: status.problem ?? recording.problem, takes: this.takes(root, id) };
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
    if (!chosen) return super.file(projectId, id, name);
    // A picture that the editor has not taken yet is no mistake of the page: it gets an empty answer.
    const file = [path.join(this.shelf, chosen), path.join(this.outDir(this.root(projectId), id), name)].find((f) => existsSync(f));
    return { bytes: file ? readFileSync(file) : Buffer.alloc(0), type: "image/png" };
  }

  private leading(root: SafePathBroker, id: string): string | null {
    const mix = Object.entries(this.readable(root, id)?.face?.mix ?? {});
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

  private recorded(root: SafePathBroker, speech: NonNullable<CastMotion["speech"]>): string | undefined {
    const file = root.resolveRelative(`cast/${speech.file}`);
    if (!existsSync(file)) return undefined;
    const slip = root.resolveRelative(`cast/${speech.file}.json`);
    try {
      const { says, voice } = (JSON.parse(readFileSync(slip, "utf8")) ?? {}) as Record<string, unknown>;
      if (isDeepStrictEqual({ says, voice }, { says: speech.says, voice: speech.voice })) return file;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return undefined;
  }

  /** What exists on disk of each shot and line, with a time that changes when it is made again. */
  private takes(root: SafePathBroker, id: string): Record<string, number> {
    const recipe = JSON.parse(this.recipeBytes(root, id).toString("utf8")) as CastRecipe;
    const files = [
      ...recipe.shots.map((s) => [`${s.name}.${s.film ? "mp4" : "png"}`, path.join(this.outDir(root, id), `${s.name}.${s.film ? "mp4" : "png"}`)]),
      ...Object.values(recipe.motions ?? {}).flatMap((m) => {
        const file = m.speech ? this.recorded(root, m.speech) : undefined;
        return file ? [[m.speech!.file, file]] : [];
      }),
    ] as Array<[string, string]>;
    return Object.fromEntries(files.filter(([, file]) => existsSync(file)).map(([name, file]) => [name, statSync(file).mtimeMs]));
  }
}
