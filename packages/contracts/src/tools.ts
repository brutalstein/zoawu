import { z } from "zod";
import { SafeIdSchema } from "./common.js";

/** What a tool is there for. The Studio shows them in this order. */
export const ToolGroupSchema = z.enum(["mind", "skill", "engine", "make", "library", "voice", "music", "film", "ship"]);
export type ToolGroup = z.infer<typeof ToolGroupSchema>;

/**
 * `off` is a tool that works but sends something away from this computer, and that nobody has
 * allowed yet, or a skill that its owner turned off. `sign_in` waits for the owner's own login in the tool itself.
 */
export const ToolStateSchema = z.enum(["ready", "off", "sign_in", "stopped", "missing"]);
export type ToolState = z.infer<typeof ToolStateSchema>;

export const ToolStatusSchema = z.object({
  id: SafeIdSchema,
  name: z.string(),
  group: ToolGroupSchema,
  /** One sentence for the person: what the Studio does with it. */
  does: z.string(),
  state: ToolStateSchema,
  version: z.string().optional(),
  /** Anything the person should know: how to sign in, which plan pays for it. */
  note: z.string().optional(),
  /** What leaves this computer while it is on. Tools without this work offline. */
  sends: z.string().optional(),
  /** The maker's page to get it from. */
  get: z.string().url(),
  /** What the button that brings it to `ready` says. Without one the page above is the way. */
  action: z.string().optional(),
  /** What the removal button says. */
  removal: z.string().optional(),
  kit: z.object({
    bytes: z.number().int().positive(),
    progress: z.object({ done: z.number().int().nonnegative(), problem: z.string().optional() }).optional(),
  }).optional(),
});
export type ToolStatus = z.infer<typeof ToolStatusSchema>;

/** Something that Zoawu keeps on this computer beside the games, and can delete when its owner says so. */
export const StockItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["program", "pack", "model", "leftover"]),
  about: z.string(),
  /** Does the work of the Studio ask for it? */
  needed: z.boolean(),
  /** How it comes back. */
  back: z.string(),
  /** What becomes free when it goes. Nothing while it is still being measured. */
  bytes: z.number().nullable(),
  /** What stays, because games hold the same files. */
  shared: z.number().nullable(),
});
export type StockItem = z.infer<typeof StockItemSchema>;
export const StockSchema = z.object({
  items: z.array(StockItemSchema),
  /** How much room the programs take, by the id of the tool. */
  programs: z.record(z.string(), z.number()),
  measuring: z.boolean(),
});
export type Stock = z.infer<typeof StockSchema>;

/** How strongly a game asks for something, from 0 (not at all) to 3 (it stands or falls with it). */
const Need = z.number().int().min(0).max(3);
export const GameReadingSchema = z.object({
  /** Such as `third-person stealth action`. */
  kind: z.string().trim().min(1).max(60),
  view: z.enum(["first", "third", "fixed", "side", "top"]),
  space: z.enum(["room", "building", "open"]),
  people: Need.describe("0 nobody, 1 seen from afar, 2 in play, 3 faces in close-up"),
  realism: Need.describe("0 stylized and simple, 3 as close to a photograph as a game gets"),
  speech: Need.describe("0 no words, 3 acted scenes with voices"),
  film: Need.describe("0 no scenes, 3 directed film scenes"),
  combat: Need.describe("0 none, 3 the core of play"),
  /** Projects from before light games have no word on it. */
  light: Need.default(0).describe("3 a light game: hypercasual, 2D, puzzle, arcade, cards, or made for a phone. 0 a world to walk through with lifelike people"),
});
export type GameReading = z.infer<typeof GameReadingSchema>;
export type GameNeed = "people" | "realism" | "speech" | "film" | "combat" | "light";

/** What the Studio works with for one game: how it was read, and one tool per craft. */
export const ToolsetSchema = z.object({
  reading: GameReadingSchema,
  picks: z.record(SafeIdSchema, SafeIdSchema),
});
export type Toolset = z.infer<typeof ToolsetSchema>;
