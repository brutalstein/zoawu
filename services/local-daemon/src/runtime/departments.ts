import { execFile } from "node:child_process";
import os from "node:os";
import { setImmediate } from "node:timers/promises";
import type { Task } from "@zoawu/contracts";
import { executeLeasedTask, type LocalRuntimeServices } from "./executor.js";

/** What a step needs of the computer. Every other step only writes files and may always start. */
type Resource = "blender" | "editor";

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
export async function measureBlenderSlots(): Promise<number> {
  const freeMiB = await new Promise<number>((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
      { timeout: 5_000, windowsHide: true },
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
  private readonly active = new Map<string, Task>();
  private waiting: Array<() => void> = [];
  private blenderSlots = 1;

  constructor(
    private readonly services: LocalRuntimeServices,
    private readonly workerId: string,
    private readonly measure: () => Promise<number> = measureBlenderSlots,
  ) {}

  /** Resolves when nothing in the project can go on without the user. */
  async run(projectId: string, { taskId, max = Infinity, onFinished }: RunOptions = {}): Promise<ExecutedStep[]> {
    const { engine } = this.services;
    const executed: ExecutedStep[] = [];
    let started = 0;
    let broken: unknown;
    if (this.count("blender") === 0) this.blenderSlots = await this.measure();

    for (;;) {
      if (broken) throw broken;
      engine.resumeCrashedTasks(projectId, this.active);
      let refused = false;
      while (started < max) {
        const task = engine.leaseNextReadyTask(projectId, this.workerId, undefined, (candidate) => {
          if (taskId && candidate.task_id !== taskId) return false;
          const fits = this.fits(candidate);
          refused ||= !fits;
          return fits;
        });
        if (!task) break;
        started++;
        this.active.set(task.task_id, task);
        void this.execute(task)
          .then((step) => {
            executed.push(step);
            onFinished?.(engine.getTask(task.task_id));
          })
          .catch((err: unknown) => {
            broken = err;
          })
          .finally(() => {
            this.active.delete(task.task_id);
            for (const wake of this.waiting.splice(0)) wake();
          });
      }
      const mine = executed.length < started;
      const more =
        started < max &&
        (refused ||
          // Another run, or another process, may be about to make the next step ready.
          engine.listTasks(projectId).some((t) => t.state === "RUNNING" && (!taskId || t.task_id === taskId)));
      if (!mine && !more) return executed;
      await this.change();
    }
  }

  /** Goes on where a crashed process stopped. Its leases run out within 30 seconds. */
  async resume(projectId: string): Promise<void> {
    const cut = this.services.engine.listTasks(projectId).filter((t) => t.state === "RUNNING");
    // A prop made in Create does not start the plan next to it.
    if (cut.some((t) => t.payload.gdd_revision)) await this.run(projectId);
    else await Promise.all(cut.map((t) => this.run(projectId, { taskId: t.task_id })));
  }

  activeTaskIds(): ReadonlySet<string> {
    return new Set(this.active.keys());
  }

  private count(resource: Resource): number {
    return [...this.active.values()].filter((t) => RESOURCE_OF[t.capability] === resource).length;
  }

  /** A canceled step counts until its program has really ended. */
  private fits(task: Task): boolean {
    if (this.active.has(task.task_id)) return false;
    const resource = RESOURCE_OF[task.capability];
    return !resource || this.count(resource) < (resource === "blender" ? this.blenderSlots : 1);
  }

  private async execute(task: Task): Promise<ExecutedStep> {
    // Lets every ready step be handed out before the first one starts to work.
    await setImmediate();
    const out = await executeLeasedTask(this.services, task, this.workerId);
    return { task_id: task.task_id, state: out.task.state, evidence_id: out.evidenceId };
  }

  /** The next finished step, or a second: approvals and other processes do not announce themselves. */
  private change(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 1000);
      this.waiting.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
