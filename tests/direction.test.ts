import { FilmRecipeSchema, type FilmRecipe } from "@zoawu/contracts";
import { cutSheet, directionOf, filmProblems, otherTake, planShots, reframe } from "@zoawu/core";
import { describe, expect, it } from "vitest";

/** Two people at a table. The second moment is long, the last one is what the scene is about. */
const talk = (over: Partial<FilmRecipe> = {}): FilmRecipe =>
  FilmRecipeSchema.parse({
    name: "Tea",
    place: "hall",
    genres: {},
    people: [
      { who: "marta", at: [0, 0, 0], turn: 0 },
      { who: "osman", at: [150, 0, 0], turn: 180 },
    ],
    beats: [
      { id: "asks", who: "marta", to: "osman", says: "Who else knew your name?", feeling: "calm", meaning: "She already fears the answer.", tension: 0.3, rest: 0.6 },
      { id: "tells", who: "osman", to: "marta", says: "Nineteen years, and I have told nobody. Not my wife, not my son. Two people ever knew it, you and the man who sent you here tonight, in this rain.", feeling: "sad", meaning: "He gives her the name without saying it.", tension: 0.5, rest: 0.8 },
      { id: "knows", who: "marta", says: "Voss.", feeling: "angry", meaning: "Now she knows who sold them.", tension: 0.95, rest: 2 },
    ],
    shots: [],
    ...over,
  });
const planned = (film: FilmRecipe) => ({ ...film, shots: planShots(film) });

describe("the director", () => {
  it("shows the place first, the listener in a long line, and comes closest where it matters most", () => {
    const { shots } = planned(talk());
    expect(shots[0]).toMatchObject({ of: "all", size: "wide", beat: "asks" });
    expect(shots.find((s) => s.beat === "tells" && s.of === "marta")?.why).toContain("takes it");
    expect(shots.at(-1)).toMatchObject({ of: "marta", beat: "knows", size: "detail", move: "push" });
    expect(shots.every((s) => s.why.length > 0)).toBe(true);
  });

  it("films another kind of game another way", () => {
    const [drama, horror, action] = [{ drama: 1 }, { horror: 1 }, { action: 1 }].map((genres) => planned(talk({ genres })).shots);
    expect(horror![0]!.of).not.toBe("all");
    expect(horror!.some((s) => s.of === "all")).toBe(true);
    expect(action![0]!.lens).toBeLessThan(drama![0]!.lens);
    expect(action!.filter((s) => s.move === "hold").length).toBeLessThan(drama!.filter((s) => s.move === "hold").length);
    const half = directionOf({ drama: 0.5, action: 0.5 });
    expect(half.dwell).toBeCloseTo((directionOf({ drama: 1 }).dwell + directionOf({ action: 1 }).dwell) / 2);
  });

  it("moves no camera for those whom it makes ill", () => {
    const film = talk({ genres: { action: 1 }, gentle: true });
    film.beats[0]!.walk = [100, 0, 0];
    expect(planShots(film).every((s) => s.move === "hold")).toBe(true);
  });

  it("leaves alone what a person has locked", () => {
    const film = planned(talk());
    const mine = { ...film.shots.at(-1)!, id: "mine", size: "wide" as const, of: "all" as const, locked: true };
    const again = planShots({ ...film, shots: [...film.shots.slice(0, -1), mine] });
    expect(again.filter((s) => s.beat === "knows")).toEqual([mine]);
    expect(new Set(again.map((s) => s.id)).size).toBe(again.length);
  });

  it("shows a moment another way each time it is asked, and never as the shots beside it", () => {
    let film = planned(talk());
    const { id } = film.shots[1]!;
    const seen = new Set<string>();
    for (let n = 0; n < 5; n++) {
      const take = otherTake(film, id);
      expect(take).toMatchObject({ id, beat: film.shots[1]!.beat, locked: true });
      expect(take.why).not.toBe("");
      film = FilmRecipeSchema.parse({ ...film, shots: film.shots.map((s) => (s.id === id ? take : s)) });
      expect(filmProblems(film, cutSheet(film)).filter((p) => p.says.startsWith("Jumps"))).toEqual([]);
      seen.add(`${take.of} ${take.size}`);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it("takes a nearer picture with a longer lens, and forgets where a hand had put the camera", () => {
    const film = planned(talk());
    const shot = { ...film.shots.find((s) => s.size === "medium")!, eye: { at: [0, 0, 0] as [number, number, number], to: [1, 0, 0] as [number, number, number] } };
    const near = reframe(film, shot, { size: "close" });
    expect(near.lens).toBeGreaterThan(shot.lens);
    expect(near.eye).toBeUndefined();
    expect(near.over).toBeUndefined();
  });

  it("makes plans that its own editor lets pass, for every kind of game", () => {
    for (const genre of ["drama", "thriller", "horror", "action", "adventure", "comedy", "racing", "puzzle"] as const) {
      const film = planned(talk({ genres: { [genre]: 1 } }));
      expect(FilmRecipeSchema.parse(film)).toEqual(film);
      expect(filmProblems(film, cutSheet(film)), genre).toEqual([]);
    }
  });
});

describe("the cut sheet", () => {
  it("covers the scene without a gap, and follows the recordings", () => {
    const film = planned(talk());
    const [guess, heard] = [cutSheet(film), cutSheet(film, new Map([["tells", { file: "voice/tea-tells.wav", seconds: 14 }]]))];
    for (const sheet of [guess, heard]) {
      expect(sheet.shots[0]!.at).toBe(0);
      expect(sheet.shots.reduce((sum, s) => sum + s.length, 0)).toBeCloseTo(sheet.length, 2);
    }
    expect(heard.beats[1]).toMatchObject({ voice: "voice/tea-tells.wav", at: guess.beats[1]!.at });
    expect(heard.beats[1]!.length).toBeCloseTo(0.35 + 14 + 0.8);
    expect(heard.beats[0]).toEqual(guess.beats[0]);
  });

  it("gives a walk the time it takes", () => {
    const film = talk();
    film.beats[0] = { ...film.beats[0]!, says: undefined, walk: [1350, 0, 0], rest: 0 };
    expect(cutSheet(film).beats[0]!.length).toBeCloseTo(10);
  });

  it("does not emit a rounded zero walk or an invisible cut for a short first walk", () => {
    const film = talk({ beats: [{ id: "step", who: "marta", walk: [0.01, 0, 0], feeling: "calm", meaning: "She stirs.", tension: 0, rest: 0 }] });
    const sheet = cutSheet(planned(film));
    expect(sheet.beats[0]?.walk).toBeUndefined();
    expect(sheet.shots.every((shot) => shot.length > 0)).toBe(true);
  });

  it("keeps long reasons within the contract when cutting closer", () => {
    const film = talk({ genres: { action: 1 } });
    film.beats = [{ ...film.beats[0]!, rest: 5 }, { ...film.beats[0]!, id: "again", meaning: "a".repeat(400), to: undefined }];
    expect(() => FilmRecipeSchema.parse(planned(film))).not.toThrow();
  });

  it("names what an editor would send back", () => {
    const film = planned(talk());
    const first = film.shots.find((s) => s.of === "marta")!;
    const twice = { ...film, shots: [first, { ...first, id: "again", after: (first.after ?? 0) + 3 }] };
    expect(filmProblems(twice, cutSheet(twice)).map((p) => p.shot)).toContain("again");
  });

  it("knows only who is in the scene", () => {
    expect(() => talk({ people: [{ who: "marta", at: [0, 0, 0], turn: 0 }] })).toThrow("not in this scene");
  });
});
