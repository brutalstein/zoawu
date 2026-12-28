import type { Project } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import type { TokenUse } from "@zoawu/engine-adapters";
import { mindProviderId } from "@zoawu/providers";
import { z } from "zod";
import type { LocalRuntimeServices } from "./executor.js";

/** Who reads: a subscription (`claude`), with one of its models or the usual one, or `ollama` with one of its models. */
export interface MindChoice {
  tool: string;
  model?: string | undefined;
}
const NAMES: Record<string, string> = { claude: "Claude", codex: "ChatGPT", agy: "Antigravity" };
const nameOf = ({ tool, model }: MindChoice) => (tool === "ollama" ? `The local model '${model}'` : (NAMES[tool] ?? tool));

export const unusable = (mind: MindChoice, reason: string) =>
  new Error(`${nameOf(mind)} gave no usable answer (${reason}). Try again, or pick another reader.`);

/** How often somebody who listens hears how far the answer is. */
const LISTEN_MS = 2500;

/** An online tool is only asked when the person has turned it on, and never for a project that is to stay on this computer. */
export function mayAsk(services: LocalRuntimeServices, mind: MindChoice, project: Project | undefined): void {
  if (!services.tools.allowed().has(mind.tool)) throw new OrchestratorError("TOOL_OFF", `${nameOf(mind)} is off. Turn it on in Tools first.`);
  if (project?.privacy === "local-only") {
    throw new OrchestratorError("PROJECT_LOCAL", `${project.name} is set to stay on this computer. Change that in Tools, or pick a reader that works here.`);
  }
}

/**
 * One question, one answer in the shape asked for. An online tool is only asked when the person has
 * turned it on, and never for a project that is to stay on this computer.
 */
/** `raw`: the answer comes back as it was given, for whoever checks it and has it put right. */
export async function askJson<S extends z.ZodType>(
  services: LocalRuntimeServices,
  mind: MindChoice,
  { project, prompt, schema, heard, signal, quick, raw, pictures }: { project?: Project; prompt: string; schema: S; /** What there is of the answer, while it is written. Not checked against the schema. */ heard?: ((part: unknown) => void) | undefined; signal?: AbortSignal | undefined; quick?: boolean; raw?: boolean; pictures?: readonly Buffer[] },
): Promise<z.infer<S>> {
  const local = mind.tool === "ollama";
  const adapter = services.providers.get(local ? services.localLlm.manifest.id : mindProviderId(mind.tool));
  if (!adapter) throw new OrchestratorError("MIND_UNKNOWN", `There is no reader called '${mind.tool}'.`);
  const accessMode = local ? "LOCAL" : "SUBSCRIPTION_CONNECTOR";
  if (!local) mayAsk(services, mind, project);
  services.engine.policy.evaluateProvider(
    adapter.manifest,
    {
      projectPrivacy: project?.privacy ?? "hybrid-consent",
      offlineMode: services.engine.offlineMode,
      requestedAccessMode: accessMode,
      requireCommercialRights: true,
      cloudConsentGranted: !local,
      allowPaidFallback: false,
      maxCostMicros: 0,
    },
    0,
  );
  if (local) {
    const installed = (await services.localLlm.listModels()).find((m) => m.name === mind.model);
    if (!installed) throw new Error(`The local model '${mind.model}' is not installed in Ollama.`);
    if (installed.license === "unknown") {
      throw new Error(`'${mind.model}' does not state an Apache 2.0 or MIT license, so its output cannot go into a game.`);
    }
  }
  let last = Date.now();
  // Counted once for each question, also when it fails or its program does not say how much it took.
  let tokens: TokenUse | undefined;
  const job = await adapter.submit({
    projectId: project?.project_id ?? "none",
    taskId: "read",
    idempotencyKey: `read:${Date.now()}`,
    capability: "gdd_draft",
    accessMode,
    params: { model: mind.model, schema: raw ? loose(z.toJSONSchema(schema, { target: "draft-7" })) : z.toJSONSchema(schema, { target: "draft-7" }), prompt },
    signal,
    quick,
    pictures,
    used: (took) => (tokens = took),
    ...(heard && {
      heard: (soFar: string) => {
        if (Date.now() - last < LISTEN_MS) return;
        last = Date.now();
        const part = asFar(soFar);
        if (part !== undefined) {
          try {
            heard(part);
          } catch {
            // Streaming partial callbacks must not throw out of the stdout listener.
          }
        }
      },
    }),
  }).finally(() => {
    if (project) services.engine.noteTokens(project.project_id, { tool: mind.tool, model: mind.model, tokens });
  });
  let bytes: Buffer;
  try {
    ({ bytes } = await adapter.download(job.providerJobId));
  } finally {
    // Drop any response buffer kept in the adapter, including after failed downloads.
    await adapter.cancel(job.providerJobId).catch(() => undefined);
  }
  const { response } = JSON.parse(bytes.toString("utf8")) as { response: string };
  let json: unknown;
  try {
    json = JSON.parse(response);
  } catch {
    throw unusable(mind, "incomplete answer");
  }
  if (raw) return json as z.infer<S>;
  const answer = schema.safeParse(json);
  if (!answer.success) throw unusable(mind, answer.error.issues[0]?.path.join(".") || "wrong shape");
  return answer.data;
}

const LIMITS: Record<string, (limit: unknown) => string> = {
  minLength: (n) => `at least ${n} characters`,
  maxLength: (n) => `at most ${n} characters`,
  minItems: (n) => `at least ${n}`,
  maxItems: (n) => `at most ${n}`,
  minimum: (n) => `from ${n}`,
  maximum: (n) => `up to ${n}`,
  pattern: (p) => `written like ${p}`,
};
/**
 * The limits as words. The program of a mind throws a whole answer away for one line that is a letter too long, and has it
 * written anew. Whoever takes a raw answer looks for that and has only that line put right.
 */
export function loose(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(loose);
  if (!schema || typeof schema !== "object") return schema;
  const words: string[] = [];
  const kept = Object.entries(schema).flatMap(([key, value]): Array<[string, unknown]> => {
    const limit = LIMITS[key];
    if (limit) return words.push(limit(value)), [];
    // Under "properties" stand names, not keywords.
    return [[key, key === "properties" ? Object.fromEntries(Object.entries(value as object).map(([name, of]) => [name, loose(of)])) : key === "enum" || key === "const" ? value : loose(value)]];
  });
  const { description, ...rest } = Object.fromEntries(kept) as { description?: string };
  return words.length || description ? { ...rest, description: [description, ...words].filter(Boolean).join("; ") } : rest;
}

/** JSON that is still being written, up to the last value that is whole. */
export function asFar(text: string): unknown {
  const open: string[] = [];
  let cut: { at: number; open: string } | undefined;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") open.push(c === "{" ? "}" : "]");
    else if (c === "}" || c === "]") {
      open.pop();
      cut = { at: i + 1, open: open.toReversed().join("") };
    } else if (c === ",") cut = { at: i, open: open.toReversed().join("") };
  }
  try {
    return cut && (JSON.parse(text.slice(0, cut.at) + cut.open) as unknown);
  } catch {
    return undefined; // it began again
  }
}
