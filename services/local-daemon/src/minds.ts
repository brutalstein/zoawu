import type { Project } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import { mindProviderId } from "@zoawu/providers";
import { z } from "zod";
import type { LocalRuntimeServices } from "./executor.js";

/** Who reads: a subscription (`claude`), or `ollama` with one of its models. */
export interface MindChoice {
  tool: string;
  model?: string | undefined;
}
const NAMES: Record<string, string> = { claude: "Claude", codex: "ChatGPT" };
const nameOf = ({ tool, model }: MindChoice) => (tool === "ollama" ? `The local model '${model}'` : (NAMES[tool] ?? tool));

export const unusable = (mind: MindChoice, reason: string) =>
  new Error(`${nameOf(mind)} gave no usable answer (${reason}). Try again, or pick another reader.`);

/**
 * One question, one answer in the shape asked for. An online tool is only asked when the person has
 * turned it on, and never for a project that is to stay on this computer.
 */
export async function askJson<S extends z.ZodType>(
  services: LocalRuntimeServices,
  mind: MindChoice,
  { project, prompt, schema }: { project?: Project; prompt: string; schema: S },
): Promise<z.infer<S>> {
  const local = mind.tool === "ollama";
  const adapter = services.providers.get(local ? services.localLlm.manifest.id : mindProviderId(mind.tool));
  if (!adapter) throw new OrchestratorError("MIND_UNKNOWN", `There is no reader called '${mind.tool}'.`);
  const accessMode = local ? "LOCAL" : "SUBSCRIPTION_CONNECTOR";
  const allowed = services.tools.allowed().has(mind.tool);
  if (!local && !allowed) throw new OrchestratorError("TOOL_OFF", `${nameOf(mind)} is off. Turn it on in Tools first.`);
  if (!local && project?.privacy === "local-only") {
    throw new OrchestratorError("PROJECT_LOCAL", `${project.name} is set to stay on this computer. Change that in Tools, or pick a reader that works here.`);
  }
  services.engine.policy.evaluateProvider(
    adapter.manifest,
    {
      projectPrivacy: project?.privacy ?? "hybrid-consent",
      offlineMode: services.engine.offlineMode,
      requestedAccessMode: accessMode,
      requireCommercialRights: true,
      cloudConsentGranted: allowed,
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
  const job = await adapter.submit({
    projectId: project?.project_id ?? "none",
    taskId: "read",
    idempotencyKey: `read:${Date.now()}`,
    capability: "gdd_draft",
    accessMode,
    params: { model: mind.model, schema: z.toJSONSchema(schema, { target: "draft-7" }), prompt },
  });
  const { response } = JSON.parse((await adapter.download(job.providerJobId)).bytes.toString("utf8")) as { response: string };
  let json: unknown;
  try {
    json = JSON.parse(response);
  } catch {
    throw unusable(mind, "incomplete answer");
  }
  const answer = schema.safeParse(json);
  if (!answer.success) throw unusable(mind, answer.error.issues[0]?.path.join(".") || "wrong shape");
  return answer.data;
}
