import { z } from "zod";
import {
  CurrencyCodeSchema,
  EngineIdSchema,
  IsoUtcTimestampSchema,
  NonNegativeMicrosSchema,
  PrivacyProfileSchema,
  SafeIdSchema,
  SchemaVersionSchema,
} from "./common.js";
import { GamePlanSchema } from "./plan.js";

export const ProjectEngineSpecSchema = z.object({
  id: EngineIdSchema,
  version: z.string().min(1).default("probe-required"),
});

export const ProjectTargetSpecSchema = z.object({
  platform: z.enum(["windows-x64", "linux-x64", "macos-arm64"]).default("windows-x64"),
  resolution: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([1920, 1080]),
  fps_goal: z.number().int().min(15).max(240).default(60),
});

export const ProjectBudgetSpecSchema = z.object({
  currency: CurrencyCodeSchema,
  max_micros: NonNegativeMicrosSchema.default(0),
});

export const ProjectSchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: SafeIdSchema,
  name: z.string().min(1).max(120),
  revision: z.number().int().min(1),
  engine: ProjectEngineSpecSchema,
  target: ProjectTargetSpecSchema,
  root_handle: z.string().min(1),
  privacy: PrivacyProfileSchema.default("local-only"),
  budget: ProjectBudgetSpecSchema,
  gdd_revision: z.number().int().min(0).default(0),
  style_revision: z.number().int().min(0).default(0),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectInputSchema = z.object({
  project_id: SafeIdSchema.optional(),
  name: z.string().min(1).max(120),
  engine: ProjectEngineSpecSchema.default({ id: "unreal", version: "probe-required" }),
  target: ProjectTargetSpecSchema.default({
    platform: "windows-x64",
    resolution: [1920, 1080],
    fps_goal: 60,
  }),
  root_path: z.string().min(1),
  privacy: PrivacyProfileSchema.default("local-only"),
  budget: ProjectBudgetSpecSchema.default({ currency: "USD", max_micros: 0 }),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const GddRevisionSchema = z.object({
  schema_version: SchemaVersionSchema,
  project_id: SafeIdSchema,
  gdd_revision: z.number().int().min(1),
  title: z.string().min(1),
  genre: z.string().min(1),
  core_loop: z.string().min(1),
  controls: z.array(z.string().min(1)).min(1),
  acceptance_scenarios: z.array(z.string().min(1)).min(1),
  approved_by_user: z.boolean().default(false),
  /** The words the plan was made from, and the plan as approved. */
  brief: z.string().optional(),
  plan: GamePlanSchema.optional(),
  created_at: IsoUtcTimestampSchema,
});
export type GddRevision = z.infer<typeof GddRevisionSchema>;
