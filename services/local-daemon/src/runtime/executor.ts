import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  CONTRACT_SCHEMA_VERSION,
  GATE_CAPABILITY,
  LanguageSchema,
  type BibleEntryBody,
  type BibleKind,
  type Project,
  type Task,
} from "@zoawu/contracts";
import {
  cameraPath,
  cameraProblems,
  OrchestratorError,
  PolicyViolationError,
  cuesOf,
  StudioPlanner,
  subtitleProblems,
  synthesizeSounds,
  syncProblems,
  wordFile,
  writeFileAtomicSync,
  ZoawuEngine,
  type CameraPath,
  type Level,
} from "@zoawu/core";
import {
  discoverBlenderExecutable,
  RealBlenderDccAdapter,
  RealUnityEngineAdapter,
  RealUnrealEngineAdapter,
  type DccPort,
  type EnginePort,
  type SliceStep,
} from "@zoawu/engine-adapters";
import { ProviderRegistry, type ProviderAdapter, type ProviderJobHandle } from "@zoawu/provider-sdk";
import {
  ForgeProvider,
  loadForgeKits,
  LocalLlmProvider,
  AtlasByokProvider,
  MeshyByokProvider,
  mindProviders,
} from "@zoawu/providers";
import { Tools } from "./tools.js";
import { hidePaths } from "../play/takes.js";

const SOUND_DIR = "Assets/Zoawu/Audio";
/** Unity loads what is in a Resources folder by name, so the scene does not change with the words. */
const WORDS_DIR = "Assets/Zoawu/Resources/Words";
const TRANSIENT_RM_CODES = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);
const RESERVATION_DIR = /^res_[a-f0-9]{16}$/;

export async function removeStagingDir(
  dir: string,
  {
    maxRetries = 5,
    retryDelayMs = 100,
    remove = (target: string) => rmSync(target, { recursive: true, force: true }),
  } = {},
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      remove(dir);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code ?? "";
      if (!TRANSIENT_RM_CODES.has(code) || attempt >= maxRetries) throw err;
      await sleep(retryDelayMs);
    }
  }
}

export function sweepAbandonedImports(
  engine: ZoawuEngine,
  projectId: string,
  activeTaskIds?: ReadonlySet<string>,
): void {
  const pathBroker = engine.getProjectPathBroker(projectId);
  const importsRoot = pathBroker.resolveRelative("Saved/Zoawu/Imports");
  if (!existsSync(importsRoot)) return;
  const nowMs = Date.now();
  for (const entry of readdirSync(importsRoot)) {
    if (!RESERVATION_DIR.test(entry)) continue;
    const row = engine.zdb.db
      .prepare(
        `SELECT r.task_id, r.state AS reservation_state, t.state AS task_state, t.lease_expires_at
         FROM budget_reservations r
         LEFT JOIN tasks t ON t.task_id = r.task_id AND t.project_id = r.project_id
         WHERE r.project_id = ? AND r.reservation_id = ?`,
      )
      .get(projectId, entry) as
      | { task_id: string; reservation_state: string; task_state: string | null; lease_expires_at: string | null }
      | undefined;
    const active =
      row?.reservation_state === "RESERVED" &&
      row.task_state === "RUNNING" &&
      (activeTaskIds
        ? activeTaskIds.has(row.task_id)
        : row.lease_expires_at !== null && new Date(row.lease_expires_at).getTime() > nowMs);
    if (active) continue;
    try {
      rmSync(pathBroker.resolveRelative(`Saved/Zoawu/Imports/${entry}`), {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 50,
      });
    } catch {
      // A file still held by an external tool will be swept on the next open.
    }
  }
}

export interface LocalRuntimeServices {
  engine: ZoawuEngine;
  planner: StudioPlanner;
  providers: ProviderRegistry;
  localLlm: LocalLlmProvider;
  tools: Tools;
  engineFor(project: Project): EnginePort;
  /** Turns a new, empty project folder into a native project of its engine, if that is installed. */
  prepareProject(project: Project): Promise<void>;
  dcc: DccPort;
}

