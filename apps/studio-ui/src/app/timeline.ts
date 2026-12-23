import type { JobEventItem, TaskItem } from "../shared/api";

export interface Bar {
  task: TaskItem;
  /** Milliseconds on the timeline. */
  from: number;
  to: number;
  /** Bars of one department that overlap sit in different lanes. */
  lane: number;
}

export interface Timeline {
  rows: Array<{ department: string; lanes: number; bars: Bar[] }>;
  /** Length of the timeline, without the time in which no step ran. */
  length: number;
  /** The most steps that ran at one moment. */
  most: number;
}

const ENDS = new Set(["task.succeeded", "task.failed", "task.canceled", "task.paused", "task.recovered"]);

/** The last run of every step, one row for each department. */
export function timeline(tasks: TaskItem[], events: JobEventItem[], now: number): Timeline {
  const runs = new Map<string, { from: number; to?: number }>();
  for (const event of events) {
    if (!event.task_id) continue;
    const at = Date.parse(event.created_at);
    const run = runs.get(event.task_id);
    if (event.event_type === "task.leased") runs.set(event.task_id, { from: at });
    else if (run && run.to === undefined && ENDS.has(event.event_type)) run.to = at;
  }
  const spans = tasks
    .flatMap((task) => {
      const run = runs.get(task.task_id);
      return run ? [{ task, from: run.from, to: Math.max(run.from, run.to ?? now) }] : [];
    })
    .sort((a, b) => a.from - b.from);

  // Stretches in which at least one step ran, moved together.
  const stretches: Array<{ from: number; to: number; at: number }> = [];
  for (const { from, to } of spans) {
    const last = stretches.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else stretches.push({ from, to, at: last ? last.at + last.to - last.from : 0 });
  }
  const place = (time: number) => {
    const stretch = stretches.filter((s) => s.from <= time).at(-1)!;
    return stretch.at + time - stretch.from;
  };

  const rows = new Map<string, { lanes: number[]; bars: Bar[] }>();
  for (const { task, from, to } of spans) {
    const department = String(task.payload.department ?? "Studio");
    const row = rows.get(department) ?? { lanes: [], bars: [] };
    rows.set(department, row);
    const free = row.lanes.findIndex((end) => end <= from);
    const lane = free === -1 ? row.lanes.length : free;
    row.lanes[lane] = to;
    row.bars.push({ task, from: place(from), to: place(from) + to - from, lane });
  }
  const end = stretches.at(-1);
  return {
    rows: [...rows].map(([department, { lanes, bars }]) => ({ department, lanes: lanes.length, bars })),
    length: end ? end.at + end.to - end.from : 0,
    most: Math.max(0, ...spans.map(({ from: at }) => spans.filter((s) => s.from <= at && at < s.to).length)),
  };
}
