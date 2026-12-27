import { z } from "zod";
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
  /** How it is played, for a finger and for keys, in one or two short sentences. */
  controls: z.string().trim().min(1).max(160),
  /** The score is what a round is about. A puzzle with levels may have none. */
  scored: z.boolean(),
  /** So many levels one after another, each opened by the one before. Without it, every round is the same endless game. */
  levels: z.number().int().min(2).max(60).optional(),
  /** Drawn in big square points. */
  pixel: z.boolean(),
  colors: z.object({ back: HexColorSchema, ink: HexColorSchema, accent: HexColorSchema, onAccent: HexColorSchema, main: HexColorSchema, second: HexColorSchema, good: HexColorSchema, bad: HexColorSchema }),
  music: z.object({ mood: z.enum(["happy", "calm", "tense", "epic", "spooky"]), bpm: z.number().int().min(60).max(180), key: z.number().int().min(0).max(11) }),
  sounds: z.array(OwnSound).max(6).refine((sounds) => new Set(sounds.map(({ id }) => id)).size === sounds.length, "Sound names must differ").optional(),
  /** `simple`: things that move, fall and touch, quick for hundreds. `solid`: true bodies that roll, stack, swing and tip over. */
  physics: z.enum(["simple", "solid"]),
  /** Ready pictures that come along, by their names in the Fluent set, such as `fox` or `gem-stone`. */
  art: z.array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)).max(30),
  /** Small aims over many rounds: reached when `stat` was counted so often. */
  goals: z.array(z.object({ say: z.string().trim().min(1).max(60), stat: z.string().regex(/^[a-z][a-z0-9-]*$/), count: z.number().int().min(1).max(100_000) })).max(9),
  /** What the screens around the game say, in its language. */
  words: z.object({ play: Word, again: Word, go: Word, paused: Word, won: Word, lost: Word, best: Word, record: Word, level: Word, sound: Word,
    // Games that were written before the menu have none of these.
    levels: Word.default("Levels"), next: Word.default("Next level"), restart: Word.default("Start over"), home: Word.default("Menu"), back: Word.default("Back"),
    settings: Word.default("Settings"), music: Word.default("Music"), effects: Word.default("Sounds"), vibration: Word.default("Vibration"), calm: Word.default("Less shaking"), full: Word.default("Full screen"),
  }),
});
export type ArcadeDesign = z.infer<typeof ArcadeDesignSchema>;

/** Raised when what the player of a light game sees or may answer changes its meaning. */
export const ARCADE_PLAYER_VERSION = 1;
export const ARCADE_KEYS = ["left", "right", "up", "down", "action", "other"] as const;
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
}).partial();
export type BotAction = z.infer<typeof BotActionSchema>;
