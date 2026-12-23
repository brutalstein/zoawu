import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { OrchestratorError, type SafePathBroker } from "@zoawu/core";
import { unreal, WORKERS } from "../runtime/room.js";
import type { VoiceProgram } from "../runtime/tools.js";

/** Records the lines of a list. Tests put their own in place. */
export type Recorder = (input: { /** A file with `motions`, as `workers/voice/say.py` reads it. */ recipe: string; voice: VoiceProgram }) => Promise<void>;

/** The Python that comes with Unreal, so nobody has to install one. Its folder has the version in its name. */
export function python(): string {
  const shelf = path.join(unreal().rootDir, "Engine", "Binaries", "ThirdParty", "Python3");
  const program = ["", ...readdirSync(shelf)].map((v) => path.join(shelf, v, "Win64", "python.exe")).findLast((p) => existsSync(p));
  if (!program) throw new OrchestratorError("PYTHON_MISSING", "The Python of Unreal Engine was not found.");
  return program;
}

/** How the voice workers are told of the program. */
export const voiceEnv = (voice: VoiceProgram) => ({ ...process.env, ZOAWU_VOICE_CLI: voice.cli, ZOAWU_VOICE_MODEL: voice.model, ZOAWU_VOICE_LICENSE: voice.license, PYTHONIOENCODING: "utf-8" });

export const recordLines: Recorder = ({ recipe, voice }) => {
  const program = python();
  return new Promise((resolve, reject) => {
    execFile(
      program,
      [path.join(WORKERS, "voice", "say.py"), recipe],
      {
        env: voiceEnv(voice),
        timeout: 600_000,
        windowsHide: true,
      },
      (error, _out, stderr) => (error ? reject(new Error(stderr.trim().split("\n").at(-1) || error.message)) : resolve()),
    );
  });
};

/** What is being recorded, for whom, and what went wrong. */
export class Recordings {
  private readonly now = new Map<string, { running: boolean; problem?: string }>();

  constructor(private readonly recorder: Recorder = recordLines) {}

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
    const recording: { running: boolean; problem?: string } = { running: true };
    this.now.set(key, recording);
    return Promise.resolve()
      .then(() => this.recorder({ recipe, voice }))
      .catch((error: unknown) => {
        recording.problem = `The line was not recorded: ${error instanceof Error ? error.message : String(error)}`;
      })
      .finally(() => {
        recording.running = false;
        done();
      });
  }

  of(key: string): { running: boolean; problem: string | null } {
    const { running = false, problem = null } = this.now.get(key) ?? {};
    return { running, problem };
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
