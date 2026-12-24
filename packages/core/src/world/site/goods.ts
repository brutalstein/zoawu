/** What there is to furnish with: a mesh of a ready pack, or a scan of the library. `size` is cm across, deep and tall once `yaw` has turned its face to +y. */
export interface Good {
  asset?: string | undefined;
  scan?: string | undefined;
  size: [number, number, number];
  yaw?: number | undefined;
  /** Its open boards, for what can stand on them: how high each lies, and for one that is not as deep as the whole also how deep it is and how far its middle lies before the middle of the foot. */
  boards?: Array<number | [high: number, deep: number, before: number]> | undefined;
  /** Drawers and doors that a pack keeps apart from the piece they close: `at` is the middle of the foot of each, from the middle of the foot of the piece. */
  parts?: Array<Good & { at: [number, number, number] }> | undefined;
}
export type Goods = Record<string, Good[]>;

/** A number from words: the same words always give the same number. */
export function chance(words: string): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function pick(goods: Goods, role: string, words: string): Good | undefined {
  const list = goods[role] ?? [];
  return list[Math.floor(chance(`${role} ${words}`) * list.length)];
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export const over = (a: Rect, b: Rect, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

/** The floor covered by a mesh turned from its authored orientation. */
export function footprint(good: Good, x: number, y: number, yaw: number, scale = 1): Rect {
  const [w, d] = good.size, turn = yaw - (good.yaw ?? 0);
  const [ax, ay] = turned(w / 2, d / 2, turn), [bx, by] = turned(w / 2, -d / 2, turn);
  const hw = scale * Math.max(Math.abs(ax), Math.abs(bx)), hd = scale * Math.max(Math.abs(ay), Math.abs(by));
  return { x0: x - hw, x1: x + hw, y0: y - hd, y1: y + hd };
}

/** Turns a point about the middle: +x goes towards +y. */
export function turned(x: number, y: number, yaw: number): [number, number] {
  const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}
