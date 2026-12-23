/**
 * Stand-ins for Blender, the engines and an online service, so that tests need none of them.
 * Nothing in the product imports this file.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONTRACT_SCHEMA_VERSION, type AccessMode, type ProviderManifest, type Quote } from "@zoawu/contracts";
import { writeFileAtomicSync, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import {
  inspectGlbBuffer,
  type DccPort,
  type EngineImportResult,
  type EnginePort,
  type EngineProbeResult,
  type GlbBudgetRules,
  type Tool,
} from "@zoawu/engine-adapters";
import { createLocalServices, Tools, type LocalRuntimeServices, type OpenEditor } from "@zoawu/local-daemon";
import {
  ProviderAdapterError,
  ProviderRegistry,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

/** The services of the daemon with every program of the computer replaced. */
export function testServices(engine: ZoawuEngine, home = path.join(os.tmpdir(), "zoawu-no-home"), tools: Tool[] = []): LocalRuntimeServices {
  const providers = new ProviderRegistry(engine.policy);
  providers.register(new FakeProvider({ accessModes: ["LOCAL"] }));
  const fakeEngine = new FakeEngineAdapter();
  const real = createLocalServices(engine, home);
  providers.register(real.localLlm); // its tests answer in place of Ollama
  return {
    ...real,
    providers,
    tools: new Tools(home, tools),
    engineFor: () => fakeEngine,
    prepareProject: async () => undefined,
    dcc: new FakeDccAdapter(),
  };
}

export class FakeEngineAdapter implements EnginePort {
  async probe(): Promise<EngineProbeResult> {
    return {
      engineId: "unreal",
      mode: "real",
      available: true,
      version: "fake-unreal-5.6-contract",
      capabilities: ["probe", "import_asset", "compile_check"],
    };
  }

  createProject(): void {}

  async buildSlice() {
    return { mode: "real" as const, outputs: [], frames: [] };
  }

  async importAsset(input: {
    pathBroker: SafePathBroker;
    sourceBuffer: Buffer;
    targetRelativePath: string;
    assetId: string;
    budgetRules?: GlbBudgetRules;
  }): Promise<EngineImportResult> {
    const inspection = inspectGlbBuffer(input.sourceBuffer, input.budgetRules);
    if (!inspection.valid) {
      throw new Error(
        `Asset '${input.assetId}' failed GLB validation before engine import: ${inspection.report.checks
          .filter((c) => !c.passed)
          .map((c) => `${c.id}: ${c.detail}`)
          .join("; ")}`,
      );
    }

    const safeDest = input.pathBroker.resolveRelative(input.targetRelativePath);
    writeFileAtomicSync(safeDest, input.sourceBuffer);

    const nativeReference = `/Game/Zoawu/Imported/${input.assetId}.${input.assetId}`;
    const sidecarPath = input.pathBroker.resolveRelative(`${input.targetRelativePath}.zoawu-import.json`);
    const sourceHash = createHash("sha256").update(input.sourceBuffer).digest("hex");
    writeFileAtomicSync(
      sidecarPath,
      JSON.stringify(
        {
          mode: "real",
          asset_id: input.assetId,
          native_reference: nativeReference,
          source_hash: sourceHash,
          validation: inspection.report,
        },
        null,
        2,
      ),
    );

    return {
      mode: "real",
      nativeReference,
      importedRelativePath: input.targetRelativePath,
      sourceHash,
      validation: inspection,
    };
  }

  async compileAndCheck(projectRoot: string): Promise<{
    mode: "real";
    passed: boolean;
    errors: string[];
  }> {
    if (!existsSync(projectRoot)) {
      return { mode: "real", passed: false, errors: [`Missing project root: ${projectRoot}`] };
    }
    const uproject = path.join(projectRoot, "SignalBelow.uproject");
    if (existsSync(uproject)) {
      try {
        JSON.parse(readFileSync(uproject, "utf8"));
      } catch {
        return { mode: "real", passed: false, errors: ["Invalid JSON in SignalBelow.uproject"] };
      }
    }
    return { mode: "real", passed: true, errors: [] };
  }
}

export class FakeDccAdapter implements DccPort {
  async probe() {
    return {
      dccId: "blender" as const,
      mode: "real" as const,
      available: true,
      version: "fake-blender-4.3-contract",
    };
  }

  async normalizeAndValidateGlb(sourceBuffer: Buffer, budgetRules?: GlbBudgetRules) {
    const inspection = inspectGlbBuffer(sourceBuffer, budgetRules);
    const processedHash = createHash("sha256").update(sourceBuffer).digest("hex");
    return {
      mode: "real" as const,
      outputBuffer: sourceBuffer,
      processedHash,
      inspection,
    };
  }
}

