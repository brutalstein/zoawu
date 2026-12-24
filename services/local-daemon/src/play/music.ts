import { tmpdir } from "node:os";
import type { Mission, MusicCue } from "@zoawu/contracts";
import { musicCues, type MusicBook, type SafePathBroker } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import type { MusicProgram } from "../runtime/tools.js";
import { runAudioWorker } from "./audio-worker.js";
import { recordTakes, stagedTakes, type Takes } from "./takes.js";

export type Composer = (input: { list: string; program: MusicProgram; signal: AbortSignal; done: () => void }) => Promise<void>;

export const composeMusic: Composer = ({ list, program, signal, done }) => {
  const env = { ...process.env, ZOAWU_MUSIC_ROOT: program.root, ZOAWU_MUSIC_MODEL: program.model, ZOAWU_MUSIC_LICENSE: program.license, PYTHONIOENCODING: "utf-8", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" };
  // The program keeps a cache of its own in the folder that it is started from.
  return runAudioWorker(program.python, "music/compose.py", list, { cwd: tmpdir(), env }, signal, done, "The music program stopped.");
};

const takesOf = (root: SafePathBroker, id: string, mission: Mission, program: MusicProgram | null): Takes => ({
  root, at: `${id}/music`, orders: musicCues(mission, playBook("music") as MusicBook), by: program ? { model: program.model, license: program.license } : { model: "acestep-v15-turbo" },
});

export const stagedMusic = (root: SafePathBroker, id: string, mission: Mission, program: MusicProgram | null): Partial<Record<MusicCue["id"], string>> => stagedTakes(takesOf(root, id, mission, program));

export const recordMusic = (root: SafePathBroker, id: string, mission: Mission, program: MusicProgram, compose: Composer, signal: AbortSignal, tell: (said: string) => void): Promise<string> =>
  recordTakes(takesOf(root, id, mission, program), "cues", (list, done) => compose({ list, program, signal, done }), signal, tell);
