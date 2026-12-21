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

const ALLOWED_POLYHAVEN_HOSTS = new Set(["api.polyhaven.com", "dl.polyhaven.org"]);

function assertAllowedPolyHavenUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_POLYHAVEN_HOSTS.has(parsed.hostname)) {
    throw new ProviderAdapterError(
      "rights",
      `SSRF guard blocked disallowed Poly Haven host: ${parsed.hostname}`,
    );
  }
  return parsed;
}

export interface PolyHavenProviderOptions {
  fetchFn?: typeof fetch;
  userAgent?: string;
}

/**
 * Poly Haven CC0 asset discovery & download adapter (FREE_LIBRARY).
 * Zero cost, CC0 public domain, explicit allowlisted HTTPS hosts.
 */
export class PolyHavenProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest = {
    schema_version: CONTRACT_SCHEMA_VERSION,
    id: "polyhaven.cc0_models",
    provider: "polyhaven",
    adapter_version: "0.1.0",
    status: "documented",
    capabilities: ["library_search_3d", "library_download_glb"],
    access_modes: ["FREE_LIBRARY"],
    auth: { type: "none", secret_ref: null },
    model: { id: "polyhaven-catalog-v1", version: "2026-12", sunset_at: null },
    formats: { inputs: ["json"], outputs: ["glb", "gltf"] },
    price: {
      currency: "USD",
      unit: "asset",
      amount_micros: 0,
      source_url: "https://polyhaven.com/license",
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

  private readonly fetchFn: typeof fetch;
  private readonly userAgent: string;
  private readonly downloads = new Map<string, { assetSlug: string; url: string }>();

  constructor(options: PolyHavenProviderOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.userAgent = options.userAgent ?? "Zoawu/0.1.0 (https://github.com/zoawu)";
  }

  async probe(): Promise<{ healthy: boolean; detail: string }> {
    try {
      const res = await this.fetchFn("https://api.polyhaven.com/types", {
        headers: { "user-agent": this.userAgent },
      });
      return {
        healthy: res.ok,
        detail: res.ok
          ? "Poly Haven public API reachable (CC0 FREE_LIBRARY)"
          : `Poly Haven API returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        healthy: false,
        detail: `Poly Haven unreachable: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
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
      access_mode: "FREE_LIBRARY",
      capability: req.capability,
      currency: "USD",
      estimated_micros: 0,
      max_micros: 0,
      pricing_version: "cc0-free-2026-12",
      expires_at: new Date(now.getTime() + 600_000).toISOString(),
      created_at: now.toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const assetSlug = String(req.params.asset_slug ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{2,80}$/.test(assetSlug)) {
      throw new ProviderAdapterError("unsupported_input", `Invalid Poly Haven asset_slug: '${assetSlug}'`);
    }

    const filesUrl = assertAllowedPolyHavenUrl(`https://api.polyhaven.com/files/${assetSlug}`);
    const res = await this.fetchFn(filesUrl.toString(), {
      headers: { "user-agent": this.userAgent },
    });
    if (res.status === 429) {
      throw new ProviderAdapterError("rate_limit", "Poly Haven rate limit hit (HTTP 429).", true);
    }
    if (!res.ok) {
      throw new ProviderAdapterError("permanent", `Poly Haven files lookup failed (HTTP ${res.status}).`);
    }

    const body = (await res.json()) as {
      gltf?: Record<string, { glb?: { url?: string } }>;
    };
    const resTier = String(req.params.resolution ?? "1k");
    const glbUrl = body.gltf?.[resTier]?.glb?.url ?? Object.values(body.gltf ?? {})[0]?.glb?.url;
    if (!glbUrl) {
      throw new ProviderAdapterError("invalid_output", `No GLB download URL found for '${assetSlug}'.`);
    }
    assertAllowedPolyHavenUrl(glbUrl);

    const jobId = `ph_${assetSlug}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    this.downloads.set(jobId, { assetSlug, url: glbUrl });
    return { providerJobId: jobId, status: "succeeded", actualMicros: 0 };
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    if (!this.downloads.has(providerJobId)) {
      throw new ProviderAdapterError("permanent", `Unknown Poly Haven job: ${providerJobId}`);
    }
    return { providerJobId, status: "succeeded", actualMicros: 0 };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    this.downloads.delete(providerJobId);
    return { providerJobId, status: "canceled", actualMicros: 0 };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const entry = this.downloads.get(providerJobId);
    if (!entry) {
      throw new ProviderAdapterError("permanent", `Unknown Poly Haven job: ${providerJobId}`);
    }
    assertAllowedPolyHavenUrl(entry.url);
    const res = await this.fetchFn(entry.url, { headers: { "user-agent": this.userAgent } });
    if (!res.ok) {
      throw new ProviderAdapterError("transient", `Poly Haven download failed (HTTP ${res.status}).`, true);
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
