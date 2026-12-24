import { createHash, randomUUID } from "node:crypto";
import {
  CONTRACT_SCHEMA_VERSION,
  type AccessMode,
  type ProviderManifest,
  type Quote,
} from "@zoawu/contracts";
import { memoryFull } from "@zoawu/engine-adapters";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

const RESTRICTION_RE =
  /\b(?:non-?commercial|research(?:\s+purposes)?\s+only|additional\s+restriction|acceptable\s+use|prohibited|forbidden|gpl|lgpl|agpl|polyform|cc-by-nc|creative\s+commons|evaluation\s+only|personal\s+use\s+only|monthly\s+active\s+users)\b/i;

const MIT_FULL_RE =
  /^(?:(?:the )?mit license(?:\s*\(mit\))?\s+)?(?:copyright\b.{0,200}?\s+)?permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files \(the ["']software["']\), to deal in the software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and\/or sell copies of the software, and to permit persons to whom the software is furnished to do so, subject to the following conditions:\s*the above copyright notice and this permission notice shall be included in all copies or substantial portions of the software\.\s*the software is provided ["']as is["'], without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement\. in no event shall the authors or copyright holders be liable for any claim, damages or other liability, whether in an action of contract, tort or otherwise, arising from, out of or in connection with the software or the use or other dealings in the software\.$/i;

const APACHE_NOTICE_RE =
  /^(?:copyright\b.{0,200}?\s+)?licensed under the apache license, version 2\.0 \(the ["']license["']\); you may not use this file except in compliance with the license\. you may obtain a copy of the license at https?:\/\/www\.apache\.org\/licenses\/license-2\.0(?:\s+unless required by applicable law or agreed to in writing, software distributed under the license is distributed on an ["']as is["'] basis, without warranties or conditions of any kind, either express or implied\. see the license for the specific language governing permissions and limitations under the license\.)?$/i;

const APACHE_APPENDIX_LEAD_RE =
  /^appendix: how to apply the apache license to your work\. to apply the apache license to your work, attach the following boilerplate notice, with the fields enclosed by brackets "\[\]" replaced with your own identifying information\. \(don't include the brackets!\) the text should be enclosed in the appropriate comment syntax for the file format\. we also recommend that a file or class name and description of purpose be included on the same "printed page" as the copyright notice for easier identification within third-party archives\.\s+/i;

const APACHE_SECTIONS = [
  "1. definitions.",
  "2. grant of copyright license.",
  "3. grant of patent license.",
  "4. redistribution.",
  "5. submission of contributions.",
  "6. trademarks.",
  "7. disclaimer of warranty.",
  "8. limitation of liability.",
  "9. accepting warranty or additional liability.",
];

function classifyModelLicense(raw: unknown): "apache_2_0" | "mit" | "unknown" {
  if (typeof raw !== "string") return "unknown";
  const norm = raw.replace(/\s+/g, " ").trim();
  if (!norm || norm.length > 16_000 || RESTRICTION_RE.test(norm)) return "unknown";
  if (/^apache(?: license(?:,)? version 2\.0|-2\.0)$/i.test(norm)) return "apache_2_0";
  if (/^mit(?: license)?$/i.test(norm)) return "mit";
  if (MIT_FULL_RE.test(norm)) return "mit";
  if (APACHE_NOTICE_RE.test(norm)) return "apache_2_0";
  if (
    /^(?:copyright\b.{0,200}?\s+)?apache license\s+version 2\.0, january 2004\s+https?:\/\/www\.apache\.org\/licenses\/?\s+terms and conditions for use, reproduction, and distribution\s+1\. definitions\./i.test(
      norm,
    )
  ) {
    const lower = norm.toLowerCase();
    let pos = 0;
    for (const heading of APACHE_SECTIONS) {
      const next = lower.indexOf(heading, pos);
      if (next < 0) return "unknown";
      pos = next + heading.length;
    }
    if (lower.includes("10.", pos)) return "unknown";
    const endIdx = lower.indexOf("end of terms and conditions", pos);
    if (endIdx >= 0) {
      const tail = norm.slice(endIdx + "end of terms and conditions".length).trim();
      if (!tail || APACHE_NOTICE_RE.test(tail)) return "apache_2_0";
      const appendixLead = APACHE_APPENDIX_LEAD_RE.exec(tail);
      if (appendixLead && APACHE_NOTICE_RE.test(tail.slice(appendixLead[0].length))) {
        return "apache_2_0";
      }
      return "unknown";
    }
    const tail = norm.slice(pos);
    const noticeStart = tail.search(/\bcopyright\b|\blicensed under the apache license/i);
    if (noticeStart >= 0 && noticeStart <= 600 && APACHE_NOTICE_RE.test(tail.slice(noticeStart))) {
      return "apache_2_0";
    }
  }
  return "unknown";
}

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

  private async modelLicense(model: string): Promise<"apache_2_0" | "mit" | "unknown"> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/show`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model }),
      });
      if (!res.ok) return "unknown";
      const body = (await res.json()) as { license?: unknown };
      return classifyModelLicense(body.license);
    } catch {
      return "unknown";
    }
  }

  private async sees(model: string): Promise<boolean> {
    const res = await this.fetchFn(`${this.baseUrl}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }) });
    const { capabilities } = (res.ok ? await res.json() : {}) as { capabilities?: unknown };
    return Array.isArray(capabilities) && capabilities.includes("vision");
  }

  /** Installed models and the license each one ships with. Empty when Ollama is not running. */
  async listModels(): Promise<Array<{ name: string; license: "apache_2_0" | "mit" | "unknown" }>> {
    let models: Array<{ name: string }>;
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return [];
      models = ((await res.json()) as { models?: Array<{ name: string }> }).models ?? [];
    } catch {
      return [];
    }
    return Promise.all(
      models.map(async ({ name }) => ({ name, license: await this.modelLicense(name) })),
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
    const license = await this.modelLicense(model);
    if (license === "unknown") {
      throw new ProviderAdapterError(
        "rights",
        `Local model '${model}' does not state a verified Apache 2.0 or MIT license.`,
      );
    }
    if (req.pictures?.length && !(await this.sees(model))) throw new ProviderAdapterError("unsupported_input", `The local model '${model}' cannot see pictures. Take them out, or pick another reader.`);
    let response = "", last: { done?: unknown; prompt_eval_count?: unknown; eval_count?: unknown } = {};
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: req.signal ?? null,
        body: JSON.stringify({
          model,
          prompt,
          ...(req.pictures?.length && { images: req.pictures.map((p) => p.toString("base64")) }),
          stream: true, // a long answer in one piece would be cut off after five silent minutes
          think: false,
          keep_alive: 0, // give the GPU memory back, Blender bakes with it next
          format: req.params.schema ?? "json",
        }),
      });
      if (!res.ok) {
        throw new ProviderAdapterError("transient", memoryFull(await res.text()) ?? `Local Ollama generate failed (HTTP ${res.status}).`, true);
      }
      const read = (line: string) => {
        if (!line.trim()) return;
        const part = JSON.parse(line) as typeof last & { response?: unknown; error?: unknown };
        if (part.error) throw new ProviderAdapterError("transient", memoryFull(String(part.error)) ?? "Local Ollama stopped in the middle of its answer.", true);
        last = part;
        if (typeof part.response !== "string" || !part.response) return;
        response += part.response;
        req.heard?.(response);
      };
      const decoder = new TextDecoder();
      let rest = "";
      for await (const chunk of res.body ?? []) {
        const lines = (rest + decoder.decode(chunk as Uint8Array, { stream: true })).split("\n");
        rest = lines.pop()!;
        lines.forEach(read);
      }
      read(rest + decoder.decode());
    } catch (error) {
      req.signal?.throwIfAborted();
      if (error instanceof ProviderAdapterError) throw error;
      throw new ProviderAdapterError("transient", "Ollama does not answer. See in Tools whether it runs, then try again.", true);
    }
    const [input, output] = [last.prompt_eval_count, last.eval_count];
    if (typeof input === "number" || typeof output === "number") req.used?.({ input: Number(input ?? 0), cached: 0, output: Number(output ?? 0) });
    if (last.done !== true || !response) {
      throw new ProviderAdapterError("transient", `Local Ollama returned an incomplete response for '${model}'.`, true);
    }
    const payload = Buffer.from(
      JSON.stringify({ model, response }, null, 2),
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
    this.outputs.delete(providerJobId);
    return {
      bytes: buf,
      sha256: createHash("sha256").update(buf).digest("hex"),
      mimeType: "application/json",
      extension: "json",
    };
  }
}
