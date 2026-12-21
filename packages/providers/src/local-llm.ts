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

function assertLoopbackUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new ProviderAdapterError(
      "rights",
      `LocalLlmProvider strictly requires a loopback endpoint; rejected '${parsed.hostname}'.`,
    );
  }
  return parsed;
}

export interface LocalLlmProviderOptions {
  baseUrl?: string;
  model?: string;
  fetchFn?: typeof fetch;
}

/**
 * Local Ollama / loopback OpenAI-compatible LLM adapter (LOCAL, 0 micros, offline-safe).
 */
export class LocalLlmProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly outputs = new Map<string, Buffer>();

  constructor(options: LocalLlmProviderOptions = {}) {
    const validated = assertLoopbackUrl(options.baseUrl ?? "http://127.0.0.1:11434");
    this.baseUrl = validated.toString().replace(/\/$/, "");
    this.model = options.model ?? "qwen2.5-coder:7b";
    this.fetchFn = options.fetchFn ?? fetch;

    this.manifest = {
      schema_version: CONTRACT_SCHEMA_VERSION,
      id: "ollama.local_llm",
      provider: "ollama",
      adapter_version: "0.1.0",
      status: "documented",
      capabilities: ["text_plan", "gdd_draft", "script_assist"],
      access_modes: ["LOCAL"],
      auth: { type: "none", secret_ref: null },
      model: { id: this.model, version: "local-pinned", sunset_at: null },
      formats: { inputs: ["json"], outputs: ["json"] },
      price: {
        currency: "USD",
        unit: "request",
        amount_micros: 0,
        source_url: "https://ollama.com/",
        checked_at: "2026-12-21T00:00:00.000Z",
      },
      rights: {
        code_license: "mit",
        output_license: "apache_2_0",
        commercial_use: "allowed",
        attribution_required: false,
        managed_resale: "disallowed",
      },
      data_policy: { retention: "local_only", training_opt_out: "yes" },
    };
  }

  async probe(): Promise<{ healthy: boolean; detail: string }> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`);
      return {
        healthy: res.ok,
        detail: res.ok
          ? `Local Ollama daemon reachable at ${this.baseUrl}`
          : `Ollama returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        healthy: false,
        detail: `Ollama not running at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /** Installed models and the license each one ships with. Empty when Ollama is not running. */
  async listModels(): Promise<Array<{ name: string; license: "apache_2_0" | "mit" | "unknown" }>> {
    let models: Array<{ name: string }>;
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
      models = ((await res.json()) as { models?: Array<{ name: string }> }).models ?? [];
    } catch {
      return [];
    }
    return Promise.all(
      models.map(async ({ name }) => {
        const res = await this.fetchFn(`${this.baseUrl}/api/show`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: name }),
        });
        const text = ((await res.json()) as { license?: string }).license?.slice(0, 400) ?? "";
        const license = /apache license\s+version 2/i.test(text)
          ? ("apache_2_0" as const)
          : /mit license|permission is hereby granted, free of charge/i.test(text)
            ? ("mit" as const)
            : ("unknown" as const);
        return { name, license };
      }),
    );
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
      access_mode: "LOCAL",
      capability: req.capability,
      currency: "USD",
      estimated_micros: 0,
      max_micros: 0,
      pricing_version: "local-hardware-0",
      expires_at: new Date(now.getTime() + 600_000).toISOString(),
      created_at: now.toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const prompt = String(req.params.prompt ?? "");
    if (!prompt) {
      throw new ProviderAdapterError("unsupported_input", "Prompt parameter is required.");
    }

    const model = typeof req.params.model === "string" ? req.params.model : this.model;
    const res = await this.fetchFn(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        think: false,
        keep_alive: 0, // give the GPU memory back, Blender bakes with it next
        format: req.params.schema ?? "json",
      }),
    });

    if (!res.ok) {
      throw new ProviderAdapterError("transient", `Local Ollama generate failed (HTTP ${res.status}).`, true);
    }

    const body = (await res.json()) as { response?: string };
    const payload = Buffer.from(
      JSON.stringify({ model, response: body.response ?? "" }, null, 2),
      "utf8",
    );
    const jobId = `ollama_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.outputs.set(jobId, payload);
    return { providerJobId: jobId, status: "succeeded", actualMicros: 0 };
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    if (!this.outputs.has(providerJobId)) {
      throw new ProviderAdapterError("permanent", `Unknown local LLM job: ${providerJobId}`);
    }
    return { providerJobId, status: "succeeded", actualMicros: 0 };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    this.outputs.delete(providerJobId);
    return { providerJobId, status: "canceled", actualMicros: 0 };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const buf = this.outputs.get(providerJobId);
    if (!buf) {
      throw new ProviderAdapterError("permanent", `Unknown local LLM job: ${providerJobId}`);
    }
    return {
      bytes: buf,
      sha256: createHash("sha256").update(buf).digest("hex"),
      mimeType: "application/json",
      extension: "json",
    };
  }
}
