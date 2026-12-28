import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONTRACT_SCHEMA_VERSION, type AccessMode, type ProviderManifest, type Quote } from "@zoawu/contracts";
import { launch, MINDS, run, withoutPaidKeys, type Mind, type TokenUse } from "@zoawu/engine-adapters";
import {
  ProviderAdapterError,
  type ProviderAdapter,
  type ProviderDownloadResult,
  type ProviderJobHandle,
  type ProviderSubmitRequest,
} from "@zoawu/provider-sdk";

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const optional = (schema: Json, key: string) => !(Array.isArray(schema.required) && schema.required.includes(key));

/** The schema with no field that may be missing: what was optional is null instead. */
export function allAsked(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(allAsked);
  if (!isJson(schema)) return schema;
  const { properties, ...rest } = schema;
  const out = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, ["enum", "const", "default", "examples", "required"].includes(key) ? value : allAsked(value)]));
  if (!isJson(properties)) return out;
  const fields = Object.entries(properties).map(([key, field]) => [key, optional(schema, key) ? { anyOf: [allAsked(field), { type: "null" }] } : allAsked(field)]);
  return { ...out, properties: Object.fromEntries(fields), required: Object.keys(properties) };
}

/** An answer to `allAsked(schema)` as one to `schema`: a null where a field may be missing means that it is. */
export function onlyGiven(answer: unknown, ...schemas: unknown[]): unknown {
  const ways: Json[] = [];
  const open = (schema: unknown) => {
    if (!isJson(schema)) return;
    ways.push(schema);
    for (const key of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(schema[key])) schema[key].forEach(open);
  };
  schemas.forEach(open);
  if (Array.isArray(answer)) return answer.map((item) => onlyGiven(item, ...ways.map((way) => way.items)));
  if (!isJson(answer)) return answer;
  return Object.fromEntries(Object.entries(answer).flatMap(([key, value]) => {
    const owners = ways.filter((way) => isJson(way.properties) && key in way.properties);
    if (value === null && owners.some((way) => optional(way, key))) return [];
    return [[key, onlyGiven(value, ...owners.map((way) => (way.properties as Json)[key]))]];
  }));
}

/** Asks one program one question. Tests answer in its place. */
export type AskMind = (mind: Mind, prompt: string, schema: unknown, listener?: { heard?: ((soFar: string) => void) | undefined; used?: ((tokens: TokenUse) => void) | undefined; signal?: AbortSignal | undefined; quick?: boolean | undefined; model?: string | undefined; pictures?: readonly Buffer[] | undefined }) => Promise<string>;

/** The whole script of a long game takes the best of them more than a quarter of an hour of thought alone. */
const LONGEST_MS = 60 * 60_000;

/** The program runs in an empty folder of its own, so it sees nothing of the computer but the question. */
export const askMind: AskMind = async (mind, prompt, schema, { heard, used, signal, quick, model, pictures = [] } = {}) => {
  const call = launch(mind.program, mind.script);
  if (!call) throw new ProviderAdapterError("permanent", `${mind.tool} is not installed on this computer.`);
  if (!(await mind.signedIn(call)).yes) {
    throw new ProviderAdapterError("auth", `${mind.tool} is not signed in with a subscription.`);
  }
  const folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-mind-"));
  try {
    const ask = { schema: JSON.stringify(mind.wantsAll ? allAsked(schema) : schema), schemaFile: path.join(folder, "schema.json"), answerFile: path.join(folder, "answer.json"), quick, model, pictures: pictures.map((_, i) => path.join(folder, `picture-${i + 1}.jpg`)) };
    writeFileSync(ask.schemaFile, ask.schema);
    pictures.forEach((bytes, i) => writeFileSync(ask.pictures[i]!, bytes));
    let [rest, soFar] = ["", ""];
    const listen = (printed: string) => {
      const lines = (rest + printed).split("\n");
      rest = lines.pop()!;
      const more = lines.map((line) => mind.adds!(line)).join("");
      if (more) heard!((soFar += more));
    };
    const from = Date.now();
    const { ok, out, err } = await run(call, mind.args(ask), { input: pictures.length && mind.input ? mind.input(prompt, pictures) : prompt, cwd: folder, env: withoutPaidKeys(), timeoutMs: LONGEST_MS, signal, ...(heard && mind.adds && { heard: listen }) });
    const tokens = mind.used?.(out);
    if (tokens) used?.(tokens);
    const answer = ok ? mind.answer(out, existsSync(ask.answerFile) ? readFileSync(ask.answerFile, "utf8") : "") : "";
    if (!ok || !answer) {
      const reason = /limit|quota|\b429\b/i.test(err + out) ? "its plan has no use left for now" : /\b503\b|overloaded/i.test(err + out) ? "its service is busy" : ok ? "it gave no answer" : Date.now() - from >= LONGEST_MS ? `it was not done after ${LONGEST_MS / 60_000} minutes` : "it stopped";
      throw new ProviderAdapterError("transient", `${mind.tool} did not answer: ${reason}.`, true);
    }
    if (!mind.wantsAll) return answer;
    try {
      return JSON.stringify(onlyGiven(JSON.parse(answer), schema));
    } catch {
      return answer; // whoever asked says what is wrong with it
    }
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); // a program that was stopped still holds it for a moment
  }
};

