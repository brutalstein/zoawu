import { z } from "zod";
import { ForgeSpecSchema, HexColorSchema } from "./forge.js";

const TextSchema = z.string().trim().min(1).max(160);
/** Wall panels are 2 m wide, so rooms grow in 2 m steps. */
const RoomSideSchema = z.union([6, 8, 10, 12, 14].map((side) => z.literal(side)));

const IdeaItemSchema = z.object({
  forge: ForgeSpecSchema,
  count: z.number().int().min(1).max(6),
});
const IdeaObjectiveSchema = IdeaItemSchema.extend({
  action: z.enum(["activate", "collect"]),
  label: z.string().trim().min(1).max(60),
  /** Shown once every instance is done. */
  done: TextSchema,
});

/**
 * What a brief comes down to: one room, goals that unlock its door, and dressing. This is the part
 * a person edits and approves. Asset names and positions are worked out from it.
 */
export const PlanIdeaSchema = z.object({
  title: z.string().trim().min(1).max(60),
  genre: z.string().trim().min(1).max(80),
  /** Language of the on-screen text. */
  language: z.enum(["en", "tr"]),
  colors: z.object({
    background: HexColorSchema,
    wall: HexColorSchema,
    accent: HexColorSchema,
    signal: HexColorSchema,
  }),
  lighting_kelvin: z.number().int().min(1800).max(12000),
  brightness: z.number().min(0.4).max(1.6),
  /** The background sound. Plans from before games had sound get the first one. */
  ambience: z.enum(["station", "machines", "water", "wind", "none"]).default("station"),
  room_m: z.tuple([RoomSideSchema, RoomSideSchema]),
  /** 0 means no limit. */
  time_limit_s: z.number().int().min(0).max(1800),
  intro: TextSchema,
  ending: TextSchema,
  door: ForgeSpecSchema,
  objectives: z.array(IdeaObjectiveSchema).min(1).max(5),
  props: z.array(IdeaItemSchema).max(8),
});
export type PlanIdea = z.infer<typeof PlanIdeaSchema>;

const AssetSchema = z.object({ asset_id: z.string().min(1), forge: ForgeSpecSchema });

/** An idea with an asset behind every object in it. */
export const GamePlanSchema = PlanIdeaSchema.extend({
  door: AssetSchema,
  wall: AssetSchema,
  lamp: AssetSchema,
  objectives: z.array(IdeaObjectiveSchema.extend({ asset_id: z.string().min(1) })).min(1),
  props: z.array(IdeaItemSchema.extend({ asset_id: z.string().min(1) })),
});
export type GamePlan = z.infer<typeof GamePlanSchema>;
