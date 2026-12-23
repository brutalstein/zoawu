import { readFileSync } from "node:fs";
import path from "node:path";
import { CastRecipeSchema, type CastRecipe, type Project } from "@zoawu/contracts";
import { z } from "zod";
import type { LocalRuntimeServices } from "./executor.js";
import { askJson, type MindChoice } from "./minds.js";
import { WORKERS } from "./room.js";

const SLOTS = ["Hair", "Eyebrows", "Beard", "Mustache"] as const;
type Slot = (typeof SLOTS)[number];
interface Face {
  name: string;
  about: string;
  skin: Record<string, number>;
  body: Record<string, number>;
}
/** What the engine brings along, and what it looks like. */
const shelf = JSON.parse(readFileSync(path.join(WORKERS, "unreal", "shelf.json"), "utf8")) as { faces: Face[] } & Record<Slot, string[]>;
const faceOf = (name: string) => shelf.faces.find((f) => f.name === name);

/** A piece of clothing that lies on this computer. `knobs`: the colours it came with, as far as somebody has worn it already. */
export interface Garment {
  item: string;
  name: string;
  from?: string;
  knobs?: Record<string, unknown> | null;
}

const HairSchema = z.object({
  cut: z.string().describe("name from the list, or none"),
  dark: z.number().describe("0 white blond, 0.3 blond, 0.6 brown, 0.95 black"),
  red: z.number().describe("0 to 1"),
  grey: z.number().describe("0 to 1, how many hairs are grey"),
});
/** Flat, and every field always there: the strictest of the minds takes no other shape. */
const AnswerSchema = z.object({
  say: z.string().describe("one short sentence to the person, in their language: what is new"),
  faces: z.array(z.object({ name: z.string(), share: z.number() })).describe("one to three faces from the list that are mixed, shares adding up to 1"),
  skin: z.object({
    dark: z.number().describe("0.2 very fair, 0.4 tanned, 0.6 brown, 0.95 very dark"),
    rosy: z.number().describe("0 golden, 1 rosy"),
    like: z.string().describe("name of the face whose pores and wrinkles fit the age, or empty to keep them"),
    freckles: z.enum(["NONE", "TYPE1", "TYPE2", "TYPE3"]),
  }),
  hair: HairSchema,
  brows: HairSchema,
  beard: HairSchema,
  moustache: HairSchema,
  eyes: z.object({
    colour: z.number().describe("0 grey blue, 0.25 blue green, 0.45 green, 0.6 hazel, 0.8 brown, 1 grey brown"),
    light: z.number().describe("0 dark, 0.4 usual, 0.8 light"),
  }),
  body: z.object({
    height: z.number().describe("cm"),
    woman: z.number().describe("-1.4 a man, 0.6 a woman"),
    muscle: z.number().describe("-1.7 thin, 0 usual, 1.5 trained"),
    fat: z.number().describe("-1.4 lean, 0 usual, 1.7 heavy"),
  }),
  clothes: z
    .array(z.object({ piece: z.string(), colours: z.array(z.object({ of: z.string(), hex: z.string().describe("#rrggbb") })) }))
    .describe("what they have on, names from the list, the innermost first"),
});
type Answer = z.infer<typeof AnswerSchema>;
const FIELD: Record<Slot, "hair" | "brows" | "beard" | "moustache"> = { Hair: "hair", Eyebrows: "brows", Beard: "beard", Mustache: "moustache" };

const number = (value: unknown, plain: number) => (typeof value === "number" ? value : plain);
const at = (thing: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((t, k) => (t as Record<string, unknown> | undefined)?.[k], thing);

/** The engine counts light, a screen counts what eyes see. */
const lit = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const shown = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
const isColour = (value: unknown): value is number[] => Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === "number");
const hexOf = (colour: number[]) => `#${colour.slice(0, 3).map((c) => shown(c).toString(16).padStart(2, "0")).join("")}`;
const coloursOf = (knobs: object | null | undefined) => Object.entries(knobs ?? {}).flatMap(([of, value]) => (isColour(value) ? [{ of, hex: hexOf(value) }] : []));

