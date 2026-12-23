import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PlanIdeaSchema, type PlanIdea } from "@zoawu/contracts";
import { assemblePlan, draftPlan, ideaOf, layOut, SIGNAL_BELOW, StudioPlanner, ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon } from "@zoawu/local-daemon";
import { loadForgeKits } from "@zoawu/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testServices } from "../support/doubles.js";

const kits = loadForgeKits();
const SUBMARINE =
  "Batan bir denizaltında elektrik kesilmiş. Oyuncu iki vanayı çevirsin, gücü geri getirsin ve 3 dakika içinde paslı kırmızı kapıdan kaçsın.";
const HEIST =
  "Make a bright space station heist called Cold Orbit. Steal three keycards and two blue crates, hack the white console, then open the black door with green light. Large room.";

const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.unstubAllGlobals();
  while (cleanups.length) cleanups.pop()!();
});

function fixture() {
  const home = mkdtempSync(path.join(tmpdir(), "zoawu-plan-"));
  const root = mkdtempSync(path.join(tmpdir(), "zoawu-game-"));
  const engine = new ZoawuEngine({
    dbPath: path.join(home, "z.db"),
    artifactsDir: path.join(home, "artifacts"),
    offlineMode: true,
  });
  cleanups.push(() => {
    engine.close();
    for (const dir of [home, root]) rmSync(dir, { recursive: true, force: true });
  });
  const { project_id } = engine.createProject({
    name: "Plan Test",
    root_path: root,
    engine: { id: "unity", version: "probe-required" },
    privacy: "local-only",
    budget: { currency: "USD", max_micros: 0 },
  } as never);
  return { home, root, engine, project_id, planner: new StudioPlanner(engine, kits) };
}

describe("brief to plan", () => {
  it("reads a Turkish brief", () => {
    const { idea } = draftPlan(SUBMARINE, kits, "Deniz");
    expect(idea.language).toBe("tr");
    expect(idea.time_limit_s).toBe(180);
    expect(idea.objectives.map((o) => [o.forge.kit, o.count])).toEqual([
      ["valve_pipe", 2],
      ["power_terminal", 1],
    ]);
    expect(idea.door.wear).toBeGreaterThan(0.5);
  });

  it("reads an English brief", () => {
    const { idea } = draftPlan(HEIST, kits, "Untitled");
    expect(idea.title).toBe("Cold Orbit");
    expect(idea.objectives.map((o) => [o.forge.kit, o.action, o.count])).toEqual([
      ["access_keycard", "collect", 3],
      ["supply_crate", "collect", 2],
      ["power_terminal", "activate", 1],
    ]);
    expect(idea.brightness).toBeGreaterThan(1);
  });

  it("does not take other words for a time limit", () => {
    const limitOf = (brief: string) => draftPlan(brief, kits, "x").idea.time_limit_s;
    expect(limitOf("Bir terminali çalıştır, sonra kapıdan çık. 4 dakika.")).toBe(240);
    expect(limitOf("Turn the second valve within three minutes")).toBe(180);
    expect(limitOf("Restart the terminal in 90sec")).toBe(90);
    expect(limitOf("Escape between two mines. Restart one terminal")).toBe(0);
  });

  it("says what it cannot build", () => {
    expect(draftPlan("Shoot zombies and collect a keycard", kits, "X").missing.length).toBeGreaterThan(0);
  });

  it("gives any text a valid, playable plan", () => {
    for (const brief of [SUBMARINE, HEIST, "abc", "???", "x".repeat(4000), "99 keycards, 40 crates, 0 minutes"]) {
      const { idea } = draftPlan(brief, kits, "Any");
      expect(PlanIdeaSchema.safeParse(idea).error).toBeUndefined();
      expect(layOut(assemblePlan(idea, kits), kits).problems).toEqual([]);
    }
  });
});

