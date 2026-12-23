import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CAST = path.resolve("samples/cast-unreal");
const recipes = readdirSync(path.join(CAST, "cast")).filter((f) => f.endsWith(".json"));

describe("people made in Unreal", () => {
  it.each(recipes)("%s only photographs in a light it has, one picture per name", (file) => {
    const recipe = JSON.parse(readFileSync(path.join(CAST, "cast", file), "utf8"));
    const shots: Array<{ name: string; look: string }> = recipe.shots;
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) expect(Object.keys(recipe.looks)).toContain(shot.look);
    expect(new Set(shots.map((s) => s.name)).size).toBe(shots.length);
  });

  it.each(recipes)("%s only films motions it has, with lines that can be recorded again", (file) => {
    const recipe = JSON.parse(readFileSync(path.join(CAST, "cast", file), "utf8"));
    const motions: Record<string, { speech?: { says: string; voice: { instruction: string; seed: number } } }> = recipe.motions ?? {};
    for (const shot of recipe.shots) if (shot.motion || shot.film) expect(Object.keys(motions)).toContain(shot.motion);
    for (const { speech } of Object.values(motions)) {
      if (!speech) continue;
      expect(speech.says).toBeTruthy();
      expect(speech.voice.instruction).toBeTruthy();
      expect(speech.voice.seed).toBeTypeOf("number");
    }
  });

  for (const [what, file] of [
    ["blends a spoken line into a motion", "blend.py"],
    ["finds where the camera stands", "framing.py"],
    ["knows who does what at every second of a scene", "acting.py"],
    ["measures the light on a face", "meter.py"],
  ] as const) {
    it(what, ({ skip }) => {
      const run = spawnSync("python", ["-B", path.resolve("workers/unreal", file)], { encoding: "utf8", timeout: 12_000 });
      if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
      expect(run.error).toBeUndefined();
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout.trim()).toBe("ok");
    });
  }

  it("keeps the token that the editor writes into the project settings out of the repo", () => {
    expect(readFileSync(path.join(CAST, "Config/DefaultEngine.ini"), "utf8")).not.toContain("SecurityToken");
  });
});