/** The programs of this computer. One that is missing says so when a step needs it. */
export function createLocalServices(engine: ZoawuEngine, homeDir: string): LocalRuntimeServices {
  const localLlm = new LocalLlmProvider();
  const engines = new Map<string, EnginePort>([
    ["unity", new RealUnityEngineAdapter()],
    ["unreal", new RealUnrealEngineAdapter()],
  ]);
  const engineFor = (project: Project) => {
    const port = engines.get(project.engine.id);
    if (!port) throw new OrchestratorError("ENGINE_UNKNOWN", `Zoawu does not work with the engine '${project.engine.id}'.`);
    return port;
  };
  return {
    engine,
    planner: new StudioPlanner(engine, loadForgeKits()),
    providers: createProviders(engine, new ForgeProvider(discoverBlenderExecutable().executable), localLlm),
    localLlm,
    tools: new Tools(homeDir),
    engineFor,
    prepareProject: async (project) => {
      if (project.engine.id === "web") return; // a light game is made of files that Zoawu writes itself
      const pathBroker = engine.getProjectPathBroker(project.project_id);
      const root = pathBroker.canonicalRoot;
      if (existsSync(root) && readdirSync(root).length > 0) return;
      const port = engineFor(project);
      if ((await port.probe()).available) port.createProject(pathBroker, project.name);
    },
    dcc: new RealBlenderDccAdapter(),
  };
}

function createProviders(
  engine: ZoawuEngine,
  propProvider: ProviderAdapter,
  localLlm: LocalLlmProvider,
): ProviderRegistry {
  const providers = new ProviderRegistry(engine.policy);
  providers.register(propProvider);
  providers.register(localLlm);
  providers.register(new MeshyByokProvider({ vault: engine.vault }));
  providers.register(new AtlasByokProvider({ vault: engine.vault }));
  for (const mind of mindProviders()) providers.register(mind);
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
  signal?: AbortSignal,
): Promise<{ task: Task; evidenceId: string }> {
  // Blender and Unity runs outlive the 30 s lease.
  const beat = setInterval(() => {
    try {
      services.engine.heartbeat(task.task_id, workerId);
    } catch {
      clearInterval(beat); // canceled or taken over
    }
  }, 10_000).unref();
  try {
    return await runTask(services, task, workerId, signal);
  } catch (err) {
    try {
      return failFrom(services, task, workerId, err);
    } catch {
      if (signal?.aborted) return { task, evidenceId: "" };
      throw err;
    }
  } finally {
    clearInterval(beat);
  }
}

