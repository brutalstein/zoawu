import { z } from "zod";

/**
 * A person of the cast: what `workers/unreal/cast.py` makes and photographs.
 * Inside a part the names are the engine's own property names, so a part takes any of them.
 * What becomes a path, a command or a number of pictures is held tight here.
 */
export const CastIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "Use a-z, 0-9 and -, 41 characters at most.");
const PropertyNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const LibraryItemSchema = z.string().max(200).regex(/^(?:[A-Za-z0-9_]+|(?:\/[A-Za-z0-9_-]+){2,}(?:\.[A-Za-z0-9_-]+)?)$/);
const VectorSchema = z.tuple([z.number().min(-1e5).max(1e5), z.number().min(-1e5).max(1e5), z.number().min(-1e5).max(1e5)]);
const PropertiesSchema = z.record(PropertyNameSchema, z.json());

/** Hands on the clay: everything within `radius` cm of a landmark follows `move`, less the farther away it is. */
export const CastTouchSchema = z.object({
  why: z.string().max(200).optional(),
  at: z.union([z.number().int().min(0).max(500), VectorSchema]),
  radius: z.number().min(0).max(12).optional(),
  move: z.tuple([z.number().min(-4).max(4), z.number().min(-4).max(4), z.number().min(-4).max(4)]),
});
export type CastTouch = z.infer<typeof CastTouchSchema>;

export const CastLightSchema = z.object({
  why: z.string().max(200).optional(),
  class: z.string().regex(/^(Backdrop|DirectionalLight|PointLight|RectLight|SkyAtmosphere|SkyLight|SpotLight)$/),
  part: z.string().regex(/^(DirectionalLight|PointLight|RectLight|SkyAtmosphere|SkyLight|SpotLight)Component$/).optional(),
  at: VectorSchema.optional(),
  aim: VectorSchema.optional(),
  turn: VectorSchema.optional(),
  scale: VectorSchema.optional(),
  set: PropertiesSchema.optional(),
});
export type CastLight = z.infer<typeof CastLightSchema>;

const PixelsSchema = z.number().int().min(64).max(7680);
/** The camera by meaning, from the person's eyes: bearing in degrees, lens in mm, the rest in cm. */
export const CastViewSchema = z.object({
  look: CastIdSchema,
  motion: CastIdSchema.optional(),
  /** Second of the motion that a still shows, or where a film starts. */
  at: z.number().min(0).max(600).optional(),
  bearing: z.number().min(-360).max(360).optional(),
  height: z.number().min(-300).max(300).optional(),
  distance: z.number().min(15).max(2000),
  look_at: VectorSchema.optional(),
  lens: z.number().min(8).max(600).optional(),
  aperture: z.number().min(0.7).max(32).optional(),
  focus_nearer: z.number().min(-500).max(500).optional(),
  size: z.tuple([PixelsSchema, PixelsSchema]),
  settle: z.number().int().min(0).max(600).optional(),
  delay: z.number().min(0).max(10).optional(),
  grade: PropertiesSchema.optional(),
});
export type CastView = z.infer<typeof CastViewSchema>;

export const CastShotSchema = CastViewSchema.extend({
  name: CastIdSchema,
  film: z.object({ seconds: z.number().min(0.1).max(120), rate: z.number().int().min(1).max(60).optional() }).optional(),
});
export type CastShot = z.infer<typeof CastShotSchema>;

/** Goes to the voice program as `--key value`, so no other key is let through. */
export const CastVoiceSchema = z.strictObject({
  instruction: z.string().trim().min(1).max(800),
  seed: z.number().int().min(0).max(2 ** 31 - 1),
  "cfg-scale": z.number().min(0.5).max(5).optional(),
});