/** A recipe in the words of the answer: what the mind sees, and what its answer is held against. */
export function seen(recipe: CastRecipe, wardrobe: readonly Garment[] = []): Omit<Answer, "say"> {
  const mix = Object.entries(recipe.face?.mix ?? {});
  const total = mix.reduce((sum, [, share]) => sum + share, 0) || 1;
  const like = faceOf(mix[0]?.[0] ?? "");
  const hair = (slot: Slot) => {
    const worn = recipe.wear?.[slot];
    const set = worn?.set ?? recipe.wear?.Hair?.set;
    return { cut: worn ? worn.item.replace(`WI_${slot}_`, "") : "none", dark: number(set?.Melanin, 0.5), red: number(set?.Redness, 0.3), grey: number(set?.Whiteness, 0) };
  };
  const body = (key: string, plain: number) => number(at(recipe.body, key), number(like?.body[key], plain));
  return {
    faces: mix.map(([name, share]) => ({ name, share: Math.round((share / total) * 100) / 100 })),
    skin: {
      dark: number(at(recipe.skin, "skin", "u"), 0.4),
      rosy: number(at(recipe.skin, "skin", "v"), 0.4),
      like: "",
      freckles: (at(recipe.skin, "freckles", "mask") as "NONE" | undefined) ?? "NONE",
    },
    hair: hair("Hair"),
    brows: hair("Eyebrows"),
    beard: hair("Beard"),
    moustache: hair("Mustache"),
    eyes: { colour: number(at(recipe.eyes, "both", "iris", "primary_color_u"), 0.6), light: number(at(recipe.eyes, "both", "iris", "primary_color_v"), 0.4) },
    body: { height: body("height", 175), woman: body("masculine/feminine", 0), muscle: body("muscularity", 0), fat: body("fat", 0) },
    clothes: (recipe.clothes ?? []).map(({ item, set }) => {
      const piece = wardrobe.find((g) => g.item === item);
      return { piece: piece?.name ?? item, colours: coloursOf({ ...piece?.knobs, ...set }) };
    }),
  };
}

/** Somebody from words, or a change of somebody. */
export async function drawPerson(
  services: LocalRuntimeServices,
  mind: MindChoice,
  input: { project: Project; person: () => CastRecipe; wardrobe: readonly Garment[]; ask: string; brief?: string | undefined; signal?: AbortSignal | undefined },
): Promise<{ say: string; recipe: CastRecipe; unknown: string[] }> {
  const answer = await askJson(services, mind, {
    signal: input.signal,
    project: input.project,
    schema: AnswerSchema,
    prompt: `You are the character artist of a game whose people are compared with the best of the industry. You make a MetaHuman by mixing faces, and by skin, hair, eyes and build. A face that is remembered has a character of its own: mix two or three faces that share what is asked for, one of them leading, not the prettiest. Age, sex and origin of the faces, the skin and the build have to fit together.

The faces, each with the person it belongs to, their skin (dark, rosy) and body (height, woman, muscle, fat):
${shelf.faces.map((f) => `${f.name}: ${f.about}; skin ${f.skin.u}, ${f.skin.v}; body ${Object.values(f.body).join(", ")}`).join("\n")}

Cuts. S, M and L are how long it is.
hair: ${shelf.Hair.join(" ")}
brows: ${shelf.Eyebrows.join(" ")}
beard: ${shelf.Beard.join(" ")}
moustache: ${shelf.Mustache.join(" ")}
Women have none for beard and moustache. Brows are never none, and as dark as the hair or a little darker.

Clothes that are here, each with its colours:
${input.wardrobe.map((g) => `${g.name}: ${coloursOf(g.knobs).map((c) => `${c.of} ${c.hex}`).join(", ") || "its colours are not known yet"}`).join("\n") || "none"}
Everybody is dressed, whatever is asked for: something for the upper body, the legs and the feet, or an outfit that is all of it, never two things for the same place. Choose what comes nearest to who they are, their work, the time and the weather, and dye it: cloth that is worn has muted colours, and the pieces belong together. When nothing here is right for them, take the nearest and say in say what is missing.
If the requested dye needs a colour knob that is not listed, say which piece could not be dyed.

The game: ${input.brief ?? input.project.name}

The person now:
${JSON.stringify(seen(input.person(), input.wardrobe))}

What is wanted: ${input.ask}

Repeat every value as it is that this does not touch. Voice and scars are made elsewhere: when they are asked for, say so in say.`,
  });
  input.signal?.throwIfAborted();
  return personOf(input.person(), answer, input.wardrobe);
}

