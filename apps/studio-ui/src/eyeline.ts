import type { CastLight, CastRecipe, CastShot, CastTouch, CastView } from "@zoawu/contracts";

export type Vector = [number, number, number];

/** How the panel holds the camera: by what is in the picture, not by where the tripod stands. */
export interface Eyeline {
  look: string;
  /** Degrees around the person. 0 is in front, + goes to the person's left. */
  bearing: number;
  /** Cm that the lens stands over the point it looks at. */
  height: number;
  /** Cm of the person from the upper to the lower edge of the picture. */
  tall: number;
  /** The point it looks at, in cm over the eyes. */
  aim: number;
  lens: number;
  motion?: string | undefined;
  at?: number | undefined;
  exposure: number;
}

export const FRAMINGS = [
  ["face", "Face", { tall: 25, aim: -3 }],
  ["head", "Head", { tall: 40, aim: -5 }],
  ["bust", "Bust", { tall: 72, aim: -20 }],
  ["body", "Full", { tall: 215, aim: -78 }],
] as const;

export const DETAILS = [
  ["draft", "Draft", 0.6],
  ["high", "High", 1],
  ["film", "Film", 1.7],
] as const;
export type Detail = (typeof DETAILS)[number][0];

const SENSOR_MM = 36;
export const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
const round = (n: number, step: number) => Number((Math.round(n / step) * step).toFixed(4));

/** The light as the recipe graded it: the exposure belongs to the look, wherever it was photographed. */
function gradeOf(recipe: CastRecipe, look: string): Record<string, unknown> {
  return recipe.shots.find((s) => s.look === look && s.grade)?.grade ?? { auto_exposure_bias: 0 };
}

export function firstEyeline(recipe: CastRecipe): Eyeline {
  const look = Object.keys(recipe.looks)[0] ?? "side";
  return { look, bearing: 20, height: 0, tall: 40, aim: -5, lens: 85, exposure: Number(gradeOf(recipe, look).auto_exposure_bias ?? 0) };
}

export function underLight(recipe: CastRecipe, eyeline: Eyeline, look: string): Eyeline {
  return { ...eyeline, look, exposure: Number(gradeOf(recipe, look).auto_exposure_bias ?? 0) };
}

/** Pixels of the stage to pixels of the picture: whole eights, never more than the graphics card does at once. */
export function pictureSize(stage: { width: number; height: number }, scale: number): [number, number] {
  const fit = Math.min(scale, 2560 / Math.max(stage.width, stage.height, 1));
  const side = (n: number) => Math.max(64, Math.round((n * fit) / 8) * 8);
  return [side(stage.width), side(stage.height)];
}

export function viewOf(recipe: CastRecipe, eyeline: Eyeline, size: [number, number]): CastView {
  const wide = (eyeline.tall * size[0]) / size[1];
  return {
    look: eyeline.look,
    ...(eyeline.motion ? { motion: eyeline.motion, at: round(eyeline.at ?? 0, 0.01) } : {}),
    bearing: round(eyeline.bearing, 0.1),
    height: round(eyeline.height, 0.1),
    distance: clamp(round((wide * eyeline.lens) / SENSOR_MM, 0.1), 15, 2000),
    look_at: [0, 0, round(eyeline.aim, 0.1)],
    lens: eyeline.lens,
    aperture: eyeline.tall > 60 ? 8 : 16,
    size,
    grade: { ...gradeOf(recipe, eyeline.look), auto_exposure_bias: round(eyeline.exposure, 0.05) } as CastView["grade"] & object,
  };
}

/** The camera of a shot that exists, to look at it live. */
export function eyelineOf(shot: CastShot): Eyeline {
  const lens = shot.lens ?? 85;
  return {
    look: shot.look,
    bearing: shot.bearing ?? 0,
    height: shot.height ?? 0,
    tall: ((shot.distance * SENSOR_MM) / lens) * (shot.size[1] / shot.size[0]),
    aim: shot.look_at?.[2] ?? 0,
    lens,
    motion: shot.motion,
    at: shot.at,
    exposure: Number(shot.grade?.auto_exposure_bias ?? 0),
  };
}

export interface Picture {
  file: string;
  quality: "quick" | "fine" | "film";
  /** Per landmark: place in the picture (0..1) and cm from the lens. */
  spots?: Array<Vector | null>;
  right?: Vector;
  up?: Vector;
  toward?: Vector;
  width_cm?: number;
  view?: CastView;
  of?: [number, number];
}

/** The landmark under the pointer. Of two at one place the nearer to the lens wins, and one behind the head never does. */
export function spotAt(picture: Picture, x: number, y: number, reach = 0.05): number | null {
  const spots = picture.spots ?? [];
  const depths = spots.flatMap((s) => (s ? [s[2]] : [])).sort((a, b) => a - b);
  const middle = depths[Math.floor(depths.length / 2)] ?? 0;
  const aspect = picture.view ? picture.view.size[1] / picture.view.size[0] : 1;
  let best: number | null = null;
  let least = reach;
  spots.forEach((s, i) => {
    if (!s || s[2] > middle + 6) return;
    const cost = Math.hypot(s[0] - x, (s[1] - y) * aspect) + Math.max(0, s[2] - middle) * 0.002;
    if (cost < least) [best, least] = [i, cost];
  });
  return best;
}

