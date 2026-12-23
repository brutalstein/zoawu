import type { RoomUse, SiteBuilding } from "@zoawu/contracts";
import type { Rect } from "./goods.js";
import type { Hole } from "./room.js";

type P2 = [number, number];
type P3 = [number, number, number];
/** The hole for a door. Its frame takes 12 of it, and somebody who carries a tray has to get through. */
const DOOR = 114;
interface Opening { at: number; wide: number; high: number; sill?: number; kind: "door" | "gap" | "window" | "glass" }
interface Roof { kind: "thatch" | "flat"; at: P2; size: P2; base: number; over?: number; pitch?: number; courses?: number }
/** The drawing that `workers/unreal/house.py` builds: cm from the middle of the house, the ground floor at 0, +y is the front. */
export interface HouseDrawing {
  high: number;
  floors: Array<{ at: P2; size: P2; top?: number; thick?: number; of?: string }>;
  walls: Array<{ a: P2; b: P2; outer?: boolean; thick?: number; low?: number; high?: number; of?: string; bare?: boolean; tops?: P2[]; open?: Opening[] }>;
  posts: Array<{ at: P2; from: number; to: number; wide?: number; of?: string }>;
  beams: Array<{ a: P3; b: P3; wide?: number; tall?: number }>;
  rails: Array<{ a: P2; b: P2; low?: number }>;
  steps: Array<{ at: P3; yaw?: number; drop: number; run?: number; wide?: number; of?: string }>;
  roof?: Roof;
  roofs?: Roof[];
}
export interface HouseRoom { id: string; use: RoomUse | "hall"; z: number; rect: Rect; holes: Hole[] }
export interface HouseDoor { room: string; at: P3; yaw: number; wide: number; high: number }
export interface HouseLayout {
  drawing: HouseDrawing;
  rooms: HouseRoom[];
  doors: HouseDoor[];
  /** How far all of it reaches from the middle, with its decks. */
  reach: Rect;
  storeys: number;
}

export const STOREY = 360, HIGH = 330;
const HALL = 240, FRONT = 620, BACK = 480, DECK = 400, SIDE = 170, BAY = 880, FLIGHT = 716, BROAD = 180, INNER = 12, OUTER = 24;
/** These want the view, and stand open to it when anybody may come in. */
const VIEW = new Set<RoomUse>(["lobby", "living", "dining", "bar", "bedroom", "office", "library", "spa", "gym"]);
const OPEN = new Set<RoomUse>(["lobby", "living", "dining", "bar"]);
const BLIND = new Set<RoomUse>(["storage", "security", "laundry"]);

type Room = SiteBuilding["rooms"][number];
interface Cell { room?: Room; use: RoomUse | "stairs"; wide: number }

function rows(rooms: Room[], stairs: boolean): { front: Cell[]; back: Cell[] } {
  const cell = (room: Room, deep: number): Cell => ({ room, use: room.use, wide: Math.min(1400, Math.max(330, (room.area * 1e4) / deep)) });
  const front = rooms.filter((r) => VIEW.has(r.use)).map((r) => cell(r, FRONT)), back = rooms.filter((r) => !VIEW.has(r.use)).map((r) => cell(r, BACK));
  const long = (row: Cell[]) => row.reduce((sum, c) => sum + c.wide, 0) + (row === back && stairs ? BAY : 0);
  // A row that is much longer gives its smallest room away, or the other would be stretched into halls.
  for (;;) {
    const [more, less] = long(front) > long(back) ? [front, back] : [back, front];
    const least = more.length > 1 ? more.reduce((a, b) => (b.wide <= a.wide ? b : a)) : undefined;
    if (!least || long(more) - long(less) <= least.wide * 1.2) break;
    more.splice(more.indexOf(least), 1);
    less.push({ ...least, wide: least.wide * (more === front ? FRONT / BACK : BACK / FRONT) });
  }
  if (stairs) back.unshift({ use: "stairs", wide: BAY });
  return { front, back };
}

const stretch = (row: Cell[], long: number): Cell[] => {
  const fixed = row.reduce((sum, c) => sum + (c.room ? 0 : c.wide), 0), loose = row.reduce((sum, c) => sum + (c.room ? c.wide : 0), 0);
  return row.map((c) => (c.room ? { ...c, wide: (c.wide / loose) * (long - fixed) } : c));
};

/** How high a hipped roof is over a point: `hipped` in house.py lays it the same way. */
function under(roof: Roof, x: number, y: number): number {
  const tilt = Math.tan(((roof.pitch ?? 34) * Math.PI) / 180), dx = roof.size[0] / 2 - Math.abs(x - roof.at[0]), dy = roof.size[1] / 2 - Math.abs(y - roof.at[1]);
  const [end, side] = roof.size[1] > roof.size[0] ? [dy, dx] : [dx, dy];
  return roof.base + Math.min(side * tilt, ((end + (roof.over ?? 110) * 0.2) * tilt) / 0.8);
}

