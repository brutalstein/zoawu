import { z } from "zod";
import {
  IsoUtcTimestampSchema,
  NonNegativeMicrosSchema,
  SafeIdSchema,
  SchemaVersionSchema,
  Sha256HexSchema,
} from "./common.js";
import { BibleIdSchema } from "./bible.js";

export const TaskStateSchema = z.enum([
  "CREATED",
  "PLANNED",
  "APPROVAL_REQUIRED",
  "READY",
  "RUNNING",
  "VALIDATING",
  "RECOVERING",
  "PAUSED",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
]);
export type TaskState = z.infer<typeof TaskStateSchema>;

export const TaskInputRefSchema = z.object({
  asset_id: SafeIdSchema,
  revision: z.number().int().min(1),
});

/** A sync point: it lets later steps start and hands nothing on to them. */
export const GATE_CAPABILITY = "sync.check";
export const isGate = (task: { capability: string }) => task.capability === GATE_CAPABILITY;

/** A step that whoever began it also carries out, such as one of a mission. No worker may lease it, and it is not requeued from outside. */
export const RUN_CONTRACT = "run.v1";
export const isRun = (task: { output_contract: string }) => task.output_contract === RUN_CONTRACT;

export const TaskPolicySchema = z.object({
  cloud_allowed: z.boolean().default(false),
  max_cost_micros: NonNegativeMicrosSchema.default(0),
  max_attempts: z.number().int().min(1).max(10).default(2),
  requires_editor_lock: z.boolean().default(false),
  requires_approval: z.boolean().default(false),
});
export type TaskPolicy = z.infer<typeof TaskPolicySchema>;

export const TaskSchema = z.object({
  schema_version: SchemaVersionSchema,
  task_id: SafeIdSchema,
  project_id: SafeIdSchema,
  expected_project_revision: z.number().int().min(1),
  capability: z.string().min(1),
  depends_on: z.array(SafeIdSchema).default([]),
  inputs: z.array(TaskInputRefSchema).default([]),
  /** Production bible entries the step works from. */
  reads: z.array(BibleIdSchema).default([]),
  /** The revision of each read entry, recorded when the step was last leased. */
  read_revisions: z.record(z.string(), z.number().int().min(1)).default({}),
  payload: z.record(z.string(), z.unknown()).default({}),
  output_contract: z.string().min(1),
  policy: TaskPolicySchema,
  idempotency_key: z.string().min(1).max(200),
  state: TaskStateSchema,
  attempt: z.number().int().min(0).default(0),
  worker_id: z.string().nullable().default(null),
  lease_expires_at: IsoUtcTimestampSchema.nullable().default(null),
  stale: z.boolean().default(false),
  error_code: z.string().nullable().default(null),
  error_message: z.string().nullable().default(null),
  result: z.record(z.string(), z.unknown()).nullable().default(null),
  created_at: IsoUtcTimestampSchema,
  updated_at: IsoUtcTimestampSchema,
});
export type Task = z.infer<typeof TaskSchema>;

export const CreateTaskInputSchema = z.object({
  task_id: SafeIdSchema.optional(),
  project_id: SafeIdSchema,
  expected_project_revision: z.number().int().min(1),
  capability: z.string().min(1),
  depends_on: z.array(SafeIdSchema).default([]),
  inputs: z.array(TaskInputRefSchema).default([]),
  reads: z.array(BibleIdSchema).default([]),
  payload: z.record(z.string(), z.unknown()).default({}),
  output_contract: z.string().min(1).default("generic-result.v1"),
  policy: TaskPolicySchema.default({
    cloud_allowed: false,
    max_cost_micros: 0,
    max_attempts: 2,
    requires_editor_lock: false,
    requires_approval: false,
  }),
  idempotency_key: z.string().min(1).max(200),
});
/** What callers pass: fields with a default may be left out. */
export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>;

export const EvidenceRecordSchema = z.object({
  schema_version: SchemaVersionSchema,
  evidence_id: SafeIdSchema,
  project_id: SafeIdSchema,
  task_id: SafeIdSchema,
  input_hashes: z.array(Sha256HexSchema).default([]),
  output_hashes: z.array(Sha256HexSchema).default([]),
  engine_or_provider_version: z.string().min(1),
  policy_decision: z.enum(["allowed", "denied", "approved_by_user"]),
  cost_micros: NonNegativeMicrosSchema,
  passed: z.boolean(),
  summary: z.string().min(1),
  recorded_at: IsoUtcTimestampSchema,
});
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;

export const JobEventSchema = z.object({
  cursor: z.number().int().min(1),
  schema_version: SchemaVersionSchema,
  project_id: SafeIdSchema,
  task_id: SafeIdSchema.nullable(),
  event_type: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  created_at: IsoUtcTimestampSchema,
});
export type JobEvent = z.infer<typeof JobEventSchema>;
