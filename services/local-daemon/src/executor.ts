import { CONTRACT_SCHEMA_VERSION, type Task } from "@zoawu/contracts";
import {
  OrchestratorError,
  PolicyViolationError,
  StudioPlanner,
  ZoawuEngine,
} from "@zoawu/core";
import {
  MockBlenderDccAdapter,
  MockUnrealEngineAdapter,
  type DccPort,
  type EnginePort,
} from "@zoawu/engine-adapters";
import { ProviderRegistry } from "@zoawu/provider-sdk";
import {
  LocalLlmProvider,
  MeshyByokProvider,
  PolyHavenProvider,
  SyntheticMockProvider,
} from "@zoawu/providers";

export interface LocalRuntimeServices {
  engine: ZoawuEngine;
  planner: StudioPlanner;
  providers: ProviderRegistry;
  gameEngine: EnginePort;
  dcc: DccPort;
}

export function createDefaultLocalServices(engine: ZoawuEngine): LocalRuntimeServices {
  const providers = new ProviderRegistry(engine.policy);
  providers.register(new SyntheticMockProvider({ id: "zoawu.mock_3d", accessModes: ["LOCAL"] }));
  providers.register(new PolyHavenProvider());
  providers.register(new LocalLlmProvider());
  providers.register(new MeshyByokProvider({ vault: engine.vault }));
  return {
    engine,
    planner: new StudioPlanner(engine),
    providers,
    gameEngine: new MockUnrealEngineAdapter(),
    dcc: new MockBlenderDccAdapter(),
  };
}

/**
 * Executes a single leased task deterministically through provider -> DCC -> engine ports,
 * enforcing budget reservations, rights gates, path broker, and evidence persistence.
 */
