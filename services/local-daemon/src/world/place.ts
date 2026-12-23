import type { WorldEye, WorldFinding, WorldPiece, WorldRecipe, WorldReview, WorldSky } from "@zoawu/contracts";
import type { ScanMeasure } from "../library/library.js";

type At = WorldPiece["at"];
type XY = [number, number];
type Light = Extract<WorldPiece, { what: "light" }>;
type Body = Extract<WorldPiece, { what: "scan" | "shape" | "asset" }>;
const radians = (degrees: number) => degrees * Math.PI / 180;
const unit = (n: number) => Math.min(1, Math.max(0, n));
const distance = (a: At, b: At) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const label = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ");
const door = /\b(door|gateway|archway)\b/;
const doorPart = /\b(frame|lintel|handle|knob|hinge|mat|bell|sign|step|lamp|light)\b/;
const front = /\b(wall|facade|building|house|shop)\b/;
const way = /\b(aisle|walkway|corridor|passage)\b/;
const fixture = /\b(lamp|lamppost|lantern|sconce|chandelier|lightbulb|light fixture|light pole|neon|torch|candle|fireplace|streetlight|window|skylight|screen|monitor|television|sign)\b/;
const attached = /\b(hanging|suspended|ceiling|roof|wall mounted|beam|ledge|sign|pipe|cable|wire|window|lintel|awning|shelf|lamp|lantern|chandelier|sconce)\b/;
const ground = /\b(floor|ground|street|road|pavement|sidewalk|terrain|platform|landing|walkway|aisle|corridor|passage)\b/;
const CLEAR = 45; // cm on either side of a person
const EYE = 160;
const HEAD = 190;
const STEP = 45;
const TOUCH = 8;
const LIGHTS = 32;
const LIGHT_COST = 24;

interface Box {
  piece: Body;
  name: string;
  size: At;
  x: XY;
  y: XY;
  reach: XY;
  low: number;
  high: number;
  flat: boolean;
  floor: boolean;
}

function boxOf(piece: Body, measure?: ScanMeasure): Box | undefined {
  const native = piece.what === "shape" ? piece.size : piece.what === "asset" ? piece.bounds : measure?.size;
  if (!native || native.length !== 3 || native.some((n) => !Number.isFinite(n) || n < 0)) return;
  const scale = piece.what === "shape" ? 1 : (piece.size ?? 1);
  const size = [native[0]! * scale, native[1]! * scale, native[2]! * scale] as At;
  if (piece.what === "shape" && piece.shape === "sheet") size[2] = 0;
  if (size[0] <= 0 || size[1] <= 0) return;
  const [pitch, yaw, roll] = piece.turn ?? [0, 0, 0];
  const flat = Math.abs(pitch % 360) < 0.01 && Math.abs(roll % 360) < 0.01;
  const angle = radians(yaw);
  const x: XY = [Math.cos(angle), Math.sin(angle)];
  const y: XY = [-x[1], x[0]];
  const name = label(`${piece.id} ${measure?.name ?? ""} ${piece.what === "asset" ? piece.asset.split("/").at(-1) : ""}`);
  const low = piece.at[2];
  const floor = flat && piece.solid !== false && !piece.loose &&
    Math.min(size[0], size[1]) >= 90 && (ground.test(name) || (piece.what === "shape" &&
      (piece.shape === "box" || piece.shape === "sheet") && !/\b(table|bench|counter|roof|ceiling)\b/.test(name) &&
      size[2] <= Math.min(size[0], size[1]) / 8));
  return {
    piece, size, name, x, y, low, high: low + size[2], flat, floor,
    reach: [(Math.abs(x[0]) * size[0] + Math.abs(y[0]) * size[1]) / 2, (Math.abs(x[1]) * size[0] + Math.abs(y[1]) * size[1]) / 2],
  };
}

const dot = (a: XY, b: XY) => a[0] * b[0] + a[1] * b[1];
function local(box: Box, at: At): At {
  const shift: XY = [at[0] - box.piece.at[0], at[1] - box.piece.at[1]];
  return [dot(shift, box.x), dot(shift, box.y), at[2]];
}

