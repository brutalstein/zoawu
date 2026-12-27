import { expect, it } from "vitest";
import { runProgram } from "../../services/local-daemon/src/library/maker.js";
import { DRAWING, Progress, SHAPING } from "../../services/local-daemon/src/library/progress.js";

it("tells how far a model is from what the program writes, and never goes back or past the part it is in", () => {
  let time = 0;
  const progress = new Progress(SHAPING, () => time);
  const seen: number[] = [];
  const after = (seconds: number, line?: string) => {
    time += seconds * 1000;
    if (line) progress.hear(line);
    seen.push(progress.now().done);
    return progress.now();
  };
  expect(after(0)).toMatchObject({ part: "cuts", done: 0 });
  after(20, "[2/6] DINOv3 conditioning");
  expect(after(5, "[3/6] sparse-structure flow + decode").part).toBe("rough");
  after(8, "      [flow] [##########..........]  6/12    7.5s  ~7s left");
  after(12, "[4/7] shape SLAT flow (LR 512 -> upsample -> HR 1024 cascade, max_tok=49152)");
  const fine = after(20, "      upsampled coords @res512=1100367 -> quantized @res1024 (grid 64) = 14943 tokens");
  expect(fine.part).toBe("fine");
  // Half a line is no step: "1/1" of "1/12" would be the end of it.
  expect(after(0, "      [flow] [#...................]  1/1").done).toBe(fine.done);
  const half = after(40, "      [flow] [##########..........]  6/12   40.1s  ~40s left");
  expect(half.done).toBeGreaterThan(fine.done);
  // Silent for an hour, it creeps on but stays in its part.
  const long = after(3600);
  expect(long.part).toBe("fine");
  const last = after(1, "[7/7] write model.glb");
  expect(last.done).toBeGreaterThan(long.done);
  expect(after(90_000).done).toBeLessThan(1);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
});

it("does not take the loading of the weights for steps of the drawing", () => {
  const progress = new Progress(DRAWING, () => 0);
  progress.hear("  |=====>  | 398/398 - 1.66GB/s");
  expect(progress.now()).toMatchObject({ part: "loads", done: 0 });
  progress.hear("[I] sampling started: method=euler, steps=8");
  progress.hear("  |=====>  | 4/8 -   1.77s/it - ETA 00:10");
  expect(progress.now().part).toBe("draws");
  expect(progress.now().done).toBeCloseTo((6 + 8) / 25);
});

it("hears whole lines from a program, also when they come in pieces", async () => {
  const heard: string[] = [];
  const code = 'const w = (t) => new Promise((r) => { process.stdout.write(t); process.stderr.write("x"); setTimeout(r, 60); }); await w("[3/6] rou"); await w("gh\\r\\n[flow] 1/1"); await w("2   4.9s\\n");';
  await runProgram(process.execPath, ["--input-type=module", "-e", code], new AbortController().signal, (line) => heard.push(line));
  expect(heard).toContain("[3/6] rough");
  expect(heard).toContain("[flow] 1/12   4.9s");
});
