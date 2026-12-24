import { randomUUID } from "node:crypto";
import {
  checkedAddMicros,
  checkedSubMicros,
  CONTRACT_SCHEMA_VERSION,
  type AccessMode,
  type Approval,
  type BudgetReservation,
  type CommercialUseStatus,
  type LicenseClassification,
  type PrivacyProfile,
  type ProviderManifest,
} from "@zoawu/contracts";
import type { ZoawuDatabase } from "../storage/db.js";

export class PolicyViolationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PolicyViolationError";
    this.code = code;
  }
}

const BLOCKED_LICENSES = new Set<LicenseClassification>([
  "unknown",
  "non_commercial",
  "gpl_copyleft",
  "polyform_shield",
]);

export interface RoutePolicyContext {
  projectPrivacy: PrivacyProfile;
  offlineMode: boolean;
  requestedAccessMode: AccessMode;
  requireCommercialRights: boolean;
  cloudConsentGranted: boolean;
  allowPaidFallback: boolean;
  maxCostMicros: number;
}

/**
 * Fail-closed policy broker enforcing local-first privacy, rights gates,
 * access-mode boundaries, and approval checks.
 */
export class PolicyBroker {
  evaluateProvider(
    manifest: ProviderManifest,
    ctx: RoutePolicyContext,
    estimatedCostMicros: number,
  ): { allowed: true } {
    if (manifest.status === "blocked" || manifest.status === "deprecated") {
      throw new PolicyViolationError(
        "PROVIDER_BLOCKED",
        `Provider '${manifest.id}' has status '${manifest.status}' and cannot be routed.`,
      );
    }

    if (!manifest.access_modes.includes(ctx.requestedAccessMode)) {
      if (!ctx.allowPaidFallback) {
        throw new PolicyViolationError(
          "ACCESS_MODE_MISMATCH",
          `Provider '${manifest.id}' does not support requested access mode '${ctx.requestedAccessMode}' (silent fallback denied).`,
        );
      }
    }

    const isRemoteMode =
      ctx.requestedAccessMode !== "LOCAL" && ctx.requestedAccessMode !== "MANUAL_IMPORT";

    if (isRemoteMode && (ctx.offlineMode || ctx.projectPrivacy === "local-only")) {
      throw new PolicyViolationError(
        "OFFLINE_POLICY_VIOLATION",
        `Remote access mode '${ctx.requestedAccessMode}' denied in local-only/offline profile.`,
      );
    }

    if (isRemoteMode && !ctx.cloudConsentGranted) {
      throw new PolicyViolationError(
        "CLOUD_CONSENT_REQUIRED",
        `Explicit cloud upload consent is required before invoking '${manifest.id}'.`,
      );
    }

    // Deny-by-default license and commercial rights gate
    if (BLOCKED_LICENSES.has(manifest.rights.code_license)) {
      throw new PolicyViolationError(
        "LICENSE_BLOCKED",
        `Provider '${manifest.id}' code license '${manifest.rights.code_license}' is excluded by policy.`,
      );
    }

    if (ctx.requireCommercialRights) {
      if (BLOCKED_LICENSES.has(manifest.rights.output_license)) {
        throw new PolicyViolationError(
          "OUTPUT_LICENSE_BLOCKED",
          `Provider '${manifest.id}' output license '${manifest.rights.output_license}' blocks commercial release.`,
        );
      }
      const commercial: CommercialUseStatus = manifest.rights.commercial_use;
      if (commercial !== "allowed" && commercial !== "allowed_with_attribution") {
        throw new PolicyViolationError(
          "COMMERCIAL_RIGHTS_UNVERIFIED",
          `Provider '${manifest.id}' commercial_use is '${commercial}' (deny-by-default).`,
        );
      }
    }

    if (
      ctx.requestedAccessMode === "MANAGED_CREDITS" &&
      manifest.rights.managed_resale !== "allowed"
    ) {
      throw new PolicyViolationError(
        "MANAGED_RESALE_UNVERIFIED",
        `Provider '${manifest.id}' does not have verified managed_resale permission.`,
      );
    }

    if (estimatedCostMicros > ctx.maxCostMicros) {
      throw new PolicyViolationError(
        "BUDGET_CAP_EXCEEDED",
        `Estimated cost ${estimatedCostMicros} micros exceeds cap ${ctx.maxCostMicros} micros.`,
      );
    }

    return { allowed: true };
  }

