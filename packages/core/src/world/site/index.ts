import {
  MissionSchema,
  SITE_SIDES,
  WorldRecipeSchema,
  type Mission,
  type MissionThing,
  type SiteAct,
  type SitePlan,
  type WorldPiece,
  type WorldRecipe,
} from "@zoawu/contracts";
import { Land, type LandShape } from "../land.js";
import { OrchestratorError } from "../../orchestration/orchestrator.js";
import { chance, footprint, over, pick, turned, type Good, type Goods, type Rect } from "./goods.js";
import { groundSize, layGround } from "./ground.js";
import { layHouse, type HouseDrawing, type HouseLayout } from "./house.js";
import { furnish, handy, holders, seated, walkFrom, type Furnished } from "./room.js";

export type { Good, Goods } from "./goods.js";
type P2 = [number, number];
type P3 = [number, number, number];
type Grow = Extract<WorldPiece, { what: "grow" }>;

/** How a kind of land looks: data, so another climate is another entry. */
export interface SiteLook {
  layers: Record<"sand" | "soil" | "rock", string>;
  tone: P3;
  of: Record<string, { surface: string; tile?: number; tone?: P3 }>;
  growth: Array<Pick<Grow, "every" | "bare" | "between" | "kinds">>;
  /** How far out the water is shallow. */
  lagoon?: number;
  /** How far red, green and blue light come through the water, in cm. Without it: a warm, clear sea. */
  clear?: P3;
  /** Rows of what a pitched roof is laid with: few of straw, many of tiles. */
  courses?: number;
}

/** The leaf of a door, made by the house maker with its hinge at 0. */
export const LEAF = "/Game/Zoawu/Worlds/Houses/Leaf";

/** A frame somewhere on the land: turned so that its +y looks out to sea. */
class Frame {
  readonly yaw: number;
  constructor(readonly x: number, readonly y: number, readonly out: number, public z = 0) {
    this.yaw = (out * 180) / Math.PI - 90;
  }
  at(x: number, y: number, z = 0): P3 {
    const [dx, dy] = turned(x, y, this.yaw);
    return [round(this.x + dx), round(this.y + dy), round(this.z + z)];
  }
}
const round = (n: number) => Math.round(n * 10) / 10;

/** Houses in a row along a jetty: from the first to the way, from one to the next, from the way to their back. */
const ROW = { first: 700, step: 1900, off: 520 };
function rowed(b: SitePlan["buildings"][number], r: Rect): Rect {
  if (b.stands !== "water" || b.row < 2) return r;
  const wide = ROW.off - r.y0 + r.y1;
  return { x0: -wide, x1: wide, y0: r.y0 - ROW.first - ROW.step * Math.ceil((b.row - 1) / 2) + ROW.step - r.x1 - 100, y1: r.y1 };
}

/** Of what stands in the water, over the sea. */
const DECK_HIGH = 170;

interface Lot { id: string; frame: Frame; reach: Rect; water: boolean; poly260: P2[]; poly200: P2[] }
const corners = (f: Frame, r: Rect, more = 0): P2[] =>
  ([[r.x0 - more, r.y0 - more], [r.x1 + more, r.y0 - more], [r.x1 + more, r.y1 + more], [r.x0 - more, r.y1 + more]] as P2[]).map(([x, y]) => f.at(x, y).slice(0, 2) as P2);
function apart(a: P2[], b: P2[]): boolean {
  for (const shape of [a, b]) for (let i = 0; i < 4; i++) {
    const [px, py] = shape[i]!, [qx, qy] = shape[(i + 1) % 4]!, nx = qy - py, ny = px - qx;
    const along = (s: P2[]) => s.map(([x, y]) => x * nx + y * ny);
    const [p, q] = [along(a), along(b)];
    if (Math.max(...p) < Math.min(...q) || Math.max(...q) < Math.min(...p)) return true;
  }
  return false;
}

/** What is wrong with a plan before anything is measured, in words for whoever wrote it. */
export function checkSite(plan: SitePlan): string[] {
  const wrong: string[] = [];
  const rooms = plan.buildings.flatMap((b) => b.rooms.map((r) => r.id));
  const places = [...rooms, ...plan.grounds.map((g) => g.id)];
  const twice = (what: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) wrong.push(`Two ${what} are called ${id}.`);
      seen.add(id);
    }
  };
  twice("places", [...places, ...plan.buildings.map((b) => b.id)]);
  twice("people", plan.people.map((p) => p.id));
  twice("things", plan.things.map((t) => t.id));
  twice("outfits", plan.outfits.map((o) => o.id));
  twice("stories", plan.stories.map((s) => s.id));
  twice("goals", plan.goals.map((g) => g.id));
  const known = new Set(places);
  const peopleById = new Map(plan.people.map((p) => [p.id, p]));
  const place = (who: string, id: string) => { if (!known.has(id)) wrong.push(`${who}: there is no room or ground called ${id}.`); };
  if (!plan.grounds.some((g) => g.id === plan.hero.start)) wrong.push(`The player starts at ${plan.hero.start}, which is no ground.`);
  for (const p of plan.people) {
    for (const stop of p.round) place(p.id, stop.in);
    if (!p.round.length && !p.guards) wrong.push(`${p.id} has no round and guards nobody.`);
    if (p.guards) {
      if (!peopleById.has(p.guards)) wrong.push(`${p.id}: there is no person called ${p.guards}.`);
      else if (p.guards === p.id) wrong.push(`${p.id} cannot guard themselves.`);
      else {
        const seen = new Set([p.id]);
        for (let at: string | undefined = p.guards; at; at = peopleById.get(at)?.guards || undefined) {
          if (seen.has(at)) {
            wrong.push(`${p.id} is in a guard loop.`);
            break;
          }
          seen.add(at);
        }
      }
    }
  }
  const targetActs = new Set(plan.people.filter((p) => p.role === "target").flatMap((p) => p.round.map((s) => `${s.in}\0${s.act}`)));
  for (const t of plan.things) {
    place(t.id, t.in);
    if (t.kind === "trap" && !targetActs.has(`${t.in}\0${t.by}`)) wrong.push(`${t.id}: no target ever does "${t.by}" in ${t.in}.`);
  }
  for (const s of plan.stories) for (const step of s.steps) {
    if (!step.who) continue;
    const who = peopleById.get(step.who);
    if (!who) wrong.push(`${s.id}: there is no person called ${step.who}.`);
    else if (!who.round.some((r) => r.in === step.in && r.act === step.act)) wrong.push(`${s.id}: "${step.act}" in ${step.in} is no stop on the round of ${step.who}.`);
  }
  if (!plan.things.some((t) => t.kind === "exit" && !t.needs)) wrong.push("There is no exit that needs nothing.");
  return [...wrong, ...lockedAway(plan)];
}

