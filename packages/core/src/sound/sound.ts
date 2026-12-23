import type { FootSurface, PlanIdea, SceneSound } from "@zoawu/contracts";

/**
 * Every sound of a game, worked out from formulas: no samples, no model, no network, so the result
 * is Zoawu's own work (CC0). Deterministic, and it runs in the browser too, where Studio plays it.
 */
export const SAMPLE_RATE = 48_000;
type Ambience = PlanIdea["ambience"];
type Wave = Float32Array;

/** The background sound repeats after this long, without a seam. */
const LOOP_S = 12;
export const SCENE_LOOP_S = LOOP_S;
const TAU = Math.PI * 2;

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const silence = (seconds: number): Wave => new Float32Array(Math.round(seconds * SAMPLE_RATE));

/** Adds one sound to another. Past the end it carries on at the start, so loops stay seamless. */
function mix(into: Wave, sound: Wave, at = 0, gain = 1): Wave {
  const start = Math.round(at * SAMPLE_RATE);
  for (let i = 0; i < sound.length; i++) into[(start + i) % into.length]! += sound[i]! * gain;
  return into;
}

/** Noise through a two-pole filter. `center` may move over time, in Hz. */
function noise(seconds: number, seed: number, kind: "low" | "band", center: number | ((t: number) => number), q = 0.7): Wave {
  const out = silence(seconds);
  const next = random(seed);
  let low = 0;
  let band = 0;
  for (let i = 0; i < out.length; i++) {
    const hz = typeof center === "number" ? center : center(i / SAMPLE_RATE);
    const g = Math.tan((Math.PI * hz) / SAMPLE_RATE);
    const k = 1 / q;
    const high = (next() * 2 - 1 - low - (g + k) * band) / (1 + g * (g + k));
    const b = g * high + band;
    const l = g * b + low;
    band = g * high + b;
    low = g * b + l;
    out[i] = kind === "low" ? l : b * k;
  }
  return out;
}

/** Noise that ends where it began: its tail is faded into its head. */
function noiseLoop(seed: number, kind: "low" | "band", center: number | ((t: number) => number), q?: number): Wave {
  const fade = SAMPLE_RATE;
  const long = noise(LOOP_S + 1, seed, kind, center, q);
  const out = long.slice(0, LOOP_S * SAMPLE_RATE);
  for (let i = 0; i < fade; i++) {
    const t = (i / fade) * (Math.PI / 2);
    out[i] = long[i]! * Math.sin(t) + long[out.length + i]! * Math.cos(t);
  }
  return out;
}

/** A tone that glides from one pitch to another. */
function tone(seconds: number, from: number, to = from, decay = 0, harmonics: number[] = [1]): Wave {
  const out = silence(seconds);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    phase += (TAU * from * (to / from) ** t) / SAMPLE_RATE;
    let value = 0;
    harmonics.forEach((level, n) => (value += level * Math.sin(phase * (n + 1))));
    out[i] = value * Math.exp((-decay * i) / SAMPLE_RATE);
  }
  return soften(out, 0.004, 0.02);
}

/** Fades the ends, in seconds, so that nothing clicks. */
function soften(wave: Wave, attack: number, release: number): Wave {
  const a = attack * SAMPLE_RATE;
  const r = release * SAMPLE_RATE;
  return wave.map((v, i) => v * Math.min(1, i / a, (wave.length - 1 - i) / r));
}

const shape = (wave: Wave, level: (t: number) => number): Wave => wave.map((v, i) => v * level(i / SAMPLE_RATE));
/** Slow swell that fits the loop a whole number of times. */
const swell = (times: number, depth: number, shift = 0) => (t: number) =>
  1 - depth / 2 + (depth / 2) * Math.sin(TAU * ((times * t) / LOOP_S + shift));

function hum(hz: number, levels: number[]): Wave {
  return Float32Array.from({ length: LOOP_S * SAMPLE_RATE }, (_, i) =>
    levels.reduce((sum, level, n) => sum + level * Math.sin((TAU * hz * (n + 1) * i) / SAMPLE_RATE), 0),
  );
}

function scaleTo(wave: Wave, level: number, of: "peak" | "rms"): Wave {
  let peak = 0;
  let power = 0;
  for (const v of wave) {
    peak = Math.max(peak, Math.abs(v));
    power += v * v;
  }
  if (peak === 0) return wave;
  const rms = Math.sqrt(power / wave.length);
  const gain = of === "peak" ? level / peak : Math.min(level / rms, 0.9 / peak);
  return wave.map((v) => v * gain);
}

