import { describe, expect, it } from "vitest";
import { dressPeople, type Wardrobe } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";

const wardrobe = playBook("people") as Wardrobe;
const outfits = [
  { id: "waiter", look: "white shirt, black trousers", colour: "#f4f4f2" },
  { id: "engineer", look: "blue overalls", colour: "#35506e" },
  { id: "guest", look: "resort wear", colour: "#e6d9c6" },
];
const who = (id: string, outfit: string, look = "", free = false) => ({ id, outfit, look, free });
const slot = (dress: ReturnType<typeof dressPeople>[string], name: string) => dress.pieces.find((p) => p.slot === name)!;

describe("who wears what", () => {
  it("dresses those who work in an outfit alike, in the colours that its words say", () => {
    const { a, b, c } = dressPeople([who("a", "waiter", "man"), who("b", "waiter", "man"), who("c", "engineer", "man")], outfits, wardrobe) as Record<"a" | "b" | "c", ReturnType<typeof dressPeople>[string]>;
    for (const part of ["Top Garment", "Bottom Garment", "Shoes"]) expect(slot(a, part)).toEqual(slot(b, part));
    expect(slot(a, "Top Garment").dyes!.PrimaryColor).toBe("#eeece6");
    expect(slot(a, "Bottom Garment").dyes!.PrimaryColor).toBe("#17181b");
    expect(slot(c, "Bottom Garment").dyes).toEqual(slot(c, "Top Garment").dyes);
    expect(slot(a, "Head").item).not.toBe(slot(b, "Head").item);
  });

  it("listens to what somebody looks like", () => {
    const { a, b, c } = dressPeople([who("a", "guest", "woman, tall, African", true), who("b", "waiter", "man, 60, Japanese, heavy, grey hair"), who("c", "guest", "man, bald", true)], outfits, wardrobe) as Record<"a" | "b" | "c", ReturnType<typeof dressPeople>[string]>;
    expect(slot(a, "Head").item).toMatch(/^TallFemale/);
    expect(slot(b, "Head").item).toBe("HeavysetMale_Head01");
    expect(slot(b, "Hair").numbers!.Whiteness).toBeGreaterThan(0.5);
    expect(slot(c, "Hair")).toBeUndefined();
  });

  it("tells a long face from long hair", () => {
    const { a, b, c } = dressPeople([who("a", "guest", "Male, 44, long flat face, shaved head"), who("b", "guest", "Male, long jaw, blond crew cut"), who("c", "guest", "Female, sharp face, blonde plait")], outfits, wardrobe) as Record<"a" | "b" | "c", ReturnType<typeof dressPeople>[string]>;
    expect(slot(a, "Hair")).toBeUndefined();
    expect(slot(b, "Hair").item).toMatch(/Buzz/);
    expect(slot(b, "Hair").numbers!.Melanin).toBeLessThan(0.4);
    expect(slot(c, "Hair").item).toMatch(/Updo/);
  });

  it("makes a crowd of different people, and the same one again", () => {
    const many = Array.from({ length: 24 }, (_, i) => who(`guest-${i}`, "guest", "", true));
    const crowd = dressPeople(many, outfits, wardrobe);
    expect(dressPeople(many, outfits, wardrobe)).toEqual(crowd);
    expect(new Set(Object.values(crowd).map((d) => JSON.stringify(d.pieces))).size).toBe(24);
    expect(new Set(Object.values(crowd).map((d) => slot(d, "Head").item)).size).toBeGreaterThanOrEqual(14);
  });

  it("keeps one face in every outfit", () => {
    const hero = outfits.map((o) => ({ ...who(`hero ${o.id}`, o.id, "man, European, tall"), face: "hero" }));
    const looks = Object.values(dressPeople(hero, outfits, wardrobe)).map((d) => [slot(d, "Head"), slot(d, "Hair")]);
    expect(looks[1]).toEqual(looks[0]);
    expect(looks[2]).toEqual(looks[0]);
  });

  it("chooses clothes and bone gear by trade for both the cast and the hero", () => {
    const trades = [
      { id: "kitchen-uniform", name: "Head Chef", look: "whites", colour: "#eeece6" },
      { id: "plant-technician", name: "Plant Technician", look: "blue overalls", colour: "#35506e" },
      { id: "wellness", name: "Massage Therapist", look: "white tunic", colour: "#eeece6" },
      { id: "visitor", name: "Hotel Guest", look: "linen shirt", colour: "#c2b08f" },
    ];
    const people = trades.flatMap(({ id }) => [who(id, id, "woman", id === "visitor"), who(`hero ${id}`, id, "man")]);
    const dressed = dressPeople(people, trades, wardrobe);
    const shapes = trades.map(({ id }) => {
      const parts = ["Top Garment", "Bottom Garment", "Shoes"];
      expect(parts.map((part) => slot(dressed[id]!, part).item)).toEqual(parts.map((part) => slot(dressed[`hero ${id}`]!, part).item));
      expect(dressed[id]!.worn).toEqual(dressed[`hero ${id}`]!.worn);
      return parts.map((part) => slot(dressed[id]!, part).item);
    });
    expect(shapes).toEqual([
      ["OA_TshirtTkPushCufSlv", "OA_Jeans_slm", "OA_CasualSneakers"],
      ["OA_TshirtLngSlv", "OA_Cargopants", "OA_Boots"],
      ["OA_Sweater", "OA_Jeans_slm", "OA_Loafers"],
      ["OA_TshirtTkPushCufSlv", "OA_Shorts", "OA_Loafers"],
    ]);
    expect(dressed["kitchen-uniform"]!.worn?.some((p) => p.bone === "head" && p.shadow)).toBe(true);
    expect(dressed["plant-technician"]!.worn?.some((p) => p.bone === "pelvis" && p.shadow)).toBe(true);
    expect(dressed.wellness!.worn?.every((p) => p.bone === "spine_04")).toBe(true);
    expect(dressed.visitor!.worn).toBeUndefined();
    const mannequins = dressPeople(people, trades, wardrobe, false);
    expect(mannequins["hero kitchen-uniform"]).toMatchObject({ pieces: [], worn: dressed["kitchen-uniform"]!.worn });
  });
});
