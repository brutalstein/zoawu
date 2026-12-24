import path from "node:path";
import type { Mission } from "@zoawu/contracts";
import { OrchestratorError, thingSounds, type SafePathBroker, type ThingBook } from "@zoawu/core";
import { launch, playBook } from "@zoawu/engine-adapters";
import { python, voiceEnv } from "../film/recordings.js";
import type { VoiceProgram } from "../runtime/tools.js";
import { runAudioWorker } from "./audio-worker.js";
import { recordTakes, stagedTakes, type Takes } from "./takes.js";

export type Foley = (input: { list: string; program: VoiceProgram; signal: AbortSignal; done: () => void; again?: boolean }) => Promise<void>;

function effectsPython(): string {
  try {
    return python();
  } catch {
    // A light game can use the Python already on this computer without Unreal.
    const found = launch("python");
    if (found && !found.exe.toLowerCase().split(path.sep).includes("windowsapps")) return found.exe;
    throw new OrchestratorError("PYTHON_MISSING", "The sound program needs a local Python.");
  }
}

export const makeSounds: Foley = ({ list, program, signal, done, again }) =>
  runAudioWorker(effectsPython(), "voice/effects.py", list, { env: { ...voiceEnv(program), ZOAWU_EFFECTS_AGAIN: again ? "1" : "" } }, signal, done, "The sound program stopped.");

const takesOf = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram | null): Takes => ({
  root, at: `${id}/sounds`, orders: thingSounds(mission, playBook("things") as ThingBook), by: program ? { model: path.basename(program.model), license: program.license } : {},
});

/** The sounds that the things of a mission have of their own, by their ids. */
export const stagedSounds = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram | null): Record<string, string> => stagedTakes(takesOf(root, id, mission, program));

export const recordSounds = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram, make: Foley, signal: AbortSignal, tell: (said: string) => void): Promise<string> =>
  recordEffects(takesOf(root, id, mission, program), program, make, signal, tell);

export const recordEffects = (takes: Takes, program: VoiceProgram, make: Foley, signal: AbortSignal, tell: (said: string) => void, again = false): Promise<string> =>
  recordTakes(takes, "sounds", (list, done) => make({ list, program, signal, done, again }), signal, tell);
