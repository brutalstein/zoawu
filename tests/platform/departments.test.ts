import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Task } from "@zoawu/contracts";
import { SIGNAL_BELOW, ZoawuEngine } from "@zoawu/core";
import type { EnginePort } from "@zoawu/engine-adapters";
import { blenderSlotsFor, Departments, startLocalDaemon } from "@zoawu/local-daemon";
import { afterEach, describe, expect, it } from "vitest";
import { Line } from "../../services/local-daemon/src/runtime/line.js";
import { testServices } from "../support/doubles.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

/** Counts how many jobs of one kind are inside at the same time. */
class Gauge {
  now = 0;
  most = 0;
  /** Jobs stay inside until this comes true, however busy this computer is. */
  until: () => boolean = () => true;
  async hold<T>(ms: number, job: () => Promise<T>): Promise<T> {
    this.most = Math.max(this.most, ++this.now);
    try {
      await sleep(ms);
      for (const late = Date.now() + 20_000; !this.until() && Date.now() < late; ) await sleep(5);
      return await job();
    } finally {
      this.now--;
    }
  }
}

function studio(blenderSlots = 3) {
  const home = mkdtempSync(path.join(tmpdir(), "zoawu-departments-"));
  const engine = new ZoawuEngine({
    dbPath: path.join(home, "z.db"),
    artifactsDir: path.join(home, "artifacts"),
    offlineMode: true,
  });
  cleanups.push(() => {
    engine.close();
    rmSync(home, { recursive: true, force: true });
  });
  const services = testServices(engine);
  const [blender, editor] = [new Gauge(), new Gauge()];
  let together = 0;

  const normalize = services.dcc.normalizeAndValidateGlb.bind(services.dcc);
  services.dcc.normalizeAndValidateGlb = (...args) =>
    blender.hold(20, () => {
      together += editor.now;
      return normalize(...args);
    });
  const mockEngine = services.engineFor(undefined as never);
  const slowEditor = Object.assign(Object.create(mockEngine) as EnginePort, {
    buildSlice: () => editor.hold(60, async () => ({ mode: "real" as const, outputs: [], frames: [] })),
  });
  services.engineFor = () => slowEditor;

  let count = 0;
  const plan = () => {
    const { project_id } = engine.createProject({
      name: `Game ${++count}`,
      root_path: path.join(home, `game-${count}`),
      engine: { id: "unity", version: "probe-required" },
      privacy: "local-only",
      budget: { currency: "USD", max_micros: 0 },
    } as never);
    services.planner.planGame(project_id, SIGNAL_BELOW);
    return project_id;
  };
  const step = (projectId: string, suffix: string) =>
    engine.listTasks(projectId).find((t) => t.task_id.endsWith(suffix))!;
  return {
    engine,
    services,
    blender,
    editor,
    plan,
    step,
    departments: new Departments(services, "w", async () => blenderSlots),
    together: () => together,
  };
}

const states = (tasks: Task[]) => tasks.map((t) => [t.payload.asset_id ?? t.capability, t.state, t.stale]);

