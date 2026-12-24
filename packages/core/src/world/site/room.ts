import type { RoomUse, SiteAct } from "@zoawu/contracts";
import { chance, over, pick, turned, type Good, type Goods, type Rect } from "./goods.js";

/** Something that stands: `x`, `y` and `z` are the middle of its underside, in the frame of whoever asked. */
export interface Put { role: string; good: Good; x: number; y: number; z: number; yaw: number }
/** Something small that only lies there: nobody takes it and nobody walks into it. */
export type Ware = Omit<Put, "role">;
/** `z` where the floor is not at 0. `does`: what the hands do there, where the act alone does not tell. */
export interface Spot { act: SiteAct; does?: string; x: number; y: number; z?: number; yaw: number }
export interface Lamp { x: number; y: number; z: number; lumens: number; kelvin: number }
type Point = { x: number; y: number; z?: number };
export interface Furnished {
  room: Rect;
  ways: Point[];
  taken: Rect[];
  puts: Put[];
  wares: Ware[];
  spots: Spot[];
  /** Where something small can lie: `z` is the height of the top. */
  tops: Array<{ x: number; y: number; z: number }>;
  lamps: Lamp[];
  /** Floor on which somebody can stand. */
  free: Array<{ x: number; y: number; z?: number }>;
}
/** Part of a wall that is open: nothing may stand in the way, or nothing tall before a window. */
export interface Hole { side: "s" | "e" | "n" | "w"; from: number; to: number; way: boolean }

/** A group that belongs together. Its back is at y = 0 and it faces +y; for a group in the middle, 0 is its middle. */
interface Group extends Pick<Furnished, "puts" | "wares" | "spots" | "tops" | "lamps"> { rect: Rect; tall: number }

/** What lies about in a room of each use. Where nothing is said it is what people have at home. */
const WARES: Partial<Record<RoomUse | "hall", string>> = { kitchen: "wares-kitchen", bar: "wares-bar", dining: "wares-bar", laundry: "wares-clean", spa: "wares-bath", bathroom: "wares-bath", storage: "wares-store", staff: "wares-store", security: "wares-store", gym: "wares-store" };

/** What hands do before each piece of furniture: an act of `moves.json`. */
const DOES: Partial<Record<string, string>> = { rack: "shelve", shelf: "shelve", wardrobe: "shelve", sideboard: "tend", bath: "scrub" };
/** Work that one place offers as well as another. It needs something to work on. */
export const handy = (act: SiteAct) => act === "valve" || act === "use" || act === "search";

class Groups {
  private readonly lying: Good[];
  constructor(private readonly goods: Goods, private readonly words: string, use: RoomUse | "hall") {
    this.lying = goods[WARES[use] ?? "wares-home"] ?? [];
  }

