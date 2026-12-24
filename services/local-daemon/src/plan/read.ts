import { GameReadingSchema, type GameReading } from "@zoawu/contracts";
import { readGame, titleOf } from "@zoawu/core";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { freeFolder } from "../runtime/folders.js";
import { askJson, type MindChoice } from "../runtime/minds.js";

const AnswerSchema = GameReadingSchema.extend({ title: z.string().trim().min(1).max(60) });

/** What kind of game a brief asks for. The tool set is chosen from it, before there is a project. */
export async function readBrief(
  services: LocalRuntimeServices,
  brief: string,
  mind?: MindChoice,
): Promise<{ title: string; reading: GameReading; folder: string }> {
  const first = readGame(brief);
  if (!mind) {
    const title = titleOf(brief) ?? "New game";
    return { title, reading: first, folder: freeFolder(title, undefined, services.engine.listProjectRoots()) };
  }
  const { title, ...reading } = await askJson(services, mind, {
    schema: AnswerSchema,
    prompt: `A person describes a game they want made. Say what kind of game it is, so that a studio can choose its tools.

- title: the one the brief gives. If it gives none, a short, evocative one in the language of the brief, without the name of an existing game.
- kind: two to five English words, such as "Third-person stealth action".
- The numbers go from 0 to 3. A brief that names a famous game wants what that game is known for.
- people: how close the player comes to people. A visible main character is at least 2; acted scenes make it 3.
- realism: 2 when the brief says nothing about the look and there are people in it.

A simple keyword reader found: ${JSON.stringify(first)}

Brief:
${brief}`,
  });
  return { title, reading, folder: freeFolder(title, undefined, services.engine.listProjectRoots()) };
}