export function personOf(recipe: CastRecipe, answer: Answer, wardrobe: readonly Garment[] = []) {
  const unknown: string[] = [];
  const dyes = new Set<string>();
  const now = seen(recipe, wardrobe);
  const differs = (key: keyof typeof now) => JSON.stringify(answer[key]) !== JSON.stringify(now[key]);
  const share = (n: number) => Math.min(1, Math.max(0, n));
  const next = structuredClone(recipe);

  const faces = answer.faces.filter(({ name, share }) => share > 0 && (faceOf(name) || void unknown.push(name)));
  if (differs("faces") && faces.length > 0) next.face = { ...next.face, mix: Object.fromEntries(faces.map((f) => [f.name, share(f.share)])) };
  if (differs("skin")) {
    const { dark, rosy, freckles } = answer.skin;
    const like = faceOf(answer.skin.like)?.skin;
    next.skin = { ...next.skin, skin: { ...(at(next.skin, "skin") as object), ...like, u: share(dark), v: share(rosy) } };
    if (freckles !== now.skin.freckles) next.skin.freckles = { ...(at(next.skin, "freckles") as object), mask: freckles };
  }
  for (const slot of SLOTS) {
    const key = FIELD[slot];
    if (!differs(key)) continue;
    const { cut, dark, red, grey } = answer[key];
    const { [slot]: old, ...rest } = next.wear ?? {};
    if (/^none$/i.test(cut) || cut === "") next.wear = rest;
    else if (!shelf[slot].includes(cut)) unknown.push(cut);
    else next.wear = { ...rest, [slot]: { ...old, item: `WI_${slot}_${cut}`, set: { ...old?.set, Melanin: share(dark), Redness: share(red), Whiteness: share(grey) } } };
  }
  if (differs("eyes")) {
    const iris = { ...(at(next.eyes, "both", "iris") as object), primary_color_u: share(answer.eyes.colour), primary_color_v: share(answer.eyes.light) };
    next.eyes = { ...next.eyes, both: { ...(at(next.eyes, "both") as object), iris } } as NonNullable<CastRecipe["eyes"]>;
  }
  if (differs("body")) {
    const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
    const { height, woman, muscle, fat } = answer.body;
    next.body = { ...next.body, height: within(height, 135, 220), "masculine/feminine": within(woman, -2, 2), muscularity: within(muscle, -2.3, 2.3), fat: within(fat, -2.7, 2.7) };
  }
  if (differs("clothes")) {
    const before = next.clothes ?? [];
    const worn = new Set<string>();
    next.clothes = answer.clothes.flatMap(({ piece, colours }) => {
      const garment = wardrobe.find((g) => g.name === piece || g.item === piece);
      const item = garment?.item ?? piece;
      const old = before.find((p) => p.item === item);
      if (!garment && !old) unknown.push(piece);
      if ((!garment && !old) || worn.has(item)) return [];
      worn.add(item);
      const known = { ...garment?.knobs, ...old?.set };
      const dyed = colours.flatMap(({ of, hex }) => {
        const from = known[of];
        const rgb = /^#([0-9a-f]{6})$/i.exec(hex)?.[1];
        if (!isColour(from) || !rgb) {
          dyes.add(`${of} on ${garment?.name ?? piece}`);
          return [];
        }
        if (hexOf(from) === hex.toLowerCase()) return [];
        return [[of, [0, 2, 4].map((n) => lit(parseInt(rgb.slice(n, n + 2), 16) / 255)).concat(from[3]!)] as const];
      });
      return [{ ...old, item, ...(garment?.from && { from: garment.from }), set: { ...old?.set, ...Object.fromEntries(dyed) } }];
    }) as NonNullable<CastRecipe["clothes"]>;
  }
  const say = dyes.size ? `${answer.say} Could not apply these colours: ${[...dyes].join(", ")}.` : answer.say;
  return { say, recipe: CastRecipeSchema.parse(next), unknown };
}
