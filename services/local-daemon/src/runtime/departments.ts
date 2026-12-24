import { execFile } from "node:child_process";
import os from "node:os";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";
import { isRun, type Task } from "@zoawu/contracts";
import type { Line } from "./line.js";
import { executeLeasedTask, type LocalRuntimeServices } from "./executor.js";

/** What a step needs of the computer. Every other step only writes files and may always start. */
type Resource = "blender" | "editor";

const STOP_MS = 5_000;

const RESOURCE_OF: Record<string, Resource> = {
  "asset.generate_and_import": "blender",
  "engine.prepare_project": "editor",
  "level.graybox_room": "editor",
  "cinematic.author_sequence": "editor",
  "engine.compile_check": "editor",
  "release.export_bundle": "editor",
};

export interface ExecutedStep {
  task_id: string;
  state: string;
  evidence_id: string;
}

export interface RunOptions {
  /** Only this step. */
  taskId?: string;
  /** Start at most this many steps. */
  max?: number;
  onFinished?: (task: Task) => void;
}

/**
 * How many Blender jobs fit at once. One bake was measured at about 1.05 GB of graphics memory and
 * 0.7 GB of memory; past four the jobs only slow each other down. Without an NVIDIA card nothing
 * was measured, so jobs run one at a time.
 */
export async function measureBlenderSlots(signal?: AbortSignal): Promise<number> {
  if (signal?.aborted) return 1;
  const freeMiB = await new Promise<number>((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
      { timeout: 5_000, windowsHide: true, ...(signal ? { signal } : {}) },
      (error, stdout) => resolve(error ? 0 : Math.max(0, ...stdout.split("\n").map(Number).filter(Number.isFinite))),
    );
  });
  // One gigabyte stays free for the desktop.
  return blenderSlotsFor(freeMiB - 1024, os.freemem() / 2 ** 20 - 2048);
}

export function blenderSlotsFor(graphicsMiB: number, memoryMiB: number): number {
  return Math.max(1, Math.min(4, Math.floor(graphicsMiB / 1100), Math.floor(memoryMiB / 1000)));
}

/**
 * Runs the steps of every department as soon as their inputs are ready, as many at a time as the
 * computer can carry. One instance per process, shared by all projects, because the graphics card is.
 */
export class Departments {
  private readonly active = new Map<string, { task: Task; end: AbortController; over: Promise<void> }>();
  private readonly waiting = new Set<() => void>();
  private readonly runs = new Map<string, Set<AbortController>>();
  private readonly end = new AbortController();
  private blenderSlots = 1;
  /** The place of all programs together in the line for the computer. */
  private place: { mine: boolean; leave: () => void } | undefined;

  constructor(
    private readonly services: LocalRuntimeServices,
    private readonly workerId: string,
    private readonly measure: (signal?: AbortSignal) => Promise<number> = measureBlenderSlots,
    /** Shared with the missions, models and recordings. */
    private readonly line?: Line,
  ) {}

  /** Resolves when nothing in the project can go on without the user. */
  async run(projectId: string, { taskId, max = Infinity, onFinished }: RunOptions = {}): Promise<ExecutedStep[]> {
    const { engine } = this.services;
    const executed: ExecutedStep[] = [];
    if (this.end.signal.aborted) return executed;
    const runEnd = new AbortController();
    let projectRuns = this.runs.get(projectId);
    if (!projectRuns) {
      projectRuns = new Set();
      this.runs.set(projectId, projectRuns);
    }
    projectRuns.add(runEnd);
    const stopped = () => this.end.signal.aborted || runEnd.signal.aborted;
    let started = 0;
    let finished = 0;
    let broken: unknown;
    try {
      if (this.count("blender") === 0) this.blenderSlots = await this.measure(this.end.signal);
      if (stopped()) return executed;

      for (;;) {
        if (broken) throw broken;
        if (!stopped()) engine.resumeCrashedTasks(projectId, this.active);
        let refused = false;
        while (!stopped() && started < max) {
          const task = engine.leaseNextReadyTask(projectId, this.workerId, undefined, (candidate) => {
            if (taskId && candidate.task_id !== taskId) return false;
            const fits = this.fits(candidate);
            refused ||= !fits;
            return fits;
          });
          if (!task) break;
          started++;
          const taskEnd = new AbortController();
          const over = this.execute(task, taskEnd.signal)
            .then((step) => {
              executed.push(step);
              if (!stopped()) onFinished?.(engine.getTask(task.task_id));
            })
            .catch((err: unknown) => {
              if (!stopped()) broken = err;
            })
            .finally(() => {
              finished++;
              this.active.delete(task.task_id);
              this.leaveIdle();
              this.wakeAll();
            });
          this.active.set(task.task_id, { task, end: taskEnd, over });
        }
        const mine = finished < started;
        if (stopped()) {
          if (!mine) return executed;
          await this.change();
          continue;
        }
        const more =
          started < max &&
          (refused ||
            // Another run, or another process, may be about to make the next step ready.
            engine.listTasks(projectId).some((t) => t.state === "RUNNING" && !isRun(t) && (!taskId || t.task_id === taskId)));
        if (!mine && !more) return executed;
        await this.change();
      }
    } finally {
      projectRuns.delete(runEnd);
      if (projectRuns.size === 0) this.runs.delete(projectId);
    }
  }

