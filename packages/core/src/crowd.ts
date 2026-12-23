import { CrowdInputSchema, type CastPiece, type CastRecipe, type CrowdInput, type Garment } from "@zoawu/contracts";

const PARTS = ["upper", "legs", "feet"] as const;
const PALETTE = ["#60594c", "#4d6661", "#646f7b", "#73545b", "#72734f"];
const HAIR = [
  [0.25, 0.22, 0], [0.39, 0.43, 0], [0.56, 0.24, 0], [0.72, 0.36, 0],
  [0.92, 0.18, 0], [0.68, 0.22, 0.18], [0.68, 0.22, 0.45], [0.68, 0.22, 0.75],
] as const;

function fit(garment: Garment, profile: CrowdInput["profile"]): number {
  return (["warmth", "formality"] as const).reduce((cost, key) => {
    const want = profile[key];
    const have = garment[key];
    return cost + (want === undefined ? 0 : have === undefined ? 0.4 : Math.abs(want - have));
  }, 0);
}

function dye({ item, from, knobs }: Garment, accent: number[], shade: number): CastPiece {
  const set: NonNullable<CastPiece["set"]> = {};
  const grey = accent.reduce((sum, n) => sum + n, 0) / 3;
  const cloth = accent.map((n) => {
    const srgb = Math.min(0.78, Math.max(0.12, 0.7 * grey + 0.3 * n + shade));
    return Math.round(((srgb + 0.055) / 1.055) ** 2.4 * 1000) / 1000;
  });
  for (const [key, value] of Object.entries(knobs ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || !Array.isArray(value) || value.length !== 4 ||
        !value.every((n) => typeof n === "number" && n >= 0 && n <= 1)) continue;
    set[key] = [...cloth, value[3]];
  }
  return { item, ...(from && { from }), ...(Object.keys(set).length && { set }) };
}

/** Coverage comes from the wardrobe, even when the same clothes were on a base. */
export function generateCrowd(input: CrowdInput) {
  const { bases, count, profile, hair, seed, wardrobe } = CrowdInputSchema.parse(input);
  const pieces = [...new Map(wardrobe.filter((g) => g.slot).map((g) => [g.item, g])).values()];
  const groups = ["outfit", ...PARTS].map((slot) => {
    const ranked = pieces.filter((g) => g.slot === slot).map((garment) => ({ garment, cost: fit(garment, profile) }));
    const best = ranked.reduce((min, { cost }) => Math.min(min, cost), Infinity);
    return { best, choices: ranked.filter(({ cost }) => cost <= best + 0.25).map(({ garment }) => garment) };
  });
  const missing = PARTS.filter((_, i) => !groups[i + 1]!.choices.length);
  const ways = [[0], [1, 2, 3]].map((slots) => ({
    slots, cost: slots.reduce((sum, slot) => sum + groups[slot]!.best, 0) / slots.length,
  }));
  const nearest = Math.min(...ways.map(({ cost }) => cost));
  const patterns = ways.filter(({ cost }) => Number.isFinite(cost) && cost <= nearest + 0.25).map(({ slots }) => slots);
  if (!patterns.length) {
    return { problem: { missing, untagged: wardrobe.filter((g) => !g.slot).length }, people: [], distinct: 0 } as const;
  }

  let state = seed;
  const roll = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(roll() * items.length)]!;
  const shapes = new Map<string, number>();
  const indexed = bases.map(({ recipe, age }, index) => {
    const key = JSON.stringify([recipe.body, recipe.face, recipe.head, recipe.skin, recipe.eyes, recipe.makeup]);
    const shape = shapes.get(key) ?? shapes.size;
    shapes.set(key, shape);
    return { recipe, age, index, shape };
  });
  const ages = Object.entries(profile.ages ?? {}).flatMap(([age, weight]) => {
    const ofAge = indexed.filter((base) => base.age === age);
    return weight && ofAge.length ? [{ weight, bases: ofAge, credit: 0 }] : [];
  });
  const totalWeight = ages.reduce((sum, age) => sum + age.weight, 0);
  const palette = (profile.palette ?? PALETTE).map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  const recent: string[][] = [];
  const seen = new Set<string>();
  const people: Array<{ base: number; recipe: CastRecipe }> = [];
  for (let i = 0; i < count; i++) {
    for (const age of ages) age.credit += age.weight;
    const age = ages.reduce<(typeof ages)[number] | undefined>((best, group) => !best || group.credit > best.credit ? group : best, undefined);
    if (age) age.credit -= totalWeight;
    const pool = age?.bases ?? indexed;

    const look = () => {
      const base = pick(pool);
      const item = hair.length ? pick(hair) : base.recipe.wear?.Hair?.item;
      const tone = pick(HAIR);
      const accent = pick(palette);
      const shade = (Math.floor(roll() * 11) - 5) * 0.034;
      const slots = pick(patterns);
      const dressed = slots.map((slot) => ({
        slot, piece: dye(pick(groups[slot]!.choices), accent, shade + (slot === 2 ? -0.07 : slot === 3 ? -0.13 : 0)),
      }));
      const marks = [String(base.shape), item ?? "", item ? tone.join() : ""];
      for (let slot = 0; slot < groups.length; slot++) {
        const piece = dressed.find((p) => p.slot === slot)?.piece;
        marks.push(piece?.item ?? "", JSON.stringify(piece?.set ?? {}));
      }
      const key = JSON.stringify(marks);
      const least = recent.length ? Math.min(...recent.map((other) =>
        marks.reduce((sum, mark, j) => sum + (mark === other[j] ? 0 : j === 0 ? 2 : 1), 0))) : 0;
      return { base, item, tone, clothes: dressed.map(({ piece }) => piece), marks, key, score: 2 * least + Number(!seen.has(key)) };
    };
    // shortcut: a bounded sample keeps 200 looks cheap, expand it if a larger catalog needs finer separation.
    let best = look();
    for (let choice = 1; choice < 24; choice++) {
      const other = look();
      if (other.score > best.score) best = other;
    }
    recent.push(best.marks);
    if (recent.length > 3) recent.shift();
    seen.add(best.key);
    const { body, face, head, skin, eyes, makeup, wear: worn, rig, textures, eyes_at, looks } = best.base.recipe;
    const { Outfits: _outfits, SkeletalMesh: _mesh, ...wear } = worn ?? {};
    const [Melanin, Redness, Whiteness] = best.tone;
    if (best.item) {
      const set = wear.Hair?.item === best.item ? wear.Hair.set : undefined;
      wear.Hair = { item: best.item, set: { ...set, Melanin, Redness, Whiteness } };
    }
    const recipe = {
      name: `Crowd_${i + 1}`, body, face, head, skin, eyes, makeup, wear, rig, textures, eyes_at,
      clothes: best.clothes, looks: { studio: looks.studio ?? Object.values(looks)[0] ?? [] }, shots: [],
    };
    people.push({ base: best.base.index, recipe: structuredClone(recipe) });
  }
  return { people, distinct: seen.size, problem: null };
}
