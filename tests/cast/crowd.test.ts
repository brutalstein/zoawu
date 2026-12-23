import { expect, it } from "vitest";
import { CastRecipeSchema, type CrowdInput, type Garment } from "@zoawu/contracts";
import { generateCrowd } from "@zoawu/core";

const piece = (slot: NonNullable<Garment["slot"]>, n: number): Garment => ({
  item: `/Game/Clothes/${slot}${n}`, name: "Piece", slot,
  knobs: { Cloth: [0.1, 0.2, 0.3, 0.8], Roughness: 0.5 },
});
const wardrobe = [
  piece("upper", 1), piece("upper", 2), piece("legs", 1), piece("legs", 2), piece("feet", 1), piece("feet", 2),
];
const base = (height: number) => CastRecipeSchema.parse({
  name: "Base", body: { height }, skin: { skin: { u: 0.5 } }, face: { mix: { Preset: 1 } },
  rig: { type: "JOINTS_AND_BLEND_SHAPES" }, textures: { size: "RES2K" }, looks: {}, shots: [],
});
const plan: CrowdInput = {
  bases: [{ recipe: base(170) }, { recipe: base(181) }], wardrobe,
  hair: ["WI_Hair_S_Crop", "WI_Hair_M_Curls", "WI_Hair_S_Bob"], profile: {}, seed: 42, count: 20,
};

it("is seeded and separates neighbouring looks without remaking the base", () => {
  const first = generateCrowd(plan);
  expect(first).toEqual(generateCrowd(plan));
  expect(first).not.toEqual(generateCrowd({ ...plan, seed: 43 }));
  expect(first.problem).toBeNull();
  expect(first.distinct).toBe(plan.count);
  for (const [{ recipe, base }, next] of first.people.map((p, i) => [p, first.people[i + 1]] as const)) {
    const source = plan.bases[base]!.recipe;
    expect(CastRecipeSchema.parse(recipe).body).toEqual(source.body);
    expect([recipe.face, recipe.skin, recipe.rig, recipe.textures]).toEqual([source.face, source.skin, source.rig, source.textures]);
    expect(recipe.clothes?.map((p) => wardrobe.find((g) => g.item === p.item)?.slot)).toEqual(["upper", "legs", "feet"]);
    if (!next) continue;
    const a = recipe.clothes!.map((p) => p.item);
    const b = next.recipe.clothes!.map((p) => p.item);
    expect(Number(base !== next.base) + Number(recipe.wear?.Hair?.item !== next.recipe.wear?.Hair?.item) +
      a.filter((item, i) => item !== b[i]).length).toBeGreaterThanOrEqual(2);
  }
});

it("reports missing coverage and never guesses from a legacy piece's name", () => {
  const upper = piece("upper", 1);
  const unknown = { ...piece("outfit", 1), name: "Full outfit", slot: undefined };
  expect(generateCrowd({ ...plan, wardrobe: [] })).toEqual({
    problem: { missing: ["upper", "legs", "feet"], untagged: 0 }, people: [], distinct: 0,
  });
  expect(generateCrowd({ ...plan, wardrobe: [upper, unknown] }).problem).toEqual({ missing: ["legs", "feet"], untagged: 1 });
  const one = generateCrowd({ ...plan, wardrobe: [piece("outfit", 1), upper, unknown], count: 1 });
  expect(one.people).toHaveLength(1);
  expect(one.people[0]?.recipe.clothes?.map((p) => p.item)).toEqual(["/Game/Clothes/outfit1"]);
});

it("uses available age shares, clothing fit and palette", () => {
  const right = { ...piece("outfit", 1), warmth: 1, formality: 1 };
  const wrong = { ...piece("outfit", 2), warmth: 0, formality: 0 };
  const result = generateCrowd({
    ...plan, bases: [{ recipe: base(170), age: "young-adult" }, { recipe: base(181), age: "older-adult" }],
    wardrobe: [right, wrong], count: 12,
    profile: { warmth: 1, formality: 1, palette: ["#ff0000"], ages: { "young-adult": 0.25, "older-adult": 0.75 } },
  });
  expect(result.people.filter((p) => p.base === 0)).toHaveLength(3);
  for (const { recipe } of result.people) {
    expect(recipe.clothes).toHaveLength(1);
    const [worn] = recipe.clothes!;
    expect(worn?.item).toBe(right.item);
    expect(worn?.set).toEqual({ Cloth: [expect.any(Number), expect.any(Number), expect.any(Number), 0.8] });
    const [r, g, b] = worn?.set?.Cloth as number[];
    expect(r).toBeGreaterThan(g!);
    expect(g).toBe(b);
    expect(r! - g!).toBeLessThan(0.35);
  }
});

it("makes 200 people from one base and a small wardrobe", () => {
  const { people, problem, distinct } = generateCrowd({
    ...plan, bases: [plan.bases[0]!], count: 200, wardrobe: [piece("outfit", 1)],
  });
  expect(problem).toBeNull();
  expect(people).toHaveLength(200);
  expect(distinct).toBeGreaterThan(100);
  expect(people.every(({ base, recipe }) => base === 0 && recipe.clothes?.length === 1)).toBe(true);
  expect(new Set(people.map(({ recipe }) => recipe.name)).size).toBe(200);
}, 2000);