describe("room layout", () => {
  it("keeps everything inside the room and off the walked path", () => {
    for (const idea of [SIGNAL_BELOW.idea, draftPlan(HEIST, kits, "x").idea]) {
      const { level } = layOut(assemblePlan(idea, kits), kits);
      for (const o of level.objects) {
        expect(Math.abs(o.x)).toBeLessThan(level.width / 2);
        expect(Math.abs(o.z)).toBeLessThan(level.depth / 2);
      }
      const goals = idea.objectives.reduce((n, o) => n + o.count, 0);
      expect(level.stops).toHaveLength(goals);
      // Every point on each leg, not only its corners.
      const route = [level.spawn, ...level.stops.flatMap((s) => s.route), ...level.exit_route];
      for (let i = 1; i < route.length; i++) {
        for (let t = 0; t <= 1; t += 0.05) {
          const x = route[i - 1]!.x + (route[i]!.x - route[i - 1]!.x) * t;
          const z = route[i - 1]!.z + (route[i]!.z - route[i - 1]!.z) * t;
          for (const o of level.objects.filter((b) => b.solid)) {
            const a = (o.yaw * Math.PI) / 180;
            const [dx, dz] = [x - o.x, z - o.z];
            const inside =
              Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) < o.size[0] / 2 &&
              Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) < o.size[1] / 2;
            expect(inside, `path crosses ${o.asset_id}`).toBe(false);
          }
        }
      }
    }
  });

  it("reports a goal that does not fit instead of hiding it", () => {
    const idea: PlanIdea = structuredClone(SIGNAL_BELOW.idea);
    idea.room_m = [6, 6];
    idea.objectives = idea.objectives.map((o) => ({ ...o, count: 6 }));
    expect(layOut(assemblePlan(idea, kits), kits).problems.length).toBeGreaterThan(0);
  });

  it("builds the same plan again from the idea it holds", () => {
    const plan = assemblePlan(SIGNAL_BELOW.idea, kits);
    expect(assemblePlan(ideaOf(plan), kits)).toEqual(plan);
  });
});

describe("plan revisions", () => {
  it("keeps finished props whose look did not change and replaces the other steps", () => {
    const { engine, project_id, planner } = fixture();
    const first = planner.planGame(project_id, SIGNAL_BELOW);
    engine.zdb.db.prepare("UPDATE tasks SET state = 'SUCCEEDED' WHERE capability = 'asset.generate_and_import'").run();

    const idea = structuredClone(SIGNAL_BELOW.idea);
    idea.door = { ...idea.door, paint: "#AA2222" };
    idea.room_m = [12, 12];
    const second = planner.planGame(project_id, { brief: SIGNAL_BELOW.brief, idea });

    expect(second.gdd_revision).toBe(2);
    expect(second.reused_asset_ids).not.toContain("security_door_01");
    const props = first.tasks.filter((t) => t.capability === "asset.generate_and_import");
    expect(second.reused_asset_ids).toHaveLength(props.length - 1);
    expect(second.tasks.every((t) => t.payload.gdd_revision === 2 && !t.stale)).toBe(true);
    expect(second.tasks.find((t) => t.payload.asset_id === "security_door_01")?.state).toBe("READY");
    const oldRoom = first.tasks.find((t) => t.capability === "level.graybox_room")!;
    expect(engine.getTask(oldRoom.task_id).state).toBe("CANCELED");
  });

  it("refuses a plan that cannot be played, and one while a step runs", () => {
    const { engine, project_id, planner } = fixture();
    const idea = structuredClone(SIGNAL_BELOW.idea);
    idea.room_m = [6, 6];
    idea.objectives = idea.objectives.map((o) => ({ ...o, count: 6 }));
    expect(() => planner.planGame(project_id, { brief: "x", idea })).toThrow(/larger room/);
    expect(engine.listTasks(project_id)).toEqual([]);

    planner.planGame(project_id, SIGNAL_BELOW);
    engine.leaseNextReadyTask(project_id, "w");
    expect(() =>
      planner.planGame(project_id, { brief: "x", idea: { ...SIGNAL_BELOW.idea, title: "Other" } }),
    ).toThrow(/still running/);
  });

  it("writes the approved room to the game project", async () => {
    const { engine, project_id, root, home } = fixture();
    const daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine) });
    const call = (route: string, body?: unknown) =>
      fetch(`${daemon.url}/v1/projects/${project_id}/${route}`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    try {
      expect((await call("plan", { brief: HEIST, idea: { title: "x" } })).status).toBe(409);
      expect((await call("plan", { brief: HEIST, idea: draftPlan(HEIST, kits, "x").idea })).status).toBe(201);
      await call("run-all");
      const level = JSON.parse(readFileSync(path.join(root, "Assets/Zoawu/game-plan.json"), "utf8"));
      expect(level.title).toBe("Cold Orbit");
      expect(level.stops).toHaveLength(6);
    } finally {
      await daemon.close();
    }
  });
});

