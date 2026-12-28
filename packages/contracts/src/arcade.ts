import { z } from "zod";
import { Sha256HexSchema } from "./common.js";
import { HexColorSchema } from "./forge.js";

const Word = z.string().trim().min(1).max(40);

export const ARCADE_READY_SOUNDS = ["tap", "jump", "coin", "good", "pop", "hit", "boom", "whoosh", "shoot", "power", "bad", "step", "slide", "clink", "wobble"] as const;
const reserved = new Set<string>([...ARCADE_READY_SOUNDS, "note", "win", "lose"]);
const OwnSound = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,23}$/).refine((id) => !reserved.has(id), "Use a new sound name"),
  caption: z.string().trim().min(1).max(160),
  seconds: z.number().min(0.2).max(3),
  fallback: z.enum(ARCADE_READY_SOUNDS),
});

/** Letters for titles, each a file of its name under vendor/letters of the engine adapters. */
export const ARCADE_LETTERS = ["round", "heavy", "narrow", "serif", "tech", "hand", "worn", "pixel"] as const;
/** Engines that a deep game can take along: true bodies and somebody who walks, ways over the ground, and light and smoke. */
export const ARCADE_ENGINES = ["jolt", "recast", "effekseer"] as const;
export type ArcadeEngine = (typeof ARCADE_ENGINES)[number];

/** A light game: quick rounds in two or three dimensions, for a phone, a browser or a computer. What it does is in its script. */
export const ArcadeDesignSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  title: z.string().trim().min(1).max(40),
  tagline: z.string().trim().max(90),
  /** Such as "one-tap climber". */
  kind: z.string().trim().min(1).max(60),
  language: z.string().regex(/^[a-z]{2}$/),
  depth: z.enum(["2d", "3d"]),
  shape: z.enum(["portrait", "landscape"]),
  /** Seen through the eyes of whoever is played: the mouse looks round, and there are keys to run, to duck and to use. */
  view: z.literal("first").optional(),
  /** The way in, after the name of the studio and the title out of the dark. `cinema`: any key, then a menu at the left before the living world of the game. `poster`: the title over its cover and one large button. */
  front: z.enum(["cinema", "poster"]).optional(),
  /** What the cover shows, in English. Whoever draws here draws it once; it stands behind the title. */
  cover: z.string().trim().min(1).max(500).optional(),
  /** The letters of the title. */
  letters: z.enum(ARCADE_LETTERS).optional(),
  /** Made for a computer with keys and mouse, and for no phone. */
  only: z.literal("computer").optional(),
  /** How it is played, for a finger and for keys, in one or two short sentences. */
  controls: z.string().trim().min(1).max(160),
  /** The score is what a round is about. A puzzle with levels may have none. */
  scored: z.boolean(),
  /** So many levels one after another, each opened by the one before. Without it, every round is the same endless game. */
  levels: z.number().int().min(2).max(60).optional(),
  /** So many seconds a good hand that knows a level needs for it. Without it, about a minute. */
  levelSeconds: z.number().int().min(20).max(600).optional(),
  /** Drawn in big square points. */
  pixel: z.boolean(),
  colors: z.object({ back: HexColorSchema, ink: HexColorSchema, accent: HexColorSchema, onAccent: HexColorSchema, main: HexColorSchema, second: HexColorSchema, good: HexColorSchema, bad: HexColorSchema }),
  music: z.object({ mood: z.enum(["happy", "calm", "tense", "epic", "spooky"]), bpm: z.number().int().min(60).max(180), key: z.number().int().min(0).max(11) }),
  sounds: z.array(OwnSound).max(6).refine((sounds) => new Set(sounds.map(({ id }) => id)).size === sounds.length, "Sound names must differ").optional(),
  /** `simple`: things that move, fall and touch, quick for hundreds. `solid`: true bodies that roll, stack, swing and tip over. */
  physics: z.enum(["simple", "solid"]),
  /** What a deep game takes along besides. Each makes its page some megabytes larger, so only what it uses stands here. */
  engines: z.array(z.enum(ARCADE_ENGINES)).max(ARCADE_ENGINES.length).optional(),
  /** Models that the owner made in Create and that stand in this game, by their names in the project. */
  models: z.array(z.string().regex(/^own_[a-z0-9-]{1,60}$/)).max(12).optional(),
  /** Ready scans of true things that a deep game is built of, by their names in the library: things to stand there, surfaces of ground and walls, and the sky that lights them. */
  assets: z.object({
    things: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}(#\d{1,3})?$/)).max(24),
    surfaces: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/)).max(6),
    sky: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/),
  }).optional(),
  /** Ready pictures that come along, by their names in the Fluent set, such as `fox` or `gem-stone`. */
  art: z.array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)).max(30),
  /** Small aims over many rounds: reached when `stat` was counted so often. */
  goals: z.array(z.object({ say: z.string().trim().min(1).max(60), stat: z.string().regex(/^[a-z][a-z0-9-]*$/), count: z.number().int().min(1).max(100_000) })).max(9),
  /** What the screens around the game say, in its language. */
  words: z.object({ play: Word, again: Word, go: Word, paused: Word, won: Word, lost: Word, best: Word, record: Word, level: Word, sound: Word,
    // Games that were written before the menu have none of these.
    levels: Word.default("Levels"), next: Word.default("Next level"), restart: Word.default("Start over"), home: Word.default("Menu"), back: Word.default("Back"),
    settings: Word.default("Settings"), music: Word.default("Music"), effects: Word.default("Sounds"), vibration: Word.default("Vibration"), calm: Word.default("Less shaking"), full: Word.default("Full screen"), look: Word.default("Mouse speed"), quit: Word.default("Quit"), press: Word.default("Press any key"),
  }),
});
export type ArcadeDesign = z.infer<typeof ArcadeDesignSchema>;

