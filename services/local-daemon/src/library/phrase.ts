import type { Project } from "@zoawu/contracts";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import type { Phrase } from "./designs.js";

const DRAW = `Someone describes one thing for a game, in any language. Write in English what a picture of it shows, for a program that draws:
one physical object, whole, in at most 70 words. Name its form, its parts and how they join, its materials, colors and wear.
Keep everything that they said, add only what a thing like this needs, and say nothing of the background, the light or the camera.`;
const CHANGE = `Someone looks at a picture of a thing for a game and says what should change, in any language. Write it in English as one instruction for a
program that edits pictures, in at most 50 words: which part, and what it looks like afterwards. Change only what they said.`;

/** The words of a person as the program that draws reads them best. */
export const phraseBy = (services: LocalRuntimeServices, mind: MindChoice, project: Project): Phrase => async (words, change, signal) => {
  const prompt = change ? `${CHANGE}\n\nThe thing: ${change.of}\nWhat should change: ${words}` : `${DRAW}\n\nThe thing: ${words}`;
  return (await askJson(services, mind, { project, prompt, schema: z.object({ words: z.string().trim().min(2).max(900) }), signal, quick: true })).words;
};
