import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Project } from "@zoawu/contracts";
import { ARTISTS, type drawnBy } from "@zoawu/engine-adapters";
import { drawPicture, runProgram, scene, type RunProgram } from "../library/maker.js";
import { artistBy } from "../library/phrase.js";
import { CAN } from "../play/talk.js";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import type { Line } from "../runtime/line.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import type { VoiceProgram } from "../runtime/tools.js";
import { TurnSchema, type Turn } from "./talk.js";

export const UNREAL_CAN = `This game is made in Unreal Engine 5, and route says how:
- mission: only for a stealth game with a target in one place. ${CAN}
- story: everything else. Places are built of ready scans of real things, ground and skies. If people are wished, they are MetaHumans. The person can walk through the places and film scenes there. Rules of play of its own beyond that, such as fights, vehicles, puzzles or a door that has to be opened, are not built by themselves yet: when the wish lives from them, say so in the first answer.`;

export const sayIn = (services: LocalRuntimeServices, mind: MindChoice, project: Project, prompt: string, signal: AbortSignal): Promise<Turn> =>
  askJson(services, mind, { project, prompt, schema: TurnSchema, signal });

interface Draw {
  program: () => VoiceProgram | null;
  line: Line;
  run: RunProgram | undefined;
  drawn: typeof drawnBy | undefined;
}

/** An example picture: from a subscription that is on, otherwise from the kit on this computer. */
export async function exampleBy(services: LocalRuntimeServices, project: Project, words: string, signal: AbortSignal, { program, line, run = runProgram, drawn }: Draw): Promise<Buffer> {
  const allowed = services.tools.allowed();
  if (project.privacy !== "local-only" && !services.engine.offlineMode) {
    for (const { tool } of ARTISTS.filter((a) => allowed.has(a.tool))) {
      try {
        return await artistBy(services, tool, project, drawn, scene).draw(words, signal);
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
  }
  const kit = program();
  if (!kit) throw new Error("Nobody who draws is there.");
  const folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-example-")), to = path.join(folder, "example.png");
  try {
    await line.take(signal, () => undefined, () => drawPicture(run, kit, words, to, signal, undefined, scene));
    return readFileSync(to);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
