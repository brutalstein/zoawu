import { z } from "zod";
import {
  AccessModeSchema,
  CommercialUseStatusSchema,
  IsoUtcTimestampSchema,
  LicenseClassificationSchema,
  SafeIdSchema,
  SchemaVersionSchema,
  Sha256HexSchema,
} from "./common.js";

export const AssetCoordinateSpecSchema = z.object({
  units: z.enum(["meters", "centimeters"]).default("meters"),
  up_axis: z.enum(["Y", "Z"]).default("Y"),
  handedness: z.enum(["right", "left"]).default("right"),
});

export const AssetQualityMetricsSchema = z.object({
  mesh_count: z.number().int().min(0),
  triangle_count: z.number().int().min(0),
  material_count: z.number().int().min(0),
  has_uvs: z.boolean().default(true),
  has_collision: z.boolean().default(false),
  bytes: z.number().int().min(0),
  bounds_m: z.tuple([z.number(), z.number(), z.number()]).optional(),
});

export const AssetValidationReportSchema = z.object({
  passed: z.boolean(),
  checks: z.array(
    z.object({
      id: z.string().min(1),
      passed: z.boolean(),
      detail: z.string().min(1),
    }),
  ),
  checked_at: IsoUtcTimestampSchema,
});
export type AssetValidationReport = z.infer<typeof AssetValidationReportSchema>;

export const AssetProvenanceSchema = z.object({
  source_uri_or_job: z.string().min(1),
  provider_id: z.string().min(1),
  model_id: z.string().min(1),
  adapter_version: z.string().min(1),
  access_mode: AccessModeSchema,
  license_classification: LicenseClassificationSchema,
  commercial_use: CommercialUseStatusSchema,
  attribution_required: z.boolean(),
  license_source_url: z.string().url().optional(),
  seed: z.number().int().optional(),
});
export type AssetProvenance = z.infer<typeof AssetProvenanceSchema>;

export const AssetRevisionSchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: SafeIdSchema,
  asset_id: SafeIdSchema,
  revision: z.number().int().min(1),
  semantic_role: z.string().min(1),
  source_hash: Sha256HexSchema,
  processed_hash: Sha256HexSchema,
  source_format: z.enum(["glb", "gltf", "fbx", "blend", "png", "wav", "uasset", "json"]),
  coordinates: AssetCoordinateSpecSchema,
  local_relative_path: z.string().min(1),
  native_reference: z.string().optional(),
  dependencies: z.array(SafeIdSchema).default([]),
  /** Content-addressed WebP render of the processed mesh. */
  preview_hash: Sha256HexSchema.optional(),
  lods: z
    .array(
      z.object({
        level: z.number().int().min(1),
        hash: Sha256HexSchema,
        triangle_count: z.number().int().min(1),
      }),
    )
    .default([]),
  /** Generator inputs that reproduce this revision. */
  recipe: z.record(z.string(), z.unknown()).optional(),
  provenance: AssetProvenanceSchema,
  quality_metrics: AssetQualityMetricsSchema,
  validation_report: AssetValidationReportSchema,
  approved: z.boolean().default(false),
  created_at: IsoUtcTimestampSchema,
});
export type AssetRevision = z.infer<typeof AssetRevisionSchema>;