const radius = (box: Box, axis: XY) => (Math.abs(dot(box.x, axis)) * box.size[0] + Math.abs(dot(box.y, axis)) * box.size[1]) / 2;
function overlaps(a: Box, b: Box, margin = TOUCH): boolean {
  if (Math.min(a.high, b.high) - Math.max(a.low, b.low) <= margin) return false;
  const offset: XY = [a.piece.at[0] - b.piece.at[0], a.piece.at[1] - b.piece.at[1]];
  if (Math.abs(offset[0]) >= a.reach[0] + b.reach[0] - margin || Math.abs(offset[1]) >= a.reach[1] + b.reach[1] - margin) return false;
  return [a.x, a.y, b.x, b.y].every((axis) => Math.abs(dot(offset, axis)) < radius(a, axis) + radius(b, axis) - margin);
}

function near(box: Box, at: At): number {
  const [x, y, z] = local(box, at);
  return Math.hypot(Math.max(0, Math.abs(x) - box.size[0] / 2), Math.max(0, Math.abs(y) - box.size[1] / 2), Math.max(0, box.low - z, z - box.high));
}

/** Segment against a yawed bounding box, with room to pass when requested. */
function hits(box: Box, at: At, to: At, room = 0): boolean {
  const a = local(box, at), b = local(box, to);
  const low = [-box.size[0] / 2 - room, -box.size[1] / 2 - room, box.low];
  const high = [box.size[0] / 2 + room, box.size[1] / 2 + room, box.high];
  let from = 0, until = 1;
  for (const i of [0, 1, 2] as const) {
    const step = b[i] - a[i];
    if (Math.abs(step) < 1e-8) {
      if (a[i] < low[i]! || a[i] > high[i]!) return false;
      continue;
    }
    const in_ = (low[i]! - a[i]) / step, out = (high[i]! - a[i]) / step;
    from = Math.max(from, Math.min(in_, out));
    until = Math.min(until, Math.max(in_, out));
    if (from > until) return false;
  }
  return true;
}

function bodies(world: WorldRecipe, scans: ReadonlyMap<string, ScanMeasure>) {
  return world.pieces.flatMap((p) => {
    if (p.what !== "scan" && p.what !== "shape" && p.what !== "asset") return [];
    const box = boxOf(p, p.what === "scan" ? scans.get(p.scan) : undefined);
    return box ? [box] : [];
  });
}

const solid = ({ piece }: Box) => piece.solid !== false;
const upright = ({ flat }: Box) => flat;
const isDoor = ({ name }: Box) => door.test(name) && !doorPart.test(name);
const holdsMiddle = (a: Box, b: Box) => near(a, [b.piece.at[0], b.piece.at[1], (b.low + b.high) / 2]) === 0;

/** Boxes are joined into walls and corners, what hangs is let into them, and seats go under tables: none of that is a fault. */
function meant(a: Box, b: Box): boolean {
  if (a.piece.what === "shape" && b.piece.what === "shape" && !holdsMiddle(a, b) && !holdsMiddle(b, a)) return true;
  return ([[a, b], [b, a]] as const).some(([one, other]) =>
    ((attached.test(one.name) || isDoor(one)) && other.piece.what === "shape") || (/\b(chair|stool|bench)\b/.test(one.name) && /\b(table|desk|counter)\b/.test(other.name)));
}
const canStandOn = (box: Box) => solid(box) && upright(box) && !box.piece.loose;
const footAt = (at: At, z: number): At => [at[0], at[1], z];
const carries = (support: Box, box: Box, margin: number) => {
  const [x, y] = local(support, box.piece.at);
  return Math.abs(x) + radius(box, support.x) <= support.size[0] / 2 + margin &&
    Math.abs(y) + radius(box, support.y) <= support.size[1] / 2 + margin;
};

function supportOf(box: Box, boxes: readonly Box[], margin: number) {
  let best: Box | undefined;
  for (const b of boxes) {
    if (b === box || b.high > box.low + TOUCH || (best && b.high <= best.high) || !carries(b, box, margin)) continue;
    best = b;
  }
  return best;
}

/** Only close a small vertical gap onto an unbroken, level box that supports the whole footprint. */
export function settlePlace(world: WorldRecipe, scans: ReadonlyMap<string, ScanMeasure>, changed: ReadonlySet<string>) {
  const boxes = bodies(world, scans).filter(upright).sort((a, b) => a.low - b.low);
  const supports = boxes.filter(canStandOn);
  const moved = new Map<string, Body>();
  const repaired: WorldFinding[] = [];
  for (const box of boxes) {
    if (!changed.has(box.piece.id) || box.floor || box.piece.loose || !solid(box) || attached.test(box.name) || /\bwall\b/.test(box.name)) continue;
    const support = supportOf(box, supports, 0);
    if (support?.piece.what !== "shape" || support.piece.shape !== "box") continue;
    const gap = box.low - support.high;
    if (gap <= 0.5 || gap > 12) continue;
    if (boxes.some((b) => b !== box && solid(b) && overlaps({ ...box, low: support.high }, b, 0.01))) continue;
    const at = footAt(box.piece.at, support.high);
    const piece = { ...box.piece, at };
    repaired.push({ code: "floating", say: `${piece.id} was floating ${Math.round(gap)} cm above ${support.piece.id}.`, pieces: [piece.id, support.piece.id], repair: { action: "move", at } });
    moved.set(piece.id, piece);
    Object.assign(box, { piece, low: support.high, high: box.high - gap });
  }
  return { recipe: moved.size ? { ...world, pieces: world.pieces.map((p) => moved.get(p.id) ?? p) } : world, repaired };
}

