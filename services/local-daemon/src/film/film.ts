import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CastRecipeSchema, FilmDeskSchema, FilmRecipeSchema, type CastRecipe, type CutSheet, type FilmBeat, type FilmDesk, type FilmRecipe } from "@zoawu/contracts";
import { cutSheet, filmProblems, OrchestratorError, planShots, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import type { Cast } from "../cast/cast.js";
import { wavSeconds, type Recordings } from "./recordings.js";
import { revisionOf, Rooms, type Stage } from "../runtime/room.js";
import { readStory } from "./story.js";
import type { World } from "../world/world.js";

type Voice = NonNullable<CastRecipe["voice"]>;

/** What the page asks of the open scene. */
export interface FilmAsk {
  /** The second that is to be seen. */
  show?: number | undefined;
  /** Plays from this second on; null stops it. */
  play?: number | null | undefined;
  free?: boolean | undefined;
  /** The scene as a film; false takes the order back. */
  make?: boolean | undefined;
}

/** The scenes of an Unreal project. */
export class Films extends Rooms<FilmRecipe, FilmDesk> {
  protected readonly folder = "film";
  protected readonly saved = "Film";
  protected readonly recipe = FilmRecipeSchema;
  protected readonly deskSchema = FilmDeskSchema;
  protected readonly empty: FilmDesk = { sheet: null };

  constructor(
    engine: ZoawuEngine,
    stage: Stage,
    private readonly homeDir: string,
    private readonly recordings: Recordings,
    private readonly cast: Cast,
    private readonly world: World,
  ) {
    super(engine, stage);
  }

  list(projectId: string) {
    const root = this.root(projectId);
    const voice = this.cast.voice();
    return {
      stage: Boolean(this.projectFile(root)),
      scenes: this.ids(root).map((id) => {
        const recipe = this.readable(root, id);
        if (!recipe) return { id, name: id, place: "", people: [], open: this.isOpen(root, id), film: this.filmed(root, id), picture: null };
        const { name, place, story, people, shots } = recipe;
        const takes = this.takes(root, id, recipe);
        const file = shots.map((s) => stillOf(s.id)).find((still) => takes[still]);
        return {
          id,
          name,
          place,
          ...(story && { story }),
          people: people.map((p) => p.who),
          open: this.isOpen(root, id),
          film: this.filmed(root, id),
          picture: file ? { file, made: takes[file]! } : null,
        };
      }),
      voice: voice && { name: voice.name, license: voice.license },
    };
  }

  create(projectId: string, id: string, start: Pick<FilmRecipe, "name" | "place"> & Partial<FilmRecipe>): { id: string } {
    const root = this.root(projectId);
    const file = this.newRecipeFile(root, id);
    if (existsSync(file)) throw new OrchestratorError("FILM_EXISTS", `There is already a scene called ${id}.`);
    const recipe = FilmRecipeSchema.parse({ genres: {}, people: [], beats: [], shots: [], ...start });
    this.known(projectId, recipe);
    this.write(file, recipe);
    return { id };
  }

  read(projectId: string, id: string) {
    const bytes = this.recipeBytes(this.root(projectId), id);
    return { recipe: this.parsed(bytes), revision: revisionOf(bytes) };
  }

  /** Whoever changes what happens gets it filmed anew. What a person set up by hand, or locked, stays as it is. */
  override save(projectId: string, id: string, revision: string, recipe: unknown): { revision: string; recipe: FilmRecipe } {
    const root = this.root(projectId);
    const before = this.parsed(this.recipeBytes(root, id));
    const next = FilmRecipeSchema.parse(withoutLost(recipe, before));
    this.known(projectId, next);
    const told = ({ genres, gentle, people, beats }: FilmRecipe) => JSON.stringify([genres, gentle ?? false, people.map((p) => p.who), beats]);
    if (told(before) !== told(next)) next.shots = this.planned(root, id, next);
    const saved = super.save(projectId, id, revision, next);
    this.laySheet(projectId, id);
    return { ...saved, recipe: next };
  }

  /** The director looks at the scene again. */
  plan(projectId: string, id: string) {
    const root = this.root(projectId);
    const { recipe, revision } = this.read(projectId, id);
    return this.save(projectId, id, revision, { ...recipe, shots: this.planned(root, id, recipe) });
  }

  override open(projectId: string, id: string): void {
    const { recipe } = this.read(projectId, id);
    this.known(projectId, recipe);
    super.open(projectId, id);
  }

  ask(projectId: string, id: string, ask: FilmAsk): FilmDesk {
    return this.lay(projectId, id, (desk) => {
      if (ask.make && !desk.sheet?.shots.some((shot) => shot.length > 0)) {
        throw new OrchestratorError("FILM_EMPTY", "The scene needs a shot before it can be filmed.");
      }
      const number = Math.max(Date.now(), (desk.make ?? 0) + 1, (desk.show?.number ?? 0) + 1, (desk.play?.number ?? 0) + 1);
      const { make, ...rest } = desk;
      return {
        ...rest,
        ...(ask.show !== undefined && { show: { at: ask.show, number }, play: null }),
        ...(ask.play !== undefined && { play: ask.play === null ? null : { from: ask.play, number } }),
        ...(ask.free !== undefined && { free: ask.free }),
        ...(ask.make === undefined ? make !== undefined && { make } : ask.make && { make: number }),
      };
    });
  }

  /** Records the lines that changed, each with the voice of whoever says it. */
  record(projectId: string, id: string): Promise<void> {
    const root = this.root(projectId);
    const { recipe } = this.read(projectId, id);
    return this.recordings.begin(this.recipeFile(root, id), this.cast.voice(), () => this.lines(root, id, recipe), () => {
      if (existsSync(this.recipeFile(root, id))) this.laySheet(projectId, id); // the lines now have their real length
    });
  }

  isRecording = (projectId: string, id: string): boolean => this.recordings.of(this.recipeFile(this.root(projectId), id)).running;
  recording = (projectId: string, id: string) => this.recordings.of(this.recipeFile(this.root(projectId), id));
  stopRecording = (projectId: string, id: string): void => this.recordings.stop(this.recipeFile(this.root(projectId), id));

  override status(projectId: string, id: string) {
    const root = this.root(projectId);
    const recipe = this.parsed(this.recipeBytes(root, id));
    const recording = this.recordings.of(this.recipeFile(root, id));
    const status = super.status(projectId, id);
    const sheet = this.sheet(root, id, recipe);
    return {
      ...status,
      problem: status.problem ?? recording.problem,
      recording: recording.running,
      recording_waits: recording.waits,
      sheet,
      notes: filmProblems(recipe, sheet),
      filmed: this.filmed(root, id),
      /** When the scene was last changed: a film from before that shows how it was. */
      changed: statSync(this.recipeFile(root, id)).mtimeMs,
      takes: this.takes(root, id, recipe),
      unspoken: this.unspoken(root, id, recipe),
    };
  }

  protected thing(id: string, recipe: FilmRecipe | undefined) {
    return { what: "scene" as const, of: id, name: recipe?.name ?? id };
  }
  protected belongings(root: SafePathBroker, id: string, recipe: FilmRecipe | undefined) {
    const dir = root.resolveRelative("film/voice");
    const voices = (existsSync(dir) ? readdirSync(dir) : []).filter((file) => file.startsWith(`${id}_`) || file === `${id}.lines.json`);
    for (const beat of recipe?.beats ?? []) {
      const file = this.recorded(root, legacyVoice(id, beat), beat);
      if (file) voices.push(path.posix.basename(file), path.posix.basename(file) + ".json");
    }
    return [`Content/Zoawu/Film/${id.replaceAll("-", "_")}.uasset`, ...voices.map((file) => `film/voice/${file}`)];
  }
  /** The scenes in which somebody plays, or that a place is for. */
  uses(projectId: string, kind: "cast" | "world", of: string): string[] {
    const root = this.root(projectId);
    return this.ids(root)
      .flatMap((id) => this.readable(root, id) ?? [])
      .filter(({ place, people }) => (kind === "world" ? place === of : people.some((p) => p.who === of)))
      .map(({ name }) => name);
  }

  /** Recordings lie next to the recipes. */
  protected override place(id: string, name: string): string {
    return name.startsWith("voice/") ? `film/${name}` : super.place(id, name);
  }
  protected override room(root: SafePathBroker, id: string) {
    return {
      ...super.room(root, id),
      empty: () => (existsSync(this.recipeFile(root, id)) ? this.timing(root, id, this.recipeBytes(root, id)) : this.empty),
      shelf: path.join(this.homeDir, "library", "cast"),
    };
  }

  // ---- what follows from the recipe

  private sheet(root: SafePathBroker, id: string, recipe: FilmRecipe): CutSheet {
    const voices = new Map<string, { file: string; seconds: number }>();
    for (const beat of recipe.beats) {
      const file = this.spoken(root, id, beat);
      if (file) {
        const seconds = wavSeconds(readFileSync(root.resolveRelative(`film/${file}`)));
        if (seconds > 0) voices.set(beat.id, { file, seconds });
      }
    }
    return cutSheet(recipe, voices);
  }
  private planned(root: SafePathBroker, id: string, recipe: FilmRecipe) {
    return planShots(recipe, this.sheet(root, id, { ...recipe, shots: [] }));
  }
  private laySheet(projectId: string, id: string) {
    const root = this.root(projectId);
    if (!this.isOpen(root, id) || !this.desk(root, id)) return;
    const timing = this.timing(root, id, this.recipeBytes(root, id));
    this.lay(projectId, id, ({ make, ...desk }) => ({
      ...desk,
      ...timing,
      ...(make !== undefined && desk.revision === timing.revision && isDeepStrictEqual(desk.sheet, timing.sheet) && { make }),
    }));
  }
  private timing(root: SafePathBroker, id: string, bytes: Buffer) {
    return { revision: revisionOf(bytes), sheet: this.sheet(root, id, this.parsed(bytes)) };
  }

  private known(projectId: string, { place, people }: FilmRecipe) {
    if (!this.world.list(projectId).places.some((p) => p.id === place)) throw new OrchestratorError("FILM_PLACE_MISSING", `There is no place called ${place}. Build it in World first.`);
    const cast = new Set(this.cast.list(projectId).people.map((p) => p.id));
    for (const { who } of people) if (!cast.has(who)) throw new OrchestratorError("FILM_PEOPLE_MISSING", `There is nobody called ${who} in the cast.`);
  }

  private filmed(root: SafePathBroker, id: string): number | null {
    const file = path.join(this.outDir(root, id), "film.mp4");
    return existsSync(file) ? statSync(file).mtimeMs : null;
  }

  /** What exists on disk of each shot and line, with a time that changes when it is made again. */
  private takes(root: SafePathBroker, id: string, { shots, beats }: FilmRecipe): Record<string, number> {
    const files = [...shots.map((shot) => stillOf(shot.id)), ...beats.flatMap((beat) => this.spoken(root, id, beat) ?? [])];
    return Object.fromEntries(files.map((file) => [file, root.resolveRelative(this.place(id, file))] as const).flatMap(([file, full]) => (existsSync(full) ? [[file, statSync(full).mtimeMs]] : [])));
  }

  /** The moments whose words nobody has recorded yet as they are now. */
  private unspoken(root: SafePathBroker, id: string, recipe: FilmRecipe): string[] {
    return recipe.beats.flatMap((beat) => (this.speech(root, beat) && !this.spoken(root, id, beat) ? [beat.id] : []));
  }

  /** The recording of a moment, if it says what the moment says now. */
  private spoken(root: SafePathBroker, id: string, beat: FilmBeat): string | undefined {
    return this.recorded(root, voiceOf(id, beat), beat) ?? this.recorded(root, legacyVoice(id, beat), beat);
  }

  /** The list that the voice program works through, next to the recordings. */
  private lines(root: SafePathBroker, id: string, recipe: FilmRecipe): string {
    this.recordings.checkDestinations(root, recipe.beats.filter((beat) => beat.says).map((beat) => `film/${voiceOf(id, beat)}`));
    const motions = Object.fromEntries(
      recipe.beats.flatMap((beat) => {
        const speech = this.speech(root, beat);
        return speech ? [[beat.id, { speech: { file: path.posix.basename(voiceOf(id, beat)), ...speech, ...this.manner(root, beat) } }]] : [];
      }),
    );
    const file = root.resolveRelative(`film/voice/${id}.lines.json`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomicSync(file, `${JSON.stringify({ motions }, null, 1)}\n`);
    return file;
  }

  private speech(root: SafePathBroker, beat: FilmBeat) {
    const voice = this.person(root, beat);
    return beat.says && voice ? { says: beat.says, voice: { ...voice, instruction: `${voice.instruction} ${tone(beat)}`.trim() } } : undefined;
  }

  /** The same voice as in `speech`, apart from the manner of this one line. A program that keeps voices finds the person by it. */
  private manner(root: SafePathBroker, beat: FilmBeat) {
    return { person: this.person(root, beat), how: tone(beat).replace("Here: ", "") };
  }

  private person(root: SafePathBroker, beat: FilmBeat): Voice | undefined {
    const file = root.resolveRelative(`cast/${beat.who}.json`);
    if (!existsSync(file)) return undefined;
    const { story } = readStory(root);
    return soundsLike(CastRecipeSchema.parse(JSON.parse(readFileSync(file, "utf8"))), beat.who, story?.people.find((p) => p.id === beat.who));
  }

  private recorded(root: SafePathBroker, file: string, beat: FilmBeat): string | undefined {
    if (!beat.says || !existsSync(root.resolveRelative(`film/${file}`))) return undefined;
    const slip = root.resolveRelative(`film/${file}.json`);
    try {
      // The slip also says under which license it was recorded, which only a release asks for.
      const { says, voice } = (JSON.parse(readFileSync(slip, "utf8")) ?? {}) as Record<string, unknown>;
      if (isDeepStrictEqual({ says, voice }, this.speech(root, beat))) return file;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return undefined;
  }
}

const voiceOf = (scene: string, beat: Pick<FilmBeat, "id">) => `voice/${scene}_${beat.id}.wav`;
const stillOf = (shot: string) => `shots/${shot}.png`;
const legacyVoice = (scene: string, beat: Pick<FilmBeat, "id">) => `voice/${scene}-${beat.id}.wav`;


/** A shot of a moment that is gone, or of somebody who left, goes with them. */
function withoutLost(recipe: unknown, before: FilmRecipe): unknown {
  const { beats, people, shots } = (recipe ?? {}) as Partial<FilmRecipe>;
  if (!Array.isArray(beats) || !Array.isArray(people) || !Array.isArray(shots)) return recipe;
  const base = FilmRecipeSchema.safeParse({ ...(recipe as FilmRecipe), shots: [] });
  const entries = FilmRecipeSchema.shape.shots.safeParse(shots);
  if (!base.success || !entries.success) return recipe;
  const [moments, cast] = [new Set(base.data.beats.map((b) => b.id)), new Set(base.data.people.map((p) => p.who))];
  const previous = new Map(before.shots.map((s) => [s.id, s]));
  return { ...base.data, shots: entries.data.filter((s) => {
    const old = previous.get(s.id);
    return !old || old.beat !== s.beat || old.of !== s.of || old.over !== s.over ||
      (moments.has(s.beat) && (s.of === "all" || cast.has(s.of)) && (!s.over || cast.has(s.over)));
  }) };
}

/** The voice of somebody: the one they were given, the one of their first line, or one that fits who they are in the story. */
function soundsLike(recipe: CastRecipe, who: string, person: { role: string; look: string } | undefined): Voice {
  const own = recipe.voice ?? Object.values(recipe.motions ?? {}).find((m) => m.speech)?.speech?.voice;
  if (own) return own;
  const looks = person?.look.split(/(?<=\.)\s+/).slice(0, 1).join(" ") ?? "";
  const seed = [...who].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 100_000, 7);
  return { instruction: `${looks} ${person ? `${person.role}.` : ""} Speaks natural, conversational English with small pauses and breath, like somebody in a real room, never like an announcer.`.trim().slice(0, 640), seed };
}

const TONES: Record<FilmBeat["feeling"], string> = { calm: "", happy: "warm, close to a smile", sad: "low and tired, holding something back", angry: "angry", afraid: "afraid, short of breath", surprised: "caught off guard" };
/** How this one line is said. Quiet lines are quiet: most of what is tense in a scene is not shouted. */
function tone({ feeling, tension }: FilmBeat): string {
  const [how, loud] = [TONES[feeling], tension > 0.85 ? "raised voice" : tension > 0.55 ? "tense and quiet" : ""];
  return how || loud ? `Here: ${[how, loud].filter(Boolean).join(", ")}.` : "";
}
