import type { ForgeKit, ForgeSpec, GamePlan, PlanIdea } from "@zoawu/contracts";

/** Unity axes: x to the right, z towards the exit door. The room is centered on the origin. */
export interface Point {
  x: number;
  z: number;
}
export interface LevelObject extends Point {
  asset_id: string;
  y: number;
  yaw: number;
  solid: boolean;
  /** Width along its own x axis and depth, in meters. Studio draws the floor plan from these. */
  size: [number, number];
  /** Index into `goals`, or -1 for dressing. */
  goal: number;
}
/** Everything the engine needs to build and play the room. Written to `Assets/Zoawu/game-plan.json`. */
export interface Level {
  title: string;
  intro: string;
  ending: string;
  time_limit_s: number;
  brightness: number;
  width: number;
  depth: number;
  door_asset: string;
  wall_asset: string;
  lamp_asset: string;
  spawn: Point;
  objects: LevelObject[];
  lamps: Array<Point & { y: number; yaw: number }>;
  goals: Array<{ label: string; done: string; collect: boolean; count: number }>;
  /** The critical path: where to walk, in order, to do every goal and leave. */
  stops: Array<{ object: number; route: Point[] }>;
  exit_route: Point[];
  text: Record<string, string>;
}

const TEXT = {
  en: {
    goals: "Goals",
    time_left: "Time left",
    skip: "Press Space to skip",
    locked: "The door is locked. Finish the goals first.",
    open_door: "Open the door",
    unlocked: "The exit door can be opened now.",
    leave: "Go through the door.",
    time_up: "Time is up. Press R to try again.",
    again: "Press R to play again or Esc to quit",
  },
  tr: {
    goals: "Hedefler",
    time_left: "Kalan süre",
    skip: "Geçmek için Boşluk tuşuna bas",
    locked: "Kapı kilitli. Önce hedefleri tamamla.",
    open_door: "Kapıyı aç",
    unlocked: "Çıkış kapısı artık açılabilir.",
    leave: "Kapıdan geç.",
    time_up: "Süre doldu. Yeniden denemek için R tuşuna bas.",
    again: "Yeniden oynamak için R, çıkmak için Esc",
  },
};

/** The door has to fill the 1.4 m doorway. */
export const DOOR_SIZE: [number, number, number] = [1.4, 0.16, 2.4];
const MOUNT_Y: Record<string, number> = { valve_pipe: 0.5, bulkhead_light: 1.7 };
const PANEL_FACE = 0.24;
/** Player radius plus the controller's skin and a little slack. */
const BODY = 0.45;
const CELL = 0.2;
const REACH = 1.7;

/**
 * Names the assets a plan needs. Objects with the same look share one asset, so an unchanged prop
 * keeps its name, and its finished model, when the rest of the plan changes.
 */
export function assemblePlan(idea: PlanIdea, kits: ForgeKit[]): GamePlan {
  const names = new Map<string, string>();
  const perKit = new Map<string, number>();
  const named = (spec: ForgeSpec) => {
    const forge = Object.fromEntries(
      Object.entries(spec)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ) as ForgeSpec;
    const key = JSON.stringify(forge);
    let asset_id = names.get(key);
    if (!asset_id) {
      const n = (perKit.get(forge.kit) ?? 0) + 1;
      perKit.set(forge.kit, n);
      asset_id = `${forge.kit}_${String(n).padStart(2, "0")}`;
      names.set(key, asset_id);
    }
    return { asset_id, forge };
  };

  const items = [...idea.objectives, ...idea.props];
  const needsStand = items.some(({ forge }) => isSmall(forge, kits));
  // A crate the player has to collect cannot be the stand.
  const hasStand = idea.props.some(({ forge }) => forge.kit === "supply_crate");
  const props = needsStand && !hasStand ? [...idea.props, { forge: { kit: "supply_crate" }, count: 1 }] : idea.props;
  return {
    ...idea,
    door: named({ ...idea.door, kit: "security_door", size_m: DOOR_SIZE }),
    wall: named({ kit: "wall_panel", paint: idea.colors.wall, accent: idea.colors.accent }),
    lamp: named({ kit: "bulkhead_light", glow: idea.colors.accent }),
    objectives: idea.objectives.map((item) => ({ ...item, ...named(item.forge) })),
    props: props.map((item) => ({ ...item, ...named(item.forge) })),
  };
}

