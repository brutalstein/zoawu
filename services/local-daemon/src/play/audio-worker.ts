import { spawn, type SpawnOptions } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { WORKERS } from "../runtime/room.js";

export function runAudioWorker(python: string, script: string, list: string, options: Pick<SpawnOptions, "cwd" | "env">, signal: AbortSignal, done: () => void, failure: string): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = spawn(python, ["-B", path.join(WORKERS, "audio_worker.py"), path.join(WORKERS, script), list], {
      ...options, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const stop = () => worker.stdin.end();
    signal.addEventListener("abort", stop, { once: true });
    let wrong = "", error: Error | undefined;
    worker.stdin.on("error", (err) => { error ??= err; });
    worker.stderr.on("data", (part: Buffer) => (wrong = (wrong + part.toString("utf8")).slice(-4000)));
    createInterface({ input: worker.stdout }).on("line", done);
    worker.once("error", (err) => { error = err; });
    worker.once("close", (code) => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) reject(signal.reason);
      else if (error) reject(error);
      else if (code === 0) resolve();
      else reject(new Error(wrong.trim().split("\n").at(-1) || failure));
    });
  });
}
