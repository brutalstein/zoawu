import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CastRecipeSchema, CastViewSchema } from "@zoawu/contracts";
import * as cast from "../../apps/studio-ui/src/shared/eyeline";

const recipe = CastRecipeSchema.parse(JSON.parse(readFileSync("samples/cast-unreal/cast/agent.json", "utf8")));
const picture: cast.Picture = {
  file: "view-1.png",
  quality: "fine",
  spots: [[0.5, 0.5, 80], [0.505, 0.5, 97], [0.7, 0.4, 82], null],
  right: [1, 0, 0],
  up: [0, 0, 1],
  width_cm: 30,
  view: { look: "side", distance: 80, size: [1000, 1200] },
};

describe("the cast panel", () => {
  it("keeps the person the same size in the picture when the lens or the stage changes", () => {
    const eyeline = cast.firstEyeline(recipe);
    const seen = (lens: number, size: [number, number]) => {
      const view = CastViewSchema.parse(cast.viewOf(recipe, { ...eyeline, lens }, size));
      return ((view.distance * 36) / lens) * (size[1] / size[0]);
    };
    for (const [lens, size] of [[35, [800, 1000]], [85, [1600, 900]], [200, [800, 800]]] as const) {
      expect(seen(lens, [...size])).toBeCloseTo(eyeline.tall, 0);
    }
    const shot = recipe.shots[0]!;
    expect(cast.viewOf(recipe, cast.eyelineOf(shot), shot.size).distance).toBeCloseTo(shot.distance, 0);
  });

  it("finds the spot under the pointer and never one behind the head", () => {
    expect(cast.spotAt(picture, 0.504, 0.5)).toBe(0);
    expect(cast.spotAt(picture, 0.7, 0.41)).toBe(2);
    expect(cast.spotAt(picture, 0.1, 0.1)).toBeNull();
  });

  it("turns a pull in the picture into centimetres, on both halves of the face when asked", () => {
    expect(cast.pull(picture, 0.1, 0)).toEqual([3, -0, 0].map((n) => expect.closeTo(n, 5)));
    expect(cast.pull(picture, 0, -0.1)[2]).toBeCloseTo(3.6);
    const landmarks: cast.Vector[] = [[3, 10, 160], [-3.1, 10, 160], [0, 11, 158]];
    const both = cast.sculptBoth([], landmarks, 0, { by: [0.2, 0, 0.1] }, true);
    expect(both.map((t) => [t.at, t.move])).toEqual([[0, [0.2, 0, 0.1]], [1, [-0.2, 0, 0.1]]]);
    const again = cast.sculptBoth(both, landmarks, 0, { by: [0.2, 0, 0] }, false);
    expect(again.map((t) => t.move)).toEqual([[0.4, 0, 0.1], [-0.2, 0, 0.1]]);
    expect(cast.sculptBoth([], landmarks, 2, { by: [0, 1, 0] }, true)).toHaveLength(1);
    expect(cast.touch([], 0, { by: [99, 0, 0] })[0]!.move[0]).toBe(4);
  });

  it("knows which skin a spot lies on", () => {
    const at = (x: number, z: number) => cast.regionOf([x, 10, 160 + z], [0, 10, 160]);
    expect([at(0, -3.6), at(-3.1, -0.5), at(5.4, -7), at(0.1, -6.8), at(0, -10.7), at(9.3, -1.8), at(-4.7, 4.4), at(0, 10.4)]).toEqual([
      "nose", "under_eye", "cheeks", "lips", "chin", "ears", "forehead", "scalp",
    ]);
  });

  it("hangs a lamp by its direction and changes nothing else", () => {
    const lamp = recipe.looks.night![0]!;
    const moved = cast.placeLamp(lamp, { around: 90 });
    expect(cast.lampOf(moved)).toMatchObject({ around: 90, height: 95 });
    expect(cast.lampOf(moved).away).toBeCloseTo(cast.lampOf(lamp).away, 0);
    expect(moved.set).toEqual(lamp.set);
  });

  it("puts a value deep into a recipe and leaves the shown one alone", () => {
    const next = cast.put(recipe, ["skin", "freckles", "density"], 0.4);
    expect(cast.pick(next, ["skin", "freckles", "density"])).toBe(0.4);
    expect(cast.pick(recipe, ["skin", "freckles", "density"])).toBeUndefined();
    expect(CastRecipeSchema.safeParse(next).success).toBe(true);
  });

  it("brings a background back from black, and keeps its colour on the way", () => {
    expect(cast.lighter([0.2, 0.4, 0.1, 1], 0.5)).toEqual([0.125, 0.25, 0.0625, 1]);
    expect(cast.lighter(cast.lighter([0.2, 0.4, 0.1], 0), 0.5)).toEqual([0.25, 0.25, 0.25]);
  });

  it("takes any name that somebody types", () => {
    expect(cast.idOf(" Market Day! ")).toBe("market-day");
    expect(cast.idOf("a very long name for a crowd of people", 27)).toBe("a-very-long-name-for-a-crow");
    expect(cast.idOf("!?")).toBe("");
  });

  it("names things so that they can be read, and never twice", () => {
    expect(cast.itemName("WI_Hair_S_SideSweptFringe")).toBe("Side swept fringe");
    expect(cast.freeName(["line-01", "line-02"], "line")).toBe("line-03");
  });
});
