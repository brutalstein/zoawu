import { z } from "zod";
import { CastIdSchema } from "./cast.js";
import { HexColorSchema } from "./forge.js";
import { ITEM_KINDS } from "./mission.js";

/**
 * A mission as somebody thinks of it, with no measure in it: which houses there are and what each room is for, who is
 * where and does what, what lies where. `packages/core/src/site.ts` measures it out into a place and its mission.
 * Every field is always there, with an empty string for nothing: the strictest of the minds takes no other shape.
 */
const Id = CastIdSchema;
const OrNone = z.union([z.literal(""), CastIdSchema]);
const Name = z.string().trim().min(1).max(60);
const Line = z.string().trim().max(240);
const Rule = z.enum(["public", "private", "hostile"]);

export const SITE_SIDES = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;
export const ROOM_USES = ["lobby", "living", "dining", "bar", "bedroom", "office", "library", "spa", "gym", "kitchen", "staff", "security", "storage", "laundry", "bathroom"] as const;
export type RoomUse = (typeof ROOM_USES)[number];
export const GROUND_USES = ["beach", "pool", "bar", "garden", "dock", "dining", "yard"] as const;
export type GroundUse = (typeof GROUND_USES)[number];
export const SITE_ACTS = ["stand", "talk", "drink", "eat", "sit", "rest", "type", "phone", "valve", "search", "use"] as const;
export type SiteAct = (typeof SITE_ACTS)[number];

export const SiteRoomSchema = z.object({
  id: Id,
  name: Name,
  use: z.enum(ROOM_USES),
  area: z.number().min(6).max(160).describe("square metres"),
  storey: z.number().int().min(0).max(1).describe("0 on the ground, 1 above it"),
  rule: Rule.describe("private: they ask somebody to leave. hostile: they shoot"),
  allows: z.array(Id).max(20).describe("outfits that may be here"),
  key: OrNone.describe("the item that opens its door, or empty"),
});
export const SiteBuildingSchema = z.object({
  id: Id,
  name: Name,
  stands: z.enum(["inland", "beach", "water"]),
  side: z.enum(SITE_SIDES).describe("the side of the land that it stands on"),
  roof: z.enum(["thatch", "flat"]).describe("thatch: pitched, laid with what the land has, such as straw, slate or clay tiles"),
  row: z.number().int().min(1).max(9).describe("in the water: how many of the same stand along its jetty. Nobody plays in the others. Else 1"),
  rooms: z.array(SiteRoomSchema).min(1).max(16),
});
export type SiteBuilding = z.infer<typeof SiteBuildingSchema>;
export const SiteGroundSchema = z.object({
  id: Id,
  name: Name,
  use: z.enum(GROUND_USES),
  side: z.enum(SITE_SIDES),
  rule: Rule,
  allows: z.array(Id).max(20),
});
export type SiteGround = z.infer<typeof SiteGroundSchema>;

const Stop = z.object({
  in: Id.describe("a room or a ground"),
  act: z.enum(SITE_ACTS),
  seconds: z.number().min(5).max(300),
  says: Line.describe("what they say there, or empty"),
});
export const SitePersonSchema = z.object({
  id: Id,
  name: Name,
  role: z.enum(["target", "guard", "staff", "guest"]),
  outfit: Id,
  look: z.string().trim().max(300).describe("sex, age, origin, face, hair, build"),
  round: z.array(Stop).max(12).describe("where they go and what they do there, over and over"),
  armed: z.boolean(),
  knows: z.array(Id).max(20).describe("outfits whose wearers they know by face, so that the player cannot fool them: a few people for each outfit, the target none"),
  carries: z.array(Id).max(6).describe("items"),
  guards: OrNone.describe("the person they never leave, or empty"),
});

export const SiteThingSchema = z.object({
  id: Id,
  name: Name,
  kind: z.enum([...ITEM_KINDS, "container", "outfit", "trap", "switch", "exit"]),
  in: Id.describe("the room or ground where it is"),
  by: z.union([z.literal(""), z.enum(SITE_ACTS)]).describe("trap: what the target does there when it works; else empty"),
  needs: OrNone.describe("the item that somebody must have to use it, or empty"),
  does: z.string().max(41).describe("trap: poison, crush, shock, drown or blast. outfit: its id. Else empty"),
  illegal: z.boolean().describe("nobody may see it being used"),
  silenced: z.boolean(),
  count: z.number().int().min(1).max(20),
  says: Line.describe("what the player reads after using it, or empty"),
});

const Fact = z.string().max(64).describe("has:item, wears:outfit, used:thing, hid:person or dead:person");
export const SitePlanSchema = z.object({
  title: Name,
  briefing: z.string().trim().min(1).max(600),
  land: z.object({
    look: z.enum(["tropical", "northern", "mediterranean"]).describe("tropical: white sand and palms; northern: a cold shore of firs, pebbles, slate and painted planks; mediterranean: dry hills, white walls and clay tiles"),
    size: z.number().min(200).max(1200).describe("metres from end to end at the most; it is made no larger than what stands on it needs"),
    hills: z.number().min(0).max(1),
    hour: z.number().min(0).max(24),
    clouds: z.number().min(0).max(1),
    wind: z.number().min(0).max(15).describe("metres a second"),
  }),
  buildings: z.array(SiteBuildingSchema).min(1).max(12),
  grounds: z.array(SiteGroundSchema).max(12),
  outfits: z.array(z.object({ id: Id, name: Name, look: z.string().trim().max(400), colour: HexColorSchema })).min(1).max(20),
  hero: z.object({ name: Name, outfit: Id, look: z.string().trim().max(300).default("").describe("as for people"), start: Id.describe("the ground where the player begins"), start_with: z.array(Id).max(8) }),
  people: z.array(SitePersonSchema).min(1).max(80),
  things: z.array(SiteThingSchema).max(120),
  stories: z.array(z.object({
    id: Id,
    name: Name,
    steps: z.array(z.object({
      say: Line.min(1).describe("what the player should do now"),
      when: Fact,
      who: OrNone.describe("somebody who goes somewhere because of it, or empty"),
      in: OrNone.describe("where they go, or empty"),
      act: z.union([z.literal(""), z.enum(SITE_ACTS)]),
    })).min(1).max(10),
  })).max(12),
  goals: z.array(z.object({ id: Id, say: Line.min(1), when: Fact.describe("a fact as in stories, or left"), optional: z.boolean() })).min(1).max(12),
});
export type SitePlan = z.infer<typeof SitePlanSchema>;
