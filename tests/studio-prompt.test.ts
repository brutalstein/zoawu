import { loadForgeKits, parseForgeSpec } from "@zoawu/providers";
import { describe, expect, it } from "vitest";
import { interpretPrompt } from "../apps/studio-ui/src/prompt.js";

const kits = loadForgeKits();

describe("Studio prompt matching", () => {
  it.each([
    ["Rusty red barrel, 1.2 m tall", { kit: "fuel_barrel", paint: "#A8322A", wear: 0.95, size_m: [0.6, 0.6, 1.2] }],
    ["PASLI KIRMIZI VARİL", { kit: "fuel_barrel", paint: "#A8322A", wear: 0.95 }],
    ["clean white door with blue light", { kit: "security_door", paint: "#D9DBD6", glow: "#58A8FF", wear: 0.05 }],
  ])("reads %s", (text, expected) => {
    expect(interpretPrompt(text, kits)?.spec).toMatchObject(expected);
  });

  it("keeps sizes inside what the generator accepts", () => {
    const spec = interpretPrompt("barrel 90 m tall", kits)!.spec;
    expect(() => parseForgeSpec(spec, kits)).not.toThrow();
  });

  it("reports no match instead of guessing a kit", () => {
    expect(interpretPrompt("a friendly dragon", kits)).toBeUndefined();
  });
});
