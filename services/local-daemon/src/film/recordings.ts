import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { OrchestratorError, type SafePathBroker } from "@zoawu/core";
import { runAudioWorker } from "../play/audio-worker.js";
import { hidePaths } from "../play/takes.js";
import type { Line } from "../runtime/line.js";
import { unreal } from "../runtime/room.js";
import type { VoiceProgram } from "../runtime/tools.js";

/** Records the lines of a list. Tests put their own in place. */
export type Recorder = (input: { /** A file with `motions`, as `workers/voice/say.py` reads it. */ recipe: string; voice: VoiceProgram; signal?: AbortSignal }) => Promise<void>;

/** The Python that comes with Unreal, so nobody has to install one. Its folder has the version in its name. */
export function python(): string {
  const shelf = path.join(unreal().rootDir, "Engine", "Binaries", "ThirdParty", "Python3");
  const program = ["", ...readdirSync(shelf)].map((v) => path.join(shelf, v, "Win64", "python.exe")).findLast((p) => existsSync(p));
  if (!program) throw new OrchestratorError("PYTHON_MISSING", "The Python of Unreal Engine was not found.");
  return program;
}

/** How the voice workers are told of the program. */
export const voiceEnv = (voice: VoiceProgram) => ({ ...process.env, ZOAWU_VOICE_CLI: voice.cli, ZOAWU_VOICE_MODEL: voice.model, ZOAWU_VOICE_LICENSE: voice.license, PYTHONIOENCODING: "utf-8" });

const RECORD_TIMEOUT_MS = 600_000;
const STOP_MS = 5_000;

export const recordLines: Recorder = async ({ recipe, voice, signal }) => {
  const end = new AbortController();
  const forward = () => end.abort(signal?.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener("abort", forward, { once: true });
  const timer = setTimeout(() => end.abort(new Error("The voice program timed out.")), RECORD_TIMEOUT_MS).unref();
  try {
    await runAudioWorker(python(), "voice/say.py", recipe, { env: voiceEnv(voice) }, end.signal, () => undefined, "The voice program stopped.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
};

/** What is being recorded, for whom, and what went wrong. */
export class Recordings {
  private readonly now = new Map<string, { running: boolean; waits?: boolean; problem?: string; end?: AbortController; over?: Promise<void> }>();

  constructor(private readonly recorder: Recorder = recordLines, private readonly line: Line) {}

  checkDestinations(root: SafePathBroker, files: readonly string[]): void {
    for (const file of files) {
      root.resolveRelative(file);
      root.resolveRelative(`${file}.json`);
    }
  }

  /** `key`: whose lines they are. `done` is called when they are there, or when they will not come. */
  begin(key: string, voice: VoiceProgram | null, list: () => string, done: () => void): Promise<void> {
    if (!voice) throw new OrchestratorError("VOICE_MISSING", "There is no voice program on this computer yet.");
    if (this.now.get(key)?.running) throw new OrchestratorError("VOICE_BUSY", "A recording is still running.");
    const recipe = list();
    const end = new AbortController();
    const recording: { running: boolean; waits?: boolean; problem?: string; end?: AbortController; over?: Promise<void> } = { running: true, end };
    const work = this.line
      .take(end.signal, () => (recording.waits = true), () => {
        recording.waits = false;
        return this.recorder({ recipe, voice, signal: end.signal });
      })
      .catch((error: unknown) => {
        if (!end.signal.aborted) recording.problem = `The line was not recorded: ${hidePaths(error instanceof Error ? error.message : String(error))}`;
      })
      .finally(() => {
        recording.running = recording.waits = false;
        delete recording.end;
        delete recording.over;
        done();
      });
    recording.over = work;
    this.now.set(key, recording);
    return work;
  }

  /** Lets go of one that runs or waits. That is no fault. */
  stop = (key: string): void => this.now.get(key)?.end?.abort(new Error("Stopped."));

  /** Stops running recordings, for one project folder or for all of them, and waits briefly for cleanup. */
  async stopAll(rootDir?: string): Promise<void> {
    const key = (dir: string) => (process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir));
    const prefix = rootDir ? (key(rootDir).endsWith(path.sep) ? key(rootDir) : `${key(rootDir)}${path.sep}`) : undefined;
    const active = [...this.now]
      .filter(([file, r]) => r.running && (!prefix || key(file).startsWith(prefix)))
      .map(([, r]) => r);
    for (const recording of active) recording.end?.abort(new Error("Stopped."));
    await Promise.race([Promise.all(active.map((r) => r.over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  of(key: string): { running: boolean; /** Something else has the computer. */ waits: boolean; problem: string | null } {
    const { running = false, waits = false, problem = null } = this.now.get(key) ?? {};
    return { running, waits, problem };
  }
}

/** How long a recording is, in seconds. A file that is no recording has none. */
export function wavSeconds(bytes: Buffer): number {
  if (bytes.length < 44 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE") return 0;
  let rate = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const [name, size] = [bytes.toString("latin1", at, at + 4), bytes.readUInt32LE(at + 4)];
    if (name === "fmt ") {
      if (size < 16 || at + 8 + size > bytes.length) return 0;
      rate = bytes.readUInt32LE(at + 16);
    }
    if (name === "data") return rate > 0 ? Math.min(size, bytes.length - at - 8) / rate : 0;
    at += 8 + size + (size % 2);
  }
  return 0;
}
