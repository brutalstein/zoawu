import { expect, it } from "vitest";
import { MusicCueSchema } from "@zoawu/contracts";
import { musicCues, type MusicBook } from "@zoawu/core";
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
