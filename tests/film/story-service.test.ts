import { describe, expect, it } from "vitest";
import { asFar, Easel } from "@zoawu/local-daemon";
import { join } from "../../apps/studio-ui/src/shared/useRecipe.js";

const soon = () => new Promise<void>((done) => setImmediate(done));

describe("an answer that is still being written", () => {
  it("is read up to its last whole value", () => {
    expect(asFar('{"say":"a, b","pieces":[{"id":"wall"},{"id":"la')).toEqual({ say: "a, b", pieces: [{ id: "wall" }] });
    expect(asFar('{"say":"it \\"is, {')).toBeUndefined();
    expect(asFar('{"a":[1,2]}')).toEqual({ a: [1, 2] });
  });
});

describe("what is drawn from words", () => {
  it("goes two at a time, and says what came of it", async () => {
    const easel = new Easel();
    const ends: Array<() => void> = [];
    const work = () => new Promise<string>((done) => ends.push(() => done("done")));
    for (const key of ["a", "b", "c"]) easel.begin(key, "claude", work, 90);
    expect(easel.of("b")).toMatchObject({ by: "claude", waits: false, usual: 90 });
    expect(easel.of("c")).toMatchObject({ waits: true });
    ends[0]!();
    await soon();
    expect(easel.of("a")).toMatchObject({ said: "done" });
    expect(easel.works("a")).toBe(false);
    expect(easel.of("c")).toMatchObject({ waits: false });
  });

  it("says what went wrong without the folders of this computer", async () => {
    const easel = new Easel();
    easel.begin("a", "claude", () => Promise.reject(new Error("Cannot read C:/Users/somebody/game/story.json")));
    await soon();
    expect(easel.of("a")?.problem).toBe("Cannot read story.json");
  });

  it("stops when nobody wants it any more, also before its turn", async () => {
    const easel = new Easel();
    let stopped = false;
    const begun: string[] = [];
    const until = (key: string) => (signal: AbortSignal) => {
      begun.push(key);
      return new Promise<void>((_, fail) => signal.addEventListener("abort", () => ((stopped = true), fail(new Error("stopped")))));
    };
    for (const key of ["a", "b", "c", "d"]) easel.begin(key, "claude", until(key));
    easel.drop("c");
    easel.drop("a");
    await soon();
    expect(stopped).toBe(true);
    expect(easel.of("a")).toBeNull();
    expect(begun).toEqual(["a", "b", "d"]);
  });

  it("stops everything when the service closes, also what waits", async () => {
    const easel = new Easel();
    const begun: string[] = [];
    let stopped = 0;
    for (const key of ["a", "b", "c"]) easel.begin(key, "claude", (signal) => (begun.push(key), new Promise<void>((_, fail) => signal.addEventListener("abort", () => (stopped++, fail(new Error("stopped")))))));
    easel.close();
    await soon();
    expect([begun, stopped]).toEqual([["a", "b"], 2]);
  });

  it("tells why it did not come", async () => {
    const easel = new Easel();
    easel.begin("a", "claude", () => Promise.reject(new Error("no use left")));
    await soon();
    expect(easel.of("a")).toMatchObject({ problem: "no use left" });
  });
});

describe("two hands on one recipe", () => {
  const base = { name: "Alley", sky: { rain: 0, fog: 0.1 }, pieces: [{ id: "a", at: 1 }, { id: "b", at: 1 }] };
  it("keeps what both did", () => {
    const mine = { ...base, sky: { rain: 1, fog: 0.1 }, pieces: [{ id: "a", at: 5 }, { id: "mine", at: 0 }] };
    const theirs = { ...base, name: "Back alley", pieces: [{ id: "a", at: 1 }, { id: "b", at: 1 }, { id: "theirs", at: 0 }] };
    expect(join(base, mine, theirs)).toEqual({
      name: "Back alley",
      sky: { rain: 1, fog: 0.1 },
      pieces: [{ id: "a", at: 5 }, { id: "theirs", at: 0 }, { id: "mine", at: 0 }],
    });
  });
  it("lets mine stand where both changed the same", () => {
    expect(join({ at: 1 }, { at: 2 }, { at: 3 })).toEqual({ at: 2 });
  });
});
