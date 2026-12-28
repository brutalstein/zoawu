import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { SKILLS } from "../../services/local-daemon/src/arcade/skills.js";
import { Makings, type Look, type MakingHands } from "../../services/local-daemon/src/plan/making.js";
import { craftsOf, GAME_TOOLS, planFaults, toolboxText, type PlanStep, type Toolbox } from "../../services/local-daemon/src/plan/toolbox.js";
import { Easel } from "../../services/local-daemon/src/runtime/easel.js";

const nothing = { story: false, places: [], people: [], scenes: [], missions: [], models: [], room: false, game: null };
const unreal: Toolbox = { engine: "unreal", missing: {}, crafts: [], holds: nothing };
const step = (id: string, tool: PlanStep["tool"], more: Partial<PlanStep> = {}): PlanStep => ({ id, tool, of: id, name: id, ask: "As it was settled", takes: [], after: [], why: "", ...more });
const FILM = [step("board", "story"), step("yard", "place"), step("ada", "person"), step("end", "scene", { takes: ["yard", "ada"] }), step("lines", "voices", { of: "end" })];

describe("the tools of a game", () => {
  it("are told with what they do and what they are for, only those that work here", () => {
    const text = toolboxText({ ...unreal, missing: { voices: "no voice program" }, holds: { ...nothing, places: ["pier"] } });
    for (const tool of GAME_TOOLS) expect(text.includes(`# ${tool.id}`), tool.id).toBe((tool.engines as readonly string[]).includes("unreal"));
    expect(text).toContain("# voices (cannot be used now: no voice program)");
    expect(text).toContain("- places: pier");
    const web = toolboxText({ ...unreal, engine: "web", crafts: craftsOf(SKILLS, true) });
    for (const { id } of [...SKILLS, { id: "scans" }, { id: "kind-endless-runner" }]) expect(web).toContain(`- ${id}: `);
    expect(craftsOf([], false).some(({ id }) => id === "scans")).toBe(false);
  });

  it("make a plan of any shape, as long as it can be carried out", () => {
    for (const plan of [FILM, [step("room", "room")], [step("yard", "place")], [step("isle", "mission"), step("harbour", "mission")]]) expect(planFaults(plan, unreal)).toEqual([]);
    const wrong = (steps: PlanStep[], box = unreal, done: PlanStep[] = []) => planFaults(steps, box, done).join("\n");
    expect(wrong([step("game", "light-game")])).toContain("does not work in this kind of project");
    expect(wrong([step("end", "scene", { takes: ["ada"] }), step("ada", "person")])).toContain("exactly one place");
    expect(wrong([step("yard", "place"), step("end", "scene", { takes: ["yard"] })])).toContain("nobody plays in it");
    expect(wrong([step("lines", "voices", { of: "end" })], { ...unreal, missing: { voices: "no voice program" } })).toMatch(/no voice program[^]*no scene "end"/);
    expect(wrong([step("a", "place", { after: ["b"] }), step("b", "place", { after: ["a"] })])).toContain("wait for each other");
    expect(wrong([step("yard", "place")], unreal, [step("yard", "place")])).toContain("same id");
    expect(wrong([step("Yard!", "place")])).toContain("is no id");
    expect(wrong([step("fox", "model")])).toContain("longest side");
    expect(planFaults([step("fox", "model", { ask: "Fox, red, longest side 90 cm" }), step("game", "light-game", { takes: ["fox", "scans"] })], { ...unreal, engine: "web", crafts: craftsOf([], true) })).toEqual([]);
  });
});

