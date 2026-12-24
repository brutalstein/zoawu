import path from "node:path";
import type { Mission } from "@zoawu/contracts";
import { thingSounds, type SafePathBroker, type ThingBook } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import { python, voiceEnv } from "../film/recordings.js";
import type { VoiceProgram } from "../runtime/tools.js";
import { runAudioWorker } from "./audio-worker.js";
import { recordTakes, stagedTakes, type Takes } from "./takes.js";

export type Foley = (input: { list: string; program: VoiceProgram; signal: AbortSignal; done: () => void }) => Promise<void>;

export const makeSounds: Foley = ({ list, program, signal, done }) => runAudioWorker(python(), "voice/effects.py", list, { env: voiceEnv(program) }, signal, done, "The sound program stopped.");

const takesOf = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram | null): Takes => ({
  root, at: `${id}/sounds`, orders: thingSounds(mission, playBook("things") as ThingBook), by: program ? { model: path.basename(program.model), license: program.license } : {},
});

/** The sounds that the things of a mission have of their own, by their ids. */
export const stagedSounds = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram | null): Record<string, string> => stagedTakes(takesOf(root, id, mission, program));

export const recordSounds = (root: SafePathBroker, id: string, mission: Mission, program: VoiceProgram, make: Foley, signal: AbortSignal, tell: (said: string) => void): Promise<string> =>
  recordTakes(takesOf(root, id, mission, program), "sounds", (list, done) => make({ list, program, signal, done }), signal, tell);
