import type { Moment, Scene, Shot } from "@zoawu/contracts";
import type { Level, LevelObject, Point } from "../plan/layout.js";
import { router } from "../plan/route.js";

/**
 * The camera department. A scene is one take: the camera walks from shot to shot through the real
 * room, and a scene that goes on as play ends in the player's eyes. Everything here is geometry in
 * meters and seconds; an engine only has to follow the path.
 */

/** Where the camera is, where it looks and how. Unity axes: yaw 0 looks to the door, pitch 90 down. */
export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  lens_mm: number;
  /** Distance that is sharp, and the f-stop that decides how much around it is. */
  focus_m: number;
  f_stop: number;
}
export type CameraKey = CameraPose & { t: number };

export interface TimedShot extends Omit<Shot, "subject" | "move"> {
  /** Its entry in the production bible. */
  id: string;
  subject: Shot["subject"] | "player";
  move: Shot["move"] | "handover";
  at_s: number;
  length_s: number;
}

/** What the engine builds a scene from: `Assets/Zoawu/Cinematics/<scene>-camera.json`. */
export interface CameraPath {
  scene: string;
  length_s: number;
  /** The scene begins in the player's eyes, or hands over to them at its end. */
  from_player: boolean;
  to_player: boolean;
  /** `photo_at_s` is when the build proof takes a picture of the shot. */
  shots: Array<{ id: string; name: string; subject: string; at_s: number; length_s: number; photo_at_s: number }>;
  keys: CameraKey[];
}

/** 60 degrees from top to bottom. The game's play camera uses the same lens. */
export const PLAY_LENS_MM = 20.785;
const EYE_M = 1.7;
const DEEP_F = 16;
const SHALLOW_F = 1.4;
const SENSOR_MM = 24;
/** The share of the picture's height a subject fills. */
const FILL: Record<Shot["size"], number> = { wide: 0.4, medium: 0.65, close: 1.1 };
const ABOVE: Record<Shot["size"], number> = { wide: 0.9, medium: 0.45, close: 0.15 };
/** The camera never goes lower, so things below KNEE are not in its way. */
const LOWEST = 1.35;
const KNEE = 1.05;
const CLEARANCE = 0.3;
const PANEL_FACE = 0.24;
/** A walking operator. */
const WALK_M_S = 1.4;
const TURN_DEG_S = 70;
const SHORTEST_TRAVEL_S = 1.2;
/** A shot needs this long after the camera has arrived to be read. */
const SETTLE_S = 1.6;
const RATE = 30;
/** Rounds off every corner of the path, in space and in speed. */
const SMOOTH_S = 0.3;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
const degrees = (radians: number) => (radians * 180) / Math.PI;
/** `to`, named so that turning there from `from` is the short way round. */
const nearest = (from: number, to: number) => to - 360 * Math.round((to - from) / 360);

type Vec = [number, number, number];
interface Subject {
  at: Vec;
  /** The height that has to fit, in meters. */
  extent: number;
  /** The way it faces. */
  front: [number, number];
}

const reach = (o: LevelObject) => {
  const turned = Math.abs(Math.round(o.yaw / 90)) % 2 === 1;
  const [w, d] = turned ? [o.size[1], o.size[0]] : o.size;
  return { x: w / 2, z: d / 2 };
};
const inside = (o: LevelObject, x: number, z: number, gap: number) => {
  const half = reach(o);
  return Math.abs(x - o.x) < half.x + gap && Math.abs(z - o.z) < half.z + gap;
};

function subjectOf(level: Level, name: string): Subject {
  if (name.startsWith("goal.")) {
    const goal = Math.max(0, level.goals.findIndex((g) => `goal.${g.id}` === name));
    const object = level.stops.map((s) => level.objects[s.object]!).find((o) => o.goal === goal);
    if (object) {
      const turn = (object.yaw * Math.PI) / 180;
      return {
        at: [object.x, object.y + object.height / 2, object.z],
        extent: Math.max(object.height, object.size[0] * 0.6, 0.35),
        front: [Math.sin(turn), Math.cos(turn)],
      };
    }
  }
  if (name === "room") return { at: [0, 1, level.depth * 0.1], extent: level.depth * 0.3, front: [0, -1] };
  return { at: [0, 1.2, level.depth / 2], extent: 2.6, front: [0, -1] };
}

