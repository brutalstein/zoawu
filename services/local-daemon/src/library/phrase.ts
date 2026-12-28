import type { Project } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import { ARTISTS, drawnBy } from "@zoawu/engine-adapters";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, mayAsk, type MindChoice } from "../runtime/minds.js";
import type { Draws, Phrase } from "./designs.js";
import { portrait } from "./maker.js";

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

/** Has the subscription `tool` draw. What its maker allows with the pictures is for the person to look up, so nothing is claimed for a release. */
export function artistBy(services: LocalRuntimeServices, tool: string, project: Project, draw: typeof drawnBy = drawnBy, as = portrait): Draws {
  const artist = ARTISTS.find((a) => a.tool === tool);
  if (!artist) throw new OrchestratorError("ARTIST_UNKNOWN", `There is nobody called '${tool}' who draws.`);
  mayAsk(services, { tool }, project);
  if (services.engine.offlineMode) throw new OrchestratorError("OFFLINE", `${artist.name} needs the internet, and Zoawu is set to stay offline.`);
  return {
    by: { name: artist.name, license: "unknown" },
    draw: (words, signal) => {
      services.engine.noteTokens(project.project_id, { tool });
      return draw(artist, `Draw exactly one picture with your own image tool, square, 1024 x 1024. Your own helper for pictures may do it, but no connected service and nothing that costs credits. Only draw: run no commands, and read, copy or change no files. The picture:\n\n${as(words)}`, signal);
    },
  };
}