/** What nobody can ever get to: a key that lies behind its own door, or behind another whose key lies behind the first. */
function lockedAway(plan: SitePlan): string[] {
  const keys = new Map(plan.buildings.flatMap((b) => b.rooms).filter((r) => r.key).map((r) => [r.id, r.key]));
  const had = new Set(plan.hero.start_with);
  const carried = new Set(plan.people.flatMap((p) => p.carries));
  const peopleById = new Map(plan.people.map((p) => [p.id, p]));
  const thingById = new Map(plan.things.map((t) => [t.id, t]));
  const open = (place: string) => !keys.has(place) || had.has(keys.get(place)!);
  const reachesOpen = (p: SitePlan["people"][number], seen = new Set<string>()): boolean => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    if (p.round.length) return p.round.some((s) => open(s.in));
    const charge = peopleById.get(p.guards);
    return !charge || reachesOpen(charge, seen);
  };
  for (let before = -1; before !== had.size;) {
    before = had.size;
    for (const t of plan.things) if (!carried.has(t.id) && open(t.in) && (!t.needs || had.has(t.needs))) had.add(t.id);
    // Whoever carries something comes out with it, unless their whole round (or their charge's round) is behind locked doors.
    for (const p of plan.people) if (reachesOpen(p)) for (const id of p.carries) {
      const thing = thingById.get(id);
      if (!thing?.needs || had.has(thing.needs)) had.add(id);
    }
  }
  const there = new Set(plan.things.map((t) => t.id));
  const wanted = new Map<string, string>();
  for (const [room, key] of keys) wanted.set(key, `the door of ${room}`);
  for (const t of plan.things) if (t.needs) wanted.set(t.needs, t.id);
  for (const s of plan.stories) for (const { when } of s.steps) if (/^(has|used):/.test(when)) wanted.set(when.split(":")[1]!, s.id);
  for (const g of plan.goals) if (!g.optional && /^(has|used):/.test(g.when)) wanted.set(g.when.split(":")[1]!, g.id);
  return [...wanted].filter(([id]) => there.has(id) && !had.has(id)).map(([id, by]) => `${by}: nobody can ever get to ${id}, because it lies behind a lock whose key lies behind it too.`);
}

const THING_ROLES: Partial<Record<MissionThing["kind"], string>> = { key: "phone", poison: "vase", tool: "basket", clue: "books", outfit: "basket", container: "wardrobe" };
const SMALL: Partial<Record<MissionThing["kind"], number>> = { poison: 0.45, tool: 0.6 };

/**
 * Clothes that a story has the player put on are good for what it sends them to do in them, whatever the plan says:
 * they may be worn where that is, the target does not see through them, nor does whoever carries what the story wants next,
 * and of the others only every third who would.
 */
function wearable(plan: SitePlan): SitePlan {
  const more = new Map<string, Set<string>>(), all = new Set<string>(), fooled = new Map<string, Set<string>>();
  const note = (to: Map<string, Set<string>>, key: string, outfit: string) => void to.set(key, (to.get(key) ?? new Set()).add(outfit));
  const thingsById = new Map(plan.things.map((t) => [t.id, t]));
  const carriersByThing = new Map<string, string[]>();
  for (const p of plan.people) for (const id of p.carries) {
    const list = carriersByThing.get(id) ?? [];
    list.push(p.id);
    carriersByThing.set(id, list);
  }
  for (const { steps } of plan.stories) {
    let worn = "";
    for (const { when } of steps) {
      const [what, id = ""] = when.split(":"), thing = thingsById.get(id);
      if (what === "wears") all.add((worn = id));
      else if (worn && thing) {
        note(more, thing.in, worn);
        if (what === "has") for (const pid of carriersByThing.get(id) ?? []) note(fooled, pid, worn);
      }
    }
  }
  const people = plan.people.map((p) => ({ ...p, knows: p.knows.filter((o) => !(p.role === "target" ? all : fooled.get(p.id))?.has(o)) }));
  // Who stays close to somebody looks closest, then other guards.
  const keen = (p: SitePlan["people"][number]) => (p.guards ? 0 : p.role === "guard" ? 1 : 2);
  for (const outfit of all) {
    const knowing = people.filter((p) => p.knows.includes(outfit)).sort((a, b) => keen(a) - keen(b));
    for (const p of knowing.slice(Math.ceil(knowing.length / 3))) p.knows = p.knows.filter((o) => o !== outfit);
  }
  const open = <T extends { id: string; allows: string[] }>(at: T): T => ({ ...at, allows: [...new Set([...at.allows, ...(more.get(at.id) ?? [])])] });
  return { ...plan, people, buildings: plan.buildings.map((b) => ({ ...b, rooms: b.rooms.map(open) })), grounds: plan.grounds.map(open) };
}