const eye = (at: At): At => footAt(at, at[2] + EYE);
function free(box: Box, at: At): boolean {
  if (box.high <= at[2] + TOUCH || box.low >= at[2] + HEAD) return true;
  const [x, y] = local(box, at);
  return Math.hypot(Math.max(0, Math.abs(x) - box.size[0] / 2), Math.max(0, Math.abs(y) - box.size[1] / 2)) >= CLEAR;
}

function floorAt(floors: readonly Box[], at: At, from: number, to: number): Box | undefined {
  return floors.find((b) => b.high >= from && b.high <= to && near(b, footAt(at, b.high)) < 0.01);
}

/** shortcut: upright recipe bounds and level floor samples, use mesh traces for ramps, stairs and live clearance. */
function stage(world: WorldRecipe, boxes: readonly Box[], solids: readonly Box[], add: Add) {
  const floors = solids.filter((b) => b.floor).sort((a, b) => b.high - a.high);
  const starts = world.pieces.filter((p) => p.what === "start");
  const anchors: At[] = [];
  if (!starts.length) add("blocked_way", "The place has no player start on a clear floor.", [], "clear");
  for (const start of starts) {
    const floor = floorAt(floors, start.at, start.at[2] - 250, start.at[2]);
    const at = floor && footAt(start.at, floor.high);
    if (at) anchors.push(at);
    const wall = at && solids.find((b) => !free(b, at));
    if (!at || wall) add("blocked_way", wall ? `${wall.piece.id} blocks the player start.` : "The player start has no clear floor below it.", wall ? [start.id, wall.piece.id] : [start.id], "clear");
  }
  const target = world.view?.to;
  if (target) {
    const b = floorAt(floors, target, target[2] - 300, target[2]);
    if (b) anchors.push(footAt(target, b.high));
  }
  for (const b of [...floors].sort((a, b) => a.size[0] * a.size[1] - b.size[0] * b.size[1])) anchors.push(footAt(b.piece.at, b.high));

  for (const b of boxes) {
    if (!b.flat) continue;
    const gate = isDoor(b);
    if (!gate && !(b.floor && way.test(b.name))) continue;
    const axis = gate ? (b.size[0] > b.size[1] ? b.y : b.x) : (b.size[0] > b.size[1] ? b.x : b.y);
    const length = gate ? radius(b, axis) + 65 : Math.max(0, radius(b, axis) - CLEAR);
    const z = (gate ? b.low : b.high);
    // A door set on a wall is only the look of one. Whether the room behind it has a way in is asked below.
    const through = [-1, 1].map((n): At => [b.piece.at[0] + n * (radius(b, axis) + 20) * axis[0], b.piece.at[1] + n * (radius(b, axis) + 20) * axis[1], (b.low + b.high) / 2]);
    if (gate && solids.some((wall) => wall !== b && front.test(wall.name) && hits(wall, through[0]!, through[1]!))) continue;
    const ends = [-length, length].map((n): XY => [b.piece.at[0] + n * axis[0], b.piece.at[1] + n * axis[1]]);
    const blockers = solids.filter((wall) => wall.high > z + TOUCH && wall.low < z + HEAD &&
      hits(wall, [ends[0]![0], ends[0]![1], Math.max(z + TOUCH, wall.low)], [ends[1]![0], ends[1]![1], Math.max(z + TOUCH, wall.low)], CLEAR - 0.01));
    if (blockers.length) add("blocked_way", blockers[0] === b ? `${b.piece.id} is solid and closes its own opening.` : `${b.piece.id} has less than 90 cm of clear passage because of ${blockers[0]!.piece.id}.`, [b.piece.id, ...blockers.filter((p) => p !== b).slice(0, 4).map((p) => p.piece.id)], "clear", footAt(b.piece.at, z));
  }

  const cells = new Map<string, At>();
  const checked: At[] = [];
  const enclosed = new Set<string>();
  const span = 12; // Each survey covers about 11 m around the action or a distinct floor.
  const width = 2 * span + 1;
  for (const anchor of anchors) {
    if (checked.length >= 12) break;
    const mid: At = [Math.round(anchor[0] / STEP) * STEP, Math.round(anchor[1] / STEP) * STEP, anchor[2]];
    if (checked.some((p) => p[2] === mid[2] && distance(p, mid) <= 4 * STEP)) continue;
    if (mid[2] > 2e6 - HEAD) continue;
    checked.push(mid);
    const localSolids = solids.filter((b) => b.low < mid[2] + HEAD && b.high > mid[2] + TOUCH &&
      Math.abs(mid[0] - b.piece.at[0]) <= (span + 1) * STEP + b.reach[0] &&
      Math.abs(mid[1] - b.piece.at[1]) <= (span + 1) * STEP + b.reach[1]);
    const localFloors = floors.filter((b) => Math.abs(b.high - mid[2]) < 0.01);
    const walk = Array.from({ length: width * width }, (_, i) => {
      const at: At = [mid[0] + (i % width - span) * STEP, mid[1] + (Math.floor(i / width) - span) * STEP, mid[2]];
      if (Math.abs(at[0]) <= 2e6 && Math.abs(at[1]) <= 2e6 &&
        floorAt(localFloors, at, at[2] - 0.01, at[2] + 0.01) && localSolids.every((b) => free(b, at))) return at;
    });
    const seen = new Set<number>();
    for (const [i, at] of walk.entries()) {
      if (!at || seen.has(i)) continue;
      const group = [i];
      let edge = false;
      seen.add(i);
      for (const j of group) {
        const x = j % width, y = Math.floor(j / width);
        edge ||= x === 0 || x === width - 1 || y === 0 || y === width - 1;
        for (const k of [x > 0 ? j - 1 : -1, x < width - 1 ? j + 1 : -1, j - width, j + width]) {
          const next = walk[k];
          if (next && !seen.has(k)) {
            const here = walk[j]!;
            const half: At = [(here[0] + next[0]) / 2, (here[1] + next[1]) / 2, mid[2]];
            if (!floorAt(localFloors, half, mid[2] - 0.01, mid[2] + 0.01) || localSolids.some((b) => !free(b, half))) continue;
            seen.add(k);
            group.push(k);
          }
        }
      }
      if (!edge && group.length >= 4) {
        const walls = new Set<string>();
        const closed = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).every(([x, y]) => {
          const to: At = [at[0] + x * width * STEP, at[1] + y * width * STEP, at[2] + EYE];
          const wall = localSolids.find((b) => b.high >= at[2] + HEAD && b.low <= at[2] + TOUCH &&
            !door.test(b.name) && hits(b, eye(at), to));
          if (wall) walls.add(wall.piece.id);
          return Boolean(wall);
        });
        if (closed) {
          const ids = [...walls].sort();
          const room = `${at[2]}:${ids.join(",")}`;
          if (!enclosed.has(room)) add("sealed_room", `The floor near (${at.join(", ")}) has no sampled 90 cm route through the surrounding walls.`, ids, "open", at);
          enclosed.add(room);
          // The first survey is where the player starts: a place may be one closed room, and people still stand in it.
          if (checked.length > 1) continue;
        }
      }
      for (const j of group) {
        const at = walk[j]!;
        cells.set(at.join(","), at);
      }
    }
  }
  return { cells, anchors: checked };
}