  private made = 0;
  private start(): Group {
    this.made++;
    return { puts: [], wares: [], spots: [], tops: [], lamps: [], rect: { x0: 0, y0: 0, x1: 0, y1: 0 }, tall: 0 };
  }
  private add(g: Group, role: string, x: number, y: number, yaw = 0, z = 0): [number, number, number] | undefined {
    const good = this.good(role);
    if (!good) return undefined;
    const [w, d, h] = good.size, side = Math.abs(Math.round(yaw / 90)) % 2 === 1, hw = (side ? d : w) / 2, hd = (side ? w : d) / 2;
    g.puts.push({ role, good, x, y, z, yaw: yaw + (good.yaw ?? 0) });
    if (good.boards) this.fill(g, good, x, y, yaw, z);
    for (const part of good.parts ?? []) {
      const [dx, dy] = turned(part.at[0], part.at[1], yaw);
      g.wares.push({ good: part, x: x + dx, y: y + dy, z: z + part.at[2], yaw });
    }
    if (z === 0) {
      g.rect = { x0: Math.min(g.rect.x0, x - hw), y0: Math.min(g.rect.y0, y - hd), x1: Math.max(g.rect.x1, x + hw), y1: Math.max(g.rect.y1, y + hd) };
      g.tall = Math.max(g.tall, h);
    }
    return good.size;
  }
  /** Something that fits into so much room, or nothing. */
  private ware(g: Group, words: string, x: number, y: number, z: number, yaw: number, room: [number, number, number]): number {
    const fit = this.lying.filter(({ size }) => size.every((s, i) => s <= room[i]!)), good = fit[Math.floor(chance(`${words} ${this.words}`) * fit.length)];
    if (!good) return 0;
    g.wares.push({ good, x, y, z, yaw: yaw + (good.yaw ?? 0) + (chance(`${words} turn ${this.words}`) - 0.5) * 14 });
    return good.size[0];
  }
  /** What stands on the boards of a shelf, side by side with a gap here and there. */
  private fill(g: Group, { size: [w, d, h], boards = [] }: Good, x: number, y: number, yaw: number, z: number) {
    const open = boards.map((b): [number, number, number] => (typeof b === "number" ? [b, d, 0] : b));
    open.forEach(([board, deep, before], n) => {
      const high = (open[n + 1]?.[0] ?? h) - board - 4;
      for (let at = -w / 2 + 6, i = 0; at < w / 2 - 12; i++) {
        const words = `ware ${g.puts.length} ${n} ${i}`, left = w / 2 - 6 - at;
        if (chance(`${words} gap ${this.words}`) < 0.22) { at += 14; continue; }
        const good = this.lying.filter(({ size }) => size[0] <= left && size[1] <= deep - 2 && size[2] <= high);
        if (!good.length) break;
        const one = good[Math.floor(chance(`${words} ${this.words}`) * good.length)]!, [dx, dy] = turned(at + one.size[0] / 2, before, yaw);
        g.wares.push({ good: one, x: x + dx, y: y + dy, z: z + board, yaw: yaw + (one.yaw ?? 0) });
        at += one.size[0] + 2 + 6 * chance(`${words} side ${this.words}`);
      }
    });
  }
  private size(role: string): [number, number, number] {
    return this.good(role)?.size ?? [60, 60, 60];
  }
  private good(role: string): Good | undefined {
    const list = this.goods[role] ?? [];
    return VARIED.has(role) && list.length ? list[(Math.floor(chance(`${role} ${this.words}`) * list.length) + this.made) % list.length] : pick(this.goods, role, this.words);
  }
  /** One who sits has their feet before the seat and the seat behind them. */
  private seat(g: Group, act: SiteAct, x: number, y: number, deep: number, yaw = 0) {
    const [dx, dy] = turned(0, deep / 2 + 12, yaw);
    g.spots.push({ act, x: x + dx, y: y + dy, yaw: yaw + 90 });
  }

