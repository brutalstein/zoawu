import { z } from "zod";
import { ForgeKitSchema, ForgeSpecSchema } from "./forge.js";
import { AssetProvenanceSchema, AssetRevisionSchema, AssetValidationReportSchema } from "./asset.js";
import { CreateProjectInputSchema, GddRevisionSchema, ProjectSchema } from "./project.js";
import { BibleEntrySchema } from "./bible.js";
import { CastDeskSchema, CastRecipeSchema } from "./cast.js";
import { CreateCrowdSchema, CrowdInputSchema, CrowdStockSchema } from "./crowd.js";
import { WorldDeskSchema, WorldRecipeSchema } from "./world.js";
import { ArcadeDesignSchema, ArcadeEvidenceSchema, ArcadeExportsSchema, BotActionSchema, BotObservationSchema } from "./arcade.js";
import { MissionSchema } from "./mission.js";
import { MusicCueSchema } from "./music.js";
import { SitePlanSchema } from "./site.js";
import { StorySchema } from "./story.js";
import { FilmDeskSchema, FilmRecipeSchema, SceneScoreSchema } from "./film.js";
import { GamePlanSchema, PlanIdeaSchema } from "./plan.js";
import {
  ApprovalSchema,
  BudgetReservationSchema,
  DoctorReportSchema,
  ProviderManifestSchema,
  QuoteSchema,
  UsageEventSchema,
} from "./provider.js";
import {
  CreateTaskInputSchema,
  EvidenceRecordSchema,
  JobEventSchema,
  TaskSchema,
} from "./task.js";

export * from "./common.js";
export * from "./project.js";
export * from "./asset.js";
export * from "./forge.js";
export * from "./plan.js";
export * from "./bible.js";
export * from "./cast.js";
export * from "./crowd.js";
export * from "./world.js";
export * from "./film.js";
export * from "./story.js";
export * from "./mission.js";
export * from "./music.js";
export * from "./site.js";
export * from "./task.js";
export * from "./provider.js";
export * from "./tools.js";
export * from "./handling.js";
export * from "./arcade.js";

export const CONTRACT_REGISTRY = {
  Project: ProjectSchema,
  ArcadeDesign: ArcadeDesignSchema,
  ArcadeExports: ArcadeExportsSchema,
  ArcadeEvidence: ArcadeEvidenceSchema,
  BotObservation: BotObservationSchema,
  BotAction: BotActionSchema,
  CreateProjectInput: CreateProjectInputSchema,
  GddRevision: GddRevisionSchema,
  AssetRevision: AssetRevisionSchema,
  AssetProvenance: AssetProvenanceSchema,
  AssetValidationReport: AssetValidationReportSchema,
  Task: TaskSchema,
  CreateTaskInput: CreateTaskInputSchema,
  EvidenceRecord: EvidenceRecordSchema,
  JobEvent: JobEventSchema,
  ProviderManifest: ProviderManifestSchema,
  Quote: QuoteSchema,
  BudgetReservation: BudgetReservationSchema,
  UsageEvent: UsageEventSchema,
  Approval: ApprovalSchema,
  DoctorReport: DoctorReportSchema,
  ForgeKit: ForgeKitSchema,
  ForgeSpec: ForgeSpecSchema,
  PlanIdea: PlanIdeaSchema,
  GamePlan: GamePlanSchema,
  BibleEntry: BibleEntrySchema,
  CastRecipe: CastRecipeSchema,
  CastDesk: CastDeskSchema,
  CreateCrowd: CreateCrowdSchema,
  CrowdInput: CrowdInputSchema,
  CrowdStock: CrowdStockSchema,
  WorldRecipe: WorldRecipeSchema,
  Story: StorySchema,
  Mission: MissionSchema,
  MusicCue: MusicCueSchema,
  SitePlan: SitePlanSchema,
  FilmRecipe: FilmRecipeSchema,
  FilmDesk: FilmDeskSchema,
  SceneScore: SceneScoreSchema,
  WorldDesk: WorldDeskSchema,
} as const;

export type ContractName = keyof typeof CONTRACT_REGISTRY;

/**
 * Generates Draft 2020-12 JSON Schemas for all versioned Zoawu contracts.
 */
export function exportJsonSchemas(): Record<ContractName, Record<string, unknown>> {
  const out = {} as Record<ContractName, Record<string, unknown>>;
  for (const [name, schema] of Object.entries(CONTRACT_REGISTRY)) {
    out[name as ContractName] = z.toJSONSchema(schema, {
      target: "draft-2020-12",
    }) as Record<string, unknown>;
  }
  return out;
}