/**
 * Builds a syntactically valid minimal glTF 2.0 binary (GLB) buffer for deterministic
 * offline T0/T1 testing without external credentials or Blender installation.
 */
export function buildSyntheticGlbBuffer(options: {
  meshName?: string;
  materialName?: string;
  triangleCount?: number;
} = {}): Buffer {
  const triCount = options.triangleCount ?? 12;
  const jsonObj = {
    asset: { version: "2.0", generator: "zoawu-fake" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: options.meshName ?? "SyntheticDoor" }],
    meshes: [
      {
        name: options.meshName ?? "SyntheticDoor",
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
            extras: { zoawu_triangle_count: triCount },
          },
        ],
      },
    ],
    materials: [
      {
        name: options.materialName ?? "M_SyntheticSteel",
        pbrMetallicRoughness: { metallicFactor: 0.2, roughnessFactor: 0.7 },
      },
    ],
    accessors: [
      { componentType: 5126, count: triCount * 3, type: "VEC3" },
      { componentType: 5126, count: triCount * 3, type: "VEC3" },
      { componentType: 5126, count: triCount * 3, type: "VEC2" },
      { componentType: 5123, count: triCount * 3, type: "SCALAR" },
    ],
  };

  let jsonBytes = Buffer.from(JSON.stringify(jsonObj), "utf8");
  const pad = (4 - (jsonBytes.length % 4)) % 4;
  if (pad > 0) {
    jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(pad, 0x20)]);
  }

  const totalLength = 12 + 8 + jsonBytes.length;
  const header = Buffer.alloc(20);
  header.write("glTF", 0, 4, "latin1");
  header.writeUInt32LE(2, 4); // glTF version 2
  header.writeUInt32LE(totalLength, 8);
  header.writeUInt32LE(jsonBytes.length, 12);
  header.write("JSON", 16, 4, "latin1");

  return Buffer.concat([header, jsonBytes]);
}

export interface FakeProviderOptions {
  id?: string;
  accessModes?: AccessMode[];
  unitCostMicros?: number;
  manifestOverrides?: Partial<ProviderManifest>;
}

/**
 * Deterministic no-key provider supporting idempotency, cancellation,
 * and simulated failure modes for acceptance tests (A04).
 */