const reachOf = (light: Light) => typeof light.set?.attenuation_radius === "number" ? light.set.attenuation_radius : (light.reach ?? 1500);
const lumensOf = (light: Light) => typeof light.set?.intensity === "number" ? light.set.intensity : light.lumens;
function lux(light: Light, at: At): number {
  const far = distance(light.at, at);
  if (far >= reachOf(light)) return 0;
  const lumens = lumensOf(light);
  let candela = lumens / (4 * Math.PI);
  if (light.light !== "bulb") {
    const pitch = radians(light.turn?.[0] ?? 0), yaw = radians(light.turn?.[1] ?? 0);
    const along = ((at[0] - light.at[0]) * Math.cos(pitch) * Math.cos(yaw) +
      (at[1] - light.at[1]) * Math.cos(pitch) * Math.sin(yaw) + (at[2] - light.at[2]) * Math.sin(pitch)) / Math.max(1, far);
    if (light.light === "spot") {
      const edge = Math.cos(radians(light.cone ?? 45));
      candela = along > edge ? lumens / (2 * Math.PI * (1 - edge)) : 0;
    } else candela = lumens / Math.PI * Math.max(0, along);
  }
  return candela / Math.max(0.3, far / 100) ** 2;
}

type Add = (code: WorldFinding["code"], say: string, pieces: string[], action: WorldFinding["repair"]["action"], at?: At) => void;

