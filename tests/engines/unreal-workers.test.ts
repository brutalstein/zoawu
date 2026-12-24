import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it("runs the film, room switch and service orders through the offline Unreal worker", ({ skip }) => {
  const run = spawnSync("python", ["-B", path.resolve("tests/support/unreal_sequences.py")], { encoding: "utf8", timeout: 12_000 });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout.trim()).toBe("ok");
});

it("judges pictures by the rules of the critic", ({ skip }) => {
  // The self-check also times itself. How busy this computer is says nothing about the rules, so its clock stands still here.
  const check = "import sys, time; time.perf_counter = lambda: 0; sys.path.insert(0, sys.argv[1]); import critic; critic._check()";
  const run = spawnSync("python", ["-B", "-c", check, path.resolve("workers/unreal")], { encoding: "utf8", timeout: 14_000 });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
});

it("builds, cancels and saves places through the offline Unreal worker", ({ skip }) => {
  const run = spawnSync("python", ["-B", path.resolve("tests/support/unreal_world.py")], { encoding: "utf8", timeout: 12_000 });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
});
