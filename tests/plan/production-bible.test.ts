import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PlanIdea } from "@zoawu/contracts";
import { cuesOf, LINE_CHARS, SIGNAL_BELOW, subtitleProblems, syncProblems, wrap, ZoawuEngine } from "@zoawu/core";
import { Departments, executeLeasedTask, startLocalDaemon } from "@zoawu/local-daemon";
import { afterEach, describe, expect, it } from "vitest";
import { testServices } from "../support/doubles.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function studio() {
  const home = mkdtempSync(path.join(tmpdir(), "zoawu-bible-"));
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
  const { project_id: id } = engine.createProject({
    name: "Signal Below",
    root_path: path.join(home, "game"),
    engine: { id: "unity", version: "probe-required" },
    privacy: "local-only",
    budget: { currency: "USD", max_micros: 0 },
  } as never);
  const plan = (idea: PlanIdea = SIGNAL_BELOW.idea) => services.planner.planGame(id, { brief: SIGNAL_BELOW.brief, idea });
  const step = (name: string) => engine.listTasks(id).filter((t) => t.payload.step === name).at(-1)!;
  const file = (relative: string) =>
    readFileSync(engine.getProjectPathBroker(id).resolveRelative(relative), "utf8");
  return { home, engine, services, id, plan, step, file, departments: new Departments(services, "w", async () => 2) };
}

const SUBTITLES = "Assets/Zoawu/Resources/Words/en.json";
type Words = { language: string; scenes: Array<{ id: string; cues: Array<{ line: string; speaker: string; text: string }> }> };
/** Signal Below with one line of its script changed. */
function rewritten(text: { en?: string; tr?: string }): PlanIdea {
  const idea = structuredClone(SIGNAL_BELOW.idea);
  Object.assign(idea.script.scenes[0]!.lines[0]!.text, text);
  return idea;
}
const TIMING = "Assets/Zoawu/Cinematics/intro-camera.json";

