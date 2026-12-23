import type { CutSheet, FilmRecipe, FilmShot, FootSurface, Genre, SceneScore, SceneSound, SoundCue, WorldEye } from "@zoawu/contracts";
import { LEAD_S } from "../film/direction.js";
import { SCENE_LOOP_S } from "./sound.js";

type Spot = WorldEye["at"];

export interface SoundPlace {
  inside?: boolean;
  sizeM?: number;
  surface?: FootSurface;
  rain?: number;
  wind?: number;
  objects?: readonly { sound: "water" | "machines"; at?: Spot }[];
}

/** Ambience level, tension level, and the tension at which the bed enters. */
const TENDENCIES: Record<Genre, readonly [number, number, number]> = {
  drama: [-23, -25, 0.55], thriller: [-24, -19, 0.35], horror: [-27, -17, 0.3],
  action: [-20, -17, 0.4], adventure: [-21, -23, 0.45], comedy: [-22, -29, 0.8],
  racing: [-18, -19, 0.45], puzzle: [-25, -27, 0.7],
};
const DISTANCE: Record<FilmShot["size"], number> = { wide: 700, full: 400, medium: 240, close: 135, detail: 85 };
const HEAD_CM = 155;
const bound = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const atHeight = ([x, y, z]: Spot, h: number): Spot => [x, y, z + h];