/** Looking from a place at a point. */
function aim(from: Vec, at: Vec): { yaw: number; pitch: number; distance: number } {
  const [dx, dy, dz] = [at[0] - from[0], at[1] - from[1], at[2] - from[2]];
  return { yaw: degrees(Math.atan2(dx, dz)), pitch: -degrees(Math.atan2(dy, Math.hypot(dx, dz))), distance: Math.hypot(dx, dy, dz) };
}

const DEFAULTS: Record<"intro" | "ending", (goals: Array<{ id: string }>) => Shot[]> = {
  intro: (goals) => [
    { subject: "room", size: "wide", move: "push_in", lens_mm: 24, focus: "deep", at_least_s: 0, why: "Where we are, and that nobody else is here." },
    { subject: `goal.${goals[0]?.id ?? "g1"}`, size: "medium", move: "push_in", lens_mm: 35, focus: "subject", at_least_s: 0, why: "What the player has to do first." },
    { subject: "door", size: "wide", move: "drift", lens_mm: 24, focus: "deep", at_least_s: 0, why: "The way out, and that it is shut." },
  ],
  ending: () => [
    { subject: "door", size: "medium", move: "pull_out", lens_mm: 24, focus: "deep", at_least_s: 0, why: "The door is open and the room is behind us." },
  ],
};
/** Scenes the camera belongs to. While a goal is answered, it is the player's. */
export const hasCamera = (when: Moment): when is Exclude<Moment, { on: "goal" }> => when.on !== "goal";

/**
 * The shots of a scene, each with the line it begins on. A scene nobody has staged gets one shot a
 * line from the usual ones. A shot of a goal that is gone shows the first goal.
 */
export function shotsOf(scene: Pick<Scene, "when" | "lines">, goals: Array<{ id: string }>): Array<{ line: string; shot: Shot }> {
  if (!hasCamera(scene.when)) return [];
  const usual = DEFAULTS[scene.when.on](goals);
  const staged = scene.lines.some((l) => l.shot);
  return scene.lines.flatMap(({ id, shot }, i) => {
    const own = shot ?? (!staged || i === 0 ? usual[i] : undefined);
    if (!own) return [];
    const known = !own.subject.startsWith("goal.") || goals.some((g) => own.subject === `goal.${g.id}`);
    return [{ line: id, shot: known ? own : { ...own, subject: `goal.${goals[0]?.id}` } }];
  });
}

interface Staged {
  /** The way here from the shot before, and how long that takes. */
  way: Vec[];
  travel_s: number;
  /** The shortest this shot can be: arrive, then be seen. */
  needs_s: number;
  enter: CameraPose;
  rest: CameraPose;
  subject: Subject | undefined;
}

type Staging = Pick<Shot, "size" | "lens_mm" | "focus" | "at_least_s"> & { subject: string; move: string };

/** The room as the camera has to get through it. */
function setOf(level: Level, clearance = CLEARANCE) {
  const { width, depth, objects } = level;
  const tall = objects.filter((o) => o.solid && o.y + o.height > KNEE);
  /** The doorway and the chamber behind it, where an ending begins. */
  const isDoorway = (x: number, z: number) => z > depth / 2 - 1 && Math.abs(x) <= 0.4;
  const isBlocked = (x: number, z: number) =>
    !isDoorway(x, z) &&
    (Math.abs(x) > width / 2 - PANEL_FACE - clearance ||
      Math.abs(z) > depth / 2 - PANEL_FACE - clearance ||
      tall.some((o) => inside(o, x, z, clearance)));
  /** Nothing solid stands between the camera and what it looks at. */
  const isSeen = (from: Vec, at: Vec) => {
    const steps = Math.ceil(Math.hypot(at[0] - from[0], at[2] - from[2]) / 0.05);
    for (let i = 1; i < steps; i++) {
      const [x, y, z] = [0, 1, 2].map((axis) => mix(from[axis]!, at[axis]!, i / steps)) as Vec;
      if (objects.some((o) => o.solid && !inside(o, at[0], at[2], 0.05) && inside(o, x, z, 0) && y < o.y + o.height)) return false;
    }
    return true;
  };
  return { isBlocked, isSeen, ...router(width, depth, isBlocked) };
}