describe("production bible", () => {
  it("redoes only the subtitles, the intro and what follows them when one line of the script changes", async () => {
    const { plan, departments, id, step, file } = studio();
    plan();
    expect(await departments.run(id)).toHaveLength(21);
    const before = JSON.parse(file(TIMING)) as { length_s: number };

    const longer = "The battery in Sector 01 is almost flat. Power the panels, then the door will listen to you again.";
    const second = plan(rewritten({ en: longer }));

    const props = second.tasks.filter((t) => t.capability === "asset.generate_and_import").map((t) => t.payload.step);
    expect(second.reused_steps.sort()).toEqual(
      ["style_bible", "sound", "game_code", "look_lock", "level_graybox", ...props].sort(),
    );
    const redone = second.tasks.filter((t) => !second.reused_steps.includes(String(t.payload.step)));
    expect(redone.map((t) => t.payload.step)).toEqual([
      "script_lock",
      "subtitles_en",
      "subtitles_tr",
      "camera",
      "cinematics",
      "previs_lock",
      "content_lock",
      "qa_compile_smoke",
      "release_gate",
    ]);

    expect(await departments.run(id)).toHaveLength(8);
    const intro = (JSON.parse(file(SUBTITLES)) as Words).scenes.find((s) => s.id === "intro")!;
    const changed = intro.cues.filter((c) => c.line === "l1");
    expect(changed.map((c) => c.text.replace(/\n/g, " ")).join(" ")).toBe(longer);
    expect(changed.every((c) => c.speaker === "Control")).toBe(true);
    // A longer line gets a longer intro, and the shots share it.
    const after = JSON.parse(file(TIMING)) as { length_s: number; shots: Array<{ at_s: number; length_s: number }> };
    expect(after.length_s).toBeGreaterThan(before.length_s);
    expect(after.shots.at(-1)!.at_s + after.shots.at(-1)!.length_s).toBeCloseTo(after.length_s, 5);
    expect(step("subtitles_en").read_revisions["script.intro.l1.en"]).toBe(2);
    expect(step("style_bible").read_revisions["look.main"]).toBe(1);
  });

  it("keeps the shots and the room when a changed line takes no longer to read", async () => {
    const { plan, departments, id, step, file } = studio();
    plan();
    await departments.run(id);
    // Shorter than the English line, which sets the time.
    const second = plan(rewritten({ tr: "Sektör 01 son bataryada." }));
    const redone = second.tasks.filter((t) => !second.reused_steps.includes(String(t.payload.step)));
    expect(redone.map((t) => t.payload.step)).toEqual(["script_lock", "subtitles_tr", "content_lock", "qa_compile_smoke", "release_gate"]);
    // What was kept now waits behind the new script lock.
    expect(step("cinematics").depends_on).toContain(step("script_lock").task_id);
    await departments.run(id);
    expect(step("qa_compile_smoke")).toMatchObject({ state: "SUCCEEDED", stale: false });
    expect(file("Assets/Zoawu/Resources/Words/tr.json")).toContain("son bataryada");
  });

  it("renames a goal without touching the room", async () => {
    const { plan, departments, id } = studio();
    plan();
    await departments.run(id);
    const idea = structuredClone(SIGNAL_BELOW.idea);
    idea.objectives[0]!.label.en = "Bring the power back";
    expect(plan(idea).reused_steps).toEqual(expect.arrayContaining(["level_graybox", "camera", "cinematics", "subtitles_tr"]));
  });

  it("removes the words of a language that is no longer complete", async () => {
    const { plan, departments, id, file } = studio();
    plan();
    await departments.run(id);
    expect((JSON.parse(file("Assets/Zoawu/Resources/Words/tr.json")) as Words).language).toBe("tr");
    const idea = structuredClone(SIGNAL_BELOW.idea);
    delete idea.script.scenes.at(-1)!.lines[0]!.text.tr;
    expect(plan(idea).tasks.map((t) => t.payload.step)).not.toContain("subtitles_tr");
    await departments.run(id);
    expect(() => file("Assets/Zoawu/Resources/Words/tr.json")).toThrow();
    expect(file(SUBTITLES)).toContain("Control");
  });

  it("marks exactly the readers of a new revision, and what follows them, out of date", async () => {
    const { plan, departments, engine, id, step } = studio();
    plan();
    await departments.run(id);

    expect(engine.bible.write(id, [{ entry_id: "sound.main", body: { kind: "sound", ambience: "wind" } }])).toEqual([
      "sound.main",
    ]);
    const stale = engine.listTasks(id).filter((t) => t.stale).map((t) => t.payload.step);
    expect(stale.sort()).toEqual(
      ["sound", "level_graybox", "cinematics", "previs_lock", "content_lock", "qa_compile_smoke", "release_gate"].sort(),
    );
    expect(step("subtitles_en").stale).toBe(false);
    expect(step("style_bible").stale).toBe(false);
  });

  it("makes no revision when an entry is written again unchanged", async () => {
    const { plan, engine, id } = studio();
    plan();
    const entries = engine.bible.list(id);
    expect(engine.bible.write(id, entries.map(({ entry_id, body }) => ({ entry_id, body })))).toEqual([]);
    expect(engine.bible.list(id).every((e) => e.revision === 1)).toBe(true);
    expect(engine.listTasks(id).some((t) => t.stale)).toBe(false);
  });

  it("builds from the revision a step started with, and marks it out of date when a newer one arrives", async () => {
    const { plan, engine, services, id, file } = studio();
    plan();
    const lease = (capability: string) =>
      engine.leaseNextReadyTask(id, "w", 30_000, (t) => t.capability === capability && t.payload.step !== "look_lock")!;
    await executeLeasedTask(services, lease("sync.check"), "w"); // the script lock
    const subtitles = lease("text.subtitles");
    expect(subtitles.read_revisions["script.intro.l1.en"]).toBe(1);

    engine.bible.write(id, [
      { entry_id: "script.intro.l1.en", body: { kind: "line", language: "en", speaker: null, text: "A different line." } },
    ]);
    const { task } = await executeLeasedTask(services, subtitles, "w");
    expect(task).toMatchObject({ state: "SUCCEEDED", stale: true });
    expect(file(SUBTITLES)).toContain("last battery");
    expect(file(SUBTITLES)).not.toContain("A different line.");
  });

  it("serves the latest revision of every entry to Studio", async () => {
    const { home, engine, id, plan } = studio();
    plan();
    const daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine) });
    try {
      const get = (route: string) => fetch(`${daemon.url}${route}`, { headers: { authorization: `Bearer ${daemon.token}` } });
      const { entries } = (await (await get(`/v1/projects/${id}/bible`)).json()) as {
        entries: Array<{ entry_id: string; revision: number }>;
      };
      expect(entries.map((e) => e.entry_id)).toContain("timing.intro");
      expect(entries.every((e) => e.revision === 1)).toBe(true);
      expect((await get("/v1/projects/nope/bible")).status).toBeGreaterThanOrEqual(400);
    } finally {
      await daemon.close();
    }
  });

  it("stops at a sync point when a timing sheet points at nothing", async () => {
    const { plan, departments, engine, id, step } = studio();
    plan();
    await departments.run(id);
    const timing = engine.bible.get(id, "timing.intro")!.body;
    if (timing.kind !== "timing") throw new Error("timing.intro is not a timing sheet");
    engine.bible.write(id, [
      { entry_id: "timing.intro", body: { ...timing, rows: [...timing.rows, { ref: "shot.intro.window", at_s: 0, length_s: 1 }] } },
    ]);
    expect(syncProblems(engine, step("previs_lock"))).toContain(
      "timing.intro points at shot.intro.window, which does not exist.",
    );
  });
});

describe("subtitles", () => {
  it("cuts a line into subtitles of two short lines that fill its time exactly", () => {
    const text = "Sector 01 is running on its last battery. The door will not open without power, so find the panels.";
    const cues = cuesOf(text, 1, 7.5);
    expect(cues.every((c) => c.text.split("\n").every((l) => l.length <= LINE_CHARS))).toBe(true);
    expect(cues.every((c) => c.text.split("\n").length <= 2)).toBe(true);
    expect(cues[0]!.at_s).toBe(1);
    expect(cues.at(-1)!.at_s + cues.at(-1)!.length_s).toBeCloseTo(8.5, 5);
    expect(cues.map((c) => c.text.replace(/\n/g, " ")).join(" ")).toBe(text);
    expect(subtitleProblems(cues)).toEqual([]);
    // Each sentence starts a subtitle, and a sentence that fits in two lines gets two even ones.
    expect(cuesOf("Sector 01 is down to its last battery. Bring the power back and the door will open again.", 0, 6.9).map((c) => c.text)).toEqual([
      "Sector 01 is down to its last battery.",
      "Bring the power back\nand the door will open again.",
    ]);
  });

  it("reports a subtitle that is too fast to read", () => {
    expect(subtitleProblems(cuesOf("Far too many words for such a short time on screen.", 0, 1))[0]).toMatch(
      /characters a second/,
    );
    expect(subtitleProblems([{ at_s: 0, length_s: 0.5, text: "Go." }])[0]).toMatch(/less than/);
    expect(wrap("a".repeat(50))).toEqual(["a".repeat(50)]);
  });
});
