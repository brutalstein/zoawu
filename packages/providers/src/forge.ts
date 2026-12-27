import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CONTRACT_SCHEMA_VERSION,
  ForgeKitSchema,
  ForgeSpecSchema,
  type AccessMode,
  type ForgeKit,
  type ForgeSpec,
  type ProviderManifest,
  type Quote,
} from "@zoawu/contracts";
import {
  DCC_WORKER_DIR,
  defaultCommandRunner,
  runBlenderScript,
  type CommandRunner,
} from "@zoawu/engine-adapters";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

export function loadForgeKits(): ForgeKit[] {
  const raw = JSON.parse(readFileSync(path.join(DCC_WORKER_DIR, "kits.json"), "utf8")) as {
    kits: unknown[];
  };
  return raw.kits.map((kit) => ForgeKitSchema.parse(kit));
}

/** Validates user input against the kit catalog. Sizes stay within half to double the design size. */
export function parseForgeSpec(input: unknown, kits = loadForgeKits()): { spec: ForgeSpec; kit: ForgeKit } {
  const parsed = ForgeSpecSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ProviderAdapterError(
      "unsupported_input",
      `Invalid forge spec at '${issue?.path.join(".") ?? ""}': ${issue?.message ?? "unknown"}`,
    );
  }
  const spec = parsed.data;
  const kit = kits.find((k) => k.id === spec.kit);
  if (!kit) {
    throw new ProviderAdapterError("unsupported_input", `Unknown forge kit '${spec.kit}'.`);
  }
  spec.size_m?.forEach((value, axis) => {
    const base = kit.size_m[axis] ?? 1;
    if (value < base * 0.499 || value > base * 2.001) {
      throw new ProviderAdapterError(
        "unsupported_input",
        `Size axis ${axis} must be between ${base * 0.5} m and ${base * 2} m for '${kit.id}'.`,
      );
    }
  });
  return { spec, kit };
}

/**
 * Local parametric generator: headless Blender builds the mesh and bakes one PBR atlas.
 * No network, no account, no cost.
 */
export class ForgeProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest = {
    schema_version: CONTRACT_SCHEMA_VERSION,
    id: "zoawu.forge",
    provider: "zoawu-forge",
    adapter_version: "0.1.0",
    status: "sandbox_pass",
    capabilities: ["primitive_prop"],
    access_modes: ["LOCAL"],
    auth: { type: "none", secret_ref: null },
    model: { id: "forge-parametric", version: "1.0.0", sunset_at: null },
    formats: { inputs: ["json"], outputs: ["glb"] },
    price: {
      currency: "USD",
      unit: "generation",
      amount_micros: 0,
      source_url: "https://www.blender.org/about/license/",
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

  private readonly finished = new Map<string, Buffer>();

  constructor(
    private readonly blenderExecutable: string | undefined,
    private readonly runner: CommandRunner = defaultCommandRunner,
  ) {}

  async probe() {
    return { healthy: Boolean(this.blenderExecutable), detail: this.blenderExecutable ?? "Blender is not installed." };
  }

  async quote(req: {
    projectId: string;
    capability: string;
    accessMode: AccessMode;
    params: Record<string, unknown>;
  }): Promise<Quote> {
    if (!this.manifest.capabilities.includes(req.capability)) throw new ProviderAdapterError("unsupported_input", `Unsupported capability: ${req.capability}`);
    parseForgeSpec(req.params.forge);
    const now = Date.now();
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      quote_id: `quote_forge_${now}`,
      project_id: req.projectId,
      provider_id: this.manifest.id,
      access_mode: "LOCAL",
      capability: req.capability,
      currency: "USD",
      estimated_micros: 0,
      max_micros: 0,
      pricing_version: "local-free",
      expires_at: new Date(now + 600_000).toISOString(),
      created_at: new Date(now).toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const { spec } = parseForgeSpec(req.params.forge);
    if (!this.blenderExecutable) throw new ProviderAdapterError("permanent", "Blender is not installed on this computer. Tools shows where to get it.");
    const providerJobId = `forge_${createHash("sha256").update(req.idempotencyKey).digest("hex").slice(0, 16)}`;
    const work = mkdtempSync(path.join(os.tmpdir(), "zoawu-forge-"));
    try {
      const specFile = path.join(work, "spec.json");
      const output = path.join(work, "model.glb");
      writeFileSync(specFile, JSON.stringify(spec));
      const res = await runBlenderScript(this.blenderExecutable, this.runner, {
        script: path.join(DCC_WORKER_DIR, "forge.py"),
        args: ["--spec", specFile, "--output", output],
        cwd: work,
        ...(req.signal ? { signal: req.signal } : {}),
      });
      if (res.exitCode !== 0) {
        throw new ProviderAdapterError(
          "permanent",
          `Forge failed (exit ${res.exitCode}): ${`${res.stdout}\n${res.stderr}`.trim().slice(-600)}`,
        );
      }
      this.finished.set(providerJobId, readFileSync(output));
      return { providerJobId, status: "succeeded", actualMicros: 0 };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    return { providerJobId, status: this.finished.has(providerJobId) ? "succeeded" : "unknown" };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    this.finished.delete(providerJobId);
    return { providerJobId, status: "canceled" };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const bytes = this.finished.get(providerJobId);
    if (!bytes) {
      throw new ProviderAdapterError("permanent", `Unknown forge job: ${providerJobId}`);
    }
    this.finished.delete(providerJobId);
    return {
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      mimeType: "model/gltf-binary",
      extension: "glb",
    };
  }
}
