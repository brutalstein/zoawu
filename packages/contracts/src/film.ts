import { z } from "zod";
import { CastIdSchema } from "./cast.js";

/**
 * A scene of the game: who does what in which place, what it has to tell, and how it is filmed.
 * `workers/unreal/film.py` plays it in the real place with the real people. The recipe holds what somebody decided.
 * What follows from it, when each line is spoken and where the camera stands, is worked out and never written here.
 * Lengths are cm, turns are degrees, times are seconds.
 */
const Length = z.number().min(-2e6).max(2e6);
const Spot = z.tuple([Length, Length, Length]);
const Share = z.number().min(0).max(1);
const Words = z.string().trim().max(400);

/** What a game can be. A scene mixes them, and how it is filmed follows from the mixture. */
export const GenreSchema = z.enum(["drama", "thriller", "horror", "action", "adventure", "comedy", "racing", "puzzle"]);
export type Genre = z.infer<typeof GenreSchema>;

export const FeelingSchema = z.enum(["calm", "happy", "sad", "angry", "afraid", "surprised"]);
export type Feeling = z.infer<typeof FeelingSchema>;

export const FilmPersonSchema = z.object({
  /** Somebody of the cast. */
  who: CastIdSchema,
  /** Where their feet are when the scene begins. */
  at: Spot,
  /** The way they face. 0 looks along +x. */
  turn: z.number().min(-360).max(360),
});
export type FilmPerson = z.infer<typeof FilmPersonSchema>;

export const FilmBeatSchema = z.object({
  id: CastIdSchema,
  /** Who carries this moment. */
  who: CastIdSchema,
  /** Whom it is meant for. */
  to: CastIdSchema.optional(),
  /** What they say. Voices are English. */
  says: z.string().trim().min(1).max(400).optional(),
  feeling: FeelingSchema,
  /** What the viewer has to understand here. */
  meaning: Words,
  tension: Share,
  /** Where they walk to while it happens. */
  walk: Spot.optional(),
  /** Silence after it. */
  rest: z.number().min(0).max(20),
});
export type FilmBeat = z.infer<typeof FilmBeatSchema>;

export const FilmShotSchema = z.object({
  id: CastIdSchema,
  /** The moment it begins with. It stays until the next shot begins. */
  beat: CastIdSchema,
  /** Seconds into that moment. */
  after: z.number().min(0).max(60).optional(),
  /** Whom it shows, or the whole place with everybody in it. */
  of: z.union([CastIdSchema, z.literal("all")]),
  size: z.enum(["wide", "full", "medium", "close", "detail"]),
  /** Past whose shoulder. */
  over: CastIdSchema.optional(),
  height: z.enum(["low", "eye", "high"]),
  move: z.enum(["hold", "push", "pull", "drift", "follow"]),
  lens: z.number().min(8).max(300),
  focus: z.enum(["subject", "deep"]),
  why: Words,
  /** Chosen by a person: whoever plans the scene again leaves it alone. */
  locked: z.boolean().optional(),
  /** Set up by hand. Without it the camera finds its own place. */
  eye: z.object({ at: Spot, to: Spot }).optional(),
});
export type FilmShot = z.infer<typeof FilmShotSchema>;

/** A measured problem from the picture of a shot. */
export const FilmFindingSchema = z.object({
  rule: z.string().min(1),
  who: z.union([CastIdSchema, z.literal("all")]),
  value: z.number(),
  limit: z.number(),
  severity: z.enum(["hard", "taste"]),
  say: z.string().min(1),
  repair: z.enum(["key_light", "exposure", "candidate", "lens", "focus", "cut_order"]),
});
export type FilmFinding = z.infer<typeof FilmFindingSchema>;

/** An entry in cameras[shotId].problems. The solver also reports problems in words. */
export const FilmCameraProblemSchema = z.union([z.string(), FilmFindingSchema]);

