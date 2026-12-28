import { GameReadingSchema, type GameReading } from "@zoawu/contracts";
import { readGame, titleOf } from "@zoawu/core";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { freeFolder } from "../runtime/folders.js";
import { askJson, type MindChoice } from "../runtime/minds.js";

export const EngineSchema = z.enum(["unreal", "unity", "web"]);
type EngineId = z.infer<typeof EngineSchema>;
const MADE_WITH: Record<EngineId, string> = {
  unreal: "lifelike worlds to walk through, made of scans, people as in films, acted film scenes with voices, whole stealth missions, and small first-person rooms with tasks. For computers only. Other rules of play, such as fights with enemies, driving or large puzzles, cannot be made with it by itself yet",
  unity: "small first-person rooms with tasks: terminals, valves, keycards, crates, a door that opens. Nothing else",
  web: "whole games of nearly every kind with rules of their own, in two or three dimensions, for phones and computers. Their worlds can be built of lifelike scans too, but people and animals stay simple, and there are no film scenes",
};

const AnswerSchema = GameReadingSchema.extend({ title: z.string().trim().min(1).max(60) });

/** What kind of game a brief asks for. The tool set is chosen from it, before there is a project. */
export async function readBrief(
  services: LocalRuntimeServices,
  brief: string,
  mind?: MindChoice,
  engines: readonly EngineId[] = [],
): Promise<{ title: string; reading: GameReading; folder: string; engine?: EngineId }> {
  const first = readGame(brief);
  if (!mind) {
    const title = titleOf(brief) ?? "New game";
    return { title, reading: first, folder: freeFolder(title, undefined, services.engine.listProjectRoots()) };
  }
  const [one, ...more] = engines;
  const { title, engine, ...reading }: z.infer<typeof AnswerSchema> & { engine?: EngineId } = await askJson(services, mind, {
    schema: one ? AnswerSchema.extend({ engine: z.enum([one, ...more]) }) : AnswerSchema,
    prompt: `A person describes a game they want made. Say what kind of game it is, so that a studio can choose its tools.

- title: the one the brief gives. If it gives none, a plain working name in the language of the brief: two or three words of what the game is about.
- kind: two to five English words, such as "Third-person stealth action".
- The numbers go from 0 to 3. A brief that names a famous game wants what that game is known for.
- people: how close the player comes to people. A visible main character is at least 2; acted scenes make it 3.
${engines.length ? `- engine: what the game is made with. Go by what the person wants to do and see, not by single words.\n${engines.map((id) => `  - ${id}: ${MADE_WITH[id]}`).join("\n")}\n` : ""}- realism: 2 when the brief says nothing about the look and there are people in it.

A simple keyword reader found: ${JSON.stringify(first)}

Brief:
${brief}`,
  });
  return { title, reading, folder: freeFolder(title, undefined, services.engine.listProjectRoots()), ...(engine && { engine }) };
}
