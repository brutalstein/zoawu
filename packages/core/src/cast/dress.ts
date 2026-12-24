import { chance } from "../world/site/goods.js";

interface Part { item: string; about: string; sex?: "woman" | "man" }
/** The parts of a MetaHuman collection, described in words so that a person and an outfit can be matched with them. */
export interface Wardrobe {
  collection: string;
  actor: string;
  /** Plugins of content that the collection stands on. */
  packs: string[];
  heads: Array<Part & { body: string; sex: "woman" | "man" }>;
  hair: Part[];
  beards: Part[];
  brows: { woman: string; man: string };
  tops: Part[];
  bottoms: Part[];
  shoes: Part[];
  uniforms?: Array<{ on: string[]; top: string; bottom: string; shoes: string }>;
}

export interface Dress {
  collection: string;
  actor: string;
  /** In this order: what a choice allows depends on those before it. */
  pieces: Array<{ slot: string; item: string; dyes?: Record<string, string>; numbers?: Record<string, number> }>;
}

interface Someone {
  id: string;
  /** Whoever comes in several outfits has the same face in each. */
  face?: string;
  outfit: string;
  look: string;
  /** Wears what they like, in the manner of the outfit. */
  free: boolean;
}

const COLOURS: Record<string, string> = {
  black: "#17181b", charcoal: "#2b2d31", grey: "#6f7276", gray: "#6f7276", white: "#eeece6", ivory: "#e9e2d0", cream: "#e6dcc4", sand: "#b8a58a", beige: "#c2b08f", khaki: "#8c8060", stone: "#a9a08f", brown: "#4a3526", tan: "#a07f5a",
  navy: "#1c2740", blue: "#35506e", teal: "#2c5f63", green: "#3e5a43", olive: "#55583a", red: "#7c2a28", burgundy: "#4e1f27", pink: "#c08d8f", yellow: "#c9a94d", orange: "#b8683a", purple: "#4c3a5c",
};
const HOLIDAY = ["#e9e2d0", "#c9d3d6", "#d9b89a", "#7f9aa3", "#3f5b6b", "#b7c2a4", "#c08d8f", "#eeece6", "#a07f5a", "#5a6b52", "#d8c27a", "#35506e"];
const LEGS = ["#c2b08f", "#4b5766", "#2b2d31", "#8c8060", "#e6dcc4", "#35506e"];

const words = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? [];
const score = (about: string, wanted: string[]) => {
  const has = new Set(words(about));
  return wanted.filter((w) => has.has(w) || has.has(w.replace(/s$/, "")) || has.has(`${w}s`)).length;
};

/** The colour of a part of an outfit: "white shirt, black trousers" says one for each. */
function colourOf(look: string, part: RegExp): string | undefined {
  const clause = look.toLowerCase().split(/,|;|\band\b|\bover\b|\bwith\b/).find((c) => part.test(c));
  const named = clause && words(clause).map((w) => (w in COLOURS ? w : w.replace(/s$/, ""))).find((w) => w in COLOURS);
  if (!clause || !named) return undefined;
  const to = /\b(pale|light)\b/.test(clause) ? 255 : /\b(dark|deep)\b/.test(clause) ? 0 : undefined;
  return to === undefined ? COLOURS[named] : `#${[1, 3, 5].map((at) => { const own = parseInt(COLOURS[named]!.slice(at, at + 2), 16); return Math.round(own + (to - own) * (to ? 0.6 : 0.3)).toString(16).padStart(2, "0"); }).join("")}`;
}

/** What is said of the hair, apart from the rest: a long face is no long hair. */
const HAIR = /hair|curl|shave|bald|crew|crop|buzz|plait|braid|bun\b|bob\b|fringe|topknot|ponytail/;
const NONE = /\bbald\b|\bshaved? (head|skull|scalp)\b|\bshaven\b|\bhead shaved\b/i;
const WHOLE = /suit|overall|coverall|tunic|whites|scrubs|uniform/;
const light = (hex: string) => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0);
const isDark = (hex: string) => light(hex) < 200;
/** Shirt and trousers of one's own that are nearly as light as each other look like one piece. */
const apart = (upper: string) => LEGS.filter((lower) => Math.abs(light(lower) - light(upper)) > 100);

/** Body and voice of somebody have to agree, so both ask here. */
export const sexOf = (look: string, id: string): "woman" | "man" =>
  /\b(wom[ae]n|female|girl|lady|she|her)\b/i.test(look) ? "woman" : /\b(m[ae]n|male|boy|he|his)\b/i.test(look) || chance(`${id} sex`) < 0.5 ? "man" : "woman";

/**
 * Puts everybody together from a wardrobe. Who works in an outfit wears the same as the others in it; who is free wears their own.
 * The same people always come out the same, and faces are used evenly before one comes again.
 */
