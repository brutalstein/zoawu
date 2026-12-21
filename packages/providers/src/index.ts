import { createHash, randomUUID } from "node:crypto";
import {
  CONTRACT_SCHEMA_VERSION,
  type AccessMode,
  type ProviderManifest,
  type Quote,
} from "@zoawu/contracts";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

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
    asset: { version: "2.0", generator: "zoawu-synthetic-mock" },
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

export interface SyntheticMockProviderOptions {
  id?: string;
  accessModes?: AccessMode[];
  unitCostMicros?: number;
  manifestOverrides?: Partial<ProviderManifest>;
}

/**
 * Deterministic no-key mock provider supporting idempotency, cancellation,
 * and simulated failure modes for acceptance tests (A04).
 */
export class SyntheticMockProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest;
  private readonly jobs = new Map<
    string,
    { handle: ProviderJobHandle; idempotencyKey: string; artifact: Buffer; corruptDownload?: boolean }
  >();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly unitCostMicros: number;

  constructor(options: SyntheticMockProviderOptions = {}) {
    this.unitCostMicros = options.unitCostMicros ?? 0;
    const baseManifest: ProviderManifest = {
      schema_version: CONTRACT_SCHEMA_VERSION,
      id: options.id ?? "zoawu.mock_3d",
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
        source_url: "https://zoawu.local/synthetic-mock",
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
    return { healthy: true, detail: `Synthetic mock provider '${this.manifest.id}' ready (offline)` };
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
      pricing_version: "mock-2026-12-21",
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
      const jobId = `mockjob_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const handle: ProviderJobHandle = { providerJobId: jobId, status: "unknown" };
      this.jobs.set(jobId, {
        handle,
        idempotencyKey: req.idempotencyKey,
        artifact: buildSyntheticGlbBuffer(),
      });
      this.idempotencyIndex.set(req.idempotencyKey, jobId);
      return handle;
    }

    const jobId = `mockjob_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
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

export * from "./forge.js";
export * from "./polyhaven.js";
export * from "./local-llm.js";
export * from "./meshy-byok.js";
