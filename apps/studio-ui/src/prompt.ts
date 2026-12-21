import type { ForgeKit, ForgeSpec } from "@zoawu/contracts";

const PAINTS: Array<[RegExp, string, string]> = [
  [/^(red|kırmızı|kirmizi)$/, "#A8322A", "#FF4632"],
  [/^(blue|mavi)$/, "#2F5D8C", "#58A8FF"],
  [/^(green|yeşil|yesil)$/, "#4C6B45", "#4FE08E"],
  [/^(yellow|sarı|sari)$/, "#C9A23A", "#FFD24A"],
  [/^(orange|turuncu)$/, "#C9652B", "#FF8A3D"],
  [/^(white|beyaz)$/, "#D9DBD6", "#F4F7FF"],
  [/^(black|siyah)$/, "#24282A", "#24282A"],
  [/^(gr[ae]y|gri)$/, "#6B7175", "#B8C2C8"],
  [/^(purple|mor)$/, "#5F4B7A", "#B07CFF"],
  [/^(brown|kahverengi)$/, "#6B4A33", "#C98A4B"],
  [/^(teal|turkuaz)$/, "#2F7A78", "#4FE0D8"],
];
const GLOW = /^(glow|glowing|lit|light|lights|ışık|ışıklı|isik|isikli|parlayan)$/;
const WEAR: Array<[RegExp, number]> = [
  [/^(rusty|rusted|battered|wrecked|paslı|pasli|hurda)$/, 0.95],
  [/^(worn|old|scratched|eski|yıpranmış|yipranmis)$/, 0.7],
  [/^(clean|new|pristine|temiz|yeni)$/, 0.05],
];
const SCALE: Array<[RegExp, number]> = [
  [/^(big|large|huge|büyük|buyuk)$/, 1.4],
  [/^(small|tiny|little|küçük|kucuk)$/, 0.7],
];
const AXES: Array<[RegExp, 0 | 1 | 2]> = [
  [/^(wide|width|long|genişlik|geniş|genis)$/, 0],
  [/^(deep|depth|derinlik|derin)$/, 1],
  [/^(tall|high|height|yükseklik|yüksek|yuksek)$/, 2],
];

const find = <T,>(rules: Array<[RegExp, T]>, word: string) => rules.find(([rule]) => rule.test(word))?.[1];

/**
 * Maps plain words (English or Turkish) to kit settings. Deterministic keyword matching, no model.
 * Returns undefined when no kit is named.
 */
export function interpretPrompt(
  text: string,
  kits: ForgeKit[],
): { spec: ForgeSpec; understood: string[] } | undefined {
  const words = text.toLocaleLowerCase("tr").replace(/i̇/g, "i").match(/\d+(?:[.,]\d+)?|\p{L}+/gu) ?? [];
  const lower = text.toLowerCase().match(/\d+(?:[.,]\d+)?|\p{L}+/gu) ?? [];
  // Turkish lower-casing turns "I" into "ı", so each word is tried both ways.
  const at = <T,>(rules: Array<[RegExp, T]>, i: number) => find(rules, words[i] ?? "") ?? find(rules, lower[i] ?? "");

  const glowWords = new Set<number>();
  let glow: string | undefined;
  const paints: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const color = PAINTS.find(([rule]) => rule.test(words[i] ?? "") || rule.test(lower[i] ?? ""));
    if (!color) continue;
    if (GLOW.test(words[i + 1] ?? "") || GLOW.test(lower[i + 1] ?? "")) {
      glow = color[2];
      glowWords.add(i + 1);
    } else {
      paints.push(color[1]);
    }
  }

  let kit: ForgeKit | undefined;
  for (let i = 0; i < words.length && !kit; i++) {
    if (glowWords.has(i)) continue;
    kit = kits.find((k) =>
      k.keywords.some((key) =>
        [words[i], lower[i]].some((w) => w === key || (key.length >= 4 && w?.startsWith(key))),
      ),
    );
  }
  if (!kit) return undefined;

  const spec: ForgeSpec = { kit: kit.id };
  const understood = [kit.label];
  if (paints[0]) spec.paint = paints[0];
  if (paints[1]) spec.accent = paints[1];
  if (glow) spec.glow = glow;
  if (paints[0] || glow) understood.push("color");

  const size: [number, number, number] = [...kit.size_m];
  let resized = false;
  for (let i = 0; i < words.length; i++) {
    const wear = at(WEAR, i);
    if (wear !== undefined) {
      spec.wear = wear;
      understood.push("wear");
    }
    const scale = at(SCALE, i);
    if (scale !== undefined) {
      size.forEach((value, axis) => (size[axis] = value * scale));
      resized = true;
    }
    const amount = Number((words[i] ?? "").replace(",", "."));
    const unit = words[i + 1];
    const axis = at(AXES, i + 2);
    if (amount > 0 && axis !== undefined && /^(m|cm|meters?|metre)$/.test(unit ?? "")) {
      size[axis] = unit === "cm" ? amount / 100 : amount;
      resized = true;
    }
  }
  if (resized) {
    spec.size_m = clampSize(size, kit);
    understood.push("size");
  }
  return { spec, understood };
}

/** The generator accepts half to double the design size on each axis. */
export function clampSize(size: readonly number[], kit: ForgeKit): [number, number, number] {
  const clamp = (axis: 0 | 1 | 2) => {
    const base = kit.size_m[axis];
    return Math.round(Math.min(base * 2, Math.max(base * 0.5, size[axis] ?? base)) * 1000) / 1000;
  };
  return [clamp(0), clamp(1), clamp(2)];
}
