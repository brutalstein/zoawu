import { HexColorSchema, PlanIdeaSchema, type ForgeSpec, type Project } from "@zoawu/contracts";
import { fitRoom, GOAL_KINDS, goalText, type Draft } from "@zoawu/core";
import { loadForgeKits } from "@zoawu/providers";
import { z } from "zod";
import type { LocalRuntimeServices } from "./executor.js";

const Look = {
  paint: HexColorSchema.nullable().describe("Main color, or null for the default look"),
  glow: HexColorSchema.nullable().describe("Color of its lights, or null"),
  wear: z.number().min(0).max(1).describe("0 is new, 1 is wrecked"),
};
const Kind = z.enum(GOAL_KINDS.map(({ kit, action }) => `${kit}:${action}`) as [string, ...string[]]);
const PropKit = z.enum(["supply_crate", "fuel_barrel", "valve_pipe"]);
/** The flat shape the model fills in. Ollama holds its answer to this schema. */
const ModelAnswerSchema = PlanIdeaSchema.omit({
  genre: true,
  language: true,
  time_limit_s: true,
  ambience: true,
  door: true,
  objectives: true,
  props: true,
}).extend({
  door: z.object(Look),
  goals: z
    .array(z.object({ kind: Kind, label: z.string(), done: z.string(), count: z.number().int().min(1).max(6), ...Look }))
    .min(1)
    .max(5),
  props: z.array(z.object({ kit: PropKit, count: z.number().int().min(1).max(6), ...Look })).max(6),
});

const forgeOf = (kit: string, look: { paint: string | null; glow: string | null; wear: number }): ForgeSpec => ({
  kit,
  ...(look.paint && { paint: look.paint }),
  ...(look.glow && { glow: look.glow }),
  wear: Math.round(look.wear * 20) / 20,
});

/**
 * Lets an installed Ollama model improve on what the built-in reader found. Nothing leaves the
 * computer. Facts the reader is sure of (language, time limit, door, what cannot be built) stay, and
 * the answer goes through the same schema and layout checks as a plan written by hand.
 */
export async function draftWithLocalModel(
  services: LocalRuntimeServices,
  project: Project,
  brief: string,
  model: string,
): Promise<Draft> {
  const { adapter } = await services.providers.route(
    "gdd_draft",
    {
      projectPrivacy: project.privacy,
      offlineMode: services.engine.offlineMode,
      requestedAccessMode: "LOCAL",
      requireCommercialRights: true,
      cloudConsentGranted: false,
      allowPaidFallback: false,
      maxCostMicros: 0,
    },
    project.project_id,
  );
  const installed = (await services.localLlm.listModels()).find((m) => m.name === model);
  if (!installed) throw new Error(`The local model '${model}' is not installed in Ollama.`);
  if (installed.license === "unknown") {
    throw new Error(`'${model}' does not state an Apache 2.0 or MIT license, so its output cannot go into a game.`);
  }

  const found = services.planner.draft(brief, project.name);
  const named = Object.keys(found.idea.door).length > 1;
  const examples = GOAL_KINDS.slice(0, 4)
    .map(({ kit, action }) => `"${goalText(kit, action, 1, found.idea.language)?.label}"`)
    .join(", ");
  const job = await adapter.submit({
    projectId: project.project_id,
    taskId: "draft",
    idempotencyKey: `draft:${Date.now()}`,
    capability: "gdd_draft",
    accessMode: "LOCAL",
    params: {
      model,
      schema: z.toJSONSchema(ModelAnswerSchema, { target: "draft-7" }),
      prompt: `Turn the brief into a plan for a very small first-person 3D game.

The game is always: one closed room, one to five goals, and an exit door that opens when all goals are done. The player walks and presses one key to use things. There are no enemies, weapons, other characters, sounds, vehicles or outdoor areas.
Objects that exist: power terminal, access keycard, supply crate, fuel barrel, valve on a pipe, wall lamp. Goals can only use these.

Rules:
- Keep what the brief states: title, colors, counts and sizes. Invent a short, evocative title only when none is given.
- goals: in the order the player should do them. A goal that needs two of the same thing is one goal with count 2. "label" is an instruction that starts with a verb and names the real object, at most 50 characters, such as ${examples}. "done" is one short sentence shown afterwards.
- props: other objects standing in the room.
- colors.background is almost black; colors.wall suits the place; colors.accent is the lamp light; colors.signal is the light of finished goals.
- brightness: 0.6 for dark, 1 for normal, 1.4 for bright. room_m is width and depth in meters. 
- intro and ending: one sentence each, at most 140 characters.
- Write title, label, done, intro and ending in ${found.idea.language === "tr" ? "Turkish" : "English"}.

A simple keyword reader made this first version. Keep its goals and counts when the brief supports them, correct what it missed, and write better text:
${JSON.stringify({ goals: found.idea.objectives, props: found.idea.props, room_m: found.idea.room_m })}

Brief:
${brief}`,
    },
  });
  const { response } = JSON.parse((await adapter.download(job.providerJobId)).bytes.toString("utf8")) as {
    response: string;
  };

  const unusable = (reason: string) =>
    new Error(`The local model gave no usable plan (${reason}). Try again, or use the built-in reader.`);
  let json: unknown;
  try {
    json = JSON.parse(response);
  } catch {
    throw unusable("incomplete answer");
  }
  const answer = ModelAnswerSchema.safeParse(json);
  if (!answer.success) throw unusable(answer.error.issues[0]?.path.join(".") ?? "wrong shape");
  const { door, goals, props, ...rest } = answer.data;
  const idea = PlanIdeaSchema.safeParse({
    ...rest,
    genre: found.idea.genre,
    language: found.idea.language,
    time_limit_s: found.idea.time_limit_s,
    ambience: found.idea.ambience,
    door: named ? found.idea.door : forgeOf("security_door", door),
    objectives: goals.map(({ kind, label, done, count, ...look }) => {
      const [kit, action] = kind.split(":") as [string, string];
      return { forge: forgeOf(kit, look), action, label, done, count };
    }),
    props: props
      .filter((prop, i) => props.findIndex((p) => p.kit === prop.kit && p.paint === prop.paint) === i)
      .map(({ kit, count, ...look }) => ({ forge: forgeOf(kit, look), count })),
  });
  if (!idea.success) throw unusable(idea.error.issues[0]?.path.join(".") ?? "wrong shape");
  const fitted = fitRoom(idea.data, loadForgeKits());
  const grew = String(fitted.room_m) !== String(idea.data.room_m);
  return {
    idea: fitted,
    notes: grew ? [`The room is ${fitted.room_m.join(" x ")} m, so that everything fits.`] : [],
    missing: found.missing,
  };
}
