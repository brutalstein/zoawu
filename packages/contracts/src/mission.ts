import { z } from "zod";
import { CastIdSchema } from "./cast.js";
import { HexColorSchema } from "./forge.js";

/**
 * What is played in a place: who is there and what they do all day, where one may be and as whom, what can be
 * used, and what has to happen. The ZoawuPlay plugin plays it as it stands. Lengths are cm, `yaw` is in degrees,
 * and a place stands on the ground.
 */
const Length = z.number().min(-2e6).max(2e6);
const At = z.tuple([Length, Length, Length]);
const Yaw = z.number().min(-3600).max(3600);
const Name = z.string().trim().min(1).max(60);
const Line = z.string().trim().max(240);
const Id = CastIdSchema;

export const MissionOutfitSchema = z.object({
  id: Id,
  name: Name.describe("what the player reads, such as Head of Security"),
  look: z.string().trim().max(400).describe("what it is made of, for whoever dresses the people"),
  colour: HexColorSchema,
});

export const MissionZoneSchema = z.object({
  id: Id,
  name: Name,
  at: At.describe("middle of its floor"),
  size: z.tuple([z.number().min(50).max(2e6), z.number().min(50).max(2e6), z.number().min(50).max(2e5)]),
  yaw: Yaw.default(0),
  rule: z.enum(["public", "private", "hostile"]).describe("private: they ask somebody to leave. hostile: they shoot"),
  allows: z.array(Id).max(40).describe("outfits that may be here"),
});

export const MissionSpotSchema = z.object({
  id: Id,
  at: At,
  yaw: Yaw,
  act: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/).describe("what somebody does here"),
  seat: z.boolean().default(false).describe("before a seat: whoever comes here sits down, whatever they do"),
  blends: z.array(Id).max(20).default([]).describe("outfits in which the hero passes for one of those who work here"),
});

const Stop = z.object({
  spot: Id,
  seconds: z.number().min(1).max(600),
  says: Line.default(""),
});
export const MissionPersonSchema = z.object({
  id: Id,
  name: Name,
  role: z.enum(["target", "guard", "staff", "guest"]),
  outfit: Id,
  look: z.string().trim().max(300).default("").describe("sex, age, origin, face, hair, build"),
  route: z.array(Stop).max(24).describe("their round, over and over"),
  armed: z.boolean().default(false),
  knows: z.array(Id).max(20).default([]).describe("outfits whose wearers they know by face"),
  carries: z.array(Id).max(6).default([]),
  guards: Id.optional().describe("the person they never leave"),
});
export type MissionPerson = z.infer<typeof MissionPersonSchema>;

export const ITEM_KINDS = ["pistol", "wire", "coin", "poison", "key", "tool", "clue"] as const;
export const MissionThingSchema = z.object({
  id: Id,
  name: Name,
  kind: z.enum([...ITEM_KINDS, "door", "container", "outfit", "trap", "switch", "exit"]),
  at: At,
  yaw: Yaw.default(0),
  /** A static mesh of the game. Without one it can be used where it stands, and is not seen. */
  mesh: z.string().max(206).regex(/^\/(?:Game|Engine)(?:\/[A-Za-z0-9_-]+)+(?:\.[A-Za-z0-9_-]+)?$/).optional(),
  scale: z.number().min(0.01).max(100).default(1),
  needs: Id.optional().describe("the item that somebody must have"),
  does: z.string().max(41).default("").describe("trap: poison, crush, shock, drown or blast. outfit: its id"),
  spot: Id.optional().describe("trap: where the target stands when it works"),
  illegal: z.boolean().default(false).describe("nobody may see it being used"),
  count: z.number().int().min(1).max(20).default(1),
  silenced: z.boolean().default(false),
  says: Line.default("").describe("what the player reads after using it"),
  size: z.tuple([z.number().min(20).max(1000), z.number().min(2).max(100), z.number().min(20).max(1000)]).optional().describe("door: width, thickness, height"),
});
export type MissionThing = z.infer<typeof MissionThingSchema>;

/** `has:item`, `wears:outfit`, `used:thing`, `hid:person`, `dead:person` or `near:spot`. */
export const MissionFactSchema = z.string().regex(/^(has|wears|used|hid|dead|near):[a-z0-9][a-z0-9-]{0,40}$/);

export const MissionStorySchema = z.object({
  id: Id,
  name: Name,
  steps: z.array(z.object({
    say: Line.min(1).describe("what the player should do now"),
    when: MissionFactSchema.describe("what is true when it is done"),
    then: z.object({ person: Id, spot: Id }).optional().describe("somebody who goes somewhere because of it"),
  })).min(1).max(10),
});

export const MissionGoalSchema = z.object({
  id: Id,
  say: Line.min(1),
  when: z.union([MissionFactSchema, z.literal("left")]),
  optional: z.boolean().default(false),
});

const once = (list: ReadonlyArray<{ id: string }>) => new Set(list.map(({ id }) => id)).size === list.length;
export const MissionSchema = z.object({
  title: Name,
  /** The place of `world/` that it is played in. */
  place: Id,
  briefing: z.string().trim().min(1).max(600),
  hero: z.object({ person: Id, name: Name, outfit: Id, look: z.string().trim().max(300).default("") }),
  start: z.object({ at: At, yaw: Yaw }),
  start_with: z.array(Id).max(8),
  outfits: z.array(MissionOutfitSchema).min(1).max(40).refine(once, "Two outfits have the same id."),
  zones: z.array(MissionZoneSchema).max(120).refine(once, "Two zones have the same id."),
  spots: z.array(MissionSpotSchema).min(1).max(400).refine(once, "Two spots have the same id."),
  people: z.array(MissionPersonSchema).min(1).max(200).refine(once, "Two people have the same id."),
  things: z.array(MissionThingSchema).max(300).refine(once, "Two things have the same id."),
  stories: z.array(MissionStorySchema).max(12),
  goals: z.array(MissionGoalSchema).min(1).max(12),
  /** Where people rather walk than through what grows. */
  paths: z.array(z.object({ a: At, b: At, wide: z.number().min(50).max(2000) })).max(400).default([]),
});
export type Mission = z.infer<typeof MissionSchema>;
export const MissionProblemSchema = z.object({ where: z.string(), say: z.string() });
export type MissionProblem = z.infer<typeof MissionProblemSchema>;