export const CastSpeechSchema = z.looseObject({
  file: z.string().regex(/^voice\/[a-z0-9][a-z0-9-]{0,40}\.wav$/),
  says: z.string().trim().min(1).max(600),
  voice: CastVoiceSchema,
  set: PropertiesSchema.optional(),
  at: z.number().min(0).max(60).optional(),
  scale: z.record(z.string(), z.number().min(0).max(3)).optional(),
});

export const CastMotionSchema = z.looseObject({
  Face: LibraryItemSchema,
  Body: LibraryItemSchema,
  speech: CastSpeechSchema.optional(),
});
export type CastMotion = z.infer<typeof CastMotionSchema>;

/** A listing of Fab, as it goes into the names of files. */
export const FabIdSchema = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
/** One piece of clothing: the engine's asset, the listing it came from, and its own knobs, such as the colour of the cloth. */
export const CastPieceSchema = z.object({
  item: LibraryItemSchema.startsWith("/"),
  from: FabIdSchema.optional(),
  set: PropertiesSchema.optional(),
});
export type CastPiece = z.infer<typeof CastPieceSchema>;

export const CastRecipeSchema = z
  .looseObject({
    /** Name of the person's asset in the engine. */
    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,45}$/),
    body: z.record(z.string().regex(/^[a-z][a-z_/]{0,63}$/), z.number().min(-10).max(400)).optional(),
    face: z
      .looseObject({
        mix: z.record(LibraryItemSchema, z.number().min(0).max(1)).optional(),
        sculpt: z.array(CastTouchSchema).max(400).optional(),
      })
      .optional(),
    head: PropertiesSchema.optional(),
    skin: PropertiesSchema.optional(),
    eyes: PropertiesSchema.optional(),
    makeup: PropertiesSchema.optional(),
    wear: z.record(PropertyNameSchema, z.object({ item: LibraryItemSchema, set: PropertiesSchema.optional() })).optional(),
    clothes: z.array(CastPieceSchema).max(16).optional(),
    rig: PropertiesSchema.optional(),
    textures: z.object({ size: z.enum(["RES2K", "RES4K", "RES8K"]) }).optional(),
    eyes_at: z.array(z.number().int().min(0).max(500)).max(16).optional(),
    looks: z.record(CastIdSchema, z.array(CastLightSchema).max(24)),
    shots: z.array(CastShotSchema).max(60),
    motions: z.record(CastIdSchema, CastMotionSchema).optional(),
    /** How they sound in the scenes of the game. */
    voice: CastVoiceSchema.optional(),
  })
  .superRefine((recipe, ctx) => {
    const names = new Set<string>();
    for (const [i, shot] of recipe.shots.entries()) {
      const wrong = (message: string) => ctx.addIssue({ code: "custom", path: ["shots", i], message });
      if (names.has(shot.name)) wrong(`There are two shots called ${shot.name}.`);
      names.add(shot.name);
      if (!recipe.looks[shot.look]) wrong(`${shot.name} wants the light ${shot.look}, which does not exist.`);
      if (shot.motion && !recipe.motions?.[shot.motion]) wrong(`${shot.name} wants the motion ${shot.motion}, which does not exist.`);
      if (shot.film && !shot.motion) wrong(`${shot.name} is a film without a motion.`);
    }
  });
export type CastRecipe = z.infer<typeof CastRecipeSchema>;

/** What the Studio asks of an open editor, next to the recipe. The file going away means: close. */
export const CastDeskSchema = z.object({
  view: CastViewSchema.nullable(),
  /** Shot name to the number of the order. A number that is gone again is an order taken back. */
  make: z.record(CastIdSchema, z.number().int().min(1)),
  /** What is asked of Fab. A new number is a new order. */
  fab: z
    .object({
      look: z.object({ n: z.number().int(), words: z.string().trim().max(120), more: z.boolean() }).optional(),
      fetch: z.record(FabIdSchema, z.number().int()).optional(),
      sign: z.number().int().optional(),
    })
    .optional(),
});
export type CastDesk = z.infer<typeof CastDeskSchema>;
