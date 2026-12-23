import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { FilmDeskSchema, FilmRecipeSchema, type CastRecipe, type CutSheet, type FilmBeat, type FilmDesk, type FilmRecipe } from "@zoawu/contracts";
import { cutSheet, filmProblems, OrchestratorError, planShots, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import type { Cast } from "./cast.js";
import { wavSeconds, type Recordings } from "./recordings.js";
import { revisionOf, Rooms, type Stage } from "./room.js";
import { readStory } from "./story.js";
import type { World } from "./world.js";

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
        const recipe = this.parsed(this.recipeBytes(root, id));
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
    const file = this.recipeFile(root, id);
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
    const next = FilmRecipeSchema.parse(withoutLost(recipe));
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
    const made = new Set(this.cast.list(projectId).people.map((p) => p.id));
    const missing = recipe.people.filter((p) => !made.has(p.who)).map((p) => p.who);
    if (missing.length > 0) throw new OrchestratorError("FILM_PEOPLE_MISSING", `${missing.join(" and ")} must be made in Cast first.`);
    super.open(projectId, id);
  }

  ask(projectId: string, id: string, ask: FilmAsk): FilmDesk {
    return this.lay(projectId, id, (desk) => {
      const number = Date.now();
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
    return this.recordings.begin(this.recipeFile(root, id), this.cast.voice(), () => this.lines(projectId, id, recipe), () => {
      if (existsSync(this.recipeFile(root, id))) this.laySheet(projectId, id); // the lines now have their real length
    });
  }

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
      sheet,
      notes: filmProblems(recipe, sheet),
      filmed: this.filmed(root, id),
      /** When the scene was last changed: a film from before that shows how it was. */
      changed: statSync(this.recipeFile(root, id)).mtimeMs,
      takes: this.takes(root, id, recipe),
      unspoken: this.unspoken(projectId, id, recipe),
    };
  }

  protected thing(id: string, { name }: FilmRecipe) {
    return { what: "scene" as const, of: id, name };
  }
  protected belongings(root: SafePathBroker, id: string, { beats }: FilmRecipe) {
    const voices = beats.flatMap((beat) => [voiceOf(id, beat), `${voiceOf(id, beat)}.json`]).filter((file) => existsSync(root.resolveRelative(`film/${file}`)));
    return [`Content/Zoawu/Film/${id.replaceAll("-", "_")}.uasset`, ...voices.map((file) => `film/${file}`)];
  }
  /** The scenes in which somebody plays, or that a place is for. */
  uses(projectId: string, kind: "cast" | "world", of: string): string[] {
    const root = this.root(projectId);
    return this.ids(root)
      .map((id) => this.parsed(this.recipeBytes(root, id)))
      .filter(({ place, people }) => (kind === "world" ? place === of : people.some((p) => p.who === of)))
      .map(({ name }) => name);
  }

  /** Recordings lie next to the recipes. */
  protected override place(id: string, name: string): string {
    return name.startsWith("voice/") ? `film/${name}` : super.place(id, name);
  }
  protected override room(root: SafePathBroker, id: string) {
    const recipe = existsSync(this.recipeFile(root, id)) ? this.parsed(this.recipeBytes(root, id)) : undefined;
    return { ...super.room(root, id), empty: { sheet: recipe ? this.sheet(root, id, recipe) : null }, shelf: path.join(this.homeDir, "library", "cast") };
  }

  // ---- what follows from the recipe

  private sheet(root: SafePathBroker, id: string, recipe: FilmRecipe): CutSheet {
    const voices = new Map<string, { file: string; seconds: number }>();
    for (const beat of recipe.beats) {
      const file = voiceOf(id, beat);
      const full = root.resolveRelative(`film/${file}`);
      const seconds = beat.says && existsSync(full) ? wavSeconds(readFileSync(full)) : 0;
      if (seconds > 0) voices.set(beat.id, { file, seconds });
    }
    return cutSheet(recipe, voices);
  }
  private planned(root: SafePathBroker, id: string, recipe: FilmRecipe) {
    return planShots(recipe, this.sheet(root, id, { ...recipe, shots: [] }));
  }
  private laySheet(projectId: string, id: string) {
    const root = this.root(projectId);
    if (!this.isOpen(root, id)) return;
    const sheet = this.sheet(root, id, this.parsed(this.recipeBytes(root, id)));
    this.lay(projectId, id, (desk) => ({ ...desk, sheet }));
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
    const files = [...shots.map((shot) => stillOf(shot.id)), ...beats.flatMap((beat) => (beat.says ? [voiceOf(id, beat)] : []))];
    return Object.fromEntries(files.map((file) => [file, root.resolveRelative(this.place(id, file))] as const).flatMap(([file, full]) => (existsSync(full) ? [[file, statSync(full).mtimeMs]] : [])));
  }

  /** The moments whose words nobody has recorded yet as they are now. */
  private unspoken(projectId: string, id: string, recipe: FilmRecipe): string[] {
    const root = this.root(projectId);
    const cast = new Set(this.cast.ids(root)); // somebody who left the game has no voice to ask for
    const lines = this.speeches(projectId, id, { ...recipe, beats: recipe.beats.filter((b) => cast.has(b.who)) });
    return Object.entries(lines).flatMap(([beat, { speech }]) => {
      const recording = root.resolveRelative(`film/voice/${speech.file}`);
      return existsSync(recording) && isDeepStrictEqual(slipOf(recording), { says: speech.says, voice: speech.voice }) ? [] : [beat];
    });
  }

  /** The list that the voice program works through, next to the recordings. */
  private lines(projectId: string, id: string, recipe: FilmRecipe): string {
    const file = this.root(projectId).resolveRelative(`film/voice/${id}.lines.json`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomicSync(file, `${JSON.stringify({ motions: this.speeches(projectId, id, recipe) }, null, 1)}\n`);
    return file;
  }

  /** Every line, with the voice of whoever says it. */
  private speeches(projectId: string, id: string, recipe: FilmRecipe) {
    const root = this.root(projectId);
    const { story } = readStory(root);
    const voices = new Map<string, Voice>();
    const voice = (who: string) => {
      if (!voices.has(who)) voices.set(who, soundsLike(this.cast.read(projectId, who).recipe, who, story?.people.find((p) => p.id === who)));
      return voices.get(who)!;
    };
    return Object.fromEntries(
      recipe.beats.flatMap((beat) => {
        if (!beat.says) return [];
        const speaks = voice(beat.who);
        return [[beat.id, { speech: { file: path.posix.basename(voiceOf(id, beat)), says: beat.says, voice: { ...speaks, instruction: `${speaks.instruction} ${tone(beat)}`.trim() } } }]];
      }),
    );
  }
}

const stillOf = (shot: string) => `shots/${shot}.png`;
const voiceOf = (scene: string, beat: Pick<FilmBeat, "id">) => `voice/${scene}-${beat.id}.wav`;

/** What a recording was made from, as `workers/voice/say.py` wrote it down. */
function slipOf(recording: string): unknown {
  try {
    return JSON.parse(readFileSync(`${recording}.json`, "utf8"));
  } catch {
    return null; // not there yet, or being written at this moment
  }
}

/** A shot of a moment that is gone, or of somebody who left, goes with them. */
function withoutLost(recipe: unknown): unknown {
  const { beats, people, shots } = (recipe ?? {}) as Partial<FilmRecipe>;
  if (!Array.isArray(beats) || !Array.isArray(people) || !Array.isArray(shots)) return recipe;
  const [moments, cast] = [new Set(beats.map((b) => b.id)), new Set(people.map((p) => p.who))];
  return { ...(recipe as FilmRecipe), shots: shots.filter((s) => moments.has(s.beat) && (s.of === "all" || cast.has(s.of)) && (!s.over || cast.has(s.over))) };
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