function drips(into: Wave, count: number, seed: number, gain: number): Wave {
  const next = random(seed);
  for (let i = 0; i < count; i++) {
    const pitch = 700 + next() * 900;
    const at = ((i + next() * 0.8) * LOOP_S) / count;
    const drop = tone(0.16, pitch, pitch * 1.7, 28);
    // Two softer repeats stand in for the echo of a bare room.
    [1, 0.35, 0.15].forEach((level, n) => mix(into, drop, at + n * 0.13, gain * level * (0.5 + next() / 2)));
  }
  return into;
}

function background(ambience: Ambience): Wave {
  const out = silence(LOOP_S);
  switch (ambience) {
    case "none":
      return out;
    case "station":
      mix(out, shape(noiseLoop(11, "low", 260), swell(2, 0.3)), 0, 1.6);
      mix(out, shape(noiseLoop(12, "band", 1100, 1.2), swell(3, 0.5, 0.3)), 0, 0.05);
      mix(out, shape(hum(60, [0.5, 1, 0.25, 0.3]), swell(1, 0.4)), 0, 0.035);
      break;
    case "machines":
      mix(out, noiseLoop(21, "low", 170), 0, 1.8);
      mix(out, shape(hum(48, [1, 0.6, 0.4, 0.2]), (t) => 0.6 + 0.4 * Math.sin(TAU * 4 * t)), 0, 0.05);
      for (let beat = 0; beat < LOOP_S / 1.5; beat++) {
        mix(out, tone(0.35, 95, 48, 11, [1, 0.4]), beat * 1.5, 0.3);
        mix(out, soften(noise(0.4, 30 + beat, "band", 2600, 1.5), 0.08, 0.3), beat * 1.5 + 0.7, 0.12);
      }
      break;
    case "water":
      mix(out, shape(noiseLoop(31, "low", (t) => 240 + 130 * Math.sin((TAU * 3 * t) / LOOP_S)), swell(3, 0.6)), 0, 1.8);
      mix(out, shape(noiseLoop(32, "band", 620, 0.8), swell(4, 0.8, 0.5)), 0, 0.12);
      for (const [at, pitch] of [[2.1, 118], [7.4, 92]] as const) {
        mix(out, soften(tone(1.8, pitch, pitch * 0.72, 0.6, [1, 0.7, 0.5, 0.3]), 0.5, 0.9), at, 0.07);
      }
      drips(out, 7, 33, 0.16);
      break;
    case "wind":
      mix(out, shape(noiseLoop(41, "band", (t) => 380 + 190 * Math.sin((TAU * 2 * t) / LOOP_S), 2.2), swell(2, 0.8)), 0, 0.5);
      mix(out, noiseLoop(42, "low", 130), 0, 1.4);
      drips(out, 3, 43, 0.1);
      break;
  }
  return scaleTo(out, 0.05, "rms");
}

/** Tones that sound together, each starting a little after the one before. */
function chord(seconds: number, notes: number[], spread: number, decay: number): Wave {
  const out = silence(seconds);
  notes.forEach((hz, n) => mix(out, tone(seconds - n * spread, hz, hz, decay, [1, 0.25, 0.08]), n * spread, 0.5));
  return out;
}

const thud = (seconds: number, seed: number) =>
  mix(tone(seconds, 110, 45, 14, [1, 0.3]), soften(noise(Math.min(0.12, seconds), seed, "low", 1200), 0.001, 0.09), 0, 1.2);

function step(seed: number): Wave {
  const out = silence(0.22);
  mix(out, shape(noise(0.12, seed, "low", 700 + (seed % 5) * 90), (t) => Math.exp(-48 * t)), 0, 1.6);
  mix(out, tone(0.1, 92, 60, 34), 0, 0.7);
  return mix(out, shape(noise(0.06, seed + 50, "band", 2100, 1), (t) => Math.exp(-70 * t)), 0.035, 0.12);
}

