import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { CONTRACT_SCHEMA_VERSION, PlanIdeaSchema, type Project, type Task } from "@zoawu/contracts";
import {
  OrchestratorError,
  PolicyViolationError,
  StudioPlanner,
  synthesizeSounds,
  writeFileAtomicSync,
  ZoawuEngine,
} from "@zoawu/core";
import {
  discoverBlenderExecutable,
  MockBlenderDccAdapter,
  MockUnrealEngineAdapter,
  RealBlenderDccAdapter,
  RealUnityEngineAdapter,
  type DccPort,
  type EnginePort,
  type SliceStep,
} from "@zoawu/engine-adapters";
import { ProviderRegistry, type ProviderAdapter } from "@zoawu/provider-sdk";
import {
  ForgeProvider,
  loadForgeKits,
  LocalLlmProvider,
  MeshyByokProvider,
  PolyHavenProvider,
  SyntheticMockProvider,
} from "@zoawu/providers";

const SOUND_DIR = "Assets/Zoawu/Audio";

export interface LocalRuntimeServices {
  /** "mock" never touches Blender or an engine; its results are labelled as such. */
  mode: "live" | "mock";
  engine: ZoawuEngine;
  planner: StudioPlanner;
  providers: ProviderRegistry;
  localLlm: LocalLlmProvider;
  engineFor(project: Project): EnginePort;
  /** Turns a new, empty project folder into a native engine project where that is supported. */
  prepareProject(project: Project): void;
  dcc: DccPort;
}

/** Deterministic services for tests and for machines without Blender. */
export function createDefaultLocalServices(engine: ZoawuEngine): LocalRuntimeServices {
  const mockEngine = new MockUnrealEngineAdapter();
  const localLlm = new LocalLlmProvider();
  return {
    mode: "mock",
    engine,
    planner: new StudioPlanner(engine, loadForgeKits()),
    providers: createProviders(
      engine,
      new SyntheticMockProvider({ id: "zoawu.mock_3d", accessModes: ["LOCAL"] }),
      localLlm,
    ),
    localLlm,
    engineFor: () => mockEngine,
    prepareProject: () => undefined,
    dcc: new MockBlenderDccAdapter(),
  };
}

/**
 * Real Blender generation, plus the real Unity adapter for projects that are Unity projects.
 * Falls back to the labelled mock set when Blender is absent or ZOAWU_MOCK=1.
 */
export function createLiveLocalServices(engine: ZoawuEngine): LocalRuntimeServices {
  const blender = discoverBlenderExecutable().executable;
  const mock = createDefaultLocalServices(engine);
  if (!blender || process.env.ZOAWU_MOCK === "1") return mock;

  const unity = new RealUnityEngineAdapter();
  return {
    mode: "live",
    engine,
    planner: mock.planner,
    providers: createProviders(engine, new ForgeProvider(blender), mock.localLlm),
    localLlm: mock.localLlm,
    engineFor: (project) => {
      const root = engine.getProjectPathBroker(project.project_id).canonicalRoot;
      const isUnityProject = existsSync(path.join(root, "ProjectSettings", "ProjectVersion.txt"));
      return project.engine.id === "unity" && isUnityProject ? unity : mock.engineFor(project);
    },
    prepareProject: (project) => {
      const pathBroker = engine.getProjectPathBroker(project.project_id);
      const root = pathBroker.canonicalRoot;
      const empty = !existsSync(root) || readdirSync(root).length === 0;
      if (project.engine.id !== "unity" || !empty || unity.listInstallations().length === 0) return;
      unity.createNativeUnityProject({ pathBroker, includeUnityMcp: false });
    },
    dcc: new RealBlenderDccAdapter({ blenderExecutable: blender }),
  };
}

function createProviders(
  engine: ZoawuEngine,
  propProvider: ProviderAdapter,
  localLlm: LocalLlmProvider,
): ProviderRegistry {
  const providers = new ProviderRegistry(engine.policy);
  providers.register(propProvider);
  providers.register(new PolyHavenProvider());
  providers.register(localLlm);
  providers.register(new MeshyByokProvider({ vault: engine.vault }));
  return providers;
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
  // Blender and Unity runs outlive the 30 s lease.
  const beat = setInterval(() => {
    try {
      services.engine.heartbeat(task.task_id, workerId);
    } catch {
      clearInterval(beat); // canceled or taken over
    }
  }, 10_000);
  try {
    return await runTask(services, task, workerId);
  } catch (err) {
    return failFrom(services, task, workerId, err);
  } finally {
    clearInterval(beat);
  }
}