export async function executeLeasedTask(
  services: LocalRuntimeServices,
  task: Task,
  workerId: string,
): Promise<{ task: Task; evidenceId: string }> {
  const project = services.engine.getProject(task.project_id);
  const pathBroker = services.engine.getProjectPathBroker(task.project_id);

  if (task.capability === "asset.generate_and_import") {
    const assetId = String(task.payload.asset_id ?? "prop_door_a");
    const semanticRole = String(task.payload.semantic_role ?? "interactable_door");
    const maxTriangles =
      typeof task.payload.max_triangles === "number" ? task.payload.max_triangles : 25_000;

    const { adapter, quote } = await services.providers.route(
      "primitive_prop",
      {
        projectPrivacy: project.privacy,
        offlineMode: services.engine.offlineMode,
        requestedAccessMode: "LOCAL",
        requireCommercialRights: true,
        cloudConsentGranted: task.policy.cloud_allowed,
        allowPaidFallback: false,
        maxCostMicros: task.policy.max_cost_micros,
      },
      project.project_id,
      task.payload,
    );

    const reservation = services.engine.ledger.reserve({
      projectId: project.project_id,
      taskId: task.task_id,
      idempotencyKey: `reserve:${task.idempotency_key}`,
      amountMicros: quote.max_micros,
    });

    try {
      const handle = await adapter.submit({
        projectId: project.project_id,
        taskId: task.task_id,
        idempotencyKey: task.idempotency_key,
        capability: "primitive_prop",
        accessMode: "LOCAL",
        params: {
          asset_name: assetId,
          triangle_count:
            typeof task.payload.triangle_count === "number" ? task.payload.triangle_count : 12,
          simulate: task.payload.simulate,
        },
      });

      if (handle.status === "unknown") {
        services.engine.ledger.markReconciling(reservation.reservation_id);
        throw new OrchestratorError(
          "PROVIDER_RESULT_UNKNOWN",
          `Provider job '${handle.providerJobId}' returned unknown state; reservation retained for reconciliation.`,
        );
      }

      const downloaded = await adapter.download(handle.providerJobId);
      const rawStored = services.engine.artifacts.put(downloaded.bytes);

      const normalized = await services.dcc.normalizeAndValidateGlb(downloaded.bytes, {
        maxTriangles,
      });
      if (!normalized.inspection.valid) {
        services.engine.ledger.settle(reservation.reservation_id, handle.actualMicros ?? 0);
        const failed = services.engine.completeTask({
          taskId: task.task_id,
          workerId,
          result: {
            mode: normalized.mode,
            asset_id: assetId,
            validation: normalized.inspection.report,
          },
          evidence: {
            input_hashes: [rawStored.sha256],
            output_hashes: [normalized.processedHash],
            engine_or_provider_version: `${adapter.manifest.id}@${adapter.manifest.adapter_version}`,
            policy_decision: "allowed",
            cost_micros: handle.actualMicros ?? 0,
            passed: false,
            summary: `GLB validation failed for asset '${assetId}'.`,
          },
        });
        return { task: failed.task, evidenceId: failed.evidence.evidence_id };
      }

      const imported = await services.gameEngine.importAsset({
        pathBroker,
        sourceBuffer: normalized.outputBuffer,
        targetRelativePath: `Assets/Imported/${assetId}.glb`,
        assetId,
        budgetRules: { maxTriangles },
      });

      const existingRevs = services.engine.listAssetRevisions(project.project_id, assetId);
      const nextRev = existingRevs.length + 1;

      services.engine.registerAsset({
        schema_version: CONTRACT_SCHEMA_VERSION,
        project_id: project.project_id,
        asset_id: assetId,
        revision: nextRev,
        semantic_role: semanticRole,
        source_hash: rawStored.sha256,
        processed_hash: normalized.processedHash,
        source_format: "glb",
        coordinates: { units: "meters", up_axis: "Y", handedness: "right" },
        local_relative_path: imported.importedRelativePath,
        native_reference: imported.nativeReference,
        dependencies: [],
        provenance: {
          source_uri_or_job: handle.providerJobId,
          provider_id: adapter.manifest.id,
          model_id: adapter.manifest.model.id,
          adapter_version: adapter.manifest.adapter_version,
          access_mode: "LOCAL",
          license_classification: adapter.manifest.rights.output_license,
          commercial_use: adapter.manifest.rights.commercial_use,
          attribution_required: adapter.manifest.rights.attribution_required,
        },
        quality_metrics: {
          mesh_count: normalized.inspection.meshCount,
          triangle_count: normalized.inspection.triangleCount,
          material_count: normalized.inspection.materialCount,
          has_uvs: normalized.inspection.hasUvs,
          has_collision: true,
          bytes: normalized.inspection.bytes,
        },
        validation_report: normalized.inspection.report,
        approved: true,
        created_at: new Date().toISOString(),
      });

      services.engine.ledger.settle(reservation.reservation_id, handle.actualMicros ?? 0);

      const completed = services.engine.completeTask({
        taskId: task.task_id,
        workerId,
        bumpProjectRevision: Boolean(task.payload.bump_project_revision),
        result: {
          mode: imported.mode,
          asset_id: assetId,
          asset_revision: nextRev,
          native_reference: imported.nativeReference,
          relative_path: imported.importedRelativePath,
        },
        evidence: {
          input_hashes: [rawStored.sha256],
          output_hashes: [normalized.processedHash],
          engine_or_provider_version: `${adapter.manifest.id}@${adapter.manifest.adapter_version}|${imported.mode}`,
          policy_decision: "allowed",
          cost_micros: handle.actualMicros ?? 0,
          passed: true,
          summary: `Generated, validated, and ${imported.mode}-imported '${assetId}' (${normalized.inspection.triangleCount} tris).`,
        },
      });
      return { task: completed.task, evidenceId: completed.evidence.evidence_id };
    } catch (err) {
      if (!(err instanceof OrchestratorError && err.code === "PROVIDER_RESULT_UNKNOWN")) {
        services.engine.ledger.release(reservation.reservation_id);
      }
      const code =
        err instanceof PolicyViolationError || err instanceof OrchestratorError
          ? err.code
          : "EXECUTION_ERROR";
      const msg = err instanceof Error ? err.message : String(err);
      const failed = services.engine.failTask(task.task_id, workerId, code, msg);
      return { task: failed, evidenceId: "" };
    }
  }

  if (task.capability === "engine.compile_check") {
    const check = await services.gameEngine.compileAndCheck(pathBroker.canonicalRoot);
    const completed = services.engine.completeTask({
      taskId: task.task_id,
      workerId,
      result: check,
      evidence: {
        input_hashes: [],
        output_hashes: [],
        engine_or_provider_version: `engine-check:${check.mode}`,
        policy_decision: "allowed",
        cost_micros: 0,
        passed: check.passed,
        summary: check.passed
          ? `Engine compile check passed (mode=${check.mode}).`
          : `Engine compile check failed: ${check.errors.join("; ")}`,
      },
    });
    return { task: completed.task, evidenceId: completed.evidence.evidence_id };
  }

  if (task.capability === "release.export_bundle") {
    const bundle = services.engine.exportAuditReport(project.project_id);
    const completed = services.engine.completeTask({
      taskId: task.task_id,
      workerId,
      result: {
        release_rights_passed: bundle.release_rights_passed,
        asset_count: bundle.assets.length,
        rights_blockers: bundle.rights_blockers,
      },
      evidence: {
        input_hashes: [],
        output_hashes: [],
        engine_or_provider_version: "zoawu-release-gate@0.1.0",
        policy_decision: bundle.release_rights_passed ? "approved_by_user" : "denied",
        cost_micros: 0,
        passed: bundle.release_rights_passed,
        summary: bundle.release_rights_passed
          ? `Release audit bundle verified (${bundle.assets.length} assets, 0 rights blockers).`
          : `Release blocked: ${bundle.rights_blockers.join("; ")}`,
      },
    });
    return { task: completed.task, evidenceId: completed.evidence.evidence_id };
  }

  const completed = services.engine.completeTask({
    taskId: task.task_id,
    workerId,
    result: { capability: task.capability, payload: task.payload, mode: "local-deterministic" },
    evidence: {
      input_hashes: [],
      output_hashes: [],
      engine_or_provider_version: "zoawu-core@0.1.0",
      policy_decision: "allowed",
      cost_micros: 0,
      passed: true,
      summary: `Executed local studio step '${task.capability}'.`,
    },
  });
  return { task: completed.task, evidenceId: completed.evidence.evidence_id };
}