/** Measures a plan out: the place with everything in it, and the mission that is played there. */
export function buildSite(written: SitePlan, place: string, look: SiteLook, goods: Goods): { recipe: WorldRecipe; mission: Mission } {
  const wrong = checkSite(written), plan = wearable(written);
  if (wrong.length) throw new OrchestratorError("SITE_BROKEN", wrong.join("\n"));

  const seed = 1 + Math.floor(chance(plan.title) * 1e6);
  const houses = plan.buildings.map((b) => ({ b, layout: layHouse(b) }));
  const measure = (metres: number) => {
    const size = metres * 100;
    const shape: LandShape & { flat: NonNullable<LandShape["flat"]> } = { at: [0, 0, 0], size: [size, size * 0.72], seed, high: 220 + plan.land.hills * 900, beach: 2500, lagoon: look.lagoon ?? 9000, wild: 0.55, flat: [] };
    const bare = new Land(shape);
    const lots: Lot[] = [];

    /** The nearest free lot to the side that is asked for, at the line where `fits` begins to hold on the way to the sea. */
    const settle = (id: string, side: string, reach: Rect, kind: "inland" | "beach" | "water" | "edge"): Frame => {
      const want = (SITE_SIDES.indexOf(side as (typeof SITE_SIDES)[number]) * Math.PI) / 4;
      for (const deeper of [0, 1, 2]) for (let turn = 0; turn <= 60; turn++) {
        const out = want + (turn % 2 ? 1 : -1) * Math.ceil(turn / 2) * 0.052;
        const goal = { water: -900 - deeper * 900, beach: 1500 + deeper * 1800, inland: 6500 - deeper * 1500, edge: 500 }[kind];
        const probe = kind === "water" || kind === "edge" ? reach.y0 : reach.y1;
        let r = size * 0.62;
        while (r > 0 && bare.shore((r + probe) * Math.cos(out), (r + probe) * Math.sin(out)) < goal) r -= 100;
        const frame = new Frame(r * Math.cos(out), r * Math.sin(out), out);
        // What stands in the water has a way to dry land, and that takes room too.
        let back = reach.y0;
        if (kind === "water" || kind === "edge") while (back > reach.y0 - 14_000 && bare.height(...(frame.at(0, back).slice(0, 2) as P2)) < DECK_HIGH - 22) back -= 100;
        const whole = { ...reach, y0: back }, mine = corners(frame, whole, 260);
        if (r <= 0 && kind !== "inland") continue;
        if (kind === "water" && corners(frame, reach).some(([x, y]) => bare.shore(x, y) > -350)) continue;
        if ((kind === "beach" || kind === "inland") && corners(frame, reach).some(([x, y]) => bare.shore(x, y) < 700)) continue;
        if (lots.some((lot) => !apart(mine, lot.poly260))) continue;
        lots.push({ id, frame, reach: whole, water: kind === "water" || kind === "edge", poly260: mine, poly200: corners(frame, whole, 200) });
        return frame;
      }
      throw new OrchestratorError("SITE_FULL", `There is no room for ${id} on land of ${metres} m. Build less.`);
    };

    const homes = new Map<string, Frame>();
    // What the sea decides is placed first; what may stand anywhere fills in.
    const order = { water: 0, beach: 1, inland: 2 };
    for (const { b, layout } of [...houses].sort((p, q) => order[p.b.stands] - order[q.b.stands])) homes.set(b.id, settle(b.id, b.side, rowed(b, layout.reach), b.stands));
    for (const g of plan.grounds) {
      const [w, d] = groundSize(g.use);
      homes.set(g.id, settle(g.id, g.side, { x0: -w / 2, x1: w / 2, y0: -d / 2, y1: d / 2 }, g.use === "dock" ? "edge" : g.use === "yard" || g.use === "garden" ? "inland" : "beach"));
    }
    return { size, shape, bare, lots, homes };
  };
  // Land that is larger than what is built on it needs is only a long walk, so the plan says no more than the most.
  let fit: ReturnType<typeof measure> | undefined;
  for (let metres = 280; !fit; metres += 40) {
    try {
      const first = measure(metres);
      const want = Math.max(Math.min(plan.land.size, metres * 1.45), metres);
      fit = want === metres ? first : measure(want);
    } catch (error) {
      if (metres >= 1200) throw error;
    }
  }
  const { size, shape, bare, lots, homes } = fit;

  for (const lot of lots) {
    const { frame: f, reach: r } = lot;
    if (lot.water) { f.z = DECK_HIGH; continue; }
    const pts = [...corners(f, r), [f.x, f.y] as P2].map(([x, y]) => bare.height(x, y));
    const high = Math.max(110, pts.reduce((a, b) => a + b, 0) / pts.length), [x, y] = f.at((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
    f.z = round(high);
    shape.flat.push({ at: [x, y], size: [r.x1 - r.x0 + 240, r.y1 - r.y0 + 240], high: f.z, yaw: round(f.yaw), soft: 1000 });
  }
  const land = new Land(shape);
  // What the game itself lays out or hides has to be a mesh that it can name.
  const meshes: Goods = Object.fromEntries(Object.entries(goods).map(([role, of]) => [role, of.filter((good) => good.asset)]));

  const pieces: WorldPiece[] = [];
  const names = new Set<string>();
  const zoneIds = new Set([...plan.buildings.flatMap((b) => b.rooms.map((r) => r.id)), ...plan.grounds.map((g) => g.id)]);
  const thingIds = new Set(plan.things.map((t) => t.id));
  const unique = (words: string, reserved?: ReadonlySet<string>) => {
    const base = words.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34);
    let id = base;
    for (let n = 2; names.has(id) || reserved?.has(id); n++) id = `${base}-${n}`;
    names.add(id);
    return id;
  };
  const name = (words: string) => unique(words);
  const rows = <R extends object>(roof: R): R => (look.courses ? { ...roof, courses: look.courses } : roof);
  const tiled = (drawing: HouseDrawing): HouseDrawing => ({ ...drawing, ...(drawing.roof && { roof: rows(drawing.roof) }), ...(drawing.roofs && { roofs: drawing.roofs.map(rows) }) });
  const drawn = (id: string, f: Frame, drawing: HouseDrawing, z = 0) => pieces.push({ id: name(id), what: "house", at: f.at(0, 0, z), turn: [0, round(f.yaw), 0], drawing: tiled(drawing) as never, of: look.of });
  const lay = (id: string, f: Frame, stuff: Furnished, z: number) => {
    for (const p of stuff.puts) {
      const { good } = p, stands = { id: name(`${id} ${p.role}`), at: f.at(p.x, p.y, z + p.z), turn: [0, round(p.yaw + f.yaw), 0] as [number, number, number] };
      pieces.push(good.scan ? { ...stands, what: "scan", scan: good.scan } : { ...stands, what: "asset", asset: good.asset!, bounds: good.yaw && good.yaw % 180 ? [good.size[1], good.size[0], good.size[2]] : good.size });
    }
    if (stuff.wares.length) {
      const kinds = [...new Set(stuff.wares.map((w) => w.good))];
      const kindIndex = new Map(kinds.map((g, i) => [g, i]));
      pieces.push({ id: name(`${id} wares`), what: "wares", at: f.at(0, 0, z), turn: [0, round(f.yaw), 0], kinds: kinds.map(({ asset, scan }) => (scan ? { scan } : { asset })), set: stuff.wares.map((w) => [kindIndex.get(w.good)!, round(w.x), round(w.y), round(w.z), round(w.yaw)]) });
    }
    for (const l of stuff.lamps) pieces.push({ id: name(`${id} light`), what: "light", light: "bulb", at: f.at(l.x, l.y, z + l.z), lumens: l.lumens, kelvin: l.kelvin, reach: l.lumens < 500 ? 450 : 900 });
  };

  // What an agent brings along is on them, also where a plan lays it at their feet.
  const startWith = [...new Set([...plan.hero.start_with, ...plan.things.filter((t) => ["pistol", "wire", "coin"].includes(t.kind) && t.in === plan.hero.start).map((t) => t.id)])].slice(0, 8);
  const mission: Mission = {
    title: plan.title, place, briefing: plan.briefing,
    hero: { person: "hero", name: plan.hero.name, outfit: plan.hero.outfit, look: plan.hero.look },
    start: { at: [0, 0, 0], yaw: 0 },
    start_with: startWith,
    outfits: plan.outfits,
    zones: [], spots: [], people: [], things: [], stories: [], paths: [], goals: plan.goals.map((g) => ({ ...g, when: g.when as Mission["goals"][number]["when"] })),
  };

  /** Everything that a room or a ground offers to those who are in it. */
  interface Here { frame: Frame; z: number; stuff: Furnished; holders: ReturnType<typeof holders>; used: Set<object>; reaches: ReturnType<typeof walkFrom>; targets: Array<{ at: { x: number; y: number }; far: number }>; }
  const here = new Map<string, Here>();
  const remember = (id: string, frame: Frame, z: number, stuff: Furnished, hiding = holders(stuff)) => here.set(id, {
    frame, z, stuff, holders: hiding, used: new Set(), reaches: walkFrom(stuff.room, stuff.taken, stuff.ways), targets: stuff.ways.map((at) => ({ at, far: 45 })),
  });
  const zone = (id: string, label: string, f: Frame, r: Rect, z: number, high: number, rule: Mission["zones"][number]["rule"], allows: string[]) => {
    mission.zones.push({ id, name: label, at: f.at((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, z), size: [round(r.x1 - r.x0), round(r.y1 - r.y0), high], yaw: round(f.yaw), rule, allows });
  };

  const paths: Array<{ a: P2; b: P2; wide: number }> = [];
  /** Where a path may come to each place. The shortest is laid. */
  const ways: P2[][] = [];
  const ends = (f: Frame, ...at: P2[]) => ways.push(at.map(([x, y]) => f.at(x, y).slice(0, 2) as P2));
  const clear: NonNullable<Grow["clear"]> = [];
  const FLOOR = 46;
  for (const { b, layout } of houses) {
    const f = homes.get(b.id)!, up = b.stands === "water" ? 0 : FLOOR;
    drawn(b.id, f, layout.drawing, up);
    houseRooms(b, layout, f, up);
    if (b.stands !== "water") continue;
    const spurs: HouseDrawing["floors"] = [];
    for (let i = 0; i < b.row - 1; i++) {
      // The others stand on both sides of the way, and look away from it.
      const s = i % 2 ? 1 : -1, y = layout.reach.y0 - ROW.first - ROW.step * Math.floor(i / 2), x = s * (ROW.off - layout.reach.y0), [ax, ay] = f.at(x, y);
      const other = new Frame(ax, ay, f.out - (s * Math.PI) / 2, f.z);
      drawn(`${b.id} ${i + 2}`, other, { ...layout.drawing, walls: layout.drawing.walls });
      for (const r of layout.rooms) if (r.use !== "hall") lay(`${b.id} ${i + 2}`, other, furnish(r.use, r.rect, r.holes, goods, `${plan.title} ${r.id} ${i}`), r.z);
      spurs.push({ at: [s * (105 + (ROW.off - 105) / 2), y], size: [ROW.off - 105 + 12, 190], top: -3, thick: 12, of: "deck" });
    }
    jetty(b.id, f, layout.reach.y0, spurs);
  }

  function houseRooms(b: SitePlan["buildings"][number], layout: HouseLayout, f: Frame, up: number) {
    const roomById = new Map(b.rooms.map((x) => [x.id, x]));
    const shut = b.rooms.every((r) => r.rule !== "public"), everyone = [...new Set(b.rooms.flatMap((r) => r.allows))];
    const h = layout.rooms.filter((r) => r.use === "hall");
    for (const r of h) if (shut) zone(unique(`${b.id} hall ${r.z ? "up" : ""}`, zoneIds), b.name, f, r.rect, up + r.z, 330, "private", everyone);
    for (const r of layout.rooms) {
      if (r.use === "hall") {
        const wide = r.rect.x1 - r.rect.x0;
        lay(name(`${b.id} hall ${r.z ? "up" : "down"}`), f, furnish("hall", r.rect, r.holes, goods, `${plan.title} ${b.id} ${r.z}`), up + r.z);
        for (let i = 0, n = Math.max(1, Math.round(wide / 520)); i < n; i++) {
          const at = f.at(r.rect.x0 + (wide * (i + 0.5)) / n, (r.rect.y0 + r.rect.y1) / 2, up + r.z + 285);
          pieces.push({ id: name(`${b.id} hall light`), what: "light", light: "bulb", at, lumens: 900, kelvin: 4700, reach: 800 });
        }
        continue;
      }
      const room = roomById.get(r.id)!;
      const hide = plan.things.filter((t) => t.kind === "container" && t.in === r.id).length, set = (more: number) => furnish(r.use, r.rect, r.holes, goods, `${plan.title} ${r.id}`, more);
      const usual = set(0), stuff = holders(usual).length < hide ? set(hide) : usual;
      const mid = { x: (r.rect.x0 + r.rect.x1) / 2, y: (r.rect.y0 + r.rect.y1) / 2 }, pendant = pick(goods, "pendant", r.id);
      if (pendant) stuff.puts.push({ role: "pendant", good: pendant, x: mid.x, y: mid.y, z: 332 - pendant.size[2], yaw: 0 });
      stuff.lamps.push({ ...mid, z: 332 - (pendant?.size[2] ?? 20) - 12, lumens: r.use === "kitchen" || r.use === "security" ? 1700 : 1100, kelvin: r.use === "kitchen" || r.use === "security" ? 5200 : 4600 });
      lay(r.id, f, stuff, up + r.z);
      zone(r.id, room.name, f, r.rect, up + r.z, 330, room.rule, room.allows);
      names.add(r.id);
      remember(r.id, f, up + r.z, stuff);
    }
    for (const d of layout.doors) {
      const room = roomById.get(d.room)!;
      mission.things.push({ id: unique(`${d.room} door`, thingIds), name: room.name, kind: "door", at: f.at(d.at[0], d.at[1], up + d.at[2]), yaw: round(d.yaw + f.yaw), mesh: LEAF, scale: 1, ...(room.key && { needs: room.key }), does: "", illegal: false, count: 1, silenced: false, says: "", size: [d.wide, 5, d.high] });
    }
    const r = layout.reach;
    if (b.stands !== "water") ends(f, [0, r.y0 - 120], [0, r.y1 + 120], [r.x0 - 120, 0], [r.x1 + 120, 0]);
  }

  /** Planks from the back of a house in the water to where the beach is as high as they are. */
  function jetty(id: string, f: Frame, back: number, spurs: HouseDrawing["floors"]) {
    let end = back;
    while (end > back - 12_000) {
      const [x, y] = f.at(0, end);
      if (land.height(x, y) > f.z - 22) break;
      end -= 50;
    }
    const long = back - end + 60, y = back - long / 2, posts: HouseDrawing["posts"] = [], rails: HouseDrawing["rails"] = [];
    for (let at = back - 60; at > end; at -= 380) for (const x of [-92, 92]) posts.push({ at: [x, at], from: -700, to: -12, wide: 20 });
    for (const x of [-98, 98]) rails.push({ a: [x, back + 4], b: [x, back - long * 0.6] });
    drawn(`${id} jetty`, f, { high: 300, floors: [{ at: [0, y], size: [210, long], top: -3, thick: 12, of: "deck" }, ...spurs], walls: [], posts, beams: [], rails, steps: [] });
    ends(f, [0, end - 40]);
    clear.push({ at: f.at(0, y).slice(0, 2) as P2, size: [700, long + 400], yaw: round(f.yaw) });
  }

  for (const g of plan.grounds) {
    const f = homes.get(g.id)!, layout = layGround(g.use, goods, `${plan.title} ${g.id}`), [w, d] = layout.size;
    const lift = g.use === "bar" || g.use === "dining" ? 34 : 0;
    if (layout.drawing) drawn(g.id, f, layout.drawing, lift);
    lay(g.id, f, layout, lift);
    names.add(g.id);
    zone(g.id, g.name, f, { x0: -w / 2, x1: w / 2, y0: -d / 2, y1: d / 2 }, -60, 700, g.rule, g.allows);
    remember(g.id, f, lift, layout, layout.puts.filter((p) => p.role === "wardrobe" || p.role === "rack"));
    if (g.use === "dock") {
      let end = -d / 2;
      while (end > -d / 2 - 6000 && land.height(...(f.at(0, end).slice(0, 2) as P2)) < f.z - 22) end -= 50;
      const long = -d / 2 - end + 40;
      if (long > 60) drawn(`${g.id} jetty`, f, { high: 300, floors: [{ at: [0, -d / 2 - long / 2], size: [240, long], top: 0, thick: 12, of: "deck" }], walls: [], posts: [{ at: [-105, -d / 2 - 20], from: -500, to: -12, wide: 20 }, { at: [105, -d / 2 - 20], from: -500, to: -12, wide: 20 }], beams: [], rails: [], steps: [] });
      ends(f, [0, end - 60]);
      clear.push({ at: f.at(0, -d / 2 - long / 2).slice(0, 2) as P2, size: [700, long + 400], yaw: round(f.yaw) });
    } else ends(f, [0, -d / 2 - 60], [0, d / 2 + 60], [-w / 2 - 60, 0], [w / 2 + 60, 0]);
  }

  // One path round the land behind everything, and one from it to each place.
  const ring: P2[] = [];
  for (let i = 0; i < 48; i++) {
    const out = (i * Math.PI) / 24;
    let r = size * 0.5;
    while (r > 0 && bare.shore(r * Math.cos(out), r * Math.sin(out)) < Math.min(5200, size * 0.13)) r -= 100;
    // Round what stands in the way, on the side that is nearer and still dry.
    const at = (far: number): P2 => [far * Math.cos(out), far * Math.sin(out)];
    const bars = (p: P2) => lots.some((lot) => !lot.water && !apart([p, p, p, p], lot.poly200));
    const step = Array.from({ length: 80 }, (_, n) => (n % 2 ? -1 : 1) * Math.ceil(n / 2) * 100).find((s) => !bars(at(r + s)) && bare.shore(...at(r + s)) > 1500) ?? 0;
    const p = at(r + step);
    ring.push(p);
  }
  ring.forEach((a, i) => paths.push({ a: a.map(round) as P2, b: ring[(i + 1) % ring.length]!.map(round) as P2, wide: 240 }));
  for (const from of ways) {
    const [near] = from.flatMap((end) => ring.map((p) => ({ end, p, far: Math.hypot(p[0] - end[0], p[1] - end[1]) }))).sort((a, b) => a.far - b.far);
    paths.push({ a: near!.end, b: near!.p.map(round) as P2, wide: 200 });
  }
  mission.paths = paths.map(({ a, b, wide }) => ({ a: [...a, round(land.height(...a))], b: [...b, round(land.height(...b))], wide }));
  for (const { a, b, wide } of paths) clear.push({ at: [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)], size: [round(Math.hypot(b[0] - a[0], b[1] - a[1]) + wide), wide + 160], yaw: round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI) });
  for (const lot of lots) if (!lot.water) {
    const r = lot.reach, [x, y] = lot.frame.at((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
    clear.push({ at: [x, y], size: [r.x1 - r.x0 + 320, r.y1 - r.y0 + 320], yaw: round(lot.frame.yaw), wall: true });
  }

  // ---- who does what where

  const spotOf = new Map<string, string>();
  const spotById = new Map<string, Mission["spots"][number]>();
  const stand = (h: Here, x: number, y: number, z = 0): P3 => h.frame.at(x, y, h.z + z);
  const addSpot = (id: string, h: Here, act: string, x: number, y: number, z: number, yaw: number, seat = false) => {
    h.targets.push({ at: { x, y }, far: seat ? 160 : 50 });
    const entry: Mission["spots"][number] = { id, at: stand(h, x, y, z), yaw: round((((yaw + h.frame.yaw) % 360) + 360) % 360), act, seat, blends: [] };
    mission.spots.push(entry);
    spotById.set(id, entry);
    return id;
  };
  /** How far this is from the nearest place that somebody has (including height for upper storeys). */
  const alone = (h: Here, p: { x: number; y: number; z?: number }) => {
    const q = stand(h, p.x, p.y, p.z ?? 0);
    let best = 1e6;
    for (const s of mission.spots) {
      const far = Math.hypot(s.at[0] - q[0], s.at[1] - q[1], s.at[2] - q[2]);
      if (far < best) best = far;
    }
    return best;
  };
  const clearFloor = (h: Here) => h.stuff.free.filter((p) => h.reaches(p, 20));
  const entrance = (h: Here) => h.stuff.ways[0] ?? { x: 0, y: 0 };
  const freeOf = (h: Here, near?: { x: number; y: number }, fits?: (at: Furnished["free"][number]) => boolean) => {
    const floor = clearFloor(h);
    let left = floor.filter((p) => !h.used.has(p));
    if (!left.length) {
      // A full room: as far as can be from whoever has a place there.
      const dist = new Map(floor.map((p) => [p, alone(h, p)]));
      left = floor.sort((a, b) => dist.get(b)! - dist.get(a)!).slice(0, 1);
    }
    const index = near ? 0 : Math.floor(chance(`${plan.title} ${mission.spots.length} ${mission.things.length}`) * left.length);
    if (near) left.sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y));
    let best = left[index];
    if (fits) {
      const leftSet = new Set(left);
      best = [...left.slice(index), ...left.slice(0, index), ...floor.filter((p) => !leftSet.has(p))].find(fits);
      if (!best) {
        // A small prop can fit between the sampled standing points.
        const { x0, x1, y0, y1 } = h.stuff.room;
        for (let x = x0 + 20; x < x1 && !best; x += 20) for (let y = y0 + 20; y < y1; y += 20) {
          const at = { x, y, z: entrance(h).z };
          if (h.reaches(at, 160) && fits(at)) { best = at; break; }
        }
      }
    }
    if (best) {
      // Whoever stands there takes the floor around them too.
      for (const p of h.stuff.free) if (Math.hypot(p.x - best.x, p.y - best.y) < 75) h.used.add(p);
    }
    return best;
  };
  const talkers = new Map<string, { at: { x: number; y: number }; spot: Mission["spots"][number] }>();
  const spot = (person: string, where: string, act: SiteAct): string => {
    const key = `${person} ${where} ${act}`, old = spotOf.get(key);
    if (old) return old;
    const h = here.get(where)!, id = name(`${where} ${act}`);
    spotOf.set(key, id);
    const open = h.stuff.spots.filter((s) => !h.used.has(s) && h.reaches(s, seated(s.act) ? 160 : 50));
    const made = open.find((s) => s.act === act) ?? (act === "eat" || act === "sit" || act === "drink" || act === "rest" ? open.find((s) => seated(s.act) && s.act !== "type") : handy(act) ? open.find((s) => handy(s.act)) : undefined);
    if (made && act !== "talk") {
      h.used.add(made);
      return addSpot(id, h, made.does ?? act, made.x, made.y, made.z ?? 0, made.yaw, seated(made.act));
    }
    const other = act === "talk" ? talkers.get(where) : undefined, at = freeOf(h, other?.at) ?? entrance(h);
    const yaw = other ? (Math.atan2(other.at.y - at.y, other.at.x - at.x) * 180) / Math.PI : chance(id) * 360;
    if (other) {
      talkers.delete(where);
      other.spot.yaw = round((((yaw + 180 + h.frame.yaw) % 360) + 360) % 360);
    }
    // Nobody types, sits or works in thin air.
    const madeId = addSpot(id, h, act === "talk" || act === "phone" || act === "drink" ? act : "stand", at.x, at.y, ("z" in at ? at.z : 0) ?? 0, yaw);
    if (act === "talk" && !other) talkers.set(where, { at, spot: spotById.get(madeId)! });
    return madeId;
  };

  // The target chooses first, and whoever is guarded appears before their bodyguard so they spawn beside them.
  const orderedPeople: SitePlan["people"] = [];
  const placedPeople = new Set<string>();
  const peopleById = new Map(plan.people.map((p) => [p.id, p]));
  const placePerson = (p: SitePlan["people"][number], stack = new Set<string>()) => {
    if (placedPeople.has(p.id) || stack.has(p.id)) return;
    stack.add(p.id);
    if (p.guards) {
      const charge = peopleById.get(p.guards);
      if (charge) placePerson(charge, stack);
    }
    placedPeople.add(p.id);
    orderedPeople.push(p);
  };
  for (const p of [...plan.people].sort((a, b) => Number(b.role === "target") - Number(a.role === "target"))) placePerson(p);
  for (const p of orderedPeople) {
    const route = p.round.map((s) => ({ spot: spot(p.id, s.in, s.act), seconds: s.seconds, says: s.says }));
    if (p.role === "staff" || p.role === "guard") for (const { spot: id } of route) {
      const s = spotById.get(id)!;
      if (!s.blends.includes(p.outfit)) s.blends.push(p.outfit);
    }
    mission.people.push({ id: p.id, name: p.name, role: p.role, outfit: p.outfit, look: p.look, route, armed: p.armed, knows: p.knows, carries: p.carries, ...(p.guards && { guards: p.guards }) });
  }

  const carried = new Set([...startWith, ...plan.people.flatMap((p) => p.carries)]);
  const interact = (h: Here, at: { x: number; y: number; z?: number }, mesh?: { good: Good; yaw: number; scale: number }) => {
    if (!mesh) {
      h.targets.push({ at, far: 160 });
      return true;
    }
    const { good, yaw, scale } = mesh;
    const box = footprint(good, at.x, at.y, yaw - h.frame.yaw, scale);
    const room = h.stuff.room;
    if (box.x0 < room.x0 || box.x1 > room.x1 || box.y0 < room.y0 || box.y1 > room.y1 || h.stuff.taken.some((p) => over(p, box))) return false;
    const reaches = walkFrom(room, [...h.stuff.taken, box], h.stuff.ways);
    if (!reaches(at, 160) || !h.targets.every((p) => reaches(p.at, p.far))) return false;
    h.targets.push({ at, far: 160 });
    h.stuff.taken.push(box);
    h.reaches = reaches;
    return true;
  };
  // Reserve access to the existing hiding places before laying anything else on the floor.
  const hiding = new Map<string, ReturnType<typeof holders>[number]>();
  for (const t of plan.things) {
    if (t.kind !== "container" || carried.has(t.id)) continue;
    const h = here.get(t.in)!, holder = h.holders.find((p) => !h.used.has(p) && h.reaches(p, 160));
    if (holder) {
      h.used.add(holder);
      interact(h, holder);
      hiding.set(t.id, holder);
    }
  }
  for (const t of plan.things) {
    const h = here.get(t.in)!, role = THING_ROLES[t.kind], good = role && pick(meshes, role, t.id);
    const base = { id: t.id, name: t.name, kind: t.kind, yaw: round(chance(t.id) * 360), scale: SMALL[t.kind] ?? 1, does: t.does, illegal: t.illegal, count: t.count, silenced: t.silenced, says: t.says, ...(t.needs && { needs: t.needs }) };
    names.add(t.id);
    if (carried.has(t.id)) {
      mission.things.push({ ...base, at: h.frame.at(0, 0, h.z), ...(good && { mesh: good.asset }) });
      continue;
    }
    if (t.kind === "trap") {
      const sent = plan.stories.flatMap((s) => s.steps).find((step) => step.when === `used:${t.id}` && step.who && step.in === t.in && step.act === t.by)?.who;
      const sentPerson = sent ? peopleById.get(sent) : undefined;
      const target = (sentPerson?.role === "target" && sentPerson.round.some((s) => s.in === t.in && s.act === t.by) ? sentPerson : undefined)
        ?? plan.people.find((p) => p.role === "target" && p.round.some((s) => s.in === t.in && s.act === t.by))!;
      const id = spotOf.get(`${target.id} ${t.in} ${t.by}`)!;
      const s = spotById.get(id)!;
      const near = h.stuff.tops.filter((p) => h.reaches(p, 160)).map((top) => ({ top, at: stand(h, top.x, top.y, top.z) })).sort((a, b) => Math.hypot(a.at[0] - s.at[0], a.at[1] - s.at[1]) - Math.hypot(b.at[0] - s.at[0], b.at[1] - s.at[1]))[0];
      const close = near && Math.hypot(near.at[0] - s.at[0], near.at[1] - s.at[1]) < 220;
      if (close) h.used.add(near.top);
      const a = (s.yaw * Math.PI) / 180, glass = t.does === "poison" ? pick(meshes, "glass", t.id) : undefined;
      const [sx, sy] = turned(s.at[0] - h.frame.x, s.at[1] - h.frame.y, -h.frame.yaw);
      const origin = { x: sx, y: sy, z: s.at[2] - h.frame.z - h.z };
      const [x, y] = turned(s.at[0] + 70 * Math.cos(a) - h.frame.x, s.at[1] + 70 * Math.sin(a) - h.frame.y, -h.frame.yaw);
      let at: { x: number; y: number; z?: number } = close ? near.top : h.reaches({ x, y }, 160) ? { x, y, z: origin.z } : origin;
      const fits = glass && ((point: typeof at) => Math.hypot(point.x - sx, point.y - sy) < 220 && interact(h, point, { good: glass, yaw: base.yaw, scale: base.scale }));
      const placed = fits && !close && (fits(at) ? at : freeOf(h, origin, fits));
      if (placed) at = placed;
      else interact(h, at);
      mission.things.push({ ...base, spot: id, at: stand(h, at.x, at.y, at.z), ...(glass && (close || placed) && { mesh: glass.asset }) });
      continue;
    }
    if (t.kind === "exit") {
      const boat = "boat" in h.stuff ? (h.stuff as { boat?: { x: number; y: number } }).boat : undefined;
      const dock = boat && { x: boat.x - 220, y: boat.y, z: 0 };
      const at = dock && h.reaches(dock, 160) ? dock : freeOf(h) ?? entrance(h);
      interact(h, at);
      mission.things.push({ ...base, at: stand(h, at.x, at.y, at.z) });
      continue;
    }
    const holder = hiding.get(t.id);
    if (holder) {
      mission.things.push({ ...base, at: stand(h, holder.x, holder.y, holder.z) });
      continue;
    }
    const solid = t.kind === "outfit" || t.kind === "container" || t.kind === "switch";
    const top = solid ? undefined : h.stuff.tops.find((p) => !h.used.has(p) && h.reaches(p, 160));
    if (top) h.used.add(top);
    const placed = solid && good && freeOf(h, undefined, (at) => interact(h, at, { good, yaw: base.yaw, scale: base.scale }));
    const at = placed || top || freeOf(h) || entrance(h);
    if (!placed) interact(h, at);
    mission.things.push({ ...base, at: stand(h, at.x, at.y, at.z), ...(good && (!solid || placed) && { mesh: good.asset }) });
  }

  mission.stories = plan.stories.map((s) => ({
    id: s.id, name: s.name,
    steps: s.steps.map((step) => ({ say: step.say, when: step.when as Mission["stories"][number]["steps"][number]["when"], ...(step.who && step.act && { then: { person: step.who, spot: spotOf.get(`${step.who} ${step.in} ${step.act}`)! } }) })),
  }));

  // Nobody stands in the player's face when the mission begins.
  const first = here.get(plan.hero.start)!, firstFloor = clearFloor(first), startDist = new Map(firstFloor.map((p) => [p, alone(first, p)]));
  const room = firstFloor.sort((a, b) => startDist.get(b)! - startDist.get(a)!), wide = room.filter((p) => startDist.get(p)! > 250);
  const from = wide[Math.floor(chance(`${plan.title} start`) * wide.length)] ?? room[0] ?? entrance(first), z = from.z ?? 0;
  const start = stand(first, from.x, from.y, z), inward = round((first.frame.out * 180) / Math.PI + 180);
  mission.start = { at: start, yaw: inward };

  /** Other land on the horizon, or the sea would have no end. */
  const isles = (): WorldPiece[] => Array.from({ length: 6 }, (_, i): WorldPiece[] => {
    const luck = (what: string) => chance(`${plan.title} isle ${i} ${what}`), out = ((i + luck("way") * 0.7) * Math.PI) / 3, far = 95_000 + luck("far") * 70_000, long = 12_000 + luck("size") * 16_000;
    const at: P3 = [round(far * Math.cos(out)), round(far * Math.sin(out)), 0], id = `isle-${i + 1}`;
    const palm = look.growth[0]!;
    return [
      { id, what: "land", at, size: [round(long), round(long * 0.5)], seed: seed + 10 + i, high: 260, beach: 1600, lagoon: 6000, wild: 0.7, cells: 110, layers: look.layers, tone: look.tone },
      { id: `${id}-growth`, what: "grow", on: id, at, size: [round(long), round(long * 0.5)], every: 560, seed: seed + 20 + i, bare: 0.12, between: [100, 100_000], kinds: palm.kinds.slice(0, 2) },
    ];
  }).flat();

  const { hour, clouds, wind } = plan.land, day = Math.sin(((hour - 6) / 12) * Math.PI);
  const eye = first.frame.at(from.x, from.y + 400, first.z + 260), sight = first.frame.at(from.x, from.y - 1500, first.z + 100);
  const recipe: WorldRecipe = {
    name: plan.title,
    sky: { sun_height: round(day * 68), sun_bearing: round(hour * 15 - 90), clouds, fog: 0.02, rain: 0, wet: 0, wind, wind_bearing: 60, exposure: 0, warmth: 6500 },
    pieces: [
      { id: "land", what: "land", at: shape.at, size: shape.size, seed, high: round(shape.high!), beach: shape.beach, lagoon: shape.lagoon, wild: shape.wild, flat: shape.flat, paths, layers: look.layers, tone: look.tone },
      { id: "sea", what: "sea", at: [0, 0, 0], waves: Math.round(4 + wind), ...(look.clear && { clear: look.clear }) },
      ...isles(),
      ...look.growth.map((g, i): WorldPiece => ({ ...g, id: `growth-${i + 1}`, what: "grow", on: "land", at: [0, 0, 0], size: [round(size * 1.05), round(size * 0.77)], seed: seed + i, clear })),
      ...pieces,
      { id: "start", what: "start", at: start, turn: [0, inward, 0] },
    ],
    view: { at: eye, to: sight },
  };
  return { recipe: WorldRecipeSchema.parse(recipe), mission: MissionSchema.parse(mission) };
}
