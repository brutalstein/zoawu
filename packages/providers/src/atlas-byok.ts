import { createHash, randomUUID } from "node:crypto";
import { CONTRACT_SCHEMA_VERSION, type AccessMode, type ProviderManifest, type Quote } from "@zoawu/contracts";
import { redactSecrets, type SecretVault } from "@zoawu/core";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

export const ATLAS_VAULT_KEY = "provider:worldlabs:api_key";
const BASE = "https://api.atlas.worldlabs.ai/api/v2";
/** The rate card is only shown on their platform, so this is a guess on the high side. */
const PICTURE_MICROS = 150_000;

interface Operation {
  id: string;
  done: boolean;
  error?: { message?: string } | null;
  response?: { frames?: Array<{ imageAsset?: { url?: string } }> } | null;
}

/**
 * World Labs Atlas with the person's own key: a picture of a place that does not exist yet, as a photographer
 * would show it. It is what a place is built towards and measured against, and is never part of a game: who owns
 * the picture depends on the plan of the account, which the service does not tell.
 */
export class AtlasByokProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest = {
    schema_version: CONTRACT_SCHEMA_VERSION,
    id: "worldlabs.atlas_byok",
    provider: "worldlabs",
    adapter_version: "0.1.0",
    status: "documented",
    capabilities: ["place_picture"],
    access_modes: ["BYOK"],
    auth: { type: "api_key", secret_ref: ATLAS_VAULT_KEY },
    model: { id: "atlasTextToImage", version: "v1", sunset_at: null },
    formats: { inputs: ["json"], outputs: ["png"] },
    price: { currency: "USD", unit: "generation", amount_micros: PICTURE_MICROS, source_url: "https://docs.atlas.worldlabs.ai/billing", checked_at: "2026-12-23T00:00:00.000Z" },
    rights: { code_license: "apache_2_0", output_license: "unknown", commercial_use: "unknown", attribution_required: false, managed_resale: "unknown" },
    data_policy: { retention: "provider_standard", training_opt_out: "unknown" },
  };
  private readonly jobs = new Map<string, string>();

  constructor(private readonly options: { vault: SecretVault; fetchFn?: typeof fetch }) {}

  async probe(): Promise<{ healthy: boolean; detail: string }> {
    const healthy = Boolean(this.options.vault.get(ATLAS_VAULT_KEY));
    return { healthy, detail: healthy ? "World Labs key is in the vault (nothing was asked of the service)" : "There is no World Labs key in the vault" };
  }

  async quote(req: { projectId: string; capability: string; accessMode: AccessMode; params: Record<string, unknown> }): Promise<Quote> {
    if (!this.manifest.capabilities.includes(req.capability)) throw new ProviderAdapterError("unsupported_input", `Unsupported capability: ${req.capability}`);
    const now = Date.now();
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      quote_id: `quote_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      project_id: req.projectId,
      provider_id: this.manifest.id,
      access_mode: "BYOK",
      capability: req.capability,
      currency: "USD",
      estimated_micros: PICTURE_MICROS,
      max_micros: PICTURE_MICROS,
      pricing_version: "byok-provisional-2026-12",
      expires_at: new Date(now + 300_000).toISOString(),
      created_at: new Date(now).toISOString(),
    };
  }

  private async ask(path: string, init: RequestInit = {}): Promise<Operation> {
    const key = this.options.vault.get(ATLAS_VAULT_KEY);
    if (!key) throw new ProviderAdapterError("auth", "There is no World Labs key in the vault. Put one in with: zoawu key set worldlabs");
    let res: Response;
    try {
      res = await (this.options.fetchFn ?? fetch)(`${BASE}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), "WLT-Api-Key": key, "content-type": "application/json" } });
    } catch (err) {
      // It may have arrived: asking again blindly could be paid twice.
      throw new ProviderAdapterError("timeout_unknown", redactSecrets(`World Labs did not answer: ${err instanceof Error ? err.message : String(err)}`, [key]));
    }
    if (res.ok) return (await res.json()) as Operation;
    if (res.status === 401 || res.status === 403) throw new ProviderAdapterError("auth", "World Labs does not accept the key.");
    if (res.status === 402) throw new ProviderAdapterError("quota", "The World Labs account has no credits left, or has reached its limit.");
    if (res.status === 429) throw new ProviderAdapterError("rate_limit", "World Labs asks to wait.", true);
    const why = redactSecrets(await res.text(), [key]).slice(0, 300);
    throw new ProviderAdapterError(res.status >= 500 ? "transient" : "unsupported_input", `World Labs: HTTP ${res.status}: ${why}`, res.status >= 500);
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const known = this.jobs.get(req.idempotencyKey);
    if (known) return this.status(known);
    const prompt = String(req.params.prompt ?? "").trim();
    if (!prompt) throw new ProviderAdapterError("unsupported_input", "A picture needs words to be made from.");
    const { id } = await this.ask("/tasks:atlasTextToImage", {
      method: "POST",
      headers: { "Idempotency-Key": createHash("sha256").update(req.idempotencyKey).digest("hex") },
      body: JSON.stringify({ prompt, aspectRatio: "16:9", numSamples: 1, seed: Number(req.params.seed ?? 1) }),
      signal: req.signal ?? null,
    });
    if (!id) throw new ProviderAdapterError("invalid_output", "World Labs named no operation.");
    this.jobs.set(req.idempotencyKey, id);
    return { providerJobId: id, status: "queued" };
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    const { done, error } = await this.ask(`/operations/${encodeURIComponent(providerJobId)}`);
    if (!done) return { providerJobId, status: "running" };
    return error ? { providerJobId, status: "failed", actualMicros: 0 } : { providerJobId, status: "succeeded", actualMicros: PICTURE_MICROS };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    await this.ask(`/operations/${encodeURIComponent(providerJobId)}:cancel`, { method: "POST" });
    return { providerJobId, status: "canceled" };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const { response } = await this.ask(`/operations/${encodeURIComponent(providerJobId)}`);
    const url = response?.frames?.[0]?.imageAsset?.url;
    if (!url) throw new ProviderAdapterError("invalid_output", `World Labs made no picture in '${providerJobId}'.`);
    if (new URL(url).protocol !== "https:") throw new ProviderAdapterError("rights", "Refused a picture that does not come over https.");
    const res = await (this.options.fetchFn ?? fetch)(url); // signed: the key stays out of it
    if (!res.ok) throw new ProviderAdapterError("transient", `The picture did not come (HTTP ${res.status}).`, true);
    const bytes = Buffer.from(await res.arrayBuffer());
    return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), mimeType: "image/png", extension: "png" };
  }
}