export function dressPeople(people: Someone[], outfits: Array<{ id: string; name?: string; look: string; colour: string }>, wardrobe: Wardrobe): Record<string, Dress> {
  const used = new Map<string, number>();
  const best = <T extends Part>(parts: T[], wanted: string[], salt: string, worn = false): T =>
    [...parts].map((part) => ({ part, cost: (worn ? (used.get(part.item) ?? 0) * 1.5 : 0) - score(part.about, wanted) * 2 + chance(`${salt} ${part.item}`) }))
      .sort((a, b) => a.cost - b.cost)[0]!.part;

  const faces = new Map<string, { head: Wardrobe["heads"][number]; hair: Part }>();
  const uniforms = new Map(outfits.map((outfit) => [outfit.id, [outfit.id, outfit.name ?? "", outfit.look]
    .map((text) => {
      const names = words(text);
      return wardrobe.uniforms?.find((uniform) => uniform.on.some((name) => names.includes(name)));
    }).find((uniform) => uniform !== undefined)] as const));

  return Object.fromEntries(people.map((who) => {
    const uniform = uniforms.get(who.outfit);
    const self = who.face ?? who.id;
    const clauses = who.look.toLowerCase().split(/[,;.]| with | and /), hairy = words(clauses.filter((c) => HAIR.test(c)).join(" ")), about = words(clauses.filter((c) => !HAIR.test(c)).join(" ")), outfit = outfits.find((o) => o.id === who.outfit)!;
    const sex = sexOf(who.look, self);
    const fits = <T extends Part>(parts: T[]) => parts.filter((p) => !p.sex || p.sex === sex);
    const { head, hair } = faces.get(self) ?? { head: best(fits(wardrobe.heads), about, self, true), hair: best(fits(wardrobe.hair), hairy, self, true) };
    if (!faces.has(self)) for (const p of [head, hair]) used.set(p.item, (used.get(p.item) ?? 0) + 1);
    faces.set(self, { head, hair });

    const salt = who.free ? who.id : who.outfit, style = words(outfit.look);
    const wear = (parts: Part[], item?: string) => fits(parts).find((p) => p.item === item) ?? best(fits(parts), style, salt, who.free);
    const top = wear(wardrobe.tops, uniform?.top), bottom = wear(wardrobe.bottoms, uniform?.bottom);
    const shoes = fits(wardrobe.shoes).find((p) => p.item === uniform?.shoes) ?? best(fits(wardrobe.shoes), [...style, ...words(bottom.about)], salt);
    for (const p of who.free ? [top, bottom] : []) used.set(p.item, (used.get(p.item) ?? 0) + 0.7);
    const from = (list: string[], what: string) => list[Math.floor(chance(`${who.id} ${what}`) * list.length)]!;
    const upper = who.free ? from(HOLIDAY, "top") : colourOf(outfit.look, /shirt|blouse|polo|top|tee|sweater|jacket|suit|tunic|overall|whites/) ?? outfit.colour;
    const lower = who.free ? from(apart(upper), "legs") : colourOf(outfit.look, /trouser|pant|jean|shorts|skirt|chino|cut-?offs?\b/) ?? (WHOLE.test(outfit.look.toLowerCase()) ? upper : isDark(upper) ? COLOURS.black! : COLOURS.charcoal!);
    const plain = (hex: string) => ({ PrimaryColor: hex, SecondaryColor: hex, TertiaryColor: hex });
    const grey = /\b(grey|gray|greying|silver|white)[ -]?(\w+ )?(hair|curls|crop)|\b(old|elderly|sixt|sevent)/i.test(who.look) ? 0.75 : 0;
    const strands = { Melanin: grey ? 0.35 : /\bblonde?\b|\bfair hair/i.test(who.look) ? 0.22 : /\b(brown|chestnut|auburn) (\w+ )?hair/i.test(who.look) ? 0.6 : 0.8 + 0.2 * chance(`${self} hair`), Whiteness: grey };
    const beard = sex === "man" && wardrobe.beards.length && score("beard stubble unshaven goatee", about) ? best(wardrobe.beards, about, self) : undefined;

    return [who.id, {
      collection: wardrobe.collection,
      actor: wardrobe.actor,
      pieces: [
        { slot: "Body", item: head.body },
        { slot: "Head", item: head.item },
        { slot: "Top Garment", item: top.item, dyes: plain(upper) },
        { slot: "Bottom Garment", item: bottom.item, dyes: plain(lower) },
        { slot: "Shoes", item: shoes.item, dyes: plain(isDark(lower) || !who.free ? "#1d1a18" : "#7a6248") },
        ...(NONE.test(who.look) ? [] : [{ slot: "Hair", item: hair.item, numbers: strands }]),
        { slot: "Eyebrows", item: wardrobe.brows[sex], numbers: strands },
        ...(beard ? [{ slot: "Beard", item: beard.item, numbers: strands }] : []),
      ],
    } satisfies Dress];
  }));
}
