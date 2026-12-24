import { expect, it } from "vitest";
import { MusicCueSchema } from "@zoawu/contracts";
import { musicCues, thingSounds, type MusicBook, type ThingBook } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import { yard } from "../support/yard.js";

it("scores each mission deterministically, with a shared beat and key for its loops", () => {
  const book = playBook("music") as MusicBook;
  const mission = yard(), cues = musicCues(mission, book);
  expect(MusicCueSchema.array().parse(cues)).toEqual(cues);
  expect(musicCues(yard(), book)).toEqual(cues);
  expect(cues.map(({ id, loop }) => [id, loop])).toEqual([["calm", true], ["tense", true], ["hunted", true], ["won", false], ["lost", false]]);
  expect(new Set(cues.filter((cue) => cue.loop).map(({ bpm, key }) => `${bpm} ${key}`)).size).toBe(1);
  expect(cues.every(({ caption }) => caption.includes(mission.title) && caption.includes(mission.place) && caption.includes("Instrumental"))).toBe(true);
  expect(musicCues({ ...mission, briefing: "A new day in the old town." }, book).map(({ seed }) => seed)).not.toEqual(cues.map(({ seed }) => seed));
});

it("gives what is worked by hand a sound of its own, and a trap one for when it works", () => {
  const book = playBook("things") as ThingBook, { things } = yard(), sounds = thingSounds({ things }, book);
  expect(sounds.map((s) => s.id)).toEqual(["glass-use", "glass-works"]);
  expect(sounds.every((s) => s.caption.includes("Viktor's glass"))).toBe(true);
  expect(thingSounds({ things }, book)).toEqual(sounds);
  const glass = things.find((t) => t.id === "glass")!;
  // A name is words, whatever is in it, and an effect that nobody knows has no sound.
  expect(thingSounds({ things: [{ ...glass, name: "$& lamp", does: "constructor" }] }, book).map((s) => [s.id, s.caption.includes("$& lamp")])).toEqual([["glass-use", true]]);
  for (const does of ["poison", "crush", "shock", "drown", "blast"]) expect(thingSounds({ things: [{ ...glass, does }] }, book)).toHaveLength(2);
});
