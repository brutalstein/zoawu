import { z } from "zod";
import { CastIdSchema } from "./cast.js";

/**
 * A place of the game: what `workers/unreal/world.py` builds, and what the player walks around in.
 * Lengths are cm, turns are degrees as pitch, yaw, roll. `at` is where the middle of a thing stands on the ground.
 */
const Length = z.number().min(-2e6).max(2e6);
const At = z.tuple([Length, Length, Length]);
const Degrees = z.number().min(-3600).max(3600);
const Share = z.number().min(0).max(1);
/** The library's own name of a scan. `#2` is the third model of a file that holds several. */
export const ScanIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}(#\d{1,3})?$/);
const SurfaceIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/);
const PropertiesSchema = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), z.json());

const piece = {
  id: CastIdSchema,
  at: At,
  turn: z.tuple([Degrees, Degrees, Degrees]).optional(),
};
const body = {
  /** The player and other things pass through it when false. */
  solid: z.boolean().optional(),
  /** Falls, rolls and can be pushed around. */
  loose: z.boolean().optional(),
};
const Times = z.number().min(0.01).max(1000);
const Size = z.tuple([z.number().min(0).max(1e6), z.number().min(0).max(1e6), z.number().min(0).max(1e6)]);

export const WorldPieceSchema = z.discriminatedUnion("what", [
  z.object({ ...piece, ...body, what: z.literal("scan"), scan: ScanIdSchema, size: Times.optional() }),
  z.object({
    ...piece,
    ...body,
    what: z.literal("shape"),
    shape: z.enum(["box", "ball", "pillar", "cone", "sheet"]),
    size: Size,
    surface: SurfaceIdSchema.optional(),
    /** Width of one repeat of the surface. */
    tile: z.number().min(10).max(10_000).optional(),
  }),
  z.object({
    ...piece, ...body, what: z.literal("asset"), asset: z.string().max(206).regex(/^\/Game(?:\/[A-Za-z0-9_-]+)+(?:\.[A-Za-z0-9_-]+)?$/), size: Times.optional(),
    /** Unscaled mesh dimensions in cm, when known to the recipe author. */
    bounds: Size.optional(),
  }),
  z.object({
    ...piece,
    what: z.literal("light"),
    light: z.enum(["bulb", "spot", "panel"]),
    lumens: z.number().min(0).max(1e7),
    kelvin: z.number().min(1000).max(15_000).optional(),
    colour: z.tuple([Share, Share, Share]).optional(),
    reach: z.number().min(10).max(50_000).optional(),
    cone: z.number().min(1).max(80).optional(),
    wide: z.number().min(1).max(5000).optional(),
    tall: z.number().min(1).max(5000).optional(),
    /** The visible fixture this light comes from, when named explicitly. */
    source: CastIdSchema.optional(),
    set: PropertiesSchema.optional(),
  }),
  z.object({ ...piece, what: z.literal("start") }),
]);
export type WorldPiece = z.infer<typeof WorldPieceSchema>;

export const WorldSkySchema = z.object({
  /** Degrees over the horizon. Below it is night, with a moon. */
  sun_height: z.number().min(-90).max(90),
  sun_bearing: z.number().min(-360).max(360),
  clouds: Share,
  fog: Share,
  rain: Share,
  wet: Share,
  wind: z.number().min(0).max(40),
  wind_bearing: z.number().min(-360).max(360),
  exposure: z.number().min(-6).max(6),
  warmth: z.number().min(2000).max(15_000),
  /** Resolved together for a drawn sky. Older recipes can still use the worker defaults. */
  lighting: z.object({
    sun_lux: z.number().min(0).max(120_000),
    sun_kelvin: z.number().min(2000).max(15_000),
    moon_lux: z.number().min(0).max(1),
    sky_gain: Share,
    exposure_bias: z.number().min(-9).max(6),
  }).optional(),
  /** The engine's own names, for whatever is not above. */
  grade: PropertiesSchema.optional(),
});
export type WorldSky = z.infer<typeof WorldSkySchema>;

export const WorldEyeSchema = z.object({ at: At, to: At });
export type WorldEye = z.infer<typeof WorldEyeSchema>;
export const WorldShotSchema = WorldEyeSchema.extend({
  name: CastIdSchema,
  lens: z.number().min(8).max(600).optional(),
  aperture: z.number().min(0.7).max(32).optional(),
});

export const MAX_PIECES = 2000;
const WorldFindingSchema = z.object({
  code: z.enum(["overlap", "floating", "blocked_way", "sealed_room", "no_source", "sparse", "scale", "dark", "light_budget"]),
  say: z.string(),
  pieces: z.array(CastIdSchema).max(MAX_PIECES),
  repair: z.object({
    action: z.enum(["move", "clear", "open", "add_source", "dress", "resize", "light", "reduce"]),
    at: At.optional(),
  }),
});
export type WorldFinding = z.infer<typeof WorldFindingSchema>;

const WorldReviewSchema = z.object({
  findings: z.array(WorldFindingSchema),
  repaired: z.array(WorldFindingSchema),
  more: z.number().int().nonnegative(),
  film: z.object({
    /** Sampled clear floor near the action, in square metres. */
    open_floor: z.number().nonnegative(),
    /** Consecutive clear cells along x, expressed as the centres of the first and last cells. */
    floor_rows: z.array(z.object({ from: At, to: At })),
    floor_step: z.number().positive(),
    marks: z.array(z.object({ at: At, lamps: z.array(CastIdSchema), lux: z.number().nonnegative() })),
    sight_lines: z.array(WorldEyeSchema),
  }),
});
export type WorldReview = z.infer<typeof WorldReviewSchema>;

export const WorldRecipeSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    sky: WorldSkySchema,
    pieces: z.array(WorldPieceSchema).max(MAX_PIECES),
    view: WorldEyeSchema.optional(),
    shots: z.array(WorldShotSchema).max(60).optional(),
    review: WorldReviewSchema.optional(),
  })
  .superRefine((world, ctx) => {
    const names = new Set<string>();
    for (const [i, { id }] of world.pieces.entries()) {
      if (names.has(id)) ctx.addIssue({ code: "custom", path: ["pieces", i], message: `There are two pieces called ${id}.` });
      names.add(id);
    }
  });
export type WorldRecipe = z.infer<typeof WorldRecipeSchema>;

/** What the Studio asks of the open place. A number that is new makes an ask new, even when it says the same. */
export const WorldDeskSchema = z.object({
  select: z.array(CastIdSchema).max(MAX_PIECES).optional(),
  look: z.union([WorldEyeSchema.extend({ number: z.number() }), z.object({ piece: CastIdSchema, number: z.number() })]).optional(),
  /** A finger in the picture, 0 to 1 from its top left. `down` picks, `move` carries what was picked, `up` lets go. */
  hand: z
    .object({
      phase: z.enum(["down", "move", "up", "ask"]),
      x: Share,
      y: Share,
      /** Quarter turns and heights that the wheel and the keys add while a thing is carried. */
      turn: Degrees.optional(),
      lift: z.number().min(-1e5).max(1e5).optional(),
      number: z.number(),
    })
    .optional(),
  /** Things that stand in each other go apart, each to the nearest free place. */
  apart: z.number().optional(),
  play: z.boolean().optional(),
  make: z.record(CastIdSchema, z.number().int().min(1)).optional(),
});
export type WorldDesk = z.infer<typeof WorldDeskSchema>;