  /** Goes on where a crashed process stopped. Its leases run out within 30 seconds. */
  async resume(projectId: string): Promise<void> {
    if (this.end.signal.aborted) return;
    const cut = this.services.engine.listTasks(projectId).filter((t) => t.state === "RUNNING" && !isRun(t));
    // A prop made in Create does not start the plan next to it.
    if (cut.some((t) => t.payload.gdd_revision)) await this.run(projectId);
    else await Promise.all(cut.map((t) => this.run(projectId, { taskId: t.task_id })));
  }

  /** Stops running work for one project or the whole daemon and waits briefly for cleanup. */
  async stopAll(projectId?: string): Promise<void> {
    if (projectId === undefined) {
      this.end.abort(new Error("Daemon stopping."));
      for (const runs of this.runs.values()) for (const run of runs) run.abort(new Error("Daemon stopping."));
    } else {
      for (const run of this.runs.get(projectId) ?? []) run.abort(new Error("Project removed."));
    }
    const matching = [...this.active.values()].filter((entry) => projectId === undefined || entry.task.project_id === projectId);
    for (const entry of matching) entry.end.abort(new Error("Stopped."));
    this.wakeAll();
    await Promise.race([Promise.allSettled(matching.map((entry) => entry.over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  activeTaskIds(): ReadonlySet<string> {
    return new Set(this.active.keys());
  }

  private count(resource: Resource): number {
    return [...this.active.values()].filter(({ task }) => RESOURCE_OF[task.capability] === resource).length;
  }

  /** A canceled step counts until its program has really ended. */
  private fits(task: Task): boolean {
    if (this.active.has(task.task_id)) return false;
    const resource = RESOURCE_OF[task.capability];
    return !resource || (this.count(resource) < (resource === "blender" ? this.blenderSlots : 1) && this.isOurs());
  }

  /** Whether the computer is ours for a program. If not, we get in line, and whoever waits looks again when it is. */
  private isOurs(): boolean {
    if (!this.line) return true;
    if (!this.place) {
      let leave!: () => void;
      const over = new Promise<void>((resolve) => (leave = resolve)), place = { mine: false, leave };
      this.place = place;
      void this.line
        .take(this.end.signal, () => undefined, () => {
          place.mine = true;
          this.wakeAll();
          // Whoever wanted it may have been stopped meanwhile.
          void setImmediate().then(() => this.leaveIdle());
          return over;
        })
        .catch(() => undefined); // the daemon ends
    }
    return this.place.mine;
  }

  private leaveIdle(): void {
    if (!this.place?.mine || this.count("blender") + this.count("editor") > 0) return;
    this.place.leave();
    this.place = undefined;
  }

  private async execute(task: Task, signal: AbortSignal): Promise<ExecutedStep> {
    // Lets every ready step be handed out before the first one starts to work.
    await setImmediate();
    const out = await executeLeasedTask(this.services, task, this.workerId, signal);
    return { task_id: task.task_id, state: out.task.state, evidence_id: out.evidenceId };
  }

  private wakeAll(): void {
    for (const wake of [...this.waiting]) wake();
  }

  /** The next finished step, or a second: approvals and other processes do not announce themselves. */
  private change(): Promise<void> {
    return new Promise((resolve) => {
      const wake = (): void => {
        this.waiting.delete(wake);
        clearTimeout(timer);
        resolve();
      };
      const timer: ReturnType<typeof setTimeout> = setTimeout(wake, 1000).unref();
      this.waiting.add(wake);
    });
  }
}
