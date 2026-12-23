import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it("runs the film, room switch and service orders through the offline Unreal worker", ({ skip }) => {
  const run = spawnSync("python", ["-B", path.resolve("tests/support/unreal_sequences.py")], { encoding: "utf8", timeout: 5_000 });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout.trim()).toBe("ok");
});