describe("departments working at the same time", () => {
  it("overlaps departments within the limits and ends like a run with one job at a time", async () => {
    const [parallel, serial] = [studio(3), studio(1)];
    const [a, b] = [parallel.plan(), serial.plan()];
    parallel.blender.until = () => parallel.blender.most === 3 && parallel.editor.most === 1;
    parallel.editor.until = () => parallel.together() > 0;
    const executed = await parallel.departments.run(a);
    await serial.departments.run(b);

    expect(executed).toHaveLength(21); // the release waits for a person
    expect(parallel.blender.most).toBe(3);
    expect(serial.blender.most).toBe(1);
    expect(parallel.editor.most).toBe(1);
    expect(parallel.together()).toBeGreaterThan(0); // props were modelled while the editor worked

    expect(states(parallel.engine.listTasks(a))).toEqual(states(serial.engine.listTasks(b)));
    const assets = ({ engine }: ReturnType<typeof studio>, id: string) =>
      engine.listAssetRevisions(id).map((r) => [r.asset_id, r.revision, r.processed_hash]);
    expect(assets(parallel, a)).toEqual(assets(serial, b));

    // The recorded times say the same: a later step was handed out before an earlier one had finished.
    const events = parallel.engine.listEvents(0, a);
    const at = (suffix: string, type: string) =>
      events.findIndex((e) => e.task_id?.endsWith(suffix) && e.event_type === type);
    expect(at("_asset_security_door_01", "task.leased")).toBeLessThan(at("_game_code", "task.succeeded"));
    expect(at("_game_code", "task.leased")).toBeLessThan(at("_asset_security_door_01", "task.succeeded"));
  });

  it("starts Blender and the editor only when nothing else has the computer, and then lets others in", async () => {
    const { departments: _own, services, blender, editor, plan } = studio(2);
    const line = new Line(), free = Promise.withResolvers<void>(), end = new AbortController();
    const mission = line.take(end.signal, () => undefined, () => free.promise);
    const run = new Departments(services, "w", async () => 2, line).run(plan());
    await new Promise((r) => setTimeout(r, 100));
    expect([blender.most, editor.most]).toEqual([0, 0]);
    free.resolve();
    await mission;
    expect(await run).toHaveLength(21);
    expect(blender.most).toBe(2);
    await line.take(end.signal, () => undefined, async () => expect([blender.now, editor.now]).toEqual([0, 0]));
  });

  it("shares the limits between projects", async () => {
    const { departments, plan, blender, editor, engine } = studio(2);
    const ids = [plan(), plan()];
    await Promise.all(ids.map((id) => departments.run(id)));
    expect(blender.most).toBe(2);
    expect(editor.most).toBe(1);
    for (const id of ids) expect(engine.listTasks(id).filter((t) => t.state === "SUCCEEDED")).toHaveLength(21);
  });

  it("lets the others finish when one step breaks", async () => {
    const { departments, plan, services, step, engine } = studio();
    const id = plan();
    const normalize = services.dcc.normalizeAndValidateGlb;
    let calls = 0;
    services.dcc.normalizeAndValidateGlb = (...args) =>
      ++calls === 2 ? Promise.reject(new Error("Blender crashed")) : normalize(...args);
    await departments.run(id);
    const failed = engine.listTasks(id).filter((t) => t.state === "FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.error_message).toContain("Blender crashed");
    // Everything but the broken prop and what waits for it: 7 props, style, sound, code, two locks, two languages.
    expect(engine.listTasks(id).filter((t) => t.state === "SUCCEEDED")).toHaveLength(15);
    expect(step(id, "_level_graybox").state).toBe("PLANNED");

    engine.rerunTask(failed[0]!.task_id);
    await departments.run(id);
    expect(step(id, "_qa_compile_smoke").state).toBe("SUCCEEDED");
  });

  it("starts no second editor while a canceled one is still closing", async () => {
    const { departments, plan, engine, editor, step } = studio();
    const id = plan();
    const run = departments.run(id);
    await expect.poll(() => editor.now, { interval: 5, timeout: 10_000 }).toBe(1);
    const { task_id } = step(id, "_game_code");
    engine.cancelTask(task_id);
    engine.rerunTask(task_id);
    await run;
    expect(editor.most).toBe(1);
    expect(step(id, "_qa_compile_smoke").state).toBe("SUCCEEDED");
  });

  it("keeps the room out of date when a prop changes while it is being built", async () => {
    const { departments, plan, engine, services, step } = studio();
    const id = plan();
    const door = step(id, "_asset_security_door_01");
    // The room is held open until the new prop is there, however busy this computer is.
    const [building, remade] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const editor = services.engineFor(undefined as never);
    services.engineFor = () =>
      Object.assign(Object.create(editor) as EnginePort, {
        buildSlice: async (...args: Parameters<EnginePort["buildSlice"]>) => {
          if (step(id, "_level_graybox").state === "RUNNING") {
            building.resolve();
            await remade.promise;
          }
          return editor.buildSlice(...args);
        },
      });
    const run = departments.run(id);
    await building.promise;
    const remake = engine.createTask({
      project_id: id,
      expected_project_revision: 1,
      capability: door.capability,
      depends_on: [],
      inputs: [],
      reads: door.reads,
      payload: door.payload,
      output_contract: door.output_contract,
      policy: door.policy,
      idempotency_key: "remake",
    });
    await departments.run(id, { taskId: remake.task_id }).finally(remade.resolve);
    await run;
    for (const suffix of ["_level_graybox", "_cinematics"]) {
      expect(step(id, suffix)).toMatchObject({ state: "SUCCEEDED", stale: true });
    }
    // The previs lock does not let an out-of-date intro through to QA.
    expect(step(id, "_previs_lock")).toMatchObject({ state: "FAILED", error_code: "SYNC_BLOCKED" });
    expect(step(id, "_previs_lock").error_message).toContain("cinematics is out of date");
    expect(step(id, "_qa_compile_smoke").state).toBe("PLANNED");
    expect(step(id, "_asset_security_door_01").stale).toBe(false);
  });
});

describe("after a crash", () => {
  it("keeps finished work and does the interrupted steps again", async () => {
    const { departments, plan, engine, step } = studio();
    const id = plan();
    await departments.run(id, { max: 4 }); // style, sound, code and one prop
    const done = engine.listTasks(id).filter((t) => t.state === "SUCCEEDED");
    expect(done).toHaveLength(4);

    // Another process took a prop, reserved its budget and died.
    const lost = engine.leaseNextReadyTask(id, "dead", 300)!;
    engine.ledger.reserve({
      projectId: id,
      taskId: lost.task_id,
      idempotencyKey: `reserve:${lost.idempotency_key}`,
      amountMicros: 0,
    });
    await departments.run(id);

    expect(step(id, "_qa_compile_smoke").state).toBe("SUCCEEDED");
    expect(engine.getTask(lost.task_id)).toMatchObject({ state: "SUCCEEDED", attempt: 2 });
    for (const task of done) expect(engine.getTask(task.task_id).attempt).toBe(1);
    expect(engine.listAssetRevisions(id).every((r) => r.revision === 1)).toBe(true);
  });

  it("goes on by itself when the daemon starts again", async () => {
    const { plan, engine, services, step } = studio();
    const [game, props] = [plan(), plan()];
    engine.leaseNextReadyTask(game, "dead", 300);
    const door = step(props, "_asset_security_door_01");
    const made = engine.createTask({
      project_id: props,
      expected_project_revision: 1,
      capability: door.capability,
      depends_on: [],
      inputs: [],
      payload: { asset_id: "my_door" },
      output_contract: door.output_contract,
      policy: door.policy,
      idempotency_key: "made-in-create",
    });
    engine.leaseNextReadyTask(props, "dead", 300, (t) => t.task_id === made.task_id);

    const home = mkdtempSync(path.join(tmpdir(), "zoawu-daemon-"));
    const daemon = await startLocalDaemon({ homeDir: home, engine, services });
    try {
      await expect.poll(() => step(game, "_qa_compile_smoke").state, { timeout: 5000 }).toBe("SUCCEEDED");
      await expect.poll(() => engine.getTask(made.task_id).state, { timeout: 5000 }).toBe("SUCCEEDED");
      expect(door.state).toBe("READY");
      expect(engine.getTask(door.task_id).attempt).toBe(0); // that plan was never started
    } finally {
      await daemon.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("leaves a paid step to a person", async () => {
    const { departments, plan, engine, step } = studio();
    const id = plan();
    const door = step(id, "_asset_security_door_01");
    const paid = engine.createTask({
      project_id: id,
      expected_project_revision: 1,
      capability: "asset.generate_and_import",
      depends_on: [],
      inputs: [],
      payload: { ...door.payload, asset_id: "paid_door" },
      output_contract: door.output_contract,
      policy: { ...door.policy, max_cost_micros: 100 },
      idempotency_key: "paid",
    });
    engine.leaseNextReadyTask(id, "dead", 1, (t) => t.task_id === paid.task_id);
    engine.zdb.db.prepare("UPDATE tasks SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE task_id = ?").run(paid.task_id);
    await departments.run(id);
    expect(engine.getTask(paid.task_id)).toMatchObject({ state: "RECOVERING", attempt: 1 });
    expect(step(id, "_qa_compile_smoke").state).toBe("SUCCEEDED");
  });

  it("does not take over its own step after the computer slept", async () => {
    const { departments, plan, engine, editor, step } = studio();
    const id = plan();
    const run = departments.run(id);
    await expect.poll(() => editor.now, { interval: 5, timeout: 10_000 }).toBe(1);
    engine.zdb.db
      .prepare("UPDATE tasks SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE state = 'RUNNING'")
      .run();
    await run;
    expect(engine.listTasks(id).every((t) => t.attempt <= 1)).toBe(true);
    expect(step(id, "_qa_compile_smoke").state).toBe("SUCCEEDED");
  });
});

it("fits the number of Blender jobs to the free memory", () => {
  expect(blenderSlotsFor(7000, 20_000)).toBe(4);
  expect(blenderSlotsFor(2500, 20_000)).toBe(2);
  expect(blenderSlotsFor(7000, 1500)).toBe(1);
  expect(blenderSlotsFor(-1024, 20_000)).toBe(1); // no NVIDIA card
});
