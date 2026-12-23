import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

type Forms = Record<string, { points: Array<[number, number, number]>; faces: Array<[number, number, number]> }>;
const draw = (drawing: unknown): Forms => {
  const run = spawnSync("python", ["-B", path.resolve("tests/world/house-check.py")], { encoding: "utf8", input: JSON.stringify(drawing) });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as Forms;
};

it.each([
  ["down along x, as in a house", { at: [0, 0, 360], yaw: 0, drop: 360, run: 28, wide: 120 }, "deck"],
  ["a few steps of stone before a door", { at: [0, 0, 40], yaw: 0, drop: 40, of: "stone" }, "stone"],
])("lays a slope for the body over the edges of the steps: %s", (_, flight, of) => {
  const forms = draw({ steps: [flight] });
  const slope = forms.slope!.points, tops = slope.filter(([x, , z]) => slope.every(([x2, , z2]) => Math.abs(x - x2) > 50 || z >= z2 - 0.01));
  const [first, last] = [tops.reduce((a, b) => (a[0] < b[0] ? a : b)), tops.reduce((a, b) => (a[0] > b[0] ? a : b))];
  const at = (x: number) => first[2] + ((last[2] - first[2]) * (x - first[0])) / (last[0] - first[0]);
  expect(at(0)).toBeCloseTo(flight.at[2]!, 0);
  // Nothing of a step looks out of the slope by more than the bevel of its edge.
  const steps = forms[`${of}_steps`]!.points;
  expect(steps.length).toBeGreaterThan(0);
  for (const [x, , z] of steps) expect(z - at(x)).toBeLessThan(1.5);
  expect(forms.slope!.faces).toHaveLength(12);
  // Nothing else of a flight is in the way of a body.
  expect(Object.keys(forms).filter((stuff) => !/_steps$|^slope$/.test(stuff))).toEqual([]);
});