export class FakeProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest;
  private readonly jobs = new Map<
    string,
    { handle: ProviderJobHandle; idempotencyKey: string; artifact: Buffer; corruptDownload?: boolean }
  >();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly unitCostMicros: number;

  constructor(options: FakeProviderOptions = {}) {
    this.unitCostMicros = options.unitCostMicros ?? 0;
    const baseManifest: ProviderManifest = {
      schema_version: CONTRACT_SCHEMA_VERSION,
      id: options.id ?? "fake.props",
      provider: "zoawu-synthetic",
      adapter_version: "0.1.0",
      status: "sandbox_pass",
      capabilities: ["text_to_mesh", "image_to_mesh", "primitive_prop"],
      access_modes: options.accessModes ?? ["LOCAL"],
      auth: { type: "none", secret_ref: null },
      model: { id: "synthetic-glb-v1", version: "1.0.0", sunset_at: null },
      formats: { inputs: ["json", "png"], outputs: ["glb"] },
      price: {
        currency: "USD",
        unit: "generation",
        amount_micros: this.unitCostMicros,
        source_url: "https://zoawu.local/fake",
        checked_at: "2026-12-21T00:00:00.000Z",
      },
      rights: {
        code_license: "apache_2_0",
        output_license: "cc0",
        commercial_use: "allowed",
        attribution_required: false,
        managed_resale: "allowed",
      },
      data_policy: { retention: "none", training_opt_out: "yes" },
    };
    this.manifest = { ...baseManifest, ...options.manifestOverrides };
  }

  async probe(): Promise<{ healthy: boolean; detail: string }> {
    return { healthy: true, detail: `Synthetic provider '${this.manifest.id}' ready (offline)` };
  }

  async quote(req: {
    projectId: string;
    capability: string;
    accessMode: AccessMode;
    params: Record<string, unknown>;
  }): Promise<Quote> {
    if (!this.manifest.capabilities.includes(req.capability)) {
      throw new ProviderAdapterError(
        "unsupported_input",
        `Unsupported capability '${req.capability}'.`,
      );
    }
    const now = new Date();
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      quote_id: `quote_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      project_id: req.projectId,
      provider_id: this.manifest.id,
      access_mode: req.accessMode,
      capability: req.capability,
      currency: "USD",
      estimated_micros: this.unitCostMicros,
      max_micros: this.unitCostMicros,
      pricing_version: "fake",
      expires_at: new Date(now.getTime() + 600_000).toISOString(),
      created_at: now.toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const existingId = this.idempotencyIndex.get(req.idempotencyKey);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing) return existing.handle;
    }

    const simulate = String(req.params.simulate ?? "");
    if (simulate === "rate_limit") {
      throw new ProviderAdapterError("rate_limit", "Simulated HTTP 429 rate limit", true);
    }
    if (simulate === "auth_expired") {
      throw new ProviderAdapterError("auth", "Simulated expired API credential", false);
    }
    if (simulate === "timeout_unknown") {
      const jobId = `fakejob_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const handle: ProviderJobHandle = { providerJobId: jobId, status: "unknown" };
      this.jobs.set(jobId, {
        handle,
        idempotencyKey: req.idempotencyKey,
        artifact: buildSyntheticGlbBuffer(),
      });
      this.idempotencyIndex.set(req.idempotencyKey, jobId);
      return handle;
    }

    const jobId = `fakejob_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const artifact = buildSyntheticGlbBuffer({
      meshName: typeof req.params.asset_name === "string" ? req.params.asset_name : "SyntheticDoor",
      triangleCount:
        typeof req.params.triangle_count === "number" ? req.params.triangle_count : 12,
    });
    const handle: ProviderJobHandle = {
      providerJobId: jobId,
      status: "succeeded",
      actualMicros: this.unitCostMicros,
    };
    this.jobs.set(jobId, {
      handle,
      idempotencyKey: req.idempotencyKey,
      artifact,
      corruptDownload: simulate === "corrupt_download",
    });
    this.idempotencyIndex.set(req.idempotencyKey, jobId);
    return handle;
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    const entry = this.jobs.get(providerJobId);
    if (!entry) {
      throw new ProviderAdapterError("permanent", `Unknown provider job: ${providerJobId}`);
    }
    return entry.handle;
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    const entry = this.jobs.get(providerJobId);
    if (!entry) {
      throw new ProviderAdapterError("permanent", `Unknown provider job: ${providerJobId}`);
    }
    entry.handle = { ...entry.handle, status: "canceled" };
    return entry.handle;
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const entry = this.jobs.get(providerJobId);
    if (!entry) {
      throw new ProviderAdapterError("permanent", `Unknown provider job: ${providerJobId}`);
    }
    if (entry.corruptDownload) {
      const corrupt = Buffer.from("NOT_A_VALID_GLB_BINARY");
      return {
        bytes: corrupt,
        sha256: createHash("sha256").update(corrupt).digest("hex"),
        mimeType: "model/gltf-binary",
        extension: "glb",
      };
    }
    return {
      bytes: entry.artifact,
      sha256: createHash("sha256").update(entry.artifact).digest("hex"),
      mimeType: "model/gltf-binary",
      extension: "glb",
    };
  }
}

/** Plays the Unreal worker: sits at the desk it is told, says that it is ready, copies what is asked into its state, and leaves with the last desk. */
const EDITOR = `
const fs = require("fs"), path = require("path");
setInterval(() => {
  let desk, out, asked;
  try {
    ({ ZOAWU_DESK: desk, ZOAWU_OUT: out } = JSON.parse(fs.readFileSync(process.env.ZOAWU_ROOM, "utf8")));
    if (!fs.existsSync(desk)) {
      if (process.env.ZOAWU_TEST_EDITOR_WAIT && fs.existsSync(process.env.ZOAWU_TEST_EDITOR_WAIT)) return;
      process.exit(0);
    }
    asked = JSON.parse(fs.readFileSync(desk, "utf8"));
    const next = path.join(out, "state.new");
    fs.writeFileSync(next, JSON.stringify({ pid: process.pid, status: "ready", log: [], picture: asked.view && { view: asked.view }, ordered: asked.make, asked }));
    fs.renameSync(next, path.join(out, "state.json"));
  } catch {}
}, 20);`;
export const fakeEditor = ({ roomFile }: Parameters<OpenEditor>[0], wait?: string): ReturnType<OpenEditor> =>
  spawn(process.execPath, ["-e", EDITOR], { env: { ...process.env, ZOAWU_ROOM: roomFile, ZOAWU_TEST_EDITOR_WAIT: wait }, stdio: "ignore" });