/** What is wrong with a place, and what a film can use of it. Pieces that lean or have no known size are left out. */
export function checkPlace(world: WorldRecipe, scans: ReadonlyMap<string, ScanMeasure>): Omit<WorldReview, "repaired"> {
  const findings: WorldFinding[] = [];
  const counts = new Map<WorldFinding["code"], number>();
  let more = 0;
  const add: Add = (code, say, pieces, action, at) => {
    const count = counts.get(code) ?? 0;
    if (count < 8) findings.push({ code, say, pieces, repair: { action, ...(at && { at }) } });
    else more++;
    counts.set(code, count + 1);
  };
  const all = bodies(world, scans);
  const boxes = all.filter(upright);
  const solids = boxes.filter(solid);
  const supports = solids.filter(canStandOn);
  for (const [i, b] of solids.entries()) {
    for (let j = i + 1; j < solids.length; j++) {
      const other = solids[j]!;
      if (overlaps(b, other) && !meant(b, other)) add("overlap", `${b.piece.id} and ${other.piece.id} stand inside each other.`, [b.piece.id, other.piece.id], "move");
    }
    if (b.floor || b.piece.loose || attached.test(b.name)) continue;
    const support = supportOf(b, supports, CLEAR / 2);
    if (support && b.low - support.high <= TOUCH) continue;
    // Held at its side by something that stands lower, as a clock is by its wall.
    if (supports.some((o) => o !== b && o.low < b.low && overlaps(b, o, -TOUCH))) continue;
    if (b.low > (support?.high ?? 0) + TOUCH || !support) {
      add("floating", support ? `${b.piece.id} floats above ${support.piece.id}.` : `${b.piece.id} has no support in the recipe.`,
        support ? [b.piece.id, support.piece.id] : [b.piece.id], "move");
    }
  }
  for (const b of boxes) {
    const scale = b.piece.what === "shape" ? 1 : b.piece.size ?? 1;
    if (isDoor(b) && (b.size[2] < 195 || b.size[2] > 280 || Math.max(b.size[0], b.size[1]) < 80)) {
      add("scale", `${b.piece.id} is outside the usual size of a person-sized door, about 90 by 210 cm.`, [b.piece.id], "resize");
    } else if (scale < 0.5 || scale > 2) {
      add("scale", `${b.piece.id} is scaled to ${scale} times the source size.`, [b.piece.id], "resize");
    } else if (/\b(desk|worktable|workbench|dining table)\b/.test(b.name) &&
      !/\b(lamp|light|drawer|stool|chair)\b/.test(b.name) && (b.size[2] < 65 || b.size[2] > 110)) {
      add("scale", `${b.piece.id} is ${Math.round(b.size[2])} cm high. A desk or worktable is usually 65 to 110 cm high.`, [b.piece.id], "resize");
    }
  }
  const { cells, anchors } = stage(world, boxes, solids, add);
  const floor = cells.size * (STEP / 100) ** 2;
  const props = world.pieces.filter((p) => p.what === "scan" || p.what === "asset");
  if (props.length < 3 || (floor >= 100 && props.length < 6)) {
    add("sparse", "The place has very few ready props to show how people use it.", [], "dress");
  }
  const lights = world.pieces.filter((p): p is Light => p.what === "light" && lumensOf(p) > 0);
  const fixtures = boxes.filter((b) => fixture.test(b.name));
  const sources = new Map<string, Box>();
  for (const light of lights) {
    const source = light.source ? boxes.find((b) => b.piece.id === light.source) :
      fixtures.filter((b) => near(b, light.at) <= 65).sort((a, b) => near(a, light.at) - near(b, light.at))[0];
    if (source && near(source, light.at) <= 65) sources.set(light.id, source);
    else add("no_source", `${light.id} shines without a visible fixture nearby.`, [light.id], "add_source");
  }
  const cost = lights.reduce((n, p) => n + (p.set?.cast_shadows === false ? 0.25 : (p.light === "spot" ? 1 : 2)) *
    Math.max(1, (Math.max(0, reachOf(p)) / 1500) ** 2), 0);
  if (lights.length > LIGHTS || cost > LIGHT_COST) {
    add("light_budget", `There are ${lights.length} active lamps and ${Math.round(cost)} estimated light cost units. Keep to ${LIGHTS} lamps and ${LIGHT_COST} units because wide influence and overlapping movable shadows cost frame time.`,
      lights.slice(0, 32).map((p) => p.id), "reduce");
  }

  const marks: WorldReview["film"]["marks"] = [];
  const candidates = [...cells.values()];
  const floor_rows: WorldReview["film"]["floor_rows"] = [];
  for (const at of candidates) {
    if (cells.has([at[0] - STEP, at[1], at[2]].join(","))) continue;
    let end = at[0];
    while (cells.has([end + STEP, at[1], at[2]].join(","))) end += STEP;
    floor_rows.push({ from: at, to: [end, at[1], at[2]] });
  }
  for (const anchor of anchors) {
    if (marks.length >= 12) break;
    for (const n of [0, 1]) {
      const target: At = [anchor[0] + n * 180, anchor[1], anchor[2]];
      const at = candidates.filter((p) => p[2] === anchor[2] && distance(p, target) <= 270 && marks.every((m) => distance(m.at, p) >= 120))
        .sort((a, b) => distance(a, target) - distance(b, target))[0];
      if (!at) continue;
      const face = eye(at);
      const reads = lights.flatMap((lamp) => {
        const amount = lux(lamp, face);
        const source = sources.get(lamp.id);
        if (amount <= 0 || boxes.some((b) => b !== source && hits(b, face, lamp.at))) return [];
        return [{ lamp, amount }];
      });
      const practicals = reads.filter(({ lamp }) => sources.has(lamp.id) && distance(lamp.at, face) <= 600)
        .sort((a, b) => b.amount - a.amount).slice(0, 4);
      const total = reads.reduce((sum, { amount }) => sum + amount, 0);
      marks.push({ at, lamps: practicals.map(({ lamp }) => lamp.id), lux: Math.round(total * 10) / 10 });
    }
  }
  const sight_lines: WorldEye[] = [];
  for (const [i, a] of marks.entries()) {
    for (const b of marks.slice(i + 1)) {
      if (distance(a.at, b.at) > 800) continue;
      const at = eye(a.at), to = eye(b.at);
      if (!boxes.some((body) => hits(body, at, to))) sight_lines.push({ at, to });
    }
  }
  if (world.sky.sun_height <= -8) {
    const dark = marks.filter((m) => m.lux < 10);
    if (dark.length || !marks.length) {
      const at = dark[0]?.at;
      add("dark", at ? `${dark.length} of ${marks.length} standing marks have under 10 lux of direct lamp light at night, beginning near (${at.join(", ")}).` :
        "There is no clear standing mark where night light can be checked.", [], "light", at);
    }
  }
  return { findings, more, film: { open_floor: Math.round(floor * 10) / 10, floor_rows, floor_step: STEP, marks, sight_lines } };
}

