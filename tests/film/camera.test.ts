import type { PlanIdea } from "@zoawu/contracts";
import {
  assemblePlan,
  cameraPath,
  cameraProblems,
  draftPlan,
  languagesOf,
  layOut,
  PLAY_LENS_MM,
  bibleOf,
  sceneTiming,
  shotsOf,
  SIGNAL_BELOW,
  type CameraPath,
  type Level,
  type TimedShot,
} from "@zoawu/core";
import { loadForgeKits } from "@zoawu/providers";
import { describe, expect, it } from "vitest";

const kits = loadForgeKits();
const BRIEFS = [
  "Batan bir denizaltında elektrik kesilmiş. Oyuncu iki vanayı çevirsin, gücü geri getirsin ve 3 dakika içinde kaçsın.",
  "Terk edilmiş bir madenden kaç. Oksijen bitiyor. 90 saniye.",
  "Make a bright space station heist called Cold Orbit. Steal three keycards and two blue crates, hack the white console.",
  "Turn six valves, open five crates, collect four barrels, switch on three lamps and take two keycards in a reactor within 1 minute.",
  "A tiny room. Switch on the lamp.",
];

/** What the camera step does: shots and times from the bible, the path from the room. */
function film(idea: PlanIdea, on: "intro" | "ending"): { level: Level; path: CameraPath; shots: TimedShot[] } {
  const plan = assemblePlan(idea, kits);
  const { level } = layOut(plan, kits);
  const bible = new Map(bibleOf(plan, level).map((e) => [e.entry_id, e.body]));
  const timing = bible.get(`timing.${on}`)!;
  if (timing.kind !== "timing") throw new Error("not a timing sheet");
  const shots = timing.rows
    .filter((r) => r.ref.startsWith("shot."))
    .map((r) => ({ ...(bible.get(r.ref) as unknown as TimedShot), id: r.ref, at_s: r.at_s, length_s: r.length_s }));
  return { level, shots, path: cameraPath(level, on, timing.length_s, shots) };
}
const step = (path: CameraPath, i: number) => {
  const [a, b] = [path.keys[i - 1]!, path.keys[i]!];
  return [a.x - b.x, a.y - b.y, a.z - b.z].map((v) => v / (b.t - a.t));
};

describe("camera department", () => {
  it("films every brief in one take that shows its subjects and touches nothing", () => {
    const ideas = [SIGNAL_BELOW.idea, ...BRIEFS.map((brief) => draftPlan(brief, kits, "Untitled").idea)];
    for (const idea of ideas) {
      for (const on of ["intro", "ending"] as const) {
        const { level, path } = film(idea, on);
        expect(cameraProblems(level, path), `${idea.title}, ${on}`).toEqual([]);
        // No jump, in place or in speed: a tenth of a second changes the speed by less than 1 m/s.
        for (let i = 2; i < path.keys.length - 1; i++) {
          const [now, before] = [step(path, i), step(path, i - 1)];
          expect(Math.hypot(...now.map((v, axis) => v - before[axis]!)), `${idea.title}, ${on}, ${path.keys[i]!.t} s`).toBeLessThan(1);
        }
      }
    }
  });

  it("ends the opening in the player's eyes and begins the ending there", () => {
    const { level, path } = film(SIGNAL_BELOW.idea, "intro");
    const end = path.keys.at(-1)!;
    expect(path.to_player).toBe(true);
    expect(Math.hypot(end.x - level.spawn.x, end.y - 1.7, end.z - level.spawn.z)).toBeLessThan(0.05);
    expect(Math.abs(end.yaw % 360)).toBeLessThan(1);
    expect(end.lens_mm).toBeCloseTo(PLAY_LENS_MM, 0);
    const ending = film(SIGNAL_BELOW.idea, "ending");
    expect(ending.path.from_player).toBe(true);
    expect(ending.path.keys[0]!.z).toBeGreaterThan(level.depth / 2);
    expect(ending.path.keys.at(-1)!.z).toBeLessThan(level.depth / 2);
  });

  it("starts a shot with its line and holds the line until the camera is there", () => {
    const { shots } = film(SIGNAL_BELOW.idea, "intro");
    expect(shots.map((s) => s.subject)).toEqual(["room", "door", "goal.g1", "player"]);
    const scene = structuredClone(SIGNAL_BELOW.idea.script.scenes[0]!);
    const { level } = film(SIGNAL_BELOW.idea, "intro");
    const at = (id: string, from = scene) =>
      sceneTiming(from, languagesOf(SIGNAL_BELOW.idea), level).rows.find((r) => r.ref === `script.intro.${id}.en`)!.at_s;
    for (const [i, line] of ["l1", "l2", "l3"].entries()) expect(shots[i]!.at_s).toBe(at(line));
    const before = at("l2");
    scene.lines[0]!.shot!.at_least_s = 12;
    expect(at("l2")).toBeCloseTo(12, 5);
    expect(at("l2")).toBeGreaterThan(before);
  });

  it("stays with a shot when the next line has none, and never films a goal that is gone", () => {
    const scene = structuredClone(SIGNAL_BELOW.idea.script.scenes[0]!);
    delete scene.lines[1]!.shot;
    expect(shotsOf(scene, [{ id: "g1" }]).map((s) => s.line)).toEqual(["l1", "l3"]);
    expect(shotsOf(scene, [{ id: "g7" }])[1]!.shot.subject).toBe("goal.g7");
    for (const line of scene.lines) delete line.shot;
    expect(shotsOf(scene, [{ id: "g1" }]).map((s) => s.shot.subject)).toEqual(["room", "goal.g1", "door"]);
    expect(shotsOf(SIGNAL_BELOW.idea.script.scenes[1]!, [{ id: "g1" }])).toEqual([]);
  });

  it("says what is wrong with a path instead of filming a wall", () => {
    const { level, path } = film(SIGNAL_BELOW.idea, "intro");
    const broken = structuredClone(path);
    broken.keys.forEach((k) => (k.yaw += 180));
    expect(cameraProblems(level, broken)[0]).toMatch(/does not show its subject/);
    broken.keys[20]!.x += 9;
    expect(cameraProblems(level, broken).join(" ")).toMatch(/passes through .* faster than a person/s);
  });
});
