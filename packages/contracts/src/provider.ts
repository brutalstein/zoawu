import { z } from "zod";
import {
  AccessModeSchema,
  CommercialUseStatusSchema,
  CurrencyCodeSchema,
  IsoUtcTimestampSchema,
  LicenseClassificationSchema,
  NonNegativeMicrosSchema,
  SafeIdSchema,
  SchemaVersionSchema,
} from "./common.js";

export const ProviderManifestSchema = z.object({
  schema_version: SchemaVersionSchema,
  id: SafeIdSchema,
  provider: z.string().min(1),
  adapter_version: z.string().min(1),
  status: z.enum([
    "candidate",
    "documented",
    "sandbox_pass",
    "production_pass",
    "deprecated",
    "blocked",
  ]),
  capabilities: z.array(z.string().min(1)).min(1),
  access_modes: z.array(AccessModeSchema).min(1),
  auth: z.object({
    type: z.enum(["none", "api_key", "local_agent", "oauth_official"]),
    secret_ref: z.string().nullable(),
  }),
  model: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    sunset_at: IsoUtcTimestampSchema.nullable().default(null),
  }),
  formats: z.object({
    inputs: z.array(z.string().min(1)),
    outputs: z.array(z.string().min(1)),
  }),
  price: z.object({
    currency: CurrencyCodeSchema,
    unit: z.string().min(1),
    amount_micros: NonNegativeMicrosSchema.nullable(),
    source_url: z.string().url(),
    checked_at: IsoUtcTimestampSchema.nullable(),
  }),
  rights: z.object({
    code_license: LicenseClassificationSchema,
    output_license: LicenseClassificationSchema,
    commercial_use: CommercialUseStatusSchema,
    attribution_required: z.boolean(),
    managed_resale: z.enum(["allowed", "disallowed", "unknown"]).default("unknown"),
  }),
  data_policy: z.object({
    retention: z.string().default("unknown"),
    training_opt_out: z.enum(["yes", "no", "unknown"]).default("unknown"),
  }),
});
export type ProviderManifest = z.infer<typeof ProviderManifestSchema>;

export const QuoteSchema = z.object({
  schema_version: SchemaVersionSchema,
  quote_id: SafeIdSchema,
  project_id: SafeIdSchema,
  provider_id: SafeIdSchema,
  access_mode: AccessModeSchema,
  capability: z.string().min(1),
  currency: CurrencyCodeSchema,
  estimated_micros: NonNegativeMicrosSchema,
  max_micros: NonNegativeMicrosSchema,
  pricing_version: z.string().min(1),
  expires_at: IsoUtcTimestampSchema,
  created_at: IsoUtcTimestampSchema,
});
export type Quote = z.infer<typeof QuoteSchema>;

export const BudgetReservationSchema = z.object({
  schema_version: SchemaVersionSchema,
  reservation_id: SafeIdSchema,
  project_id: SafeIdSchema,
  task_id: SafeIdSchema,
  idempotency_key: z.string().min(1),
  currency: CurrencyCodeSchema,
  reserved_micros: NonNegativeMicrosSchema,
  settled_micros: NonNegativeMicrosSchema,
  refunded_micros: NonNegativeMicrosSchema,
  state: z.enum(["RESERVED", "SETTLED", "RELEASED", "RECONCILING"]),
  provider_job_id: z.string().nullable().optional(),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type BudgetReservation = z.infer<typeof BudgetReservationSchema>;

export const UsageEventSchema = z.object({
  schema_version: SchemaVersionSchema,
  usage_id: SafeIdSchema,
  project_id: SafeIdSchema,
  task_id: SafeIdSchema,
  provider_id: SafeIdSchema,
  access_mode: AccessModeSchema,
  provider_job_id: z.string().nullable(),
  currency: CurrencyCodeSchema,
  actual_micros: NonNegativeMicrosSchema,
  recorded_at: IsoUtcTimestampSchema,
});
export type UsageEvent = z.infer<typeof UsageEventSchema>;

export const ApprovalSchema = z.object({
  schema_version: SchemaVersionSchema,
  approval_id: SafeIdSchema,
  project_id: SafeIdSchema,
  task_id: SafeIdSchema.nullable(),
  scope: z.enum(["spend", "cloud_upload", "destructive_edit", "plugin_install", "publish"]),
  max_cost_micros: NonNegativeMicrosSchema.default(0),
  decision: z.enum(["PENDING", "APPROVED", "DENIED", "EXPIRED"]),
  actor: z.string().min(1),
  reason: z.string().min(1),
  expires_at: IsoUtcTimestampSchema,
  created_at: IsoUtcTimestampSchema,
  decided_at: IsoUtcTimestampSchema.nullable(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const DoctorCheckSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["os", "hardware", "toolchain", "engine", "dcc", "security"]),
  status: z.enum(["ok", "warn", "missing", "blocked"]),
  summary: z.string().min(1),
  detail: z.string().optional(),
});

export const DoctorReportSchema = z.object({
  schema_version: SchemaVersionSchema,
  checked_at: IsoUtcTimestampSchema,
  platform: z.string().min(1),
  arch: z.string().min(1),
  node_version: z.string().min(1),
  offline_ready: z.boolean(),
  checks: z.array(DoctorCheckSchema),
});
export type DoctorReport = z.infer<typeof DoctorReportSchema>;