export const mindProviderId = (tool: string) => `${tool}.subscription`;

/** A language model that the owner already pays for with a subscription, through its own program. */
export class MindProvider implements ProviderAdapter {
  readonly manifest: ProviderManifest;
  private readonly answers = new Map<string, Buffer>();

  constructor(
    private readonly mind: Mind,
    private readonly ask: AskMind = askMind,
  ) {
    this.manifest = {
      schema_version: CONTRACT_SCHEMA_VERSION,
      id: mindProviderId(mind.tool),
      provider: mind.tool,
      adapter_version: "0.1.0",
      status: "sandbox_pass",
      capabilities: ["gdd_draft"],
      access_modes: ["SUBSCRIPTION_CONNECTOR"],
      auth: { type: "none", secret_ref: null },
      model: { id: "plan-default", version: "subscription", sunset_at: null },
      formats: { inputs: ["json"], outputs: ["json"] },
      price: { currency: "USD", unit: "request", amount_micros: 0, source_url: "https://github.com/brutalstein/zoawu", checked_at: "2026-12-22T00:00:00.000Z" },
      rights: { code_license: "proprietary_cleared", output_license: "proprietary_cleared", commercial_use: "allowed", attribution_required: false, managed_resale: "disallowed" },
      data_policy: { retention: "provider_plan", training_opt_out: "unknown" },
    };
  }

  async probe() {
    return { healthy: Boolean(launch(this.mind.program, this.mind.script)), detail: this.mind.tool };
  }

  async quote(req: { projectId: string; capability: string; accessMode: AccessMode }): Promise<Quote> {
    if (!this.manifest.capabilities.includes(req.capability)) throw new ProviderAdapterError("unsupported_input", `Unsupported capability: ${req.capability}`);
    const now = Date.now();
    return {
      schema_version: CONTRACT_SCHEMA_VERSION,
      quote_id: `quote_${this.mind.tool}_${now}`,
      project_id: req.projectId,
      provider_id: this.manifest.id,
      access_mode: "SUBSCRIPTION_CONNECTOR",
      capability: req.capability,
      currency: "USD",
      estimated_micros: 0,
      max_micros: 0,
      pricing_version: "subscription",
      expires_at: new Date(now + 600_000).toISOString(),
      created_at: new Date(now).toISOString(),
    };
  }

  async submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle> {
    const response = await this.ask(this.mind, String(req.params.prompt ?? ""), req.params.schema, { heard: req.heard, used: req.used, signal: req.signal, quick: req.quick, model: typeof req.params.model === "string" ? req.params.model : undefined, pictures: req.pictures });
    const providerJobId = `${this.mind.tool}_${randomUUID().slice(0, 8)}`;
    this.answers.set(providerJobId, Buffer.from(JSON.stringify({ response })));
    return { providerJobId, status: "succeeded", actualMicros: 0 };
  }

  async status(providerJobId: string): Promise<ProviderJobHandle> {
    return { providerJobId, status: this.answers.has(providerJobId) ? "succeeded" : "unknown" };
  }

  async cancel(providerJobId: string): Promise<ProviderJobHandle> {
    this.answers.delete(providerJobId);
    return { providerJobId, status: "canceled" };
  }

  async download(providerJobId: string): Promise<ProviderDownloadResult> {
    const bytes = this.answers.get(providerJobId);
    if (!bytes) throw new ProviderAdapterError("permanent", `Unknown job: ${providerJobId}`);
    this.answers.delete(providerJobId);
    return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), mimeType: "application/json", extension: "json" };
  }
}

export const mindProviders = () => MINDS.map((mind) => new MindProvider(mind));