/** One entry per file in `Assets/Zoawu/Audio`. The Unity template looks them up by these names. */
const EFFECTS: Record<string, () => Wave> = {
  step_1: () => step(101),
  step_2: () => step(103),
  step_3: () => step(107),
  step_4: () => step(109),
  use_power_terminal: () => {
    const out = shape(tone(1.5, 55, 220, 0, [1, 0.5, 0.35, 0.2]), (t) => 0.5 * Math.min(1, t * 2) * Math.min(1, (1.5 - t) * 2));
    [660, 880, 1320].forEach((hz, n) => mix(out, tone(0.09, hz, hz, 8), 0.05 + n * 0.13, 0.7));
    return out;
  },
  use_valve_pipe: () => {
    const out = silence(1.6);
    for (const at of [0, 0.42]) {
      const squeak = shape(tone(0.32, 430, 690, 0, [1, 0.6, 0.5, 0.35]), (t) => 0.6 + 0.4 * Math.sin(TAU * 31 * t));
      mix(out, soften(squeak, 0.05, 0.12), at, 0.4);
    }
    return mix(out, soften(noise(0.8, 61, "band", 4200, 0.8), 0.05, 0.6), 0.75, 0.7);
  },
  use_bulkhead_light: () => {
    const out = mix(silence(0.6), thud(0.08, 62), 0, 1);
    return mix(out, soften(tone(0.5, 120, 120, 5, [0.6, 0.1, 0.5, 0.1, 0.4]), 0.01, 0.2), 0.05, 0.4);
  },
  use_supply_crate: () => mix(mix(silence(0.6), thud(0.2, 63), 0, 0.8), thud(0.3, 64), 0.24, 1),
  pickup: () => chord(0.4, [880, 1318.5], 0.07, 11),
  goal_done: () => chord(1.1, [659.3, 987.8, 1318.5], 0.09, 4),
  unlocked: () => mix(chord(1.4, [523.3, 784, 1046.5], 0.11, 3), thud(0.3, 65), 0, 1.2),
  locked: () => mix(tone(0.32, 150, 150, 3, [1, 0, 0.6, 0, 0.35]), tone(0.12, 105, 105, 3, [1, 0, 0.6]), 0.17, 0.6),
  door_open: () => {
    const motor = noise(0.75, 66, "band", (t) => 500 + 1300 * t, 1.4);
    const out = mix(silence(1.1), soften(motor, 0.05, 0.15), 0, 1);
    mix(out, tone(0.7, 70, 130, 0, [1, 0.6, 0.3]), 0, 0.35);
    return mix(out, thud(0.35, 67), 0.68, 1);
  },
  ending: () => soften(chord(3.4, [261.6, 392, 523.3, 659.3], 0.22, 0.9), 0.02, 1),
  time_up: () => soften(tone(1.8, 220, 82, 0.8, [1, 0.6, 0.4, 0.2]), 0.02, 0.6),
  tick: () => tone(0.07, 1400, 1400, 60),
};

/** All sounds of one game, by file name without the extension. */
export function synthesizeSounds(ambience: Ambience): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  if (ambience !== "none") files.set("ambience", ambienceFile(ambience));
  for (const [name, make] of Object.entries(EFFECTS)) files.set(name, encodeWav(scaleTo(make(), 0.6, "peak")));
  return files;
}

export const ambienceFile = (ambience: Ambience): Uint8Array => encodeWav(background(ambience));

const FOOT: Record<FootSurface, readonly [number, number, number]> = {
  hard: [900, 2200, 0.25], wood: [550, 1100, 0.3], gravel: [2100, 3900, 1.2],
  grass: [480, 2400, 0.8], metal: [1600, 4400, 0.32],
};

/** One mono WAV for a score. Beds loop every SCENE_LOOP_S, with the same phase through an edit. */
export function sceneSound(sound: SceneSound): Uint8Array {
  if (sound === "water" || sound === "machines" || sound === "wind") {
    return encodeWav(scaleTo(background(sound), 0.13, "rms"));
  }
  const beds = {
    room: () => mix(noiseLoop(110, "low", 180), hum(60, [0.035, 0.015])),
    air: () => shape(noiseLoop(111, "band", 400), swell(2, 0.5)),
    rain: () => drips(noiseLoop(112, "band", 2200), 87, 113, 0.28),
    tension: () => mix(shape(hum(55, [0.7, 0.25, 0.15]), swell(5, 0.4)), hum(58.25, [0.45, 0.1])),
  };
  if (sound === "room" || sound === "air" || sound === "rain" || sound === "tension") {
    return encodeWav(scaleTo(beds[sound](), 0.13, "rms"));
  }
  if (sound === "cloth" || sound === "breath") {
    const cloth = sound === "cloth";
    const rustle = noise(cloth ? 0.36 : 0.25, cloth ? 114 : 115, "band", cloth ? (t) => 1300 - t * 1800 : 870);
    return encodeWav(scaleTo(soften(rustle, cloth ? 0.045 : 0.09, 0.13), 0.42, "peak"));
  }
  const [, surface, variant] = sound.split("-") as ["step", FootSurface, "a" | "b"];
  const [heel, scuff, grit] = FOOT[surface];
  const seed = variant === "a" ? 116 : 117;
  const hit = shape(noise(0.22, seed, "low", heel), (t) => Math.exp(-39 * t));
  mix(hit, shape(noise(0.1, seed + 1, "band", scuff), (t) => Math.exp(-29 * t)), 0.015, grit);
  mix(hit, tone(0.14, surface === "metal" ? 215 : 106, 73, 25), 0, 0.28);
  return encodeWav(scaleTo(soften(hit, 0.004, 0.025), 0.58, "peak"));
}

/** 48 kHz, mono, 16-bit PCM. */
function encodeWav(wave: Wave): Uint8Array {
  const bytes = new Uint8Array(44 + wave.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, wave.length * 2, true);
  wave.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  return bytes;
}