  bed(): Group {
    const g = this.start(), [w, d] = this.size("bed"), [nw, nd, nh] = this.size("nightstand");
    this.add(g, "bed", 0, d / 2);
    for (const s of [-1, 1]) {
      const x = s * (w / 2 + nw / 2 + 8);
      this.add(g, "nightstand", x, nd / 2 + 4);
      const lamp = this.add(g, "table-lamp", x, nd / 2 + 4, 0, nh);
      if (lamp) g.lamps.push({ x, y: nd / 2 + 4, z: nh + lamp[2] * 0.7, lumens: 380, kelvin: 4500 });
      g.tops.push({ x: x + 9, y: nd / 2 + 15, z: nh });
    }
    g.spots.push({ act: "stand", x: 0, y: d + 45, yaw: -90 });
    return g;
  }
  bunk(): Group {
    const g = this.start(), [w, d] = this.size("bunk");
    this.add(g, "bunk", 0, d / 2);
    g.spots.push({ act: "rest", x: w * 0.2, y: d + 40, yaw: 90 });
    return g;
  }
  lounge(wide: number): Group {
    const g = this.start(), [w, d] = this.size("sofa"), [, td, th] = this.size("low-table"), [, ad] = this.size("armchair");
    this.add(g, "rug", 0, d + 60, 0, 0.5);
    this.add(g, "sofa", 0, d / 2);
    const ty = d + 45 + td / 2;
    this.add(g, "low-table", 0, ty);
    this.add(g, "books", -22, ty, 25, th);
    this.add(g, "vase", 18, ty + 8, 0, th);
    g.tops.push({ x: 2, y: ty - 12, z: th });
    for (const s of [-0.5, 0.5]) this.seat(g, "sit", w * 0.5 * s, d / 2, d);
    if (wide > w + 2 * ad + 160) {
      for (const s of [-1, 1]) {
        const x = s * (w / 2 + 55 + ad / 2);
        this.add(g, "armchair", x, ty, -s * -90);
        this.seat(g, "sit", x, ty, ad, -s * -90);
      }
    }
    return g;
  }
  desk(): Group {
    const g = this.start(), [w, d, h] = this.size("desk"), [, cd] = this.size("desk-chair");
    // Whoever sits here has the wall behind them and sees who comes in.
    const y = cd + 70;
    this.add(g, "desk-chair", 0, y - cd / 2 - 4);
    this.add(g, "desk", 0, y + d / 2);
    this.add(g, "laptop", 0, y + 26, 180, h);
    const lamp = this.add(g, "table-lamp", -w / 2 + 28, y + d - 30, 0, h);
    if (lamp) g.lamps.push({ x: -w / 2 + 28, y: y + d - 30, z: h + lamp[2] * 0.7, lumens: 380, kelvin: 4500 });
    this.add(g, "books", w / 2 - 34, y + d - 32, -20, h);
    g.tops.push({ x: w / 2 - 40, y: y + 24, z: h }, { x: w / 4, y: y + d - 24, z: h });
    this.seat(g, "type", 0, y - cd / 2 - 4, cd - 30);
    g.spots.push({ act: "talk", x: 0, y: y + d + 70, yaw: -90 });
    return g;
  }
  dining(seats: number): Group {
    const g = this.start(), role = seats > 4 ? "long-table" : "table", [w, d, h] = this.size(role), [, cd] = this.size("chair");
    this.add(g, role, 0, 0);
    const pairs = seats > 4 ? 3 : 2;
    const places: Array<[number, number, number]> = seats > 4
      ? Array.from({ length: pairs * 2 }, (_, i) => [(i % pairs - (pairs - 1) / 2) * (w / pairs), i < pairs ? -(d / 2 + cd / 2 - 8) : d / 2 + cd / 2 - 8, i < pairs ? 0 : 180])
      : [[0, -(d / 2 + cd / 2 - 8), 0], [0, d / 2 + cd / 2 - 8, 180], [-(w / 2 + cd / 2 - 8), 0, -90], [w / 2 + cd / 2 - 8, 0, 90]];
    for (const [x, y, yaw] of places) {
      this.add(g, "chair", x, y, yaw);
      this.seat(g, "eat", x, y, cd - 40, yaw);
      const [ox, oy] = turned(0, cd / 2 + 14, yaw);
      this.add(g, "glass", x + ox + 14, y + oy, 0, h);
    }
    this.add(g, "vase", 0, 0, 0, h);
    g.tops.push({ x: 24, y: 6, z: h }, { x: -24, y: -6, z: h });
    return g;
  }
  pile(): Group {
    const g = this.start();
    for (const [x, y] of [[-60, -32], [62, -28], [-50, 40], [58, 38]] as const) {
      this.made++;
      const yaw = (chance(`pile ${x} ${this.made} ${this.words}`) - 0.5) * 16, size = this.add(g, "crate", x, y);
      if (size) this.ware(g, `on crate ${this.made}`, x, y, size[2], yaw, [size[0] - 4, size[1] - 4, 60]);
    }
    return g;
  }
  /** One thing with its back to the wall, and what somebody does before it. */
  single(role: string, act?: SiteAct, on?: string): Group {
    const g = this.start(), size = this.size(role);
    this.add(g, role, 0, size[1] / 2);
    const top = on ? this.add(g, on, 0, size[1] / 2, 0, size[2]) : undefined;
    if (top && on === "table-lamp") g.lamps.push({ x: 0, y: size[1] / 2, z: size[2] + top[2] * 0.7, lumens: 380, kelvin: 4500 });
    if (act) g.spots.push({ act, ...(handy(act) && DOES[role] && { does: DOES[role] }), x: 0, y: size[1] + 38, yaw: -90 });
    if (size[2] < 120) g.tops.push({ x: size[0] * 0.28, y: size[1] / 2, z: size[2] });
    // One end of what is as high as a hand is for what the mission lays there, the rest is lived on.
    if (role === "sideboard") for (const at of on ? [-0.32] : [-0.32, -0.04]) this.ware(g, `on ${role} ${at}`, size[0] * at, size[1] / 2, size[2], 0, [size[0] * 0.26, size[1] - 4, 50]);
    if (role === "floor-lamp") g.lamps.push({ x: 0, y: size[1] / 2, z: size[2] * 0.86, lumens: 620, kelvin: 4500 });
    return g;
  }
}