/** A pull in the picture, as a move of the clay in cm. */
export function pull(picture: Picture, dx: number, dy: number): Vector {
  const { right = [1, 0, 0], up = [0, 0, 1], width_cm: wide = 0, view } = picture;
  const aspect = view ? view.size[1] / view.size[0] : 1;
  return right.map((r, k) => r * dx * wide - (up[k] ?? 0) * dy * wide * aspect) as Vector;
}

/** The landmark on the other half of the face. A person faces +Y, so left and right are X. */
export function mirrorOf(landmarks: readonly Vector[], spot: number): number {
  const from = landmarks[spot];
  if (!from) return spot;
  let best = spot;
  let least = Infinity;
  landmarks.forEach((p, i) => {
    const far = Math.hypot(p[0] + from[0], p[1] - from[1], p[2] - from[2]);
    if (far < least) [best, least] = [i, far];
  });
  return best;
}

const LIMIT = 4;
/** The last touch on a spot takes the change, so a spot that is pulled ten times stays one line of the recipe. */
export function touch(sculpt: readonly CastTouch[], at: number, change: { by?: Vector; to?: Vector; radius?: number }): CastTouch[] {
  const index = sculpt.findLastIndex((t) => t.at === at);
  const old = sculpt[index] ?? { at, radius: 1.2, move: [0, 0, 0] };
  const move = (change.to ?? old.move.map((m, k) => m + (change.by?.[k] ?? 0))).map((m) => clamp(round(m, 0.01), -LIMIT, LIMIT)) as Vector;
  const next: CastTouch = { ...old, radius: change.radius ?? old.radius ?? 0, move };
  return index < 0 ? [...sculpt, next] : sculpt.map((t, i) => (i === index ? next : t));
}

export function sculptBoth(
  sculpt: readonly CastTouch[],
  landmarks: readonly Vector[],
  at: number,
  change: { by?: Vector; to?: Vector; radius?: number },
  both: boolean,
): CastTouch[] {
  const done = touch(sculpt, at, change);
  const other = mirrorOf(landmarks, at);
  if (!both || other === at) return done;
  const flip = (v: Vector | undefined): Vector | undefined => v && [-v[0], v[1], v[2]];
  const [by, to] = [flip(change.by), flip(change.to)];
  return touch(done, other, { ...(by && { by }), ...(to && { to }), ...(change.radius !== undefined && { radius: change.radius }) });
}

/** The regions whose skin has a colour of its own, by the landmark they lie around. */
export const REGIONS = ["scalp", "forehead", "nose", "under_eye", "cheeks", "lips", "chin", "ears"] as const;
export type Region = (typeof REGIONS)[number];

/** Which region a spot belongs to, from where it lies around the eyes: X to the side, Z up, in cm. */
export function regionOf(spot: Vector, eyes: Vector): Region {
  const [side, z] = [Math.abs(spot[0] - eyes[0]), spot[2] - eyes[2]];
  if (side > 7.8 && z < 3) return "ears";
  if (z > 9) return "scalp";
  if (z > 1.2) return "forehead";
  if (side < 2.4 && z > -5.6) return "nose";
  if (side < 6 && z > -2.9) return "under_eye";
  if (side < 3.2 && z > -8.6) return "lips";
  if (side < 4.5) return "chin";
  return "cheeks";
}

/** A lamp by meaning: where around the person it hangs, instead of three coordinates. */
export function lampOf(light: CastLight) {
  const [x, y, z] = light.at ?? [0, 100, 0];
  return { around: Math.round((Math.atan2(x, y) * 180) / Math.PI), height: z, away: Math.hypot(x, y) };
}
export function placeLamp(light: CastLight, to: Partial<ReturnType<typeof lampOf>>): CastLight {
  const { around, height, away } = { ...lampOf(light), ...to };
  const angle = (around * Math.PI) / 180;
  return { ...light, at: [round(Math.sin(angle) * away, 0.1), round(Math.cos(angle) * away, 0.1), round(height, 0.1)] };
}

/** Sets one value deep in a recipe without touching the one that is on screen. */
export function put<T>(target: T, path: ReadonlyArray<string | number>, value: unknown): T {
  const [head, ...rest] = path;
  if (head === undefined) return value as T;
  const base = (Array.isArray(target) ? [...target] : { ...(target ?? {}) }) as Record<string | number, unknown>;
  base[head] = put(base[head], rest, value);
  return base as T;
}
export function pick(target: unknown, path: ReadonlyArray<string | number>): unknown {
  return path.reduce<unknown>((o, key) => (o as Record<string | number, unknown> | undefined)?.[key], target);
}

/** `WI_Hair_S_SideSweptFringe` as a person says it. */
export function itemName(item: string): string {
  const words = item.replace(/^WI_[A-Za-z]+_/, "").replace(/^[SML]_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The same colour at another brightness, 0 to 1 as an eye sees it. Black has no colour left, so grey comes out of it. */
export function lighter(colour: readonly number[], bright: number): number[] {
  const now = colour[1] ?? 0;
  return colour.map((c, i) => (i > 2 ? c : Number(((now > 0 ? c / now : 1) * bright * bright).toFixed(6))));
}

/** What somebody typed as a name, as the daemon takes one. */
export const idOf = (name: string, most = 41) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, most).replace(/-$/, "");

/** A name that no shot or line has yet. */
/** `bare`: the first of its name goes without a number. */
export function freeName(taken: Iterable<string>, stem: string, bare = false): string {
  const names = new Set(taken);
  if (bare && !names.has(stem)) return stem;
  for (let i = 1; ; i++) {
    const name = `${stem}-${String(i).padStart(2, "0")}`;
    if (!names.has(name)) return name;
  }
}