const player = (z: number): CameraPose => ({ x: 0, y: EYE_M, z, yaw: 0, pitch: 0, lens_mm: PLAY_LENS_MM, focus_m: 4, f_stop: DEEP_F });
/** Where the player is when a scene begins or ends as play. */
const exitView = (level: Level) => player(level.depth / 2 + 0.3);
const spawnView = (level: Level): CameraPose => ({ ...player(level.spawn.z), x: level.spawn.x });
const spotOf = (pose: CameraPose): Vec => [pose.x, pose.y, pose.z];

/** Finds where the camera stands for every shot of a scene, how it moves there, and the ways between. */
function stage(level: Level, on: "intro" | "ending", shots: Staging[]): Staged[] {
  const room = setOf(level);
  const places = room.places();
  let before = on === "ending" ? exitView(level) : undefined;

  return shots.map((shot) => {
    const from = before;
    const link = (enter: CameraPose) => {
      if (!from) return { way: [spotOf(enter)], travel_s: 0 };
      const corners = room.findRoute(from, enter, 0.15) ?? [];
      const flat = [{ x: from.x, z: from.z }, ...corners.slice(0, -1), { x: enter.x, z: enter.z }];
      const lengths = flat.map((p, i) => (i === 0 ? 0 : Math.hypot(p.x - flat[i - 1]!.x, p.z - flat[i - 1]!.z)));
      const total = lengths.reduce((a, b) => a + b, 0);
      let gone = 0;
      const way = flat.map((p, i): Vec => {
        gone += lengths[i]!;
        return [p.x, mix(from.y, enter.y, total ? gone / total : 1), p.z];
      });
      const turn = Math.hypot(nearest(from.yaw, enter.yaw) - from.yaw, enter.pitch - from.pitch);
      return { way, travel_s: Math.max(SHORTEST_TRAVEL_S, total / WALK_M_S, turn / TURN_DEG_S) };
    };

    if (shot.move === "handover") {
      const rest = spawnView(level);
      const { way, travel_s } = link(rest);
      return { way, travel_s, needs_s: travel_s + 0.4, enter: rest, rest, subject: undefined };
    }

    const subject = subjectOf(level, shot.subject);
    const { at } = subject;
    const wanted = Math.max(0.8, ((subject.extent / FILL[shot.size]) * shot.lens_mm) / SENSOR_MM);
    const height = clamp(at[1] + ABOVE[shot.size], LOWEST, 2.3);
    const facing = degrees(Math.atan2(subject.front[0], subject.front[1]));
    const poseAt = (p: Vec): CameraPose => {
      const { yaw, pitch, distance } = aim(p, at);
      return { x: p[0], y: p[1], z: p[2], yaw, pitch, lens_mm: shot.lens_mm, focus_m: distance, f_stop: shot.focus === "deep" ? DEEP_F : SHALLOW_F };
    };
    const isSameView = (pose: CameraPose, x: number, z: number, round: number) =>
      Math.hypot(x - pose.x, z - pose.z) < 1.5 && Math.abs(nearest(pose.yaw, round + 180) - pose.yaw) < 30;
    let place: Vec | undefined;
    let best = Infinity;
    for (const { x, z } of places) {
      const distance = Math.hypot(x - at[0], height - at[1], z - at[2]);
      if (distance < 0.6) continue;
      const round = degrees(Math.atan2(x - at[0], z - at[2]));
      const angle = Math.abs(nearest(facing, round) - facing);
      // A little from the side shows depth. From behind there is nothing to see.
      const cost =
        (3 * Math.abs(distance - wanted)) / wanted +
        Math.abs(angle - 28) / 45 +
        (angle > 80 ? 5 : 0) +
        // Not across the whole room for nothing, and not the picture that was just there.
        (from ? 0.06 * Math.hypot(x - from.x, z - from.z) + (isSameView(from, x, z, round) ? 1.5 : 0) : 0);
      if (cost < best && room.isSeen([x, height, z], at)) [best, place] = [cost, [x, height, z]];
    }
    place ??= [0, height, level.spawn.z];

    const away = Math.hypot(place[0] - at[0], place[2] - at[2]) || 1;
    const [bx, bz] = [(place[0] - at[0]) / away, (place[2] - at[2]) / away];
    // The place found is the far end of a move towards or away from the subject, and one end of any other.
    const [mx, mz, amount] = {
      push_in: [-bx, -bz, Math.min(1.4, 0.35 * away)],
      pull_out: [-bx, -bz, Math.min(1.4, 0.35 * away)],
      drift: [-bz, bx, 1],
      hold: [-bz, bx, 0.12],
    }[shot.move as Shot["move"]] as [number, number, number];
    let other = place;
    for (const scale of [1, -1, 0.7, -0.7, 0.4, -0.4, 0.2, -0.2]) {
      const p: Vec = [place[0] + mx * amount * scale, place[1], place[2] + mz * amount * scale];
      const free = !room.isBlocked(p[0], p[2]) && room.isClear({ x: p[0], z: p[2] }, { x: place[0], z: place[2] });
      if (free && room.isSeen(p, at)) {
        other = p;
        break;
      }
    }
    const [enter, rest] = shot.move === "push_in" ? [place, other] : [other, place];
    const pose = poseAt(enter);
    const { way, travel_s } = link(pose);
    before = poseAt(rest);
    return { way, travel_s, needs_s: Math.max(travel_s + SETTLE_S, shot.at_least_s), enter: pose, rest: before, subject };
  });
}