  evaluateAssetReleaseRights(
    license: LicenseClassification,
    commercialUse: CommercialUseStatus,
  ): { allowed: true } {
    if (BLOCKED_LICENSES.has(license)) {
      throw new PolicyViolationError(
        "ASSET_LICENSE_BLOCKED",
        `Asset license '${license}' blocks release.`,
      );
    }
    if (commercialUse !== "allowed" && commercialUse !== "allowed_with_attribution") {
      throw new PolicyViolationError(
        "ASSET_COMMERCIAL_USE_DENIED",
        `Asset commercial_use '${commercialUse}' blocks release.`,
      );
    }
    return { allowed: true };
  }

  verifyApproval(approval: Approval, requiredScope: Approval["scope"], costMicros: number, now = new Date()): void {
    if (approval.decision !== "APPROVED") {
      throw new PolicyViolationError(
        "APPROVAL_NOT_GRANTED",
        `Approval '${approval.approval_id}' decision is '${approval.decision}'.`,
      );
    }
    if (approval.scope !== requiredScope) {
      throw new PolicyViolationError(
        "APPROVAL_SCOPE_MISMATCH",
        `Approval scope '${approval.scope}' does not match required '${requiredScope}'.`,
      );
    }
    if (new Date(approval.expires_at).getTime() <= now.getTime()) {
      throw new PolicyViolationError(
        "APPROVAL_EXPIRED",
        `Approval '${approval.approval_id}' expired at ${approval.expires_at}.`,
      );
    }
    if (costMicros > approval.max_cost_micros) {
      throw new PolicyViolationError(
        "APPROVAL_BUDGET_EXCEEDED",
        `Cost ${costMicros} micros exceeds approved ceiling ${approval.max_cost_micros} micros.`,
      );
    }
  }
}

export interface ProjectBudgetSummary {
  project_id: string;
  currency: string;
  max_micros: number;
  reserved_micros: number;
  settled_micros: number;
  available_micros: number;
}

/**
 * Checked integer-micros reservation/settlement ledger backed by SQLite transactions.
 */
export class BudgetLedger {
  constructor(private readonly zdb: ZoawuDatabase) {}

  getSummary(projectId: string): ProjectBudgetSummary {
    const project = this.zdb.db
      .prepare("SELECT budget_currency, budget_max_micros FROM projects WHERE project_id = ?")
      .get(projectId) as { budget_currency: string; budget_max_micros: number } | undefined;
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const rows = this.zdb.db
      .prepare(
        "SELECT reserved_micros, settled_micros, state FROM budget_reservations WHERE project_id = ?",
      )
      .all(projectId) as Array<{
      reserved_micros: number;
      settled_micros: number;
      state: string;
    }>;

    let reserved = 0;
    let settled = 0;
    for (const row of rows) {
      if (row.state === "RESERVED" || row.state === "RECONCILING") {
        reserved = checkedAddMicros(reserved, row.reserved_micros);
      } else if (row.state === "SETTLED") {
        settled = checkedAddMicros(settled, row.settled_micros);
      }
    }

    const committed = checkedAddMicros(reserved, settled);
    const available =
      committed > project.budget_max_micros
        ? 0
        : checkedSubMicros(project.budget_max_micros, committed);

    return {
      project_id: projectId,
      currency: project.budget_currency,
      max_micros: project.budget_max_micros,
      reserved_micros: reserved,
      settled_micros: settled,
      available_micros: available,
    };
  }

