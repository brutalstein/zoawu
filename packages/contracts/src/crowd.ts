import { z } from "zod";
import { CastIdSchema, CastPieceSchema, CastRecipeSchema } from "./cast.js";
import { HexColorSchema } from "./forge.js";

const Share = z.number().min(0).max(1);
const Age = z.enum(["young-adult", "adult", "older-adult"]);
const Part = z.enum(["upper", "legs", "feet"]);
const fit = { slot: z.enum(["outfit", ...Part.options]), warmth: Share.optional(), formality: Share.optional() };
const item = CastPieceSchema.shape.item;

export const GarmentSchema = z.object({
  item,
  name: z.string(),
  from: CastPieceSchema.shape.from,
  knobs: z.record(z.string(), z.unknown()).nullish(),
  slot: fit.slot.optional(),
  warmth: fit.warmth,
  formality: fit.formality,
});
export type Garment = z.infer<typeof GarmentSchema>;

export const CrowdProfileSchema = z.object({
  /** Zero is light or casual, one is warm or formal. */
  warmth: Share.optional(),
  formality: Share.optional(),
  palette: z.array(HexColorSchema).min(1).max(16).optional(),
  ages: z.partialRecord(Age, Share).optional(),
});

const CrowdPlanSchema = z.object({
  bases: z.array(z.object({ recipe: CastRecipeSchema, age: Age.optional() })).min(1).max(32),
  count: z.number().int().min(1).max(200),
  seed: z.number().int().min(0).max(0xffffffff),
  profile: CrowdProfileSchema,
});
const HairItem = z.string().regex(/^WI_Hair_[A-Za-z0-9_]+$/).max(200);
export const CrowdInputSchema = CrowdPlanSchema.extend({
  wardrobe: z.array(GarmentSchema),
  hair: z.array(HairItem),
});
export type CrowdInput = z.infer<typeof CrowdInputSchema>;

const StockId = CastIdSchema.max(27);
export const CreateCrowdSchema = CrowdPlanSchema.extend({
  id: StockId,
  /** Coverage and fit for pieces already on this computer. */
  garments: z.array(z.object({ item, ...fit })).max(200).optional(),
});
export type CreateCrowd = z.infer<typeof CreateCrowdSchema>;
export type CrowdProfile = z.infer<typeof CrowdProfileSchema>;
export const CrowdStockSchema = z.object({
  version: z.literal(1),
  id: StockId,
  seed: CrowdPlanSchema.shape.seed,
  profile: CrowdProfileSchema,
  distinct: z.number().int().min(1).max(200),
  people: z.array(z.object({ base: z.number().int().min(0).max(31), recipe: CastRecipeSchema })).min(1).max(200),
});
export type CrowdStock = z.infer<typeof CrowdStockSchema>;