/** The seconds every shot of a scene needs in this room, for the timing sheet. */
export function shotNeeds(level: Level, on: "intro" | "ending", shots: Staging[]): number[] {
  return stage(level, on, shots).map((s) => s.needs_s);
}

/** One smooth path through all shots at the times on the sheet. */
export function cameraPath(level: Level, scene: "intro" | "ending", length_s: number, shots: TimedShot[]): CameraPath {
  const staged = stage(level, scene, shots);
  const count = Math.ceil(length_s * RATE) + 1;
  const raw: CameraPose[] = [];
  let last = scene === "ending" ? exitView(level) : staged[0]!.enter;
  let current = -1;
  let from = last;
  for (let i = 0; i < count; i++) {
    const t = i / RATE;
    const index = Math.max(0, shots.findLastIndex((s) => t >= s.at_s - 1e-6));
    if (index !== current) [current, from] = [index, last];
    const shot = shots[index]!;
    const { way, travel_s, enter, rest, subject } = staged[index]!;
    const into = t - shot.at_s;
    if (into < travel_s) {
      const k = ease(into / travel_s);
      const [x, y, z] = along(way, k);
      last = {
        ...{ x, y, z },
        yaw: mix(from.yaw, nearest(from.yaw, enter.yaw), k),
        pitch: mix(from.pitch, enter.pitch, k),
        lens_mm: mix(from.lens_mm, enter.lens_mm, k),
        focus_m: mix(from.focus_m, enter.focus_m, k),
        f_stop: mix(from.f_stop, enter.f_stop, k),
      };
    } else {
      const k = clamp((into - travel_s) / Math.max(0.1, shot.length_s - travel_s), 0, 1);
      const p = [0, 1, 2].map((axis) => mix(spotOf(enter)[axis]!, spotOf(rest)[axis]!, k)) as Vec;
      const view = subject && aim(p, subject.at);
      last = {
        ...enter,
        ...{ x: p[0], y: p[1], z: p[2] },
        ...(view && { yaw: nearest(last.yaw, view.yaw), pitch: view.pitch, focus_m: view.distance }),
        ...(!view && { yaw: nearest(last.yaw, rest.yaw) }),
      };
    }
    raw.push(last);
  }

  const keys = smooth(raw)
    .map((pose, i) => ({ t: i / RATE, ...pose }))
    .filter((_, i) => i % 3 === 0 || i === count - 1)
    .map((key) => Object.fromEntries(Object.entries(key).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4])) as unknown as CameraKey);
  return {
    scene,
    length_s,
    from_player: scene === "ending",
    to_player: shots.at(-1)?.move === "handover",
    shots: shots.map((shot, i) => {
      const { travel_s } = staged[i]!;
      const subject = shot.subject.replace("goal.", "goal-");
      return {
        ...{ id: shot.id, name: `${scene}-${i + 1}-${subject}`, subject: shot.subject, at_s: shot.at_s, length_s: shot.length_s },
        photo_at_s: Math.round((shot.at_s + travel_s + 0.6 * (shot.length_s - travel_s)) * 100) / 100,
      };
    }),
    keys,
  };
}

