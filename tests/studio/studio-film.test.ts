import type { FilmRecipe } from "@zoawu/contracts";
import { cutSheet } from "@zoawu/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addBeat, addPerson, changeBeat, Clock, cues, during, marks, moveBeat, plain, removeBeat, removePerson, tensionHill, timeLeft } from "../../apps/studio-ui/src/film/scenes";

const FILM: FilmRecipe = {
  name: "Tea",
  place: "hall",
  genres: {},
  people: [
    { who: "ana", at: [0, 0, 0], turn: 0 },
    { who: "ana-li", at: [150, 0, 0], turn: 180 },
  ],
  beats: [
    { id: "asks", who: "ana", to: "ana-li", says: "Who knew?", feeling: "calm", meaning: "", tension: 0.2, rest: 1 },
    { id: "waits", who: "ana-li", to: "ana", feeling: "sad", meaning: "", tension: 0.8, rest: 1, walk: [50, 0, 0] },
  ],
  shots: [
    { id: "a", beat: "asks", of: "all", size: "wide", height: "eye", move: "hold", lens: 30, focus: "deep", why: "" },
    { id: "b", beat: "waits", of: "ana-li", size: "close", height: "eye", move: "hold", lens: 80, focus: "subject", why: "" },
  ],
};

afterEach(() => vi.useRealTimers());

describe("the time of a scene", () => {
  const clock = (length = 10) => {
    const time = { now: 100 };
    const made = new Clock(() => time.now);
    made.measure(length);
    return { made, time };
  };

  it("goes on by itself, stops at the end, and begins again from there", () => {
    vi.useFakeTimers();
    const { made, time } = clock();
    const heard = vi.fn();
    const leave = made.subscribe(heard);
    expect(vi.getTimerCount()).toBe(0); // nothing ticks while nothing moves
    made.play(4);
    time.now += 3;
    expect(made.at()).toBe(7);
    time.now += 9;
    vi.advanceTimersByTime(200);
    expect([made.playing, made.at(), vi.getTimerCount()]).toEqual([false, 10, 0]);
    made.play();
    expect(made.at()).toBe(0);
    leave();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("follows the editor, but not what it said before it was asked", () => {
    const { made, time } = clock();
    made.play(2);
    made.ask();
    made.hear(8, false);
    expect(made.playing).toBe(true);
    time.now += 0.5;
    made.hear(2.3, true);
    const { leap } = made;
    made.hear(2.4, true);
    expect(made.leap).toBe(leap); // a small difference is let be
    made.hear(5, true);
    expect(made.at()).toBe(5);
    made.hear(6, false);
    expect([made.playing, made.at()]).toEqual([false, 6]);
  });

  it("believes the editor again when it did not do as it was asked", () => {
    const { made, time } = clock();
    made.play(2);
    made.ask();
    time.now += 2;
    made.hear(0, false);
    expect(made.playing).toBe(false);
  });
});

describe("what happens when", () => {
  const sheet = cutSheet(FILM, new Map([["asks", { file: "voice/tea-asks.wav", seconds: 2 }]]));

  it("knows the shot of every second", () => {
    expect(during(sheet.shots, 0)?.id).toBe("a");
    expect(during(sheet.shots, sheet.shots[1]!.at)?.id).toBe("b");
    expect(during(sheet.shots, 999)?.id).toBe("b");
    expect(during([], 1)).toBeUndefined();
  });

  it("starts each voice in its time, also in the middle of it", () => {
    expect(cues(sheet, 0)).toEqual([{ file: "voice/tea-asks.wav", wait: 0.35, skip: 0 }]);
    expect(cues(sheet, 1)[0]!.wait).toBe(0);
    expect(cues(sheet, 1)[0]!.skip).toBeCloseTo(0.65);
    expect(cues(sheet, sheet.beats[1]!.at)).toEqual([]);
  });

  it("marks the ruler sparsely, and draws the tension from edge to edge", () => {
    expect(marks(6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(marks(75).length).toBeLessThanOrEqual(15);
    expect(tensionHill(sheet, FILM.beats)).toMatch(/^M0 100V80C.*V100Z$/);
    expect(tensionHill({ length: 0, beats: [], shots: [] }, [])).toBe("");
  });

  it("only says how long it takes when it can know", () => {
    expect(timeLeft(1, 900, 1)).toBeUndefined();
    expect(timeLeft(100, 900, 60)).toBe("About 8 minutes left");
    expect(timeLeft(890, 900, 600)).toBe("Less than a minute left");
  });
});

describe("changes of a scene", () => {
  it("calls people by their names, also when one id is part of another", () => {
    expect(plain("How ana-li takes it, and ana. Banana.", ["ana", "ana-li"], { ana: "Ana" })).toBe("How Ana li takes it, and Ana. Banana.");
  });

  it("leaves nobody talking to themselves, and no empty line", () => {
    const [beat] = changeBeat(FILM, "asks", { who: "ana-li", says: "" }).beats;
    expect(beat).not.toHaveProperty("to");
    expect(beat).not.toHaveProperty("says");
    expect(changeBeat(FILM, "waits", { rest: 2 }).beats[1]).toMatchObject({ walk: [50, 0, 0], rest: 2 });
    expect(changeBeat(FILM, "waits", { who: "ana" }).beats[1]).not.toHaveProperty("walk");
  });

  it("takes the shots along with a moment or a person", () => {
    expect(removeBeat(FILM, "waits").shots.map((s) => s.id)).toEqual(["a"]);
    const alone = removePerson(FILM, "ana-li");
    expect(alone.beats.map((b) => [b.id, b.to])).toEqual([["asks", undefined]]);
    expect(alone.shots.map((s) => s.id)).toEqual(["a"]);
  });

  it("lets the one answer who was spoken to", () => {
    const made = addBeat(FILM, "asks")!;
    expect(made.film.beats.map((b) => b.id)).toEqual(["asks", made.id, "waits"]);
    expect(made.film.beats[1]).toMatchObject({ who: "ana-li", to: "ana" });
    expect(addBeat({ ...FILM, people: [], beats: [], shots: [] })).toBeUndefined();
    expect(moveBeat(FILM, "waits", -1).beats.map((b) => b.id)).toEqual(["waits", "asks"]);
    expect(moveBeat(FILM, "waits", 1)).toBe(FILM);
  });

  it("puts somebody new beside the last one, facing them", () => {
    const empty = { ...FILM, people: [], beats: [], shots: [] };
    const two = addPerson(addPerson(empty, "ana", [10, 20, 0]), "bo");
    expect(two.people).toEqual([
      { who: "ana", at: [10, 20, 0], turn: 0 },
      { who: "bo", at: [160, 20, 0], turn: 180 },
    ]);
  });
});