/** Raised when what the player of a light game sees or may answer changes its meaning. */
export const ARCADE_PLAYER_VERSION = 1;
export const ARCADE_KEYS = ["left", "right", "up", "down", "action", "other", "run", "low", "use"] as const;
const Key = z.enum(ARCADE_KEYS);
const Point = z.tuple([z.number(), z.number()]);
const Whole = z.number().int();

/**
 * What the game's own player sees when it is asked: a copy, as plain data. The shell of the game says what stands outside
 * `seen`; `seen` and `time` are what the script lays open with observe(Z), and `score`, `level` and `lives` what it claims.
 */
export const BotObservationSchema = z.strictObject({
  v: z.literal(ARCADE_PLAYER_VERSION),
  W: Whole.positive(), H: Whole.positive(),
  round: Whole.nonnegative(), stage: Whole.nonnegative(), time: z.number(),
  score: z.number(), best: z.number(), level: z.number(), lives: z.number().nullable(),
  goals: z.array(z.strictObject({ stat: z.string(), count: z.number(), of: z.number() })),
  keys: z.strictObject(Object.fromEntries(ARCADE_KEYS.map((name) => [name, z.boolean()])) as Record<(typeof ARCADE_KEYS)[number], z.ZodBoolean>),
  pointer: z.strictObject({ x: z.number(), y: z.number(), down: z.boolean() }),
  seen: z.json(),
});
export type BotObservation = z.infer<typeof BotObservationSchema>;

/** What a hand can do, and all that the game's own player may answer. Points are in those of the picture. */
export const BotActionSchema = z.strictObject({
  tap: Point, press: z.union([Point, z.literal(false)]), move: Point, drag: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  swipe: z.enum(["left", "right", "up", "down"]), key: Key, hold: z.array(Key).max(ARCADE_KEYS.length),
  /** Turns the head, in first person: so far to the right and down, in radians. */
  look: Point,
}).partial();
export type BotAction = z.infer<typeof BotActionSchema>;

export const ARCADE_FILES = ["html", "apk", "aab", "exe"] as const;
/** Which template of the page a light game was put together with: see `arcadeRuntime`. */
const RuntimeSchema = z.string().regex(/^\d+-[0-9a-f]{12}$/);

/** Beside the files that can be taken along: what they were made of. A file that is not named here is not given out. */
export const ArcadeExportsSchema = z.strictObject({
  v: z.literal(1),
  runtime: RuntimeSchema,
  /** Of the design and the script. */
  game: Sha256HexSchema,
  files: z.partialRecord(z.enum(ARCADE_FILES), z.strictObject({ sha256: Sha256HexSchema, bytes: z.number().int().positive() })),
});
export type ArcadeExports = z.infer<typeof ArcadeExportsSchema>;

/** Raised when a trial finds out something else than before: what was found out earlier then counts no more. */
export const ARCADE_EVIDENCE_VERSION = 1;
const Count = z.number().int().nonnegative();
const Device = z.strictObject({
  rounds: Count, hands: Count, bestScore: z.number(), bestLevel: z.number(), won: z.boolean(), refused: Count, things: z.number(),
  /** Milliseconds from one picture to the next: the middle one, and the one that is slower than 95 of 100. */
  pictures: z.strictObject({ count: Count, median: z.number(), slow: z.number() }),
});
/** What a trial of a light game saw. It speaks for one game in one runtime, and for no other. */
export const ArcadeEvidenceSchema = z.strictObject({
  v: z.literal(ARCADE_EVIDENCE_VERSION),
  id: z.string(), at: z.iso.datetime(), seconds: z.number().nonnegative(),
  game: Sha256HexSchema, runtime: RuntimeSchema, player: z.literal(ARCADE_PLAYER_VERSION),
  browser: z.string(),
  holds: z.boolean(), faults: z.array(z.string()),
  /** It started, drew and did not break on any device, however well or badly it was played. */
  runs: z.boolean(),
  /** The game's own player reached with its hands what doing nothing did not reach. */
  playedItself: z.boolean(),
  /** So often its hands reached the game, over all rounds and levels. */
  hands: Count,
  devices: z.strictObject({ phone: Device, computer: Device }).partial(),
  /** The same game that nobody touched, and what its player had at the same time by the clock of the game. */
  idle: z.strictObject({ clock: z.number(), score: z.number(), played: z.number(), won: z.boolean() }).nullable(),
  levels: z.strictObject({ of: Count, tried: z.array(Count), won: z.array(Count) }),
  goals: z.array(z.strictObject({ stat: z.string(), count: z.number(), of: z.number() })),
  /** Whether a person can play it and likes to is never found out here. */
  playedByPerson: z.literal(false),
});
export type ArcadeEvidence = z.infer<typeof ArcadeEvidenceSchema>;