/** A drawn sky: rain brings its clouds, haze and wet ground with it. */
export function drawSky(sky: WorldSky): WorldSky {
  const rain = unit(sky.rain);
  const clouds = Math.max(unit(sky.clouds), 0.8 * Math.sqrt(rain));
  const fog = Math.max(unit(sky.fog), 0.35 * rain);
  const next = { ...sky, rain, clouds, fog, wet: Math.max(unit(sky.wet), rain) };
  return { ...next, lighting: lightOf(next) };
}

/** The light that belongs to the numbers of a sky, whoever set them. */
export function lightOf({ sun_height, clouds, fog, exposure }: WorldSky): NonNullable<WorldSky["lighting"]> {
  const day = unit((sun_height + 8) / 14);
  const high = unit(sun_height / 30);
  return {
    // The air takes the sun off the ground by itself. Until 18 degrees under the horizon it still makes the dusk.
    sun_lux: Math.round(110_000 * (1 - 0.85 * clouds ** 2) * (1 - 0.5 * fog) * unit((sun_height + 18) / 18)),
    sun_kelvin: Math.round(3300 + 2500 * high + 900 * clouds * (1 - high)),
    moon_lux: 0.35 * unit(-sun_height / 8) * (1 - 0.85 * clouds) * (1 - 0.5 * fog),
    sky_gain: 0.45 + 0.55 * day,
    exposure_bias: Math.min(6, exposure - 1.35 * (1 - day) + 0.35 * clouds * day),
  };
}