/** Of what no two should be alike in one room: the next one in the list each time. */
const VARIED = new Set(["crate", "barrel", "cart"]);

/** `less`: what is tried when the whole of it finds no place. */
type Need = { make: (g: Groups, room: Rect) => Group; less?: (g: Groups) => Group; where: "wall" | "middle"; times?: (area: number) => number };
const one = (role: string, act?: SiteAct, on?: string): Need => ({ where: "wall", make: (g) => g.single(role, act, on) });
const seats: Need = { where: "wall", make: (g, r) => g.lounge(r.x1 - r.x0), less: (g) => g.lounge(0) };
/** Seats that stand free in a room that is large enough for more than one circle. */
const island: Need = { where: "middle", make: (g) => g.lounge(2000), less: (g) => g.lounge(0), times: (a) => Math.floor(a / 42) };
/** What comes again and again along a way, one for so many square metres. */
const along = (role: string, metres: number, on?: string): Need => ({ ...one(role, undefined, on), times: (a) => Math.round(a / metres) });
const extras = [along("plant", 22), one("floor-lamp"), one("basket")];
/** Crates on crates, where there is floor enough. */
const pile: Need = { where: "middle", make: (g) => g.pile(), times: (a) => Math.floor(a / 18) };
const more = [one("pedestal", undefined, "bust"), along("pot-plant", 26)];

/** What a room of each use holds, the most needed first. What finds no room is left out. */
const HOLDS: Record<RoomUse | "hall", Need[]> = {
  hall: [along("sideboard", 14, "table-lamp"), along("bench", 30), along("sideboard", 30, "vase"), along("basket", 30)],
  lobby: [{ where: "wall", make: (g) => g.desk() }, island, seats, one("sideboard", "phone", "table-lamp"), one("plant"), ...extras, one("shelf"), ...more, one("display")],
  living: [seats, island, one("tv-stand", "stand", "tv"), one("sideboard", "phone", "vase"), ...extras, one("shelf"), ...more, one("display")],
  dining: [{ where: "middle", make: (g) => g.dining(6), times: (a) => Math.max(1, Math.floor(a / 32)) }, one("sideboard", "stand", "vase"), ...extras, ...more],
  bar: [{ where: "middle", make: (g) => g.dining(4), times: (a) => Math.max(1, Math.floor(a / 18)) }, one("sideboard", "drink", "vase"), one("rack", "search"), ...extras, ...more],
  bedroom: [{ where: "wall", make: (g) => g.bed() }, one("wardrobe", "search"), one("sideboard", "phone", "vase"), { where: "wall", make: (g) => g.single("armchair", undefined) }, ...extras, ...more],
  office: [{ where: "wall", make: (g) => g.desk() }, one("shelf", "search"), one("sideboard", "phone", "vase"), one("shelf"), ...extras, ...more, one("display"), seats, island],
  library: [one("shelf", "search"), one("shelf"), one("shelf"), seats, one("floor-lamp"), one("display")],
  spa: [one("lounger", "stand"), one("lounger"), one("rack", "search", undefined), one("sideboard", "valve", "vase"), ...extras, ...more],
  gym: [one("mirror", "stand"), one("rack", "search"), one("plant"), one("stores")],
  kitchen: [one("sideboard", "valve"), one("sideboard", "use"), one("rack", "search"), { where: "middle", make: (g) => g.dining(4) }, one("wardrobe"), one("rack"), one("stove"), along("sideboard", 16), one("stores"), one("crate"), one("crate"), { where: "middle", make: (g) => g.dining(6), times: (a) => Math.floor(a / 45) }],
  staff: [{ where: "middle", make: (g) => g.dining(4) }, one("wardrobe", "search"), { where: "wall", make: (g) => g.bunk() }, one("wardrobe"), one("stores"), one("crate")],
  security: [{ where: "wall", make: (g) => g.desk() }, one("tv-stand", "stand", "tv"), one("wardrobe", "search"), one("rack"), one("stores"), one("crate")],
  storage: [one("rack", "search"), one("rack"), one("rack"), one("wardrobe", "use"), one("basket"), one("basket"), one("stores"), one("crate"), one("barrel"), one("cart"), along("stores", 16), pile, one("crate"), one("barrel"), one("crate"), one("crate")],
  laundry: [one("sideboard", "valve"), one("rack", "search"), one("basket"), one("basket"), one("wardrobe"), one("stores"), one("crate"), one("crate")],
  bathroom: [one("bath", "valve"), one("toilet"), one("mirror", "stand"), one("sideboard", "use", "vase"), one("plant")],
};

