import { describe, expect, it } from "vitest";
import { CastRecipeSchema } from "@zoawu/contracts";
import { personOf, seen, type Garment } from "@zoawu/local-daemon";

const JEANS: Garment = { item: "/Game/Fab/Jeans", name: "Jeans", from: "07dc895c-0000-4000-8000-000000000000", knobs: { Cloth: [0.05, 0.08, 0.2, 1], Rough: 0.6 } };
const BOOTS: Garment = { item: "/Game/Fab/Boots", name: "Boots", from: "c6596c37-0000-4000-8000-000000000000", knobs: null };
const WARDROBE = [JEANS, BOOTS];
const bare = CastRecipeSchema.parse({ name: "Ada", looks: {}, shots: [] });
const answer = (recipe = bare) => ({ ...seen(recipe, WARDROBE), say: "Done." });

describe("clothes chosen by whoever draws somebody", () => {
  it("puts on what is here, dyes it, and says what is not here", () => {
    const { recipe, unknown } = personOf(
      bare,
      {
        ...answer(),
        clothes: [
          { piece: "Jeans", colours: [{ of: "Cloth", hex: "#ffffff" }, { of: "Rough", hex: "#ffffff" }, { of: "Lining", hex: "#ffffff" }] },
          { piece: "Jeans", colours: [] },
          { piece: "Crown", colours: [] },
          { piece: "Boots", colours: [] },
        ],
      },
      WARDROBE,
    );
    expect(unknown).toEqual(["Crown"]);
    expect(recipe.clothes).toEqual([
      { item: JEANS.item, from: JEANS.from, set: { Cloth: [1, 1, 1, 1] } },
      { item: BOOTS.item, from: BOOTS.from, set: {} },
    ]);
  });

  it("leaves clothes alone that the answer does not change", () => {
    const worn = CastRecipeSchema.parse({ ...bare, clothes: [{ item: JEANS.item, set: { Cloth: [0.123, 0.2, 0.3, 1], Rough: 0.9 } }] });
    expect(personOf(worn, answer(worn), WARDROBE).recipe.clothes).toEqual(worn.clothes);
    const shod = answer(worn);
    shod.clothes.push({ piece: "Boots", colours: [] });
    expect(personOf(worn, shod, WARDROBE).recipe.clothes?.[0]?.set).toEqual({ Cloth: [0.123, 0.2, 0.3, 1], Rough: 0.9 });
  });

  it("reports a dye that cannot be applied, and keeps only one copy of the garment", () => {
    const result = personOf(bare, { ...answer(), clothes: [
      { piece: "Boots", colours: [{ of: "Leather", hex: "#ffffff" }] },
      { piece: BOOTS.item, colours: [] },
    ] }, WARDROBE);
    expect(result.say).toContain("Leather");
    expect(result.say).toContain("Boots");
    expect(result.recipe.clothes).toHaveLength(1);
  });
});