/** `cameras` are the resolved shot poses, by shot id, when available. Recording lengths are by beat id. */
export function scoreScene(
  recipe: FilmRecipe, sheet: CutSheet, place: SoundPlace = {},
  cameras: ReadonlyMap<string, WorldEye> = new Map(), voiceSeconds: ReadonlyMap<string, number> = new Map(),
): SceneScore {
  const room = place.inside === false ? 0 : bound(place.sizeM ?? 5, 2, 100);
  const cues: SoundCue[] = [];
  const genres = Object.entries(recipe.genres) as [Genre, number][];
  const shares = genres.reduce((sum, [, share]) => sum + share, 0);
  const blend = (i: 0 | 1 | 2) => shares > 0
    ? genres.reduce((sum, [genre, share]) => sum + TENDENCIES[genre][i] * share, 0) / shares : TENDENCIES.drama[i];
  const [airDb, bedDb, threshold] = [blend(0), blend(1), blend(2)];
  const people = new Map(recipe.people.map((person) => [person.who, person]));
  const beats = new Map(recipe.beats.map((beat) => [beat.id, beat]));
  const shots = new Map(recipe.shots.map((shot) => [shot.id, shot]));
  const cuts = sheet.shots.filter((cut) => cut.length > 0 && shots.has(cut.id));
  const walks = new Map<string, { at: number; length: number; from: Spot; to: Spot }[]>();
  for (const { id, at, walk } of sheet.beats) {
    const beat = beats.get(id)!;
    if (!beat.walk || !walk) continue;
    const path = walks.get(beat.who) ?? [];
    path.push({ at, length: walk, from: path.at(-1)?.to ?? people.get(beat.who)!.at, to: beat.walk });
    walks.set(beat.who, path);
  }

  function feet(who: string, at: number): Spot {
    const walk = walks.get(who)?.findLast((w) => w.at <= at);
    if (!walk) return people.get(who)!.at;
    const part = bound((at - walk.at) / walk.length, 0, 1);
    return walk.from.map((start, i) => start + part * (walk.to[i]! - start)) as Spot;
  }

  function view(at: number): WorldEye | undefined {
    const cut = cuts.findLast((c) => c.at <= at);
    if (!cut) return;
    const shot = shots.get(cut.id)!;
    const eye = cameras.get(cut.id) ?? shot.eye;
    if (eye) return eye;
    const subject = people.get(shot.of) ?? recipe.people[0];
    if (!subject) return;
    const to = atHeight(feet(subject.who, at), HEAD_CM);
    const angle = subject.turn * Math.PI / 180;
    const far = DISTANCE[shot.size];
    return { at: [to[0] + far * Math.cos(angle), to[1] + far * Math.sin(angle), to[2]], to };
  }

  function perspective(at: number, source?: Spot) {
    const eye = source && view(at);
    if (!source || !eye) return { gainDb: 0, pan: 0 };
    const [x, y, z] = source.map((v, i) => v - eye.at[i]!) as Spot;
    const [dx, dy] = [eye.to[0] - eye.at[0], eye.to[1] - eye.at[1]];
    const right = (dx * y - dy * x) / Math.max(1, Math.hypot(dx, dy) * Math.hypot(x, y));
    return { gainDb: Math.max(-28, -16 * Math.log10(Math.max(1, Math.hypot(x, y, z) / 125))), pan: bound(right, -0.9, 0.9) };
  }

  function put(lane: Exclude<SoundCue["lane"], "voice">, sound: SceneSound, at: number, length: number, gainDb: number, source?: Spot) {
    const span = Math.min(length, sheet.length - at);
    if (span <= 0) return;
    const space = perspective(at, source);
    const fade = Math.min(0.015, span / 2);
    cues.push({ lane, sound, at, from: 0, length: span, fadeIn: fade, fadeOut: fade, gainDb: Math.max(-60, gainDb + space.gainDb), pan: space.pan });
  }

  /** Matched fades carry the same source across edits while the listener changes position. */
  function across(start: number, end: number, fade: number, add: (at: number, length: number, enter: number, leave: number, seen: number, i: number) => void) {
    if (end <= start) return;
    const edges = [start, ...new Set(cuts.map((c) => c.at).filter((at) => at > start && at < end)), end];
    const joins = edges.map((at, i) => i === 0 || i === edges.length - 1 ? 0 : Math.min(fade, (at - edges[i - 1]!) / 2, (edges[i + 1]! - at) / 2));
    for (let i = 0; i + 1 < edges.length; i++) {
      const a = edges[i]!, b = edges[i + 1]!, enter = joins[i]!, leave = joins[i + 1]!;
      add(a - enter, b + leave - a + enter, enter ? 2 * enter : Math.min(fade, (b - a) / 2), leave ? 2 * leave : Math.min(fade, (b - a) / 2), (a + b) / 2, i);
    }
  }

  function air(sound: SceneSound, level: number, source?: Spot) {
    across(0, sheet.length, 0.15, (at, length, fadeIn, fadeOut, seen, i) => {
      const space = perspective(seen, source);
      const shot = shots.get(cuts.findLast((cut) => cut.at <= seen)?.id ?? "");
      const wide = shot?.size === "wide" ? 0 : -2;
      cues.push({ lane: i ? "transition" : "ambience", sound, at, length, from: at % SCENE_LOOP_S, fadeIn, fadeOut, loop: true,
        gainDb: Math.max(-60, level + wide + space.gainDb), pan: space.pan });
    });
  }
  air(room ? "room" : "air", airDb);
  if (place.rain && place.rain > 0) air("rain", airDb - (room ? 12 : 2) - 12 * (1 - bound(place.rain, 0, 1)));
  if (place.wind && place.wind > 0) air("wind", airDb - (room ? 15 : 3) - 12 * (1 - bound(place.wind / 15, 0, 1)));
  for (const object of place.objects ?? []) air(object.sound, airDb - 3, object.at);

  for (const { id, at, length, voice, walk } of sheet.beats) {
    const beat = beats.get(id)!;
    const end = Math.min(sheet.length, at + length - beat.rest);
    if (walk) {
      const path = walks.get(beat.who)!.find((w) => w.at === at)!;
      const speed = Math.hypot(path.to[0] - path.from[0], path.to[1] - path.from[1]) / walk;
      const stride = bound(0.54 * Math.sqrt(135 / speed), 0.28, 0.85);
      const surface = place.surface ?? (room ? "hard" : "grass");
      for (let t = Math.min(0.16, walk / 2), i = 0; t < walk && at + t < end; t += stride, i++) {
        put("steps", `step-${surface}-${i % 2 ? "b" : "a"}`, at + t, 0.22, -15 + bound((speed - 135) / 30, -4, 4), feet(beat.who, at + t));
        if (i % 2 === 0) put("movement", "cloth", at + t, 0.36, -25, atHeight(feet(beat.who, at + t), 110));
      }
    }
    if (beat.says) {
      const starts = at + LEAD_S;
      put("breath", "breath", at + 0.07, 0.25, -28 + beat.tension * 5, atHeight(feet(beat.who, at), HEAD_CM));
      if (voice) across(starts, Math.min(end, starts + (voiceSeconds.get(id) ?? length)), 0.025,
        (at, length, fadeIn, fadeOut, seen) => {
          const { gainDb, pan } = perspective(seen, atHeight(feet(beat.who, seen), HEAD_CM));
          cues.push({ lane: "voice", sound: voice, at, from: at - starts, length, fadeIn, fadeOut, gainDb: gainDb * 0.45, pan: pan * 0.6 });
        });
    }
    if (beat.tension > threshold && end > at) {
      const fade = Math.min(0.55, (end - at) / 2);
      cues.push({ lane: "tension", sound: "tension", at, from: at % SCENE_LOOP_S, length: end - at, fadeIn: fade, fadeOut: fade, loop: true,
        gainDb: bedDb - 14 * (1 - beat.tension), pan: 0 });
    }
  }
  return { room, cues: cues.sort((a, b) => a.at - b.at) };
}
