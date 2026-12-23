import { FilmRecipeSchema, SceneScoreSchema } from "@zoawu/contracts";
import { cutSheet, filmSubtitles, sceneSound, scoreScene, subtitleTrack } from "@zoawu/core";
import { describe, expect, it } from "vitest";

const recipe = FilmRecipeSchema.parse({
  name: "Arrival", place: "yard", genres: { thriller: 0.75, drama: 0.25 },
  people: [{ who: "guest", at: [100, 100, 0], turn: 0 }],
  beats: [
    { id: "walk", who: "guest", walk: [370, 100, 0], feeling: "afraid", tension: 0.8, meaning: "A sound nearby.", rest: 1 },
    { id: "words", who: "guest", says: "İyi misin?", feeling: "calm", tension: 0.1, meaning: "Checking in.", rest: 1 },
  ],
  shots: [
    { id: "first", beat: "walk", of: "all", size: "wide", eye: { at: [0, 0, 155], to: [100, 0, 155] } },
    { id: "second", beat: "walk", after: 1, of: "guest", size: "medium", eye: { at: [-300, 270, 155], to: [-200, 270, 155] } },
    { id: "close", beat: "words", after: 0.8, of: "guest", size: "close", eye: { at: [300, 0, 155], to: [400, 0, 155] } },
  ].map((shot) => ({ height: "eye", move: "hold", lens: 40, focus: "deep", why: "Listen to the place.", ...shot })),
});
const lengths = new Map([["words", 1.2]]);
const sheet = cutSheet(recipe, new Map([["words", { file: "voice/words.wav", seconds: 1.2 }]]));

describe("the scene score", () => {
  it("scores the place and the walk, hears a cut from both sides, and leaves tension out of rests", () => {
    const score = scoreScene(recipe, sheet, { inside: false, surface: "gravel", rain: 0.6, objects: [{ sound: "water" }] }, undefined, lengths);
    expect(SceneScoreSchema.parse(score)).toEqual(score);
    expect(score.room).toBe(0);
    expect(score.cues.filter(({ lane }) => lane === "ambience").map(({ sound }) => sound)).toEqual(["air", "rain", "water"]);
    expect(score.cues.find(({ lane, sound }) => lane === "transition" && sound === "air")).toMatchObject({ at: 0.85, from: 0.85, fadeIn: 0.3 });
    const steps = score.cues.filter(({ lane }) => lane === "steps");
    expect(steps.map(({ sound }) => sound)).toEqual(["step-gravel-a", "step-gravel-b", "step-gravel-a", "step-gravel-b"]);
    expect(steps[0]!.pan).toBeGreaterThan(0);
    expect(steps[2]!.pan).toBeLessThan(0);
    expect(steps[2]!.gainDb).toBeLessThan(steps[0]!.gainDb);
    expect(score.cues.filter(({ lane }) => lane === "tension")).toEqual([expect.objectContaining({ at: 0, length: 2 })]);
    expect(score.cues.some(({ lane }) => lane === "movement")).toBe(true);
    expect(score.cues.some(({ lane }) => lane === "breath")).toBe(true);
    const lines = score.cues.filter(({ lane }) => lane === "voice");
    expect(lines).toHaveLength(2);
    expect(lines[1]!.from).toBeCloseTo(lines[1]!.at - lines[0]!.at);
    expect(lines[0]!.at + lines[0]!.length - lines[1]!.at).toBeCloseTo(lines[1]!.fadeIn);
    expect(lines[1]!.at + lines[1]!.length).toBeCloseTo(4.55);
  });

  it("changes pace, enclosure and the genre's threshold with the input facts", () => {
    const slow = { ...sheet, beats: sheet.beats.map((beat) => beat.walk ? { ...beat, walk: 4, length: 5 } : beat) };
    const indoor = scoreScene({ ...recipe, genres: { comedy: 1 } }, slow, { inside: true, sizeM: 21 });
    const steps = indoor.cues.filter(({ lane }) => lane === "steps");
    expect(indoor.room).toBe(21);
    expect(steps[1]!.at - steps[0]!.at).toBeGreaterThan(0.7);
    expect(indoor.cues.some(({ lane }) => lane === "tension")).toBe(false);
    const mixed = scoreScene(recipe, sheet);
    const thriller = scoreScene({ ...recipe, genres: { thriller: 1 } }, sheet);
    expect(mixed.cues.find(({ lane }) => lane === "tension")!.gainDb).toBeLessThan(thriller.cues.find(({ lane }) => lane === "tension")!.gainDb);
  });

  it("synthesizes deterministic PCM with distinct surfaces and loop lengths", () => {
    const room = sceneSound("room");
    const again = sceneSound("room");
    expect(room.every((value, i) => value === again[i])).toBe(true);
    expect(room.length).toBe(44 + 12 * 48_000 * 2);
    const step = sceneSound("step-gravel-a");
    expect(step).not.toEqual(sceneSound("step-hard-a"));
    const view = new DataView(step.buffer, step.byteOffset);
    expect([view.getInt16(44, true), view.getInt16(step.length - 2, true)]).toEqual([0, 0]);
  });

  it("exports timed UTF-8 SRT and VTT for the line without its rest", () => {
    const cues = filmSubtitles(recipe, sheet, lengths);
    expect(subtitleTrack(cues, "srt")).toBe("1\n00:00:03,350 --> 00:00:04,550\nİyi misin?\n");
    expect(subtitleTrack(cues, "vtt")).toBe("WEBVTT\n\n1\n00:00:03.350 --> 00:00:04.550\nİyi misin?\n");
  });
});