const WALK = 75; // a way that is left free before what stands at a wall
const YAWS = { s: 0, e: 90, n: 180, w: -90 } as const;

/** Where somebody or something can be hidden. */
export const holders = (stuff: Furnished) => stuff.puts.filter((p) => p.role === "wardrobe" || p.role === "rack" || p.role === "shelf");

/**
 * Furnishes a room so that nothing stands in something else, in a door or before one.
 * `hide`: how many hiding places the mission wants here. They come before all else, because what is brought in later stands in the way.
 */
export function furnish(use: RoomUse | "hall", room: Rect, holes: Hole[], goods: Goods, words: string, hide = 0): Furnished {
  const groups = new Groups(goods, words, use);
  const taken: Rect[] = [], tall: Rect[] = [];
  const free: Rect[] = holes.filter((h) => h.way).map((h) => before(h, room, 110, 12));
  const ways = holes.filter((h) => h.way).map((h) => middle(before(h, room, 110, 0)));
  const out: Furnished = { room, ways, taken, puts: [], wares: [], spots: [], tops: [], lamps: [], free: [] };
  const wide = room.x1 - room.x0, deep = room.y1 - room.y0;

  const settle = (g: Group, x: number, y: number, yaw: number) => {
    const at = (px: number, py: number): [number, number] => {
      const [dx, dy] = turned(px, py, yaw);
      return [x + dx, y + dy];
    };
    for (const p of g.puts) { const [px, py] = at(p.x, p.y); out.puts.push({ ...p, x: px, y: py, yaw: p.yaw + yaw }); }
    for (const w of g.wares) { const [px, py] = at(w.x, w.y); out.wares.push({ ...w, x: px, y: py, yaw: w.yaw + yaw }); }
    for (const s of g.spots) { const [px, py] = at(s.x, s.y); out.spots.push({ ...s, x: px, y: py, yaw: s.yaw + yaw }); }
    for (const t of g.tops) { const [px, py] = at(t.x, t.y); out.tops.push({ ...t, x: px, y: py }); }
    for (const l of g.lamps) { const [px, py] = at(l.x, l.y); out.lamps.push({ ...l, x: px, y: py }); }
  };
  const boxOf = (r: Rect, x: number, y: number, yaw: number): Rect => {
    const [ax, ay] = turned(r.x0, r.y0, yaw), [bx, by] = turned(r.x1, r.y1, yaw);
    return { x0: x + Math.min(ax, bx), x1: x + Math.max(ax, bx), y0: y + Math.min(ay, by), y1: y + Math.max(ay, by) };
  };
  const inside = (r: Rect) => r.x0 >= room.x0 && r.x1 <= room.x1 && r.y0 >= room.y0 && r.y1 <= room.y1;

  [...Array.from({ length: hide }, () => one("wardrobe")), ...HOLDS[use]].forEach((need, n) => {
    const tries = [need.make(groups, room), ...(need.less ? [need.less(groups)] : [])];
    for (let time = need.times?.((wide * deep) / 1e4) ?? 1; time > 0; ) {
      const g = tries[0];
      if (!g) return;
      if (!g.puts.length) return;
      const found: Array<{ worth: number; x: number; y: number; yaw: number; box: Rect }> = [];
      const consider = (x: number, y: number, yaw: number, worth: number, side?: Hole["side"]) => {
        const box = boxOf(g.rect, x, y, yaw);
        if (!inside(box) || taken.some((t) => over(box, t, 4)) || free.some((f) => over(box, f))) return;
        if (side) {
          const along = side === "s" || side === "n" ? [box.x0, box.x1] : [box.y0, box.y1];
          if (g.tall > 95 && holes.some((h) => h.side === side && !h.way && along[0]! < h.to && along[1]! > h.from)) return;
          const ahead = { ...g.rect, y0: g.rect.y1, y1: g.rect.y1 + (use === "hall" ? 120 : WALK) }, walk = boxOf(ahead, x, y, yaw);
          if (taken.some((t) => over(walk, t))) return;
          // In a hall everybody has to get past, also where the next piece stands across from this one.
          if (use === "hall" && (!inside(walk) || taken.some((t) => over(boxOf({ ...ahead, x0: g.rect.x0 - 80, x1: g.rect.x1 + 80 }, x, y, yaw), t)))) return;
        }
        found.push({ worth, x, y, yaw, box });
      };
      if (need.where === "middle") {
        for (let i = 0; i <= 12; i++) for (let j = 0; j <= 8; j++) {
          const x = room.x0 + (wide * i) / 12, y = room.y0 + (deep * j) / 8;
          for (const yaw of [0, 90]) {
            const box = boxOf(g.rect, x, y, yaw), walk = { x0: box.x0 - 60, y0: box.y0 - 60, x1: box.x1 + 60, y1: box.y1 + 60 };
            if (inside({ x0: walk.x0 + 20, y0: walk.y0 + 20, x1: walk.x1 - 20, y1: walk.y1 - 20 }) && !taken.some((t) => over(walk, t))) consider(x, y, yaw, -Math.hypot(x - (room.x0 + room.x1) / 2, y - (room.y0 + room.y1) / 2));
          }
        }
      } else {
        for (const side of ["s", "e", "n", "w"] as const) {
          const flat = side === "s" || side === "n", long = flat ? wide : deep, start = flat ? room.x0 : room.y0;
          // What matters most takes the middle of a wall that has no door. The rest goes towards the corners.
          const shut = holes.some((h) => h.side === side && h.way) ? 0 : 200;
          for (let t = 0; t <= long; t += 15) {
            const off = Math.abs(t - long / 2);
            const x = flat ? start + t : side === "e" ? room.x1 - 3 : room.x0 + 3, y = flat ? (side === "s" ? room.y0 + 3 : room.y1 - 3) : start + t;
            consider(x, y, YAWS[side], (n === 0 ? shut - off : off * 0.4) + chance(`${words} ${n} ${side}`) * 160, side);
          }
        }
      }
      const candidates = found.sort((a, b) => b.worth - a.worth).slice(0, 40);
      const fits = (f: typeof candidates[number], margin: number) => {
        const spots = [...out.spots, ...g.spots.map((s) => { const [dx, dy] = turned(s.x, s.y, f.yaw); return { act: s.act, x: f.x + dx, y: f.y + dy }; })];
        return leavesWay(room, [...taken, f.box], ways, spots, margin);
      };
      const best = candidates.find((f) => fits(f, 1)) ?? candidates.find((f) => fits(f, 0));
      if (!best) {
        tries.shift();
        continue;
      }
      time--;
      taken.push(best.box);
      if (g.tall > 110) tall.push(best.box);
      settle(g, best.x, best.y, best.yaw);
    }
  });
  // Pictures, where a wall is long and nothing tall stands before it.
  const works = ["storage", "laundry", "kitchen", "staff", "security", "bathroom"].includes(use);
  let clocks = works && use !== "bathroom" ? 1 : 0;
  for (const side of ["s", "e", "n", "w"] as const) {
    const flat = side === "s" || side === "n", start = flat ? room.x0 : room.y0, long = flat ? wide : deep, count = Math.floor(long / 260);
    for (let i = 0; i < count; i++) {
      const picture = pick(goods, works ? "clock" : "picture", works ? words : `${words} ${side} ${i}`);
      if (!picture || (works && !clocks)) continue;
      const t = start + (long * (i + 0.5)) / count, x = flat ? t : side === "e" ? room.x1 - picture.size[1] / 2 - 1 : room.x0 + picture.size[1] / 2 + 1, y = flat ? (side === "s" ? room.y0 + picture.size[1] / 2 + 1 : room.y1 - picture.size[1] / 2 - 1) : t;
      const half = picture.size[0] / 2 + 12;
      if (holes.some((h) => h.side === side && t - half < h.to && t + half > h.from) || tall.some((r) => over({ x0: x - half, x1: x + half, y0: y - half, y1: y + half }, r))) continue;
      if (works) clocks--;
      out.puts.push({ role: works ? "clock" : "picture", good: picture, x, y, z: (works ? 215 : 158) - picture.size[2] / 2, yaw: YAWS[side] + (picture.yaw ?? 0) });
    }
  }
  const blocked = [...taken, ...free];
  for (let x = room.x0 + 60; x <= room.x1 - 60; x += 60) for (let y = room.y0 + 60; y <= room.y1 - 60; y += 60) {
    const box = { x0: x - 38, x1: x + 38, y0: y - 38, y1: y + 38 };
    if (!blocked.some((t) => over(box, t))) out.free.push({ x, y });
  }
  return { ...out, spots: out.spots.filter((s) => s.x > room.x0 + 25 && s.x < room.x1 - 25 && s.y > room.y0 + 25 && s.y < room.y1 - 25 && (seated(s.act) || !taken.some((t) => over({ x0: s.x - 18, x1: s.x + 18, y0: s.y - 18, y1: s.y + 18 }, t)))) };
}
const middle = (r: Rect) => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });

