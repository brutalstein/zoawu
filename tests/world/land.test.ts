import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";
import { Land } from "../../packages/core/src/world/land.js";

const shape = {
  at: [500, -800, 20] as [number, number, number], size: [52000, 38000] as [number, number], seed: 7, high: 420, wild: 0.7,
  flat: [{ at: [4000, 2500] as [number, number], size: [3000, 2000] as [number, number], high: 260, yaw: 30 }],
};
const points = Array.from({ length: 400 }, (_, i) => [((i * 7919) % 60000) - 30000, ((i * 104729) % 50000) - 25000] as const);

it("counts the land in the Studio as the engine worker does", ({ skip }) => {
  const run = spawnSync("python", ["-B", path.resolve("tests/world/land-check.py")], { encoding: "utf8", input: JSON.stringify({ shape, points }) });
  if (run.error) skip();
  expect(run.stderr).toBe("");
  const land = new Land(shape), engine = JSON.parse(run.stdout) as Array<[number, number]>;
  points.forEach(([x, y], i) => {
    expect(land.shore(x, y)).toBeCloseTo(engine[i]![0], 3);
    expect(land.height(x, y)).toBeCloseTo(engine[i]![1], 3);
  });
});

it("keeps a pad flat and the far sea deep", () => {
  const land = new Land(shape);
  expect(land.height(4000, 2500)).toBeCloseTo(280, 6);
  expect(land.height(90000, 0)).toBeLessThan(-2000);
});
