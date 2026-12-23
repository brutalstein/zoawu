import { describe, expect, it } from "vitest";
import { castVoices, type BarkBook } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import { yard as mission } from "../support/yard.js";

describe("who is heard in a mission", () => {
  const { voices, lines } = castVoices(mission(), playBook("barks") as BarkBook);

  it("gives each person one voice that agrees with their look, the same each time", () => {
    expect(Object.keys(voices)).toEqual(mission().people.map((p) => p.id));
    for (const p of mission().people) if (/\bman\b/i.test(p.look)) expect(voices[p.id]!.instruction).toMatch(/ man with /);
    for (const v of Object.values(voices)) expect(v.pitch[1]).toBeLessThan(/ man with /.test(v.instruction) ? 170 : 260);
    expect(castVoices(mission(), playBook("barks") as BarkBook).voices).toEqual(voices);
  });

  it("has guards call out what guards do, and nobody two lines for one event", () => {
    const of = (role: string) => new Set(lines.filter((l) => l.of && mission().people.find((p) => p.id === l.person)!.role === role).map((l) => l.of));
    expect(of("guard")).toContain("contact");
    expect(of("civilian")).not.toContain("contact");
    const keys = lines.filter((l) => l.of).map((l) => `${l.person} ${l.of}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