const once = (list: ReadonlyArray<{ id: string }>) => new Set(list.map(({ id }) => id)).size === list.length;
export const FilmRecipeSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    /** Place of the world where it happens. */
    place: CastIdSchema,
    /** The part of the story that it tells. */
    story: CastIdSchema.optional(),
    /** How much of each it is. Empty: the drama that every story is. */
    genres: z.partialRecord(GenreSchema, Share),
    /** Reduced camera movement, for those whom it makes ill. */
    gentle: z.boolean().optional(),
    people: z.array(FilmPersonSchema).max(6),
    beats: z.array(FilmBeatSchema).max(60).refine(once, "Two moments have the same id."),
    shots: z.array(FilmShotSchema).max(120).refine(once, "Two shots have the same id."),
  })
  .superRefine((film, ctx) => {
    const people = new Set(film.people.map((p) => p.who));
    if (people.size !== film.people.length) ctx.addIssue({ code: "custom", path: ["people"], message: "Somebody is in the scene twice." });
    const beats = new Set(film.beats.map((b) => b.id));
    for (const [i, beat] of film.beats.entries()) {
      for (const who of [beat.who, beat.to]) if (who && !people.has(who)) ctx.addIssue({ code: "custom", path: ["beats", i], message: `${who} is not in this scene.` });
    }
    for (const [i, shot] of film.shots.entries()) {
      const wrong = (message: string) => ctx.addIssue({ code: "custom", path: ["shots", i], message });
      if (!beats.has(shot.beat)) wrong(`${shot.id} begins with the moment ${shot.beat}, which does not exist.`);
      for (const who of [shot.of, shot.over]) if (who && who !== "all" && !people.has(who)) wrong(`${shot.id} shows ${who}, who is not in this scene.`);
      if (shot.over && shot.over === shot.of) wrong(`${shot.id} looks past the shoulder of the one it shows.`);
    }
  });
export type FilmRecipe = z.infer<typeof FilmRecipeSchema>;

/** When everything happens: of a moment also what was recorded for it, and how long somebody walks. Worked out from the recipe and the recordings, and the same for the editor and the Studio. */
export const CutSheetSchema = z.object({
  length: z.number().min(0),
  beats: z.array(z.object({ id: CastIdSchema, at: z.number().min(0), length: z.number().positive(), voice: z.string().regex(/^voice\/[a-z0-9][a-z0-9_-]{0,82}\.wav$/).optional(), walk: z.number().positive().optional() })),
  shots: z.array(z.object({ id: CastIdSchema, at: z.number().min(0), length: z.number().min(0) })),
});
export type CutSheet = z.infer<typeof CutSheetSchema>;

export const FootSurfaceSchema = z.enum(["hard", "wood", "gravel", "grass", "metal"]);
export type FootSurface = z.infer<typeof FootSurfaceSchema>;
export const SceneSoundSchema = z.union([
  z.enum(["room", "air", "rain", "wind", "water", "machines", "cloth", "breath", "tension"]),
  z.templateLiteral(["step-", FootSurfaceSchema, "-", z.enum(["a", "b"])]),
]);
export type SceneSound = z.infer<typeof SceneSoundSchema>;

const Seconds = z.number().min(0);
const MixCue = z.object({
  /** Film time, source time, and duration, in seconds. */
  at: Seconds,
  from: Seconds,
  length: z.number().positive(),
  fadeIn: Seconds,
  fadeOut: Seconds,
  gainDb: z.number().min(-60).max(0),
  /** -1 left, 0 centre, 1 right. */
  pan: z.number().min(-1).max(1),
});
export const SoundCueSchema = z.union([
  MixCue.extend({ lane: z.literal("voice"), sound: z.string().regex(/^voice\/[a-z0-9][a-z0-9_-]{0,82}\.wav$/) }),
  MixCue.extend({
    lane: z.enum(["ambience", "steps", "movement", "breath", "tension", "transition"]),
    sound: SceneSoundSchema,
    loop: z.literal(true).optional(),
  }),
]);
export type SoundCue = z.infer<typeof SoundCueSchema>;

export const SceneScoreSchema = z.object({
  /** Approximate room span in metres. Zero is open air. */
  room: z.number().min(0).max(100),
  cues: z.array(SoundCueSchema),
});
export type SceneScore = z.infer<typeof SceneScoreSchema>;

/** What the Studio asks of the open scene. */
export const FilmDeskSchema = z.object({
  sheet: CutSheetSchema.nullable(),
  revision: z.string().regex(/^[a-f0-9]{16}$/).optional(),
  /** The second that is shown. A new number makes an ask new, even when it says the same. */
  show: z.object({ at: z.number().min(0), number: z.number() }).optional(),
  play: z.object({ from: z.number().min(0), number: z.number() }).nullable().optional(),
  /** The picture is let go of, so that somebody can look around and set up a shot by hand. */
  free: z.boolean().optional(),
  /** The scene as a film: the number of the order. Gone: taken back. */
  make: z.number().optional(),
});
export type FilmDesk = z.infer<typeof FilmDeskSchema>;