/** Whether somebody can still walk from every door to every other, to where people stand and to beside where they sit. */
export function leavesWay(room: Rect, taken: Rect[], ways: Point[], spots: Array<{ act: SiteAct; x: number; y: number }>, margin = 0): boolean {
  const reaches = walkFrom(room, taken, ways, margin);
  return ways.every((p) => reaches(p, 45)) && spots.every((s) => reaches(s, seated(s.act) ? 160 : 50));
}

/** Points reachable from the entrance through the furniture, within the requested distance. */
export function walkFrom(room: Rect, taken: Rect[], ways: Point[], margin = 1): (p: Point, far: number) => boolean {
  if (!ways.length) return () => true;
  // A body is 35 cm to each side, and the map of the ways in the engine, in cells of 10 cm, loses up to 15 more.
  const CELL = 10, BODY = 50, nx = Math.ceil((room.x1 - room.x0) / CELL), ny = Math.ceil((room.y1 - room.y0) / CELL);
  const at = (i: number, j: number) => ({ x: room.x0 + (i + 0.5) * CELL, y: room.y0 + (j + 0.5) * CELL });
  const open = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const p = at(i, j);
    if (p.x - BODY < room.x0 || p.x + BODY > room.x1 || p.y - BODY < room.y0 || p.y + BODY > room.y1) continue;
    // Leave room for the centimetre fractions lost when world positions and turns are rounded.
    if (!taken.some((t) => p.x > t.x0 - BODY - margin && p.x < t.x1 + BODY + margin && p.y > t.y0 - BODY - margin && p.y < t.y1 + BODY + margin)) open[i * ny + j] = 1;
  }
  const near = (p: { x: number; y: number }, far: number, mark: number) => {
    for (let i = Math.max(0, Math.floor((p.x - far - room.x0) / CELL)); i < nx && at(i, 0).x <= p.x + far; i++) for (let j = Math.max(0, Math.floor((p.y - far - room.y0) / CELL)); j < ny && at(0, j).y <= p.y + far; j++) {
      const q = at(i, j);
      if (open[i * ny + j] === mark && Math.hypot(q.x - p.x, q.y - p.y) <= far) return i * ny + j;
    }
    return -1;
  };
  const first = near(ways[0]!, 45, 1);
  if (first < 0) return () => false;
  const next = [first];
  open[first] = 2;
  for (let k; (k = next.pop()) !== undefined; ) {
    const j = k % ny;
    for (const n of [k - ny, k + ny, j ? k - 1 : -1, j < ny - 1 ? k + 1 : -1]) if (open[n] === 1) { open[n] = 2; next.push(n); }
  }
  return (p, far) => near(p, far, 2) >= 0;
}
/** What is done on a seat. */
export const seated = (act: SiteAct) => act === "sit" || act === "eat" || act === "type";

function before(h: Hole, r: Rect, deep: number, more: number): Rect {
  if (h.side === "s") return { x0: h.from - more, x1: h.to + more, y0: r.y0, y1: r.y0 + deep };
  if (h.side === "n") return { x0: h.from - more, x1: h.to + more, y0: r.y1 - deep, y1: r.y1 };
  if (h.side === "w") return { y0: h.from - more, y1: h.to + more, x0: r.x0, x1: r.x0 + deep };
  return { y0: h.from - more, y1: h.to + more, x0: r.x1 - deep, x1: r.x1 };
}
