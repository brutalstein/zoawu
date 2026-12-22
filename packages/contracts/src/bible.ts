import { z } from "zod";
import { IsoUtcTimestampSchema, LanguageSchema, SafeIdSchema, SchemaVersionSchema } from "./common.js";
import { ForgeSpecSchema, HexColorSchema } from "./forge.js";
import { ShotSchema } from "./plan.js";
import { ToolsetSchema } from "./tools.js";

/** `script.intro`, `prop.security_door_01`: a kind, then names. */
export const BibleIdSchema = z
  .string()
  .max(128)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9][a-z0-9_-]*)+$/, "Bible IDs look like 'script.intro'.");

const SecondsSchema = z.number().min(0).max(3600);

/** What each kind of entry holds. A new department adds a kind here. */
export const BibleEntryBodySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("line"),
    language: LanguageSchema,
    /** The name subtitles show. Null for a caption without a speaker. */
    speaker: z.string().trim().min(1).max(40).nullable(),
    text: z.string().trim().min(1).max(160),
  }),
  z.object({
    kind: z.literal("label"),
    language: LanguageSchema,
    text: z.string().trim().min(1).max(60),
  }),
  z.object({
    kind: z.literal("character"),
    name: z.string().trim().min(1).max(40),
    role: z.string().trim().min(1).max(200),
  }),
  /** What a scene is for and how it begins and ends. Its lines are entries of their own. */
  z.object({
    kind: z.literal("scene"),
    purpose: z.string().trim().min(1).max(200),
    place: z.string().trim().min(1).max(200),
    /** Who is in it. The player always is. */
    characters: z.array(z.string().min(1).max(64)).min(1),
    first_state: z.string().trim().min(1).max(200),
    last_state: z.string().trim().min(1).max(200),
    lines: z.array(z.string().min(1).max(64)).min(1),
  }),
  /** `handover` is the last one of a scene that goes on as play: the camera ends in the player's eyes. */
  z.object({
    kind: z.literal("shot"),
    ...ShotSchema.shape,
    subject: z.union([ShotSchema.shape.subject, z.literal("player")]),
    move: z.enum([...ShotSchema.shape.move.options, "handover"]),
  }),
  z.object({
    kind: z.literal("timing"),
    length_s: SecondsSchema,
    rows: z
      .array(z.object({ ref: BibleIdSchema, at_s: SecondsSchema, length_s: SecondsSchema }))
      .min(1),
  }),
  z.object({
    kind: z.literal("look"),
    colors: z.object({ background: HexColorSchema, wall: HexColorSchema, accent: HexColorSchema, signal: HexColorSchema }),
    lighting_kelvin: z.number().int().min(1800).max(12000),
  }),
  z.object({
    kind: z.literal("sound"),
    ambience: z.enum(["station", "machines", "water", "wind", "none"]),
  }),
  z.object({
    kind: z.literal("room"),
    /** The layout the engine builds, as `layOut` returns it. */
    level: z.record(z.string(), z.unknown()),
  }),
  /** The game in the words of the person who wants it. */
  z.object({ kind: z.literal("brief"), text: z.string().trim().min(3).max(4000) }),
  /** How the game was read, and the tool chosen for each craft. */
  z.object({ kind: z.literal("tools"), ...ToolsetSchema.shape }),
  z.object({
    kind: z.literal("prop"),
    forge: ForgeSpecSchema,
  }),
]);
export type BibleEntryBody = z.infer<typeof BibleEntryBodySchema>;
export type BibleKind = BibleEntryBody["kind"];

export const BibleEntrySchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: SafeIdSchema,
  entry_id: BibleIdSchema,
  revision: z.number().int().min(1),
  body: BibleEntryBodySchema,
  created_at: IsoUtcTimestampSchema,
});
export type BibleEntry = z.infer<typeof BibleEntrySchema>;
