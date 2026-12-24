import { createHash, randomUUID } from "node:crypto";
import {
  CONTRACT_SCHEMA_VERSION,
  NonNegativeMicrosSchema,
  type AccessMode,
  type ProviderManifest,
  type Quote,
} from "@zoawu/contracts";
import { redactSecrets, type SecretVault } from "@zoawu/core";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

export const MESHY_VAULT_KEY = "provider:meshy:api_key";

export interface MeshyByokProviderOptions {
  vault: SecretVault;
  baseUrl?: string;
  estimatedUnitMicros?: number;
  fetchFn?: typeof fetch;
}

/**
 * BYOK Meshy 3D generation adapter (U05).
 * Reads the user's API key strictly from the local OS SecretVault, redacts any
 * error payloads, tracks idempotency, and classifies unknown/timeout states cleanly.
 * Note: Pricing is provisional and user-overridable; never auto-invoked without consent.
 */
export class MeshyByokProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest;
  private readonly vault: SecretVault;
  private readonly baseUrl: string;
  private readonly estimatedUnitMicros: number;
  private readonly fetchFn: typeof fetch;
  private readonly idempotencyMap = new Map<string, string>();
  private readonly glbUrls = new Map<string, string>();

  constructor(options: MeshyByokProviderOptions) {
    this.vault = options.vault;
    this.baseUrl = (options.baseUrl ?? "https://api.meshy.ai").replace(/\/$/, "");
    this.estimatedUnitMicros = NonNegativeMicrosSchema.parse(
      options.estimatedUnitMicros ?? 250_000, // $0.25 provisional estimate
    );
    this.fetchFn = options.fetchFn ?? fetch;

    this.manifest = {
      schema_version: CONTRACT_SCHEMA_VERSION,
      id: "meshy.text_to_3d_byok",
      provider: "meshy",
      adapter_version: "0.1.0",
      status: "documented",
      capabilities: ["text_to_mesh", "image_to_mesh"],
      access_modes: ["BYOK"],
      auth: { type: "api_key", secret_ref: MESHY_VAULT_KEY },
      model: { id: "meshy-4", version: "pinned-by-user", sunset_at: null },
      formats: { inputs: ["json", "png"], outputs: ["glb"] },
      price: {
        currency: "USD",
        unit: "generation",
        amount_micros: this.estimatedUnitMicros,
        source_url: "https://docs.meshy.ai/en/api/pricing",
        checked_at: "2026-12-21T00:00:00.000Z",
      },
      rights: {
        code_license: "apache_2_0",
        output_license: "proprietary_cleared",
        commercial_use: "allowed",
        attribution_required: false,
        managed_resale: "unknown", // BYOK only — never managed resale without commercial agreement
      },
      data_policy: { retention: "provider_standard", training_opt_out: "unknown" },
    };
  }

  private requireApiKey(): string {
    const key = this.vault.get(MESHY_VAULT_KEY);
    if (!key) {
      throw new ProviderAdapterError(
        "auth",
        `Missing Meshy BYOK API key in local vault (${MESHY_VAULT_KEY}).`,
      );
    }
    return key;
  }

  async probe(): Promise<{ healthy: boolean; detail: string }> {
    const hasKey = Boolean(this.vault.get(MESHY_VAULT_KEY));
    return {
      healthy: hasKey,
      detail: hasKey
        ? "Meshy BYOK API key present in local vault (no billable call made on probe)"
        : "Meshy BYOK API key not configured in local vault",
    };
  }

  async quote(req: {
    projectId: string;
    capability: string;
    accessMode: AccessMode;
    params: Record<string, unknown>;
  }): Promise<Quote> {
    if (!this.manifest.capabilities.includes(req.capability)) {
      throw new ProviderAdapterError("unsupported_input", `Unsupported capability: ${req.capability}`);
    }
    const now = new Date();
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      quote_id: `quote_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      project_id: req.projectId,
      provider_id: this.manifest.id,
      access_mode: "BYOK",
      capability: req.capability,
      currency: "USD",
      estimated_micros: this.estimatedUnitMicros,
      max_micros: this.estimatedUnitMicros,
      pricing_version: "byok-provisional-2026-12",
      expires_at: new Date(now.getTime() + 300_000).toISOString(),
      created_at: now.toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const existing = this.idempotencyMap.get(req.idempotencyKey);
    if (existing) {
      return this.status(existing);
    }

    const apiKey = this.requireApiKey();
    const prompt = String(req.params.prompt ?? "").trim();
    if (!prompt) {
      throw new ProviderAdapterError("unsupported_input", "Prompt is required for Meshy text_to_mesh.");
    }

    try {
      const res = await this.fetchFn(`${this.baseUrl}/openapi/v2/text-to-3d`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          "idempotency-key": req.idempotencyKey,
        },
        body: JSON.stringify({
          mode: "preview",
          prompt,
          art_style: String(req.params.art_style ?? "realistic"),
          should_remesh: true,
        }),
      });

      if (res.status === 401 || res.status === 403) {
        throw new ProviderAdapterError("auth", "Meshy rejected BYOK credential (HTTP 401/403).");
      }
      if (res.status === 402) {
        throw new ProviderAdapterError("quota", "Meshy account has insufficient credits (HTTP 402).");
      }
      if (res.status === 429) {
        throw new ProviderAdapterError("rate_limit", "Meshy rate limit exceeded (HTTP 429).", true);
      }
      if (!res.ok) {
        const safeErr = redactSecrets(await res.text(), [apiKey]).slice(0, 300);
        throw new ProviderAdapterError("transient", `Meshy submit failed (${res.status}): ${safeErr}`, true);
      }

      const data = (await res.json()) as { result?: string };
      if (!data.result) {
        throw new ProviderAdapterError("invalid_output", "Meshy response missing task ID.");
      }

      this.idempotencyMap.set(req.idempotencyKey, data.result);
      return { providerJobId: data.result, status: "queued" };
    } catch (err) {
      if (err instanceof ProviderAdapterError) throw err;
      // Network/timeout after possible remote acceptance -> UNKNOWN state (never blind duplicate retry)
      throw new ProviderAdapterError(
        "timeout_unknown",
        redactSecrets(`Meshy submission outcome uncertain: ${err instanceof Error ? err.message : String(err)}`, [apiKey]),
        false,
      );
    }
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    const apiKey = this.requireApiKey();
    const res = await this.fetchFn(`${this.baseUrl}/openapi/v2/text-to-3d/${encodeURIComponent(providerJobId)}`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      throw new ProviderAdapterError("transient", `Meshy status check failed (HTTP ${res.status}).`, true);
    }
    const data = (await res.json()) as {
      status?: string;
      model_urls?: { glb?: string };
    };
    const state = (data.status ?? "").toUpperCase();
    if (state === "SUCCEEDED") {
      if (data.model_urls?.glb) {
        this.glbUrls.set(providerJobId, data.model_urls.glb);
      }
      return {
        providerJobId,
        status: "succeeded",
        actualMicros: this.estimatedUnitMicros,
      };
    }
    if (state === "FAILED" || state === "EXPIRED") {
      return { providerJobId, status: "failed", actualMicros: 0 };
    }
    if (state === "CANCELED") {
      return { providerJobId, status: "canceled", actualMicros: 0 };
    }
    return { providerJobId, status: state === "IN_PROGRESS" ? "running" : "queued" };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    const apiKey = this.requireApiKey();
    await this.fetchFn(`${this.baseUrl}/openapi/v2/text-to-3d/${encodeURIComponent(providerJobId)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${apiKey}` },
    });
    return { providerJobId, status: "canceled", actualMicros: 0 };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    let url = this.glbUrls.get(providerJobId);
    if (!url) {
      await this.status(providerJobId);
      url = this.glbUrls.get(providerJobId);
    }
    if (!url) {
      throw new ProviderAdapterError("invalid_output", `No GLB download URL for Meshy job '${providerJobId}'.`);
    }
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      throw new ProviderAdapterError("rights", `Refused non-HTTPS download URL: ${parsed.protocol}`);
    }
    const res = await this.fetchFn(url);
    if (!res.ok) {
      throw new ProviderAdapterError("transient", `Meshy GLB download failed (HTTP ${res.status}).`, true);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      mimeType: "model/gltf-binary",
      extension: "glb",
    };
  }
}