async function runTask(
  services: LocalRuntimeServices,
  task: Task,
  workerId: string,
  signal?: AbortSignal,
): Promise<{ task: Task; evidenceId: string }> {
  signal?.throwIfAborted();
  const project = services.engine.getProject(task.project_id);
  const pathBroker = services.engine.getProjectPathBroker(task.project_id);

  if (task.capability === "asset.generate_and_import") {
    const assetId = String(task.payload.asset_id ?? "prop_door_a");
    // Planned props read their recipe from the bible. A one-off forge from Create carries it.
    const propId = task.reads.find((id) => id.startsWith("prop."));
    const forge = propId ? readEntry(services, task, propId, "prop").forge : task.payload.forge;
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
      { ...task.payload, forge },
    );

    const reservation = services.engine.zdb.transaction(() => {
      services.engine.heartbeat(task.task_id, workerId);
      return services.engine.ledger.reserve({
        projectId: project.project_id,
        taskId: task.task_id,
        idempotencyKey: `asset:${task.task_id}:${task.attempt}`,
        amountMicros: quote.max_micros,
      });
    });
    const importDir = `Saved/Zoawu/Imports/${reservation.reservation_id}`;
    let importing = false;
    let handle: ProviderJobHandle | undefined;
    let knownCostMicros: number | undefined;

    try {
      const job = await adapter.submit({
        projectId: project.project_id,
        taskId: task.task_id,
        idempotencyKey: task.idempotency_key,
        capability: "primitive_prop",
        accessMode: "LOCAL",
        ...(signal ? { signal } : {}),
        params: {
          asset_name: assetId,
          triangle_count:
            typeof task.payload.triangle_count === "number" ? task.payload.triangle_count : 12,
          simulate: task.payload.simulate,
          forge,
        },
      });
      handle = job;
      signal?.throwIfAborted();

      if (job.status === "unknown" || (job.actualMicros === undefined && reservation.reserved_micros > 0)) {
        throw new OrchestratorError(
          "PROVIDER_RESULT_UNKNOWN",
          `Provider job '${job.providerJobId}' did not confirm its outcome and cost; reservation retained for reconciliation.`,
        );
      }
      const actualMicros = job.actualMicros ?? 0;
      knownCostMicros = actualMicros;
      if (job.status === "failed" || job.status === "canceled") {
        throw new OrchestratorError(
          "PROVIDER_JOB_FAILED",
          `Provider job '${job.providerJobId}' ended with status '${job.status}'.`,
        );
      }

      const downloaded = await adapter.download(job.providerJobId);
      signal?.throwIfAborted();
      const rawStored = services.engine.artifacts.put(downloaded.bytes);

      const normalized = await services.dcc.normalizeAndValidateGlb(downloaded.bytes, {
        maxTriangles,
      }, signal);
      signal?.throwIfAborted();
      if (!normalized.inspection.valid) {
        return services.engine.zdb.transaction(() => {
          services.engine.ledger.settle(reservation.reservation_id, actualMicros, job.providerJobId);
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
              cost_micros: actualMicros,
              passed: false,
              summary: `GLB validation failed for asset '${assetId}'.`,
            },
          });
          return { task: failed.task, evidenceId: failed.evidence.evidence_id };
        });
      }

      // Throws when the task was canceled or taken over while Blender ran, before any project file changes.
      services.engine.heartbeat(task.task_id, workerId);

      importing = true;
      const imported = await services.engineFor(project).importAsset({
        pathBroker,
        sourceBuffer: normalized.outputBuffer,
        targetRelativePath: `${importDir}/${assetId}.glb`,
        assetId,
        budgetRules: { maxTriangles },
      });

      // Unity scenes load this stable path, so only the committed revision may replace it.
      const relativePath = `Assets/Imported/${assetId}.glb`;
      const nativeReference = imported.nativeReference === imported.importedRelativePath ? relativePath : imported.nativeReference;
      const files: Array<{ relative: string; bytes: Buffer }> = [{ relative: relativePath, bytes: readFileSync(pathBroker.resolveRelative(imported.importedRelativePath)) }];
      const lods = (normalized.lods ?? []).map((lod) => {
        files.push({ relative: `Assets/Imported/${assetId}_LOD${lod.level}.glb`, bytes: lod.buffer });
        return {
          level: lod.level,
          triangle_count: lod.triangleCount,
          hash: services.engine.artifacts.put(lod.buffer).sha256,
        };
      });
      services.engine.artifacts.put(normalized.outputBuffer);

      return services.engine.zdb.transaction(() => {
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
          local_relative_path: relativePath,
          native_reference: nativeReference,
          dependencies: [],
          preview_hash: normalized.preview
            ? services.engine.artifacts.put(normalized.preview).sha256
            : undefined,
          lods,
          recipe: forge as Record<string, unknown> | undefined,
          provenance: {
            source_uri_or_job: job.providerJobId,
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

        services.engine.ledger.settle(reservation.reservation_id, actualMicros, job.providerJobId);

        const completed = services.engine.completeTask({
          taskId: task.task_id,
          workerId,
          bumpProjectRevision: Boolean(task.payload.bump_project_revision),
          result: {
            mode: imported.mode,
            model_mode: normalized.mode,
            asset_id: assetId,
            asset_revision: nextRev,
            native_reference: nativeReference,
            relative_path: relativePath,
          },
          evidence: {
            input_hashes: [rawStored.sha256],
            output_hashes: [normalized.processedHash],
            engine_or_provider_version: `${adapter.manifest.id}@${adapter.manifest.adapter_version}|${imported.mode}`,
            policy_decision: "allowed",
            cost_micros: actualMicros,
            passed: true,
            summary: `Generated, validated, and ${imported.mode}-imported '${assetId}' (${normalized.inspection.triangleCount} tris).`,
          },
        });
        const published: Array<{ target: string; previous?: Buffer }> = [];
        try {
          for (const { relative, bytes } of files) {
            const target = pathBroker.resolveRelative(relative);
            const previous = existsSync(target) ? readFileSync(target) : undefined;
            writeFileAtomicSync(target, bytes);
            published.push({ target, previous });
          }
        } catch (error) {
          for (const { target, previous } of published.reverse()) {
            if (previous) writeFileAtomicSync(target, previous);
            else rmSync(target, { force: true });
          }
          throw error;
        }
        return { task: completed.task, evidenceId: completed.evidence.evidence_id };
      });
    } catch (err) {
      if (knownCostMicros === 0 || (reservation.reserved_micros === 0 && !handle)) {
        services.engine.ledger.release(reservation.reservation_id, { reconciled: true });
      } else if (knownCostMicros !== undefined && knownCostMicros > 0 && knownCostMicros <= reservation.reserved_micros) {
        services.engine.ledger.settle(reservation.reservation_id, knownCostMicros, handle?.providerJobId);
      } else {
        services.engine.ledger.markReconciling(reservation.reservation_id, handle?.providerJobId);
      }
      return failFrom(services, task, workerId, err);
    } finally {
      if (importing) {
        try {
          await removeStagingDir(pathBroker.resolveRelative(importDir));
        } catch {
          // Staging stays outside the release source if the engine still holds a file.
        }
      }
    }
  }

  if (task.capability === "design.style_bible") {
    const relative = "Assets/Zoawu/style-bible.json";
    const { colors, lighting_kelvin } = readEntry(services, task, "look.main", "look");
    writeFileAtomicSync(
      pathBroker.resolveRelative(relative),
      `${JSON.stringify({ colors, lighting_kelvin }, null, 2)}\n`,
    );
    return finishWithFiles(services, task, workerId, [relative], "Wrote the style bible.");
  }

  if (task.capability === "audio.synthesize") {
    const folder = pathBroker.resolveRelative(SOUND_DIR);
    const sounds = synthesizeSounds(readEntry(services, task, "sound.main", "sound").ambience);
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

  if (task.capability === "text.subtitles") {
    const words = wordsOf(services, task);
    const problems = subtitleProblems(words.scenes.flatMap((scene) => scene.cues));
    if (problems.length > 0) throw new OrchestratorError("SUBTITLES_UNREADABLE", problems.join(" "));
    // The game offers every language it finds, so a dropped one has to go.
    const kept = new Set((task.payload.languages as string[]).flatMap((l) => [`${l}.json`, `${l}.json.meta`]));
    const folder = pathBroker.resolveRelative(WORDS_DIR);
    for (const file of existsSync(folder) ? readdirSync(folder) : []) {
      if (/^[a-z]{2}\.json(\.meta)?$/.test(file) && !kept.has(file)) rmSync(path.join(folder, file), { force: true });
    }
    const relative = `${WORDS_DIR}/${words.language}.json`;
    writeFileAtomicSync(pathBroker.resolveRelative(relative), `${JSON.stringify(words, null, 2)}\n`);
    const count = words.scenes.reduce((n, scene) => n + scene.cues.length, 0);
    return finishWithFiles(services, task, workerId, [relative], `Wrote ${count} subtitles in ${words.name}.`, {
      language: words.language,
    });
  }

  if (task.capability === GATE_CAPABILITY) {
    const label = String(task.payload.sync ?? "Sync point");
    const problems = syncProblems(services.engine, task);
    if (task.payload.approved_plan && !services.planner.getLatestGdd(task.project_id)?.approved_by_user) {
      problems.push("The plan is not approved.");
    }
    if (problems.length > 0) throw new OrchestratorError("SYNC_BLOCKED", `${label}: ${problems.join(" ")}`);
    const completed = services.engine.completeTask({
      taskId: task.task_id,
      workerId,
      result: { mode: "sync", sync: label, entries: task.read_revisions },
      evidence: {
        input_hashes: [],
        output_hashes: [],
        engine_or_provider_version: "zoawu-core@0.1.0",
        policy_decision: "allowed",
        cost_micros: 0,
        passed: true,
        summary: `${label} passed on ${Object.keys(task.read_revisions).length} bible entries.`,
      },
    });
    return { task: completed.task, evidenceId: completed.evidence.evidence_id };
  }

  if (task.capability === "cinematic.stage_camera") {
    try {
      const paths = (task.payload.scenes as Array<"intro" | "ending">).map((scene) => filmScene(services, task, scene));
      const outputs = paths.map((path) => {
        const file = `Assets/Zoawu/Cinematics/${path.scene}-camera.json`;
        writeFileAtomicSync(pathBroker.resolveRelative(file), `${JSON.stringify(path)}\n`);
        return file;
      });
      const shots = paths.reduce((n, path) => n + path.shots.length, 0);
      return finishWithFiles(services, task, workerId, outputs, `Staged ${shots} shots in ${paths.length} unbroken takes.`);
    } catch (err) {
      return failFrom(services, task, workerId, err);
    }
  }

  const nativeEngine = services.engineFor(project);
  const sliceStep = sliceStepOf(task);
  if (task.capability === "level.graybox_room") {
    writeFileAtomicSync(
      pathBroker.resolveRelative("Assets/Zoawu/game-plan.json"),
      `${JSON.stringify(readEntry(services, task, "room.main", "room").level, null, 2)}\n`,
    );
  }
  if (sliceStep && nativeEngine.buildSlice) {
    try {
      const built = await nativeEngine.buildSlice(sliceStep, pathBroker, true, signal);
      signal?.throwIfAborted();
      const frames = built.frames.map((file) => ({
        file,
        hash: services.engine.artifacts.put(readFileSync(pathBroker.resolveRelative(file))).sha256,
      }));
      const summary =
        sliceStep === "package"
          ? `Unity packaged the game and it played itself from intro to ending${built.subtitles ? `, with every subtitle on time in ${built.subtitles.length} language(s)` : ""}${built.camera ? `. The camera went ${built.camera.unbroken_s} s without a cut and skipping the opening left the same world` : ""}.`
          : `Unity wrote ${built.outputs.join(", ")}.`;
      const recording = built.recording && {
        file: built.recording,
        hash: services.engine.artifacts.put(readFileSync(pathBroker.resolveRelative(built.recording))).sha256,
      };
      return finishWithFiles(services, task, workerId, built.outputs, summary, {
        mode: built.mode,
        frames,
        recording,
        subtitles: built.subtitles,
        camera: built.camera,
      });
    } catch (err) {
      return failFrom(services, task, workerId, err);
    }
  }

  if (task.capability === "engine.compile_check") {
    let check: Awaited<ReturnType<EnginePort["compileAndCheck"]>>;
    try {
      check = await nativeEngine.compileAndCheck(pathBroker.canonicalRoot, signal);
      signal?.throwIfAborted();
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
    try {
      const approval = bundle.approvals.findLast((record) => record.task_id === task.task_id && record.scope === "publish");
      if (!approval) throw new PolicyViolationError("APPROVAL_NOT_GRANTED", "Approve publication of this release first.");
      services.engine.policy.verifyApproval(approval, "publish", 0);
    } catch (err) {
      return failFrom(services, task, workerId, err);
    }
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
          archives = await nativeEngine.exportRelease(pathBroker, { title, notices: `Assets\n${notices.join("\n")}` }, signal);
          signal?.throwIfAborted();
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
          : `Release blocked. ${bundle.rights_blockers.join(" ")}`,
      },
    });
    return { task: completed.task, evidenceId: completed.evidence.evidence_id };
  }

  throw new OrchestratorError(
    "STEP_UNKNOWN",
    `Nobody in the studio can do '${task.capability}' for ${{ unreal: "an Unreal", unity: "a Unity", web: "a light" }[project.engine.id]} project.`,
  );
}