describe("local model as reader", () => {
  function ollama(license: string, answer: (plan: Record<string, unknown>) => unknown) {
    const asked: string[] = [];
    const bodies: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const target = url instanceof Request ? url.url : String(url);
      if (!target.includes(":11434")) return real(url, init);
      asked.push(target);
      bodies.push(String(init?.body));
      if (target.endsWith("/api/tags")) return Response.json({ models: [{ name: "small:1b" }] });
      if (target.endsWith("/api/show")) return Response.json({ license });
      const look = { paint: null, glow: null, wear: 0.2 };
      const plan = {
        title: "Tide Lock",
        speaker: { en: "Captain", tr: "Kaptan" },
        intro: [{ en: "The water is rising.", tr: "Su yükseliyor." }],
        ending: [{ en: "You are safe.", tr: "Kurtuldun." }],
        colors: { background: "#050607", wall: "#5B6B73", accent: "#FFB36B", signal: "#5BE08A" },
        lighting_kelvin: 4200,
        brightness: 0.7,
        room_m: [8, 8],
        door: look,
        goals: [{ kind: "valve_pipe:activate", label: { en: "Turn 2 valves", tr: "2 vanayı çevir" }, done: { en: "Pressure is down.", tr: "Basınç düştü." }, count: 2, ...look }],
        props: [{ kit: "fuel_barrel", count: 2, ...look }],
      };
      return Response.json({ response: JSON.stringify(answer(plan)), done: true });
    });
    return { asked, bodies };
  }
  async function draft(brief: string, model: string) {
    const { engine, project_id, home } = fixture();
    const daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine) });
    try {
      const res = await fetch(`${daemon.url}/v1/projects/${project_id}/plan/draft`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" },
        body: JSON.stringify({ brief, model }),
      });
      return { status: res.status, body: (await res.json()) as { idea?: PlanIdea; error?: unknown } };
    } finally {
      await daemon.close();
    }
  }

  it("uses the model's text and keeps the facts the rules are sure of", async () => {
    const { bodies } = ollama("Apache License Version 2.0", (plan) => plan);
    const { status, body } = await draft(SUBMARINE, "small:1b");
    expect(status).toBe(200);
    expect(body.idea).toMatchObject({ title: "Tide Lock", language: "tr", time_limit_s: 180 });
    expect(body.idea!.script.scenes.map((s) => s.lines[0]!.text.tr)).toEqual(["Su yükseliyor.", "Basınç düştü.", "Kurtuldun."]);
    expect(JSON.parse(bodies.at(-1)!).keep_alive).toBe(0); // Blender needs the GPU next
    expect(body.idea!.door).toEqual(draftPlan(SUBMARINE, kits, "Plan Test").idea.door);
  });

  it("never asks a model without a known license, and rejects an unusable answer", async () => {
    const { asked } = ollama("Some custom terms", (plan) => plan);
    const refused = await draft(SUBMARINE, "small:1b");
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toMatch(/license/);
    expect(asked.some((u) => u.endsWith("/api/generate"))).toBe(false);

    ollama("MIT License", (plan) => ({ ...plan, goals: [] }));
    const broken = await draft(SUBMARINE, "small:1b");
    expect(broken.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(broken.body)).toMatch(/no usable answer/);
  });
});