describe("a plan that is carried out", () => {
  let home: string, engine: ZoawuEngine, id: string, looks: Array<Look | Error>, prompts: string[], at: string[], order: string[], work: (step: PlanStep, signal: AbortSignal) => Promise<{ said: string; made?: string }>;
  const wish = { mind: { tool: "claude" }, ask: "A film at the pier" };
  const makings = () => new Makings(engine, {
    box: () => unreal,
    look: async (_project, _wish, prompt) => {
      prompts.push(prompt);
      const next = looks.shift()!;
      if (next instanceof Error) throw next;
      return next;
    },
    work: async (_project, step, { signal }) => {
      at.push(step.id);
      try {
        return await work(step, signal);
      } finally {
        order.push(step.id);
      }
    },
  } satisfies MakingHands);
  const rests = (all: Makings) => expect.poll(() => all.state(id)?.now).toBeNull();
  const is = (all: Makings) => Object.fromEntries(all.state(id)!.steps.map((s) => [s.id, s.is]));

  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), "zoawu-making-"));
    mkdirSync(path.join(home, "game"));
    writeFileSync(path.join(home, "game", "Game.uproject"), "{}");
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    id = engine.adoptProject({ name: "Film", root_path: path.join(home, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "hybrid-consent", budget: { currency: "USD", max_micros: 0 } }).project_id;
    [looks, prompts, at, order, work] = [[{ say: "All is there.", rest: [] }], [], [], [], async ({ id }) => ({ said: `${id} stands` })];
  });
  afterEach(() => {
    engine.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("goes in the order in which one thing needs another, does the rest at the same time, and is looked at in the end", async () => {
    let both!: () => void;
    const together = new Promise<void>((resolve) => (both = resolve));
    work = async ({ id }) => {
      if (at.includes("yard") && at.includes("ada")) both();
      if (id === "yard" || id === "ada") await together; // neither waits for the other
      return { said: "" };
    };
    const all = makings();
    all.begin(id, "Pier", FILM, wish);
    expect(() => all.begin(id, "Pier", FILM, wish)).toThrow(/being made/);
    await rests(all);
    expect([order[0], order.slice(1, 3).sort(), order.slice(3)]).toEqual(["board", ["ada", "yard"], ["end", "lines"]]);
    expect(prompts).toHaveLength(1);
    expect(all.state(id)).toMatchObject({ problem: null, said: ["All is there."] });
    // The person has not seen it yet.
    expect(all.open(id)).toBe(true);
    await all.leave(id);
    expect(makings().open(id)).toBe(false);
  });

  it("has whoever planned it find another way when a step fails, and holds the new plan to the same rules", async () => {
    work = async ({ id }) => {
      if (id === "yard") throw new Error("The library is not there.");
      return { said: "" };
    };
    const rest = [step("pier", "place"), step("end", "scene", { takes: ["pier", "ada"] })];
    looks = [{ say: "", rest: [step("end", "scene", { takes: ["yard", "ada"] })] }, { say: "Another place.", rest }, { say: "", rest: [] }];
    const all = makings();
    all.begin(id, "Pier", FILM, wish);
    await rests(all);
    expect(prompts[0]).toContain("The library is not there.");
    expect(prompts[1]).toContain('it takes "yard", which is not there');
    expect(is(all)).toEqual({ board: "done", ada: "done", yard: "left", lines: "left", pier: "done", end: "done" });
    expect(at.filter((s) => s === "ada")).toHaveLength(1);
  });

  it("says why it stands still when nobody finds another way, and goes on from there", async () => {
    let there = false;
    work = async () => {
      if (!there) throw new Error("Full.");
      return { said: "" };
    };
    looks = [new Error("No connection."), { say: "", rest: [] }];
    const all = makings();
    all.begin(id, "Pier", FILM.slice(1, 3), wish);
    await rests(all);
    expect(all.state(id)).toMatchObject({ problem: "yard: Full." });
    there = true;
    all.again(id);
    await rests(all);
    expect(all.state(id)).toMatchObject({ problem: null });
    expect(is(all)).toEqual({ yard: "done", ada: "done" });
  });

  it("leaves a tool that puts things right by itself to its own room", async () => {
    work = async () => { throw new Error("The target was not reached."); };
    const all = makings();
    all.begin(id, "Isle", [step("isle", "mission")], wish);
    await rests(all);
    expect(prompts).toEqual([]);
    expect([all.open(id), all.state(id)!.problem]).toEqual([false, "isle: The target was not reached."]);
  });

  it("stops, and knows after a restart what was done", async () => {
    work = ({ id }, signal) => (id === "board" ? Promise.resolve({ said: "" }) : new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))));
    const all = makings();
    all.begin(id, "Pier", FILM, wish);
    await expect.poll(() => at.length).toBe(3);
    const cut = makings();
    expect(cut.state(id)).toMatchObject({ now: null, problem: "It was stopped before it was done." });
    expect(is(cut)).toEqual({ board: "done", yard: "waits", ada: "waits", end: "waits", lines: "waits" });
    await all.stop(id);
    expect(all.state(id)).toMatchObject({ now: null, problem: "Stopped." });
    expect(prompts).toEqual([]);
  });
});

it("tells whoever waits for a drawing what came of it, or that nobody wants it any more", async () => {
  const easel = new Easel();
  easel.begin("a", "claude", async () => "Done.");
  easel.begin("b", "claude", (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))));
  const [a, b] = [easel.done("a"), easel.done("b")];
  expect(await a).toMatchObject({ said: "Done." });
  easel.drop("b");
  expect(await b).toBeNull();
  expect(await easel.done("a")).toMatchObject({ said: "Done." });
});