/** Measures out a house: rooms along a hall, light on every outer wall, a deck all round and more than one way in. */
export function layHouse(building: Pick<SiteBuilding, "rooms" | "roof" | "stands">): HouseLayout {
  const two = building.rooms.some((r) => r.storey > 0) && building.rooms.some((r) => r.storey === 0), storeys = two ? 2 : 1;
  const levels = Array.from({ length: storeys }, (_, s) => rows(two ? building.rooms.filter((r) => r.storey === s) : building.rooms, two));
  const single = storeys === 1 && levels[0]!.front.length + levels[0]!.back.length === 1;
  if (single && levels[0]!.back.length) levels[0]!.front.push(...levels[0]!.back.splice(0));
  const hall = !single;
  const long = Math.round(Math.max(420, ...levels.flatMap((l) => [l.front, l.back].map((row) => row.reduce((sum, c) => sum + c.wide, 0)))));
  const deep = hall ? FRONT + HALL + BACK : FRONT;
  const x0 = -long / 2, x1 = long / 2, y0 = -deep / 2, y1 = deep / 2, hy0 = y0 + BACK, hy1 = hy0 + HALL;
  const water = building.stands === "water", pitch = 34;

  const drawing: HouseDrawing = { high: HIGH, floors: [], walls: [], posts: [], beams: [], rails: [], steps: [] };
  const rooms: HouseRoom[] = [], doors: HouseDoor[] = [];
  const reach: Rect = { x0: x0 - SIDE, y0: y0 - SIDE, x1: x1 + SIDE, y1: y1 + DECK };

  const slab = (r: Rect, top: number, thick = 18, of = "deck") => {
    if (r.x1 - r.x0 > 1 && r.y1 - r.y0 > 1) drawing.floors.push({ at: [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], size: [r.x1 - r.x0, r.y1 - r.y0], top, thick, of });
  };

  levels.forEach((level, s) => {
    const z = s * STOREY, facts = { low: z, high: z + HIGH };
    const line = (a: P2, b: P2, open: Opening[], outer = false) => drawing.walls.push({ a, b, ...facts, ...(outer && { outer }), ...(open.length && { open: open.sort((p, q) => p.at - q.at) }) });
    const south: Opening[] = [], north: Opening[] = [], hallBack: Opening[] = [], hallFront: Opening[] = [];

    const lay = (row: Cell[], front: boolean) => {
      let x = x0;
      const [low, high] = front ? [hall ? hy1 : y0, y1] : [y0, hy0];
      stretch(row, long).forEach((cell, i, all) => {
        const end = i === all.length - 1 ? x1 : x + cell.wide, mid = (x + end) / 2, wide = end - x;
        const rect: Rect = { x0: x + (i ? INNER / 2 : OUTER / 2), x1: end - (i < all.length - 1 ? INNER / 2 : OUTER / 2), y0: low + (front && hall ? INNER / 2 : OUTER / 2), y1: high - (front ? OUTER / 2 : INNER / 2) };
        const holes: Hole[] = [];
        if (i) line([x, low], [x, high], []);
        if (!cell.room) {
          (front ? hallFront : hallBack).push({ at: mid - x0, wide: wide - 80, high: 270, kind: "gap" });
          // The stairs lie along the outer wall, wide enough for two who meet, and arrive at the right end of the bay. A person turns onto them at both ends, so there is room for that.
          if (s === 0) drawing.steps.push({ at: [x + FLIGHT, y0 + 18 + BROAD / 2, STOREY], yaw: 180, drop: STOREY, run: 28, wide: BROAD });
          else drawing.rails.push({ a: [x + 14, y0 + 24 + BROAD], b: [x + FLIGHT, y0 + 24 + BROAD], low: z });
          (front ? north : south).push({ at: mid - x0, wide: 160, high: 130, sill: s ? 100 : 190, kind: "window" });
          x = end;
          return;
        }
        const { room } = cell, shown = room.rule === "public" && OPEN.has(room.use), inner = front ? hallFront : hallBack, outer = front ? north : south;
        const outside = front ? "n" as const : "s" as const, inward = front ? "s" as const : "n" as const;
        const hole = (list: Opening[], side: Hole["side"], at: number, w: number, kind: Opening["kind"], tall: number, sill = 0) => {
          list.push({ at: at - x0, wide: w, high: tall, kind, ...(sill && { sill }) });
          holes.push({ side, from: at - w / 2, to: at + w / 2, way: kind === "gap" || kind === "door" });
          return at - w / 2;
        };
        const leaf = (left: number, y: number, w: number) => doors.push({ room: room.id, at: [left + 6, y, z], yaw: 0, wide: w - 12, high: 209 });

        if (hall) {
          const y = front ? hy1 : hy0;
          if (shown) hole(inner, inward, mid, Math.min(260, wide - 90), "gap", 270);
          else leaf(hole(inner, inward, room.use === "bathroom" ? mid : x + Math.min(wide / 2, 125), DOOR, "door", 215), y, DOOR);
        }
        // Out to the deck: open for all where all may be, a door for a private room, and only glass where a key is asked for.
        const deck = s === 0 || front, wall = front ? y1 : y0;
        if (front && deck && shown) {
          const gap = Math.min(300, wide * 0.45);
          hole(outer, outside, mid, gap, "gap", 265);
          for (const t of [-1, 1]) if (wide / 2 - gap / 2 > 150) hole(outer, outside, mid + t * (gap / 2 + (wide / 2 - gap / 2) / 2), wide / 2 - gap / 2 - 60, "glass", 265);
        } else if (deck && !room.key && !BLIND.has(room.use) && room.use !== "bathroom" && (front || room.use === "kitchen" || room.use === "staff")) {
          leaf(hole(outer, outside, end - 95, DOOR, "door", 215), wall, DOOR);
          if (wide > 330) hole(outer, outside, x + (wide - 150) / 2, Math.min(420, wide - 230), front ? "glass" : "window", front ? 235 : 130, front ? 0 : 100);
        } else hole(outer, outside, mid, front ? Math.min(420, wide - 90) : BLIND.has(room.use) || room.use === "bathroom" ? 90 : Math.min(220, wide - 90), "window", BLIND.has(room.use) || room.use === "bathroom" ? 50 : 140, BLIND.has(room.use) || room.use === "bathroom" ? 190 : 90);
        rooms.push({ id: room.id, use: room.use, z, rect, holes });
        x = end;
      });
    };
    lay(level.front, true);
    if (hall) lay(level.back, false);

    if (hall) {
      line([x0, hy0], [x1, hy0], hallBack);
      line([x0, hy1], [x1, hy1], hallFront);
      const wide = 130, end: Opening = s === 0 ? { at: 0, wide, high: 235, kind: "gap" } : { at: 0, wide: 110, high: 140, sill: 90, kind: "window" };
      line([x0, y0], [x0, y1], [{ ...end, at: hy0 + HALL / 2 - y0 }], true);
      line([x1, y0], [x1, y1], [{ ...end, at: hy0 + HALL / 2 - y0 }], true);
      const holes: Hole[] = [
        ...hallBack.map((o): Hole => ({ side: "s", from: x0 + o.at - o.wide / 2, to: x0 + o.at + o.wide / 2, way: true })),
        ...hallFront.map((o): Hole => ({ side: "n", from: x0 + o.at - o.wide / 2, to: x0 + o.at + o.wide / 2, way: true })),
        ...(["e", "w"] as const).map((side): Hole => ({ side, from: hy0 + 40, to: hy1 - 40, way: true })),
      ];
      rooms.push({ id: "", use: "hall", z, rect: { x0: x0 + OUTER / 2, x1: x1 - OUTER / 2, y0: hy0 + INNER / 2, y1: hy1 - INNER / 2 }, holes });
    } else {
      line([x0, y0], [x0, y1], [], true);
      line([x1, y0], [x1, y1], [], true);
    }
    line([x0, y0], [x1, y0], south, true);
    line([x0, y1], [x1, y1], north, true);

    const whole: Rect = { x0: x0 - 12, y0: y0 - 12, x1: x1 + 12, y1: y1 + 12 };
    if (s === 0) slab(whole, 0, 20, "floor");
    else {
      // Round the hole of the stairs, and smooth white from below.
      const gap: Rect = { x0: x0 + 12, y0: y0 + 12, x1: x0 + FLIGHT, y1: y0 + 20 + BROAD };
      for (const [top, thick, of] of [[z, 14, "floor"], [z - 14, 16, "wall"]] as const) {
        slab({ ...whole, y0: gap.y1 }, top, thick, of);
        slab({ ...whole, y1: gap.y1, x0: gap.x1 }, top, thick, of);
      }
      slab({ x0: x0 - SIDE, x1: x1 + SIDE, y0: y1 + 12, y1: y1 + DECK }, z - 2, 24);
      const r = { l: x0 - SIDE + 8, r: x1 + SIDE - 8, f: y1 + DECK - 8, b: y1 + 20 };
      drawing.rails.push({ a: [r.l, r.b], b: [r.l, r.f], low: z }, { a: [r.l, r.f], b: [r.r, r.f], low: z }, { a: [r.r, r.f], b: [r.r, r.b], low: z });
      for (const t of [r.l, r.r]) drawing.rails.push({ a: [t < 0 ? r.l : x1 + 14, r.b], b: [t < 0 ? x0 - 14 : r.r, r.b], low: z });
    }
  });

  // The deck, what carries it, and the ways off it.
  slab({ x0: reach.x0, x1: reach.x1, y0: y1 + 12, y1: reach.y1 }, -2, 14);
  slab({ x0: reach.x0, x1: reach.x1, y0: reach.y0, y1: y0 - 12 }, -2, 14);
  slab({ x0: reach.x0, x1: x0 - 12, y0: y0 - 12, y1: y1 + 12 }, -2, 14);
  slab({ x0: x1 + 12, x1: reach.x1, y0: y0 - 12, y1: y1 + 12 }, -2, 14);
  const top = (storeys - 1) * STOREY + HIGH, edge = reach.y1 - 16, along = Math.max(1, Math.round((reach.x1 - reach.x0) / 480));
  for (let i = 0; i <= along; i++) {
    const x = reach.x0 + 16 + ((reach.x1 - reach.x0 - 32) * i) / along;
    drawing.posts.push({ at: [x, edge], from: 0, to: top, wide: 18 });
    if (water) for (const y of [reach.y0 + 20, 0, edge]) drawing.posts.push({ at: [x, y], from: -520, to: -16, wide: 26 });
  }
  drawing.beams.push({ a: [reach.x0, edge, top - 12], b: [reach.x1, edge, top - 12], wide: 16, tall: 24 });
  if (water) {
    const { x0: l, x1: r, y0: b, y1: f } = reach, i = 8;
    drawing.rails.push({ a: [l + i, b + i], b: [-110, b + i] }, { a: [110, b + i], b: [r - i, b + i] }, { a: [l + i, b + i], b: [l + i, f - i] }, { a: [r - i, b + i], b: [r - i, f - i] }, { a: [l + i, f - i], b: [r / 2 - 95, f - i] }, { a: [r / 2 + 95, f - i], b: [r - i, f - i] });
    drawing.steps.push({ at: [r / 2, f, -2], yaw: 90, drop: 300, wide: 170 });
  } else {
    slab({ x0: x0 - 14, y0: y0 - 14, x1: x1 + 14, y1: y1 + 14 }, -20, 90, "stone");
    slab({ x0: reach.x0 + 14, y0: reach.y0 + 14, x1: reach.x1 - 14, y1: reach.y1 - 14 }, -16, 60, "stone");
    drawing.steps.push({ at: [0, reach.y1, -2], yaw: 90, drop: 46, run: 36, wide: 420 }, { at: [0, reach.y0, -2], yaw: -90, drop: 46, run: 36, wide: 200 });
    if (hall) for (const t of [-1, 1]) drawing.steps.push({ at: [t * reach.x1, hy0 + HALL / 2, -2], yaw: t > 0 ? 0 : 180, drop: 46, run: 36, wide: 200 });
  }
  const roof: Roof = building.roof === "thatch"
    ? { kind: "thatch", at: [0, (DECK - SIDE) / 2], size: [long + 2 * SIDE - 40, deep + DECK + SIDE - 40], base: top, over: 110, pitch }
    : { kind: "flat", at: [0, (DECK - 20) / 2], size: [long, deep + DECK - 20], base: top, over: 110, pitch };
  drawing.roof = roof;
  if (building.roof === "thatch") {
    // The straw covers the decks too, so every wall under it goes up to it. Rooms that are not open have a ceiling.
    for (const w of drawing.walls.filter((w) => w.high === top)) {
      const wide = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), steps = Math.max(1, Math.ceil(wide / 25));
      const tops = Array.from({ length: steps + 1 }, (_, i): P2 => [(wide * i) / steps, Math.round((under(roof, w.a[0] + ((w.b[0] - w.a[0]) * i) / steps, w.a[1] + ((w.b[1] - w.a[1]) * i) / steps) - 20) * 10) / 10]);
      drawing.walls.push({ a: w.a, b: w.b, ...(w.outer && { outer: true }), bare: true, low: top, tops: tops.filter((t, i) => !i || i === steps || Math.abs(tops[i - 1]![1] + tops[i + 1]![1] - 2 * t[1]) > 0.5) });
    }
    const up = (storeys - 1) * STOREY;
    for (const r of rooms) if (r.z === up && !(OPEN.has(r.use as RoomUse) && r.holes.some((h) => h.side === "n" && h.way && h.to - h.from > 150))) slab({ x0: r.rect.x0 - 12, x1: r.rect.x1 + 12, y0: r.rect.y0 - 12, y1: r.rect.y1 + 12 }, top + 3, 3, "ceiling");
  }
  return { drawing, rooms, doors, reach, storeys };
}