  reserve(input: {
    projectId: string;
    taskId: string;
    idempotencyKey: string;
    amountMicros: number;
  }): BudgetReservation {
    if (!Number.isSafeInteger(input.amountMicros) || input.amountMicros < 0) {
      throw new RangeError(`Invalid reservation amount: ${input.amountMicros}`);
    }

    return this.zdb.transaction(() => {
      const existing = this.zdb.db
        .prepare(
          "SELECT * FROM budget_reservations WHERE project_id = ? AND idempotency_key = ?",
        )
        .get(input.projectId, input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        const reservation = this.mapRow(existing);
        if (reservation.task_id !== input.taskId || reservation.reserved_micros < input.amountMicros || reservation.state !== "RESERVED") {
          throw new PolicyViolationError("RESERVATION_CONFLICT", "The existing reservation cannot cover this request.");
        }
        return reservation;
      }
      const outstanding = this.zdb.db.prepare(
        `SELECT 1 FROM budget_reservations WHERE project_id = ? AND task_id = ?
         AND (state IN ('RESERVED', 'RECONCILING') OR (state = 'SETTLED' AND reserved_micros > 0)) LIMIT 1`,
      ).get(input.projectId, input.taskId);
      if (outstanding) {
        throw new PolicyViolationError("RESERVATION_CONFLICT", "This task already has an outstanding reservation or a settled charge.");
      }

      const summary = this.getSummary(input.projectId);
      if (input.amountMicros > summary.available_micros) {
        throw new PolicyViolationError(
          "INSUFFICIENT_PROJECT_BUDGET",
          `Cannot reserve ${input.amountMicros} micros; only ${summary.available_micros} micros available.`,
        );
      }

      const now = new Date().toISOString();
      const reservationId = `res_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      this.zdb.db
        .prepare(
          `INSERT INTO budget_reservations
           (reservation_id, project_id, task_id, idempotency_key, currency, reserved_micros, settled_micros, refunded_micros, state, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'RESERVED', ?, ?)`,
        )
        .run(
          reservationId,
          input.projectId,
          input.taskId,
          input.idempotencyKey,
          summary.currency,
          input.amountMicros,
          now,
          now,
        );

      const created = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown>;
      return this.mapRow(created);
    });
  }

  settle(reservationId: string, actualMicros: number, providerJobId?: string | null): BudgetReservation {
    if (!Number.isSafeInteger(actualMicros) || actualMicros < 0) {
      throw new RangeError(`Invalid settlement amount: ${actualMicros}`);
    }

    return this.zdb.transaction(() => {
      const row = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`Reservation not found: ${reservationId}`);

      const current = this.mapRow(row);
      if (current.state === "SETTLED") {
        // Idempotent settlement guard: never double-charge
        return current;
      }
      if (current.state !== "RESERVED" && current.state !== "RECONCILING") {
        throw new Error(`Cannot settle reservation in state '${current.state}'.`);
      }
      if (actualMicros > current.reserved_micros) {
        throw new PolicyViolationError(
          "SETTLEMENT_EXCEEDS_RESERVE",
          `Actual cost ${actualMicros} exceeds reserved ${current.reserved_micros} micros.`,
        );
      }

      const refunded = checkedSubMicros(current.reserved_micros, actualMicros);
      const now = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE budget_reservations
           SET settled_micros = ?, refunded_micros = ?, state = 'SETTLED', provider_job_id = COALESCE(?, provider_job_id), updated_at = ?
           WHERE reservation_id = ?`,
        )
        .run(actualMicros, refunded, providerJobId ?? null, now, reservationId);

      const updated = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown>;
      return this.mapRow(updated);
    });
  }

  release(reservationId: string, { reconciled = false } = {}): BudgetReservation {
    return this.zdb.transaction(() => {
      const row = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown> | undefined;
      if (!row) throw new Error(`Reservation not found: ${reservationId}`);

      const current = this.mapRow(row);
      if (current.state === "RELEASED") return current;
      if (current.state === "SETTLED") {
        throw new Error("Cannot release an already settled reservation.");
      }
      if (current.state === "RECONCILING" && !reconciled) {
        throw new PolicyViolationError("RECONCILIATION_REQUIRED", "Reconcile this reservation before releasing it.");
      }

      const now = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE budget_reservations
           SET refunded_micros = reserved_micros, state = 'RELEASED', updated_at = ?
           WHERE reservation_id = ?`,
        )
        .run(now, reservationId);

      const updated = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown>;
      return this.mapRow(updated);
    });
  }

  reconcileTaskReservations(projectId: string, taskId: string): number {
    return Number(this.zdb.db.prepare(
      `UPDATE budget_reservations SET state = 'RECONCILING', updated_at = ?
       WHERE project_id = ? AND task_id = ? AND state = 'RESERVED'`,
    ).run(new Date().toISOString(), projectId, taskId).changes);
  }

  markReconciling(reservationId: string, providerJobId?: string | null): BudgetReservation {
    return this.zdb.transaction(() => {
      const now = new Date().toISOString();
      this.zdb.db
        .prepare(
          `UPDATE budget_reservations
           SET state = 'RECONCILING', provider_job_id = COALESCE(?, provider_job_id), updated_at = ?
           WHERE reservation_id = ? AND state IN ('RESERVED', 'RECONCILING')`,
        )
        .run(providerJobId ?? null, now, reservationId);
      const updated = this.zdb.db
        .prepare("SELECT * FROM budget_reservations WHERE reservation_id = ?")
        .get(reservationId) as Record<string, unknown> | undefined;
      if (!updated) throw new Error(`Reservation not found: ${reservationId}`);
      return this.mapRow(updated);
    });
  }

  private mapRow(row: Record<string, unknown>): BudgetReservation {
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      reservation_id: String(row.reservation_id),
      project_id: String(row.project_id),
      task_id: String(row.task_id),
      idempotency_key: String(row.idempotency_key),
      currency: String(row.currency),
      reserved_micros: Number(row.reserved_micros),
      settled_micros: Number(row.settled_micros),
      refunded_micros: Number(row.refunded_micros),
      state: row.state as BudgetReservation["state"],
      ...(row.provider_job_id != null && { provider_job_id: String(row.provider_job_id) }),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }
}