async function runTask(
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

    const reserve = (idempotencyKey: string) =>
      services.engine.ledger.reserve({
        projectId: project.project_id,
        taskId: task.task_id,
        idempotencyKey,
        amountMicros: quote.max_micros,
      });
    let reservation = reserve(`reserve:${task.idempotency_key}`);
    // An earlier attempt failed and was refunded in full.
    if (reservation.state === "RELEASED") {
      reservation = reserve(`reserve:${task.idempotency_key}:${task.attempt}`);
    }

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
          forge: task.payload.forge,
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

      // Throws when the task was canceled or taken over while Blender ran, before any project file changes.
      services.engine.heartbeat(task.task_id, workerId);

      const imported = await services.engineFor(project).importAsset({
        pathBroker,
        sourceBuffer: normalized.outputBuffer,
        targetRelativePath: `Assets/Imported/${assetId}.glb`,
        assetId,
        budgetRules: { maxTriangles },
      });

      const lods = (normalized.lods ?? []).map((lod) => {
        const target = pathBroker.resolveRelative(`Assets/Imported/${assetId}_LOD${lod.level}.glb`);
        writeFileAtomicSync(target, lod.buffer);
        return {
          level: lod.level,
          triangle_count: lod.triangleCount,
          hash: services.engine.artifacts.put(lod.buffer).sha256,
        };
      });
      services.engine.artifacts.put(normalized.outputBuffer);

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
        preview_hash: normalized.preview
          ? services.engine.artifacts.put(normalized.preview).sha256
          : undefined,
        lods,
        recipe: task.payload.forge as Record<string, unknown> | undefined,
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
          has_collision: false,
          bytes: normalized.inspection.bytes,
          bounds_m: normalized.boundsM,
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
          model_mode: normalized.mode,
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
      return failFrom(services, task, workerId, err);
    }
  }

  if (task.capability === "design.style_bible") {
    const relative = "Assets/Zoawu/style-bible.json";
    const { colors, lighting_kelvin } = task.payload;
    writeFileAtomicSync(
      pathBroker.resolveRelative(relative),
      `${JSON.stringify({ colors, lighting_kelvin }, null, 2)}\n`,
    );
    return finishWithFiles(services, task, workerId, [relative], "Wrote the style bible.");
  }

  if (task.capability === "audio.synthesize") {
    const folder = pathBroker.resolveRelative(SOUND_DIR);
    const sounds = synthesizeSounds(PlanIdeaSchema.shape.ambience.parse(task.payload.ambience));
    // The background sound of an earlier plan must not stay. Unity's .meta files do, so references hold.
    if (!sounds.has("ambience")) for (const f of ["ambience.wav", "ambience.wav.meta"]) rmSync(path.join(folder, f), { force: true });
    const outputs = [...sounds].map(([name, bytes]) => {
      const relative = `${SOUND_DIR}/${name}.wav`;
      writeFileAtomicSync(pathBroker.resolveRelative(relative), Buffer.from(bytes));
      return relative;
    });
    return finishWithFiles(services, task, workerId, outputs, `Synthesized ${outputs.length} sounds.`, {
      license: "cc0_1_0",
    });
  }

  const nativeEngine = services.engineFor(project);
  const sliceStep = sliceStepOf(task);
  if (task.capability === "level.graybox_room" && task.payload.level) {
    writeFileAtomicSync(
      pathBroker.resolveRelative("Assets/Zoawu/game-plan.json"),
      `${JSON.stringify(task.payload.level, null, 2)}\n`,
    );
  }
  if (sliceStep && nativeEngine.buildSlice) {
    try {
      const built = await nativeEngine.buildSlice(sliceStep, pathBroker);
      const frames = built.frames.map((file) => ({
        file,
        hash: services.engine.artifacts.put(readFileSync(pathBroker.resolveRelative(file))).sha256,
      }));
      const summary =
        sliceStep === "package"
          ? "Unity packaged the game and it played itself from intro to ending."
          : `Unity wrote ${built.outputs.join(", ")}.`;
      const recording = built.recording && {
        file: built.recording,
        hash: services.engine.artifacts.put(readFileSync(pathBroker.resolveRelative(built.recording))).sha256,
      };
      return finishWithFiles(services, task, workerId, built.outputs, summary, { mode: built.mode, frames, recording });
    } catch (err) {
      return failFrom(services, task, workerId, err);
    }
  }

  if (task.capability === "engine.compile_check") {
    let check: Awaited<ReturnType<EnginePort["compileAndCheck"]>>;
    try {
      check = await nativeEngine.compileAndCheck(pathBroker.canonicalRoot);
    } catch (err) {
      return failFrom(services, task, workerId, err);
    }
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
    if (task.depends_on.some((id) => services.engine.getTask(id).stale)) {
      const err = new Error("The build is out of date. Run the steps before this one again, then approve.");
      return failFrom(services, task, workerId, err);
    }
    const bundle = services.engine.exportAuditReport(project.project_id);
    const outputs = bundle.release_rights_passed ? ["Release/audit.json", "Release/NOTICES.txt"] : [];
    const files: Array<{ file: string; bytes: number }> = [];
    if (bundle.release_rights_passed) {
      // Revisions come in order, so the last one per asset is the one in the game.
      const shipped = [...new Map(bundle.assets.map((asset) => [asset.asset_id, asset])).values()];
      const notices = shipped.map(
        ({ asset_id, revision, provenance: p }) =>
          `${asset_id} r${revision}: ${p.provider_id}, ${p.license_classification}, commercial use ${p.commercial_use}`,
      );
      if (existsSync(pathBroker.resolveRelative(SOUND_DIR))) {
        notices.push(`${SOUND_DIR}: synthesized by Zoawu, cc0_1_0, commercial use yes`);
      }
      writeFileAtomicSync(pathBroker.resolveRelative("Release/audit.json"), JSON.stringify(bundle, null, 2));
      writeFileAtomicSync(
        pathBroker.resolveRelative("Release/NOTICES.txt"),
        `${project.name}\n\nAssets\n${notices.join("\n")}\n`,
      );
      if (nativeEngine.exportRelease) {
        const title = services.planner.getLatestGdd(project.project_id)?.title ?? project.name;
        let archives: string[];
        try {
          archives = await nativeEngine.exportRelease(pathBroker, { title, notices: `Assets\n${notices.join("\n")}` });
        } catch (err) {
          return failFrom(services, task, workerId, err);
        }
        const sums: string[] = [];
        for (const file of archives) {
          const abs = pathBroker.resolveRelative(file);
          const hash = createHash("sha256");
          for await (const chunk of createReadStream(abs)) hash.update(chunk as Buffer);
          sums.push(`${hash.digest("hex")}  ${path.basename(file)}`);
          files.push({ file, bytes: statSync(abs).size });
        }
        writeFileAtomicSync(pathBroker.resolveRelative("Release/SHA256SUMS.txt"), `${sums.join("\n")}\n`);
        outputs.push(...archives, "Release/SHA256SUMS.txt");
      }
    }
    const completed = services.engine.completeTask({
      taskId: task.task_id,
      workerId,
      result: {
        release_rights_passed: bundle.release_rights_passed,
        asset_count: bundle.assets.length,
        rights_blockers: bundle.rights_blockers,
        outputs,
        files,
      },
      evidence: {
        input_hashes: [],
        output_hashes: [],
        engine_or_provider_version: "zoawu-release-gate@0.1.0",
        policy_decision: bundle.release_rights_passed ? "approved_by_user" : "denied",
        cost_micros: 0,
        passed: bundle.release_rights_passed,
        summary: bundle.release_rights_passed
          ? `Release audit bundle verified (${bundle.assets.length} assets, 0 rights blockers).${files.length > 0 ? " The exported project was rebuilt on its own and that build was played to its ending." : ""}`
          : `Release blocked: ${bundle.rights_blockers.join("; ")}`,
      },
    });
    return { task: completed.task, evidenceId: completed.evidence.evidence_id };
  }

  const completed = services.engine.completeTask({
    taskId: task.task_id,
    workerId,
    result: { capability: task.capability, payload: task.payload, mode: "recorded" },
    evidence: {
      input_hashes: [],
      output_hashes: [],
      engine_or_provider_version: "zoawu-core@0.1.0",
      policy_decision: "allowed",
      cost_micros: 0,
      passed: true,
      summary: `Recorded plan step '${task.capability}'. No engine output was produced.`,
    },
  });
  return { task: completed.task, evidenceId: completed.evidence.evidence_id };
}

