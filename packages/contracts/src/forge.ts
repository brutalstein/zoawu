import { z } from "zod";

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected a #RRGGBB color.");
const SizeSchema = z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]);

/** One parametric prop in `workers/dcc/kits.json`, shared by the Blender worker and the Studio. */
export const ForgeKitSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  role: z.string().min(1),
  size_m: SizeSchema,
  max_triangles: z.number().int().positive(),
  keywords: z.array(z.string().min(1)),
  defaults: z.object({
    paint: HexColorSchema,
    accent: HexColorSchema,
    glow: HexColorSchema,
    wear: z.number().min(0).max(1),
  }),
});
export type ForgeKit = z.infer<typeof ForgeKitSchema>;

/** Generator inputs. Omitted fields use the kit defaults. */
export const ForgeSpecSchema = z.object({
  kit: z.string().min(1),
  size_m: SizeSchema.optional(),
  paint: HexColorSchema.optional(),
  accent: HexColorSchema.optional(),
  glow: HexColorSchema.optional(),
  wear: z.number().min(0).max(1).optional(),
  seed: z.number().int().min(0).max(9999).optional(),
  texture_px: z.union([z.literal(512), z.literal(1024), z.literal(2048)]).optional(),
});
export type ForgeSpec = z.infer<typeof ForgeSpecSchema>;
