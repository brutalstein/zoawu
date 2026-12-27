import { spawn, type SpawnOptions } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { killProcessTree, memoryFull } from "@zoawu/engine-adapters";
import { WORKERS } from "../runtime/room.js";
import { hidePaths } from "./takes.js";

const STOP_MS = 5_000;

export function runAudioWorker(python: string, script: string, list: string, options: Pick<SpawnOptions, "cwd" | "env">, signal: AbortSignal, done: () => void, failure: string): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = spawn(python, ["-B", path.join(WORKERS, "audio_worker.py"), path.join(WORKERS, script), list], {
      ...options, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const lines = createInterface({ input: worker.stdout }).on("line", done);
    const roots = [WORKERS, path.dirname(list)];
    let settled = false, wrong = "", error: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", stop);
      if (stopTimer) clearTimeout(stopTimer);
      lines.close();
      if (err !== undefined) reject(err);
      else resolve();
    };
    const stop = () => {
      worker.stdin.end();
      // Fall back to killing the process tree if stdin closure does not end a wedged worker.
      stopTimer = setTimeout(() => {
        if (worker.pid) killTimer = killProcessTree(worker);
        finish(signal.reason);
      }, STOP_MS);
      stopTimer.unref();
    };
    signal.addEventListener("abort", stop, { once: true });
    worker.stdin.on("error", () => undefined);
    worker.stderr.on("data", (part: Buffer) => (wrong = (wrong + part.toString("utf8")).slice(-4000)));
    worker.once("error", (err) => {
      error = err;
      if (!worker.pid) finish(new Error(hidePaths(err.message, roots)));
    });
    worker.once("close", (code) => {
      if (killTimer) clearTimeout(killTimer);
      if (signal.aborted) finish(signal.reason);
      else if (error) finish(new Error(hidePaths(error.message, roots)));
      else if (code === 0) finish();
      else finish(new Error(memoryFull(wrong) ?? hidePaths(wrong.trim().split("\n").at(-1) || failure, roots)));
    });
  });
}