/** A bible entry exactly as it stood when the step started (ADR-0003). */
function readEntry<K extends BibleKind>(
  services: LocalRuntimeServices,
  task: Task,
  entryId: string,
  kind: K,
): Extract<BibleEntryBody, { kind: K }> {
  const revision = task.read_revisions[entryId];
  const body = revision === undefined ? undefined : services.engine.bible.get(task.project_id, entryId, revision)?.body;
  if (body?.kind !== kind) {
    throw new OrchestratorError("BIBLE_ENTRY_MISSING", `The production bible has no ${kind} '${entryId}' for this step.`);
  }
  return body as Extract<BibleEntryBody, { kind: K }>;
}

/** Every word of the game in the step's language, the lines cut into subtitles at the time on their sheet. */
function wordsOf(services: LocalRuntimeServices, task: Task) {
  const language = LanguageSchema.parse(task.payload.language);
  const scenes = task.reads
    .filter((id) => id.startsWith("timing."))
    .map((id) => ({
      id: id.slice("timing.".length),
      cues: readEntry(services, task, id, "timing").rows
        .filter((row) => task.reads.includes(row.ref))
        .flatMap((row) => {
          const { text, speaker } = readEntry(services, task, row.ref, "line");
          const line = row.ref.split(".")[2]!;
          return cuesOf(text, row.at_s, row.length_s).map((cue) => ({ line, speaker: speaker ?? "", ...cue }));
        }),
    }));
  const goals = task.reads
    .filter((id) => id.startsWith("goal."))
    .map((id) => ({ id: id.split(".")[1]!, text: readEntry(services, task, id, "label").text }));
  return wordFile(language, Boolean(task.payload.main), goals, scenes);
}

/** One take of the camera through the room, at the times on the sheet. */
function filmScene(services: LocalRuntimeServices, task: Task, scene: "intro" | "ending"): CameraPath {
  const timing = readEntry(services, task, `timing.${scene}`, "timing");
  const shots = timing.rows
    .filter((row) => row.ref.startsWith("shot."))
    .map((row) => ({ ...readEntry(services, task, row.ref, "shot"), id: row.ref, at_s: row.at_s, length_s: row.length_s }));
  const level = readEntry(services, task, "room.main", "room").level as unknown as Level;
  const path = cameraPath(level, scene, timing.length_s, shots);
  const problems = cameraProblems(level, path);
  if (problems.length > 0) throw new Error(problems.join(" "));
  return path;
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
  const msg = hidePaths(err instanceof Error ? err.message : String(err));
  return { task: services.engine.failTask(task.task_id, workerId, code, msg), evidenceId: "" };
}
