import type { GroundUse } from "@zoawu/contracts";
import { chance, footprint, pick, turned, type Goods, type Rect } from "./goods.js";
import type { HouseDrawing } from "./house.js";
import type { Furnished } from "./room.js";

/** A place in the open: what is built there, what stands there and what is done there. Its middle is 0, the sea lies towards +y. */
export interface GroundLayout extends Furnished {
  size: [number, number];
  drawing?: HouseDrawing;
  /** Where the boat lies, for those who leave by water. */
  boat?: { x: number; y: number };
}
type P3 = [number, number, number];
const SIZE: Record<GroundUse, [number, number]> = { beach: [3200, 1300], pool: [2000, 1500], bar: [1300, 1100], garden: [2000, 1500], dock: [700, 3600], dining: [1700, 1200], yard: [1500, 1200] };

export const groundSize = (use: GroundUse) => SIZE[use];

export function layGround(use: GroundUse, goods: Goods, words: string): GroundLayout {
  const [w, d] = SIZE[use];
  const drawing: HouseDrawing = { high: 300, floors: [], walls: [], posts: [], beams: [], rails: [], steps: [] };
  const taken: Rect[] = [];
  const room = { x0: -w / 2, x1: w / 2, y0: -d / 2, y1: d / 2 };
  const ways = [use === "pool" ? { x: 0, y: -550, z: 90 } : { x: 0, y: room.y0 + 60 }];
  const out: GroundLayout = { size: [w, d], room, ways, taken, puts: [], spots: [], tops: [], lamps: [], free: [] };
  const put = (role: string, x: number, y: number, yaw = 0, z = 0, blocks = true): P3 => {
    const good = pick(goods, role, words);
    if (!good) return [0, 0, 0];
    out.puts.push({ role, asset: good.asset, x, y, z, yaw: yaw + (good.yaw ?? 0) });
    if (blocks) taken.push(footprint(good, x, y, yaw + (good.yaw ?? 0)));
    return good.size;
  };
  const table = (x: number, y: number, z = 0, kind: "garden-" | "yard-" = "garden-") => {
    const [tw, td, h] = put(`${kind}table`, x, y, 0, z);
    for (const yaw of [0, 90, 180, 270]) {
      const [dx, dy] = turned(0, -((yaw % 180 ? tw : td) / 2 + 24), yaw), [, cd] = put(`${kind}chair`, x + dx, y + dy, yaw, z), [fx, fy] = turned(0, cd / 2 - 8, yaw);
      out.spots.push({ act: "eat", x: x + dx + fx, y: y + dy + fy, yaw: yaw + 90 });
    }
    put("glass", x + 20, y - 24, 0, z + h, false);
    out.tops.push({ x: x - 18, y: y + 12, z: z + h });
  };
  const lamp = (x: number, y: number, z = 0) => {
    const [, , h] = put("garden-lamp", x, y, 0, z);
    put("garden-lamp-cane", x, y, 0, z, false);
    out.lamps.push({ x, y, z: z + h * 0.86, lumens: 700, kelvin: 3400 });
  };
  /** A roof of straw on posts. */
  const pavilion = (half: [number, number], high: number) => {
    drawing.floors.push({ at: [0, 0], size: [half[0] * 2, half[1] * 2], top: 0, thick: 16, of: "deck" }, { at: [0, 0], size: [half[0] * 2 - 30, half[1] * 2 - 30], top: -16, thick: 60, of: "stone" });
    for (const x of [-1, 0, 1]) for (const y of [-1, 1]) drawing.posts.push({ at: [x * (half[0] - 30), y * (half[1] - 30)], from: 0, to: high, wide: 22 });
    for (const y of [-1, 1]) drawing.beams.push({ a: [-half[0] + 20, y * (half[1] - 30), high - 12], b: [half[0] - 20, y * (half[1] - 30), high - 12], wide: 16, tall: 24 });
    drawing.steps.push({ at: [0, half[1], 0], yaw: 90, drop: 34, run: 36, wide: half[0] * 1.4 }, { at: [0, -half[1], 0], yaw: -90, drop: 34, run: 36, wide: half[0] * 1.4 });
    drawing.roof = { kind: "thatch", at: [0, 0], size: [half[0] * 2, half[1] * 2], base: high, over: 120, pitch: 36 };
  };

  if (use === "beach") {
    for (let i = 0; i < 6; i++) {
      const x = (i - 2.5) * 500 + (chance(`${words} ${i}`) - 0.5) * 60;
      for (const s of [-1, 1]) {
        put("lounger", x + s * 85, 0, 0, 0);
        out.spots.push({ act: "rest", x: x + s * 85, y: 150, yaw: 90 });
      }
      const [, , h] = put("side-table", x, -60);
      if (i % 2) put("glass", x + 6, -56, 0, h, false);
      out.tops.push({ x: x - 8, y: -66, z: h });
      drawing.posts.push({ at: [x, -130], from: -80, to: 308, wide: 9 });
      (drawing.roofs ??= []).push({ kind: "thatch", at: [x, -130], size: [20, 20], base: 286, over: 135, pitch: 27, courses: 5 });
    }
    for (const s of [-1, 1]) lamp(s * (w / 2 - 90), -300);
  }
  if (use === "bar") {
    pavilion([520, 400], 300);
    // The counter, with the one who pours behind it.
    drawing.walls.push({ a: [-280, -60], b: [280, -60], low: 0, high: 104, thick: 50, of: "ceiling", bare: true });
    drawing.floors.push({ at: [0, -56], size: [600, 74], top: 110, thick: 6 });
    taken.push({ x0: -300, x1: 300, y0: -95, y1: -15 });
    for (const x of [-210, -90, 30, 150]) {
      out.spots.push({ act: "drink", x, y: 24, yaw: -90 });
      out.tops.push({ x: x + 12, y: -34, z: 110 });
      put("glass", x + 40, -40, 0, 110, false);
    }
    for (const x of [-120, 100]) out.spots.push({ act: "use", does: "tend", x, y: -140, yaw: 90 });
    for (const x of [-260, 0, 260]) put("shelf", x, -340, 0);
    for (const x of [-330, 330]) table(x, 220);
    out.lamps.push({ x: -170, y: 0, z: 262, lumens: 900, kelvin: 3500 }, { x: 170, y: 0, z: 262, lumens: 900, kelvin: 3500 });
    for (const x of [-170, 170]) put("pendant", x, 0, 0, 228, false);
  }
  if (use === "dining") {
    pavilion([740, 460], 310);
    for (const x of [-480, 0, 480]) for (const y of [-190, 190]) table(x, y);
    for (const x of [-480, 0, 480]) {
      out.lamps.push({ x, y: 0, z: 262, lumens: 900, kelvin: 3500 });
      put("pendant", x, 0, 0, 238, false);
    }
  }
  if (use === "pool") {
    const [px, py] = [560, 300], ew = 940, ed = 700, top = 90, y = 100;
    Object.assign(room, { x0: -ew, x1: ew, y0: y - ed, y1: y + ed });
    // A terrace with a hole in it, and a basin in the hole.
    for (const [of, t, thick] of [["stone", top, 14]] as const) {
      drawing.floors.push(
        { at: [0, y + (py + ed) / 2], size: [ew * 2, ed - py], top: t, thick, of }, { at: [0, y - (py + ed) / 2], size: [ew * 2, ed - py], top: t, thick, of },
        { at: [-(px + ew) / 2, y], size: [ew - px, py * 2], top: t, thick, of }, { at: [(px + ew) / 2, y], size: [ew - px, py * 2], top: t, thick, of });
    }
    const wall = (a: [number, number], b: [number, number], low: number) => drawing.walls.push({ a, b, low, high: top - 14, thick: 20, of: "stone", bare: true });
    for (const [hx, hy, low] of [[px + 10, py + 10, -62], [ew - 12, ed - 12, -60]] as const) {
      wall([-hx, y - hy], [hx, y - hy], low); wall([-hx, y + hy], [hx, y + hy], low); wall([-hx, y - hy], [-hx, y + hy], low); wall([hx, y - hy], [hx, y + hy], low);
    }
    drawing.floors.push({ at: [0, y], size: [px * 2, py * 2], top: -48, thick: 10, of: "tiles" }, { at: [0, y], size: [px * 2, py * 2], top: 72, thick: 1, of: "water" });
    taken.push({ x0: -px, x1: px, y0: y - py, y1: y + py });
    drawing.steps.push({ at: [0, y - ed, top], yaw: -90, drop: top + 6, run: 34, wide: 300, of: "stone" }, { at: [ew, y, top], yaw: 0, drop: top + 6, run: 34, wide: 260, of: "stone" }, { at: [-ew, y, top], yaw: 180, drop: top + 6, run: 34, wide: 260, of: "stone" });
    for (const x of [-420, -210, 210, 420]) {
      put("lounger", x, y + 520, 0, top);
      const beside = x + (Math.abs(x) === 420 ? Math.sign(x) : -Math.sign(x)) * 105;
      out.spots.push({ act: "rest", x: beside, y: y + 520, z: top, yaw: 90 });
    }
    for (const x of [-315, 315]) out.tops.push({ x, y: y + 440, z: top + put("side-table", x, y + 440, 0, top)[2] });
    out.spots.push({ act: "valve", does: "scrub", x: -760, y: y - 420, z: top, yaw: 180 });
    for (const s of [-1, 1]) { lamp(s * (ew - 60), y - ed + 60, top); put("plant", s * (ew - 110), y + ed - 110, 0, top); }
    out.free.push(...[-700, -500, 500, 700].map((x) => ({ x, y: y - 500, z: top })));
  }
  if (use === "garden") {
    for (const [x, y, yaw] of [[-600, 300, 0], [600, 300, 0], [-600, -350, 180], [600, -350, 180]] as const) {
      put("bench", x, y, yaw);
      const [dx, dy] = turned(0, 42, yaw);
      out.spots.push({ act: "sit", x: x + dx, y: y + dy, yaw: yaw + 90 });
    }
    for (const x of [-300, 300]) lamp(x, 0);
    table(0, 320);
  }
  if (use === "yard") {
    // The stores stand under a roof of their own.
    for (const x of [-560, -440, -320]) put("rack", x, -480, 0, 6);
    drawing.floors.push({ at: [-440, -450], size: [460, 200], top: 6, thick: 40, of: "stone" });
    for (const x of [-650, -230]) for (const y of [-530, -370]) drawing.posts.push({ at: [x, y], from: 0, to: 240, wide: 12 });
    drawing.roof = { kind: "thatch", at: [-440, -450], size: [460, 200], base: 240, over: 50, pitch: 24 };
    for (const [x, y] of [[-590, -400], [-545, -405], [-300, -400]] as const) put("basket", x, y, chance(`${words} ${x}`) * 30, 6);
    put("rack", 640, 0, 90);
    out.spots.push({ act: "search", does: "shelve", x: -440, y: -400, yaw: -90 }, { act: "valve", does: "shelve", x: 560, y: 0, yaw: 0 });
    lamp(620, -480);
    table(0, 250, 0, "yard-");
  }
  if (use === "dock") {
    // Runs out from the beach, over the water, to where a boat can lie.
    const from = -d / 2, to = d / 2;
    drawing.floors.push({ at: [0, 0], size: [240, d], top: 0, thick: 12, of: "deck" }, { at: [0, to - 260], size: [640, 520], top: 0, thick: 12, of: "deck" });
    for (let y = from + 40; y <= to; y += 400) for (const x of [-105, 105]) drawing.posts.push({ at: [x, y], from: -700, to: y % 800 < 400 ? 95 : -12, wide: 20 });
    for (const x of [-300, 300]) for (const y of [to - 500, to - 30]) drawing.posts.push({ at: [x, y], from: -700, to: 95, wide: 24 });
    out.boat = { x: 470, y: to - 280 };
    put("boat", 470, to - 280, 90, -138, false);
    for (const x of [-290, 290]) lamp(x > 0 ? 290 : -290, to - 470);
    out.spots.push({ act: "stand", x: 0, y: to - 60, yaw: 90 }, { act: "phone", x: -200, y: to - 200, yaw: 180 });
    for (let y = from + 200; y < to; y += 220) out.free.push({ x: 0, y });
    taken.push({ x0: room.x0, x1: -120, y0: from, y1: to - 520 }, { x0: 120, x1: room.x1, y0: from, y1: to - 520 });
    out.drawing = drawing;
    return out;
  }
  for (let x = -w / 2 + 120; x <= w / 2 - 120; x += 130) for (let y = -d / 2 + 120; y <= d / 2 - 120; y += 130) {
    if (use !== "pool" && !taken.some((t) => x > t.x0 - 45 && x < t.x1 + 45 && y > t.y0 - 45 && y < t.y1 + 45)) out.free.push({ x, y });
  }
  if (drawing.floors.length || drawing.posts.length) out.drawing = drawing;
  return out;
}
