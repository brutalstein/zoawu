import { describe, expect, it } from "vitest";
import type { JobEventItem, TaskItem } from "../../apps/studio-ui/src/shared/api";
import { timeline } from "../../apps/studio-ui/src/app/timeline";

const task = (task_id: string, department: string) => ({ task_id, payload: { department } }) as unknown as TaskItem;
const log = (...rows: Array<[seconds: number, task_id: string, type: string]>) =>
  rows.map(([s, task_id, type]) => ({
    task_id,
    event_type: `task.${type}`,
    created_at: new Date(s * 1000).toISOString(),
  })) as JobEventItem[];

describe("department timeline", () => {
  it("shows the last run of each step, overlaps side by side and no idle time", () => {
    const view = timeline(
      [task("door", "Art"), task("lamp", "Art"), task("crate", "Art"), task("code", "Code"), task("room", "Level"), task("later", "QA")],
      log(
        [0, "door", "leased"],
        [1, "door", "failed"],
        [100, "door", "leased"], // tried again after a break
        [100, "lamp", "leased"],
        [101, "code", "leased"],
        [104, "door", "succeeded"],
        [104, "crate", "leased"],
        [106, "lamp", "succeeded"],
        [107, "crate", "succeeded"],
        [110, "code", "succeeded"],
        [500, "room", "leased"],
      ),
      502_000,
    );
    expect(view.rows.map((r) => [r.department, r.lanes])).toEqual([["Art", 2], ["Code", 1], ["Level", 1]]);
    expect(view.rows[0]!.bars.map((b) => [b.task.task_id, b.from, b.to, b.lane])).toEqual([
      ["door", 0, 4000, 0],
      ["lamp", 0, 6000, 1],
      ["crate", 4000, 7000, 0],
    ]);
    expect(view.rows[2]!.bars[0]).toMatchObject({ from: 10_000, to: 12_000 }); // still running
    expect(view.length).toBe(12_000);
    expect(view.most).toBe(3);
  });

  it("is empty before anything ran", () => {
    expect(timeline([task("door", "Art")], [], 0)).toEqual({ rows: [], length: 0, most: 0 });
  });
});