function sliceStepOf(task: Task): SliceStep | undefined {
  if (task.capability === "engine.prepare_project") return "prepare";
  if (task.capability === "level.graybox_room") return "scene";
  if (task.capability === "cinematic.author_sequence") return "sequence";
  if (task.capability === "engine.compile_check" && task.payload.package_and_play) return "package";
  return undefined;
}

/** Completes a step whose proof is the files it left in the project. */
function finishWithFiles(
  services: LocalRuntimeServices,
  task: Task,
  workerId: string,
  outputs: string[],
  summary: string,
  extra: Record<string, unknown> = {},
): { task: Task; evidenceId: string } {
  const pathBroker = services.engine.getProjectPathBroker(task.project_id);
  const completed = services.engine.completeTask({
    taskId: task.task_id,
    workerId,
    result: { mode: "files", outputs, ...extra },
    evidence: {
      input_hashes: [],
      output_hashes: outputs.map((file) =>
        createHash("sha256").update(readFileSync(pathBroker.resolveRelative(file))).digest("hex"),
      ),
      engine_or_provider_version: extra.mode === "real" ? "unity:real" : "zoawu-core@0.1.0",
      policy_decision: "allowed",
      cost_micros: 0,
      passed: true,
      summary,
    },
  });
  return { task: completed.task, evidenceId: completed.evidence.evidence_id };
}

function failFrom(
  services: LocalRuntimeServices,
  task: Task,
  workerId: string,
  err: unknown,
): { task: Task; evidenceId: string } {
  const current = services.engine.getTask(task.task_id);
  // Canceled, or already back in line, while the program was still running.
  if (current.state !== "RUNNING" || current.worker_id !== workerId) return { task: current, evidenceId: "" };
  const code =
    err instanceof PolicyViolationError || err instanceof OrchestratorError
      ? err.code
      : "EXECUTION_ERROR";
  const msg = err instanceof Error ? err.message : String(err);
  return { task: services.engine.failTask(task.task_id, workerId, code, msg), evidenceId: "" };
}