/** The editable part of an approved plan. */
export function ideaOf(plan: GamePlan): PlanIdea {
  const { wall: _wall, lamp: _lamp, ...rest } = plan;
  return {
    ...rest,
    door: plan.door.forge,
    objectives: plan.objectives.map(({ asset_id: _id, ...item }) => item),
    props: plan.props.map(({ asset_id: _id, ...item }) => item),
  };
}

const sizeOf = (forge: ForgeSpec, kits: ForgeKit[]) =>
  forge.size_m ?? kits.find((kit) => kit.id === forge.kit)?.size_m ?? [1, 1, 1];
/** Things this flat would be lost on the floor, so they go on a crate. */
const isSmall = (forge: ForgeSpec, kits: ForgeKit[]) =>
  forge.kit !== "bulkhead_light" && sizeOf(forge, kits)[2] < 0.3;

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const overlaps = (a: Rect, b: Rect, gap: number) =>
  a.x0 < b.x1 + gap && a.x1 > b.x0 - gap && a.z0 < b.z1 + gap && a.z1 > b.z0 - gap;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Stands goals along the side walls and dressing in the corners, then walks the critical path on a
 * grid. A placement that would cut the path is not used. Deterministic: same plan, same room.
 */
export function layOut(plan: GamePlan, kits: ForgeKit[]): { level: Level; problems: string[] } {
  const [width, depth] = plan.room_m;
  const spawn = { x: 0, z: round(-depth / 2 + 1.5) };
  const problems: string[] = [];
  const objects: LevelObject[] = [];
  const stops: Level["stops"] = [];
  const taken: Array<Rect & { height: number; solid: boolean }> = [];
  const keepClear: Rect[] = [
    { x0: -1.1, x1: 1.1, z0: depth / 2 - 1.8, z1: depth / 2 },
    { x0: -0.8, x1: 0.8, z0: spawn.z - 0.8, z1: spawn.z + 1.2 },
  ];

  const isBlocked = (x: number, z: number) =>
    Math.abs(x) > width / 2 - PANEL_FACE - BODY ||
    Math.abs(z) > depth / 2 - PANEL_FACE - BODY ||
    taken.some((r) => r.solid && x > r.x0 - BODY && x < r.x1 + BODY && z > r.z0 - BODY && z < r.z1 + BODY);

  function findRoute(from: Point, to: Point, reach: number): Point[] | undefined {
    const columns = Math.round(width / CELL) + 1;
    const rows = Math.round(depth / CELL) + 1;
    const at = (cell: number): Point => ({
      x: round((cell % columns) * CELL - width / 2),
      z: round(Math.floor(cell / columns) * CELL - depth / 2),
    });
    const start = Math.round((from.z + depth / 2) / CELL) * columns + Math.round((from.x + width / 2) / CELL);
    const cameFrom = new Map<number, number>([[start, -1]]);
    const queue = [start];
    for (const cell of queue) {
      const here = at(cell);
      if (Math.hypot(here.x - to.x, here.z - to.z) <= reach) {
        const path: Point[] = [];
        for (let c = cell; c !== -1; c = cameFrom.get(c) ?? -1) path.unshift(at(c));
        return straighten([from, ...path.slice(1)]);
      }
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (column + dx < 0 || column + dx >= columns || row + dz < 0 || row + dz >= rows) continue;
        const next = cell + dx + dz * columns;
        const spot = at(next);
        if (cameFrom.has(next) || isBlocked(spot.x, spot.z)) continue;
        cameFrom.set(next, cell);
        queue.push(next);
      }
    }
    return undefined;
  }

  /** Drops the steps between two points that have a clear line between them. */
  function straighten(path: Point[]): Point[] {
    const clear = (a: Point, b: Point) => {
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05);
      for (let i = 1; i < steps; i++) {
        if (isBlocked(a.x + ((b.x - a.x) * i) / steps, a.z + ((b.z - a.z) * i) / steps)) return false;
      }
      return true;
    };
    const out: Point[] = [];
    for (let i = 0; i < path.length - 1; ) {
      let next = path.length - 1;
      while (next > i + 1 && !clear(path[i]!, path[next]!)) next--;
      out.push(path[next]!);
      i = next;
    }
    return out;
  }

  /** Every goal in order, then the door. Undefined when something cannot be reached. */
  function criticalPath(): { stops: Level["stops"]; exit: Point[] } | undefined {
    let from: Point = spawn;
    const walked: Level["stops"] = [];
    for (const { object } of stops) {
      const route = findRoute(from, objects[object]!, REACH);
      if (!route) return undefined;
      from = route.at(-1) ?? from;
      walked.push({ object, route });
    }
    const front = findRoute(from, { x: 0, z: depth / 2 - 1.2 }, 0.15);
    return front && { stops: walked, exit: [...front, { x: 0, z: round(depth / 2 + 1.4) }] };
  }

  function wallSpots(w: number, d: number, sidesOnly: boolean) {
    const spots: Array<Point & { yaw: number; rect: Rect }> = [];
    const add = (x: number, z: number, yaw: number, halfX: number, halfZ: number) =>
      spots.push({ x: round(x), z: round(z), yaw, rect: { x0: x - halfX, x1: x + halfX, z0: z - halfZ, z1: z + halfZ } });
    const offset = PANEL_FACE + 0.03 + d / 2;
    const along = (side: number) => Math.max(0, side / 2 - PANEL_FACE - 0.06 - w / 2);
    for (let t = -along(depth); t <= along(depth) + 0.001; t += 0.25) {
      add(-width / 2 + offset, t, 90, d / 2, w / 2);
      add(width / 2 - offset, t, -90, d / 2, w / 2);
    }
    for (let t = -along(width); !sidesOnly && t <= along(width) + 0.001; t += 0.25) {
      add(t, depth / 2 - offset, 180, w / 2, d / 2);
      add(t, -depth / 2 + offset, 0, w / 2, d / 2);
    }
    return spots;
  }

  function place(asset: { asset_id: string; forge: ForgeSpec }, anchor: Point, goal: number): boolean {
    const small = isSmall(asset.forge, kits);
    const crate = plan.props.find((item) => item.forge.kit === "supply_crate");
    const base = small ? crate : asset;
    if (!base) return false;
    const [w, d, h] = sizeOf(base.forge, kits);
    const mount = MOUNT_Y[base.forge.kit] ?? 0;
    const solid = base.forge.kit !== "bulkhead_light";
    const spots = wallSpots(w, d, goal >= 0)
      .map((spot) => ({ ...spot, cost: Math.hypot(spot.x - anchor.x, spot.z - anchor.z) }))
      .sort((a, b) => a.cost - b.cost || a.x - b.x || a.z - b.z);
    for (const { x, z, yaw, rect } of spots) {
      if (taken.some((r) => overlaps(rect, r, 0.12)) || keepClear.some((r) => overlaps(rect, r, 0))) continue;
      const kept = [objects.length, stops.length, taken.length] as const;
      taken.push({ ...rect, height: mount + h, solid });
      objects.push({ asset_id: base.asset_id, x, y: mount, z, yaw, solid, size: [w, d], goal: small ? -1 : goal });
      if (small) {
        const [sw, sd] = sizeOf(asset.forge, kits);
        objects.push({ asset_id: asset.asset_id, x, y: round(h + 0.02), z, yaw: yaw + 20, solid: false, size: [sw, sd], goal });
      }
      if (goal >= 0) stops.push({ object: objects.length - 1, route: [] });
      if (criticalPath()) return true;
      objects.length = kept[0];
      stops.length = kept[1];
      taken.length = kept[2];
    }
    return false;
  }

  const label = (forge: ForgeSpec) => kits.find((kit) => kit.id === forge.kit)?.label.toLowerCase() ?? forge.kit;
  const total = plan.objectives.reduce((sum, item) => sum + item.count, 0);
  let index = 0;
  plan.objectives.forEach((item, goal) => {
    for (let n = 0; n < item.count; n++, index++) {
      const anchor = { x: (index % 2 ? 1 : -1) * (width / 2), z: -depth / 2 + (depth * (index + 1)) / (total + 1) };
      if (!place(item, anchor, goal)) problems.push(`No reachable place for "${item.label}". Try a larger room.`);
    }
  });
  const corners: Array<[number, number]> = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
  plan.props.forEach((item, i) => {
    const [cx, cz] = corners[i % 4]!;
    for (let n = 0; n < item.count; n++) {
      if (!place(item, { x: (cx * width) / 2, z: (cz * depth) / 2 }, -1)) {
        problems.push(`No room for a ${label(item.forge)}. Remove one or try a larger room.`);
      }
    }
  });
  for (const item of [...plan.objectives, ...plan.props]) {
    if (item.forge.kit === "security_door" || item.forge.kit === "wall_panel") {
      problems.push(`The room places its own ${label(item.forge)}. Remove it from the plan.`);
    }
  }

  const lampZ = (side: number, wanted: number) => {
    const free = (z: number) =>
      !taken.some((r) => r.height > 2 && Math.sign(r.x0) === side && z > r.z0 - 0.3 && z < r.z1 + 0.3);
    for (let shift = 0; shift < depth / 2; shift += 0.25) {
      for (const z of [wanted + shift, wanted - shift]) if (Math.abs(z) < depth / 2 - 0.6 && free(z)) return z;
    }
    return wanted;
  };
  const lamps: Level["lamps"] = [-1.3, 1.3].map((x) => ({ x, y: 2.2, z: round(depth / 2 - 0.34), yaw: 180 }));
  for (const side of [-1, 1]) {
    for (const z of depth > 8 ? [-depth / 5, depth / 5] : [0.6]) {
      lamps.push({ x: round(side * (width / 2 - 0.34)), y: 2.4, z: round(lampZ(side, z)), yaw: -90 * side });
    }
  }

  const path = criticalPath();
  if (!path) problems.push("The exit cannot be reached. Try a larger room.");
  return {
    problems: [...new Set(problems)],
    level: {
      title: plan.title,
      intro: plan.intro,
      ending: plan.ending,
      time_limit_s: plan.time_limit_s,
      brightness: plan.brightness,
      width,
      depth,
      door_asset: plan.door.asset_id,
      wall_asset: plan.wall.asset_id,
      lamp_asset: plan.lamp.asset_id,
      spawn,
      objects,
      lamps,
      goals: plan.objectives.map((o) => ({
        label: o.label,
        done: o.done,
        collect: o.action === "collect",
        count: o.count,
      })),
      stops: path?.stops ?? [],
      exit_route: path?.exit ?? [],
      text: TEXT[plan.language],
    },
  };
}

/** Grows the room until everything in the plan has a place, if a larger one helps. */
export function fitRoom(idea: PlanIdea, kits: ForgeKit[]): PlanIdea {
  const sides = [6, 8, 10, 12, 14] as const;
  const problems = (room: PlanIdea) => layOut(assemblePlan(room, kits), kits).problems.length;
  for (const least of sides) {
    const room_m = idea.room_m.map((side) => Math.max(side, least)) as unknown as PlanIdea["room_m"];
    if (problems({ ...idea, room_m }) === 0) return { ...idea, room_m };
  }
  return idea;
}
