import { spawnSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it("joins pictures, a score and subtitles into a film, and keeps the last film when it is stopped", ({ skip }) => {
  if (spawnSync("ffmpeg", ["-version"]).error) skip();
  const run = spawnSync("python", ["-B", path.resolve("tests/film/splice-check.py")], { encoding: "utf8" });
  if (run.error) skip();
  expect(run.stderr).toBe("");
  expect(run.stdout).toContain("Encoded scene");
}, 120_000);