/** The point a share of the way along a line of corners. */
function along(way: Vec[], share: number): Vec {
  const lengths = way.slice(1).map((p, i) => Math.hypot(...(p.map((v, axis) => v - way[i]![axis]!) as Vec)));
  let left = share * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]!) return way[i]!.map((v, axis) => mix(v, way[i + 1]![axis]!, lengths[i] ? left / lengths[i]! : 1)) as Vec;
    left -= lengths[i]!;
  }
  return way.at(-1)!;
}

/** A bell-shaped average over time, which leaves no corner in the path or its speed. */
function smooth(raw: CameraPose[]): CameraPose[] {
  const span = Math.ceil(3 * SMOOTH_S * RATE);
  const weights = Array.from({ length: 2 * span + 1 }, (_, i) => Math.exp(-0.5 * ((i - span) / (SMOOTH_S * RATE)) ** 2));
  const total = weights.reduce((a, b) => a + b, 0);
  const fields = Object.keys(raw[0]!) as Array<keyof CameraPose>;
  return raw.map((_, i) => {
    const pose = {} as CameraPose;
    for (const field of fields) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k]! * raw[clamp(i + k - span, 0, raw.length - 1)]![field];
      pose[field] = sum / total;
    }
    return pose;
  });
}

/** What a viewer would notice as a mistake of the camera, or nothing. */
export function cameraProblems(level: Level, path: CameraPath): string[] {
  // The smoothing cuts corners, for which half of the clearance is there.
  const room = setOf(level, CLEARANCE / 2);
  const problems = new Set<string>();
  const nameAt = (t: number) => `Shot ${Math.max(0, path.shots.findLastIndex((s) => t >= s.at_s)) + 1} of the ${path.scene}`;
  path.keys.forEach((key, i) => {
    if (room.isBlocked(key.x, key.z)) problems.add(`${nameAt(key.t)} passes through something in the room.`);
    const before = path.keys[i - 1];
    if (!before) return;
    const s = key.t - before.t;
    if (Math.hypot(key.x - before.x, key.y - before.y, key.z - before.z) / s > 3) problems.add(`${nameAt(key.t)} moves faster than a person can follow.`);
    if (Math.hypot(key.yaw - before.yaw, key.pitch - before.pitch) / s > 150) problems.add(`${nameAt(key.t)} turns faster than a person can follow.`);
  });
  path.shots.forEach((shot, i) => {
    if (shot.subject === "player") return;
    const key = path.keys.findLast((k) => k.t <= shot.photo_at_s)!;
    const { at } = subjectOf(level, shot.subject);
    const view = aim([key.x, key.y, key.z], at);
    const half = degrees(Math.atan(SENSOR_MM / 2 / key.lens_mm));
    const off = Math.max(Math.abs(nearest(key.yaw, view.yaw) - key.yaw) / 1.6, Math.abs(view.pitch - key.pitch));
    if (off > half || !room.isSeen([key.x, key.y, key.z], at)) problems.add(`Shot ${i + 1} of the ${path.scene} does not show its subject.`);
  });
  return [...problems];
}
