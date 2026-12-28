import type { Shrink } from "./light-model.js";

/** A sky that was photographed all around, as a light game takes it along. */
export interface LightSky {
  picture: string;
  /** What it shines with, without the sun: `wide` points in a row and half as many rows, from below, each red, green, blue and their exponent, as base64. */
  light: string;
  wide: number;
  /** The sun, or whatever is brightest: where it stands, its light on what faces it, and its colour. */
  sun: { at: [number, number, number]; strength: number; color: [number, number, number] };
  /** What the distance fades into. */
  haze: string;
}

const WIDE = 256, BACK = 4096;

/** Radiance .hdr: red, green, blue and one exponent for each point, from above. */
export function openHdr(file: Buffer): { width: number; height: number; rgbe: Buffer } {
  const head = /^#\?[\s\S]*?\n\n-Y (\d+) \+X (\d+)\n/.exec(file.toString("latin1", 0, 4096));
  const [height, width] = [Number(head?.[1]), Number(head?.[2])];
  if (!head || !(width >= 8 && width <= 16_384 && height > 0 && height <= 8192)) throw new Error("This sky cannot be read.");
  const rgbe = Buffer.alloc(width * height * 4);
  let at = head[0].length;
  for (let y = 0; y < height; y++) {
    if (file[at] !== 2 || file[at + 1] !== 2 || file.readUInt16BE(at + 2) !== width) throw new Error("This sky is packed in a way that is not known.");
    at += 4;
    for (let part = 0; part < 4; part++) {
      for (let x = 0; x < width; ) {
        const count = file[at++]!, same = count > 128, many = same ? count - 128 : count;
        if (!many || x + many > width || at >= file.length) throw new Error("This sky arrived damaged.");
        for (let i = 0; i < many; i++) rgbe[(y * width + x++) * 4 + part] = file[same ? at : at + i]!;
        at += same ? 1 : many;
      }
    }
  }
  return { width, height, rgbe };
}

/** From light to what a screen shows, as three.js does it with ACESFilmicToneMapping, so that the sky and what stands under it are of one picture. */
function shown([r, g, b]: readonly [number, number, number]): number[] {
  const [x, y, z] = [r / 0.6, g / 0.6, b / 0.6];
  const [u, v, w] = [0.59719 * x + 0.35458 * y + 0.04823 * z, 0.076 * x + 0.90834 * y + 0.01566 * z, 0.0284 * x + 0.13383 * y + 0.83777 * z].map((c) => (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.432951) + 0.238081)) as [number, number, number];
  return [1.60475 * u - 0.53108 * v - 0.07367 * w, -0.10208 * u + 1.10813 * v - 0.00605 * w, -0.00327 * u - 0.07276 * v + 1.07602 * w].map((c) => {
    const l = Math.min(1, Math.max(0, c));
    return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
  });
}

/** The plainest picture there is, for whoever packs it. */
function bmp(width: number, height: number, point: (x: number, y: number) => readonly number[]): Buffer {
  const row = Math.ceil((width * 3) / 4) * 4, out = Buffer.alloc(54 + row * height);
  out.write("BM"); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14); out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const [r, g, b] = point(x, height - 1 - y), at = 54 + y * row + x * 3; out[at] = b!; out[at + 1] = g!; out[at + 2] = r!; }
  return out;
}

export async function lightSky(hdr: Buffer, shrink: Shrink): Promise<LightSky> {
  const { width, height, rgbe } = openHdr(hdr);
  const scales = Array.from({ length: 256 }, (_, e) => (e ? 2 ** (e - 136) : 0));
  const read = (i: number): [number, number, number] => { const s = scales[rgbe[i * 4 + 3]!]!; return [rgbe[i * 4]! * s, rgbe[i * 4 + 1]! * s, rgbe[i * 4 + 2]! * s]; };
  const bright = ([r, g, b]: readonly number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  // How bright the sky is without its sun: that many times brighter is the sun.
  let sum = 0, all = 0;
  for (let y = 0; y < height / 2; y += 4) { const share = Math.cos(Math.PI * (0.5 - (y + 0.5) / height)); for (let x = 0; x < width; x += 4) { sum += Math.min(4, bright(read(y * width + x))) * share; all += share; } }
  const most = Math.max(0.05, (sum / all) * 6);

  const tall = WIDE / 2, less = new Float64Array(WIDE * tall * 4), sun = { at: [0, 0, 0], light: [0, 0, 0] }, haze = [0, 0, 0, 0];
  let peak = { value: -1, way: [0, 1, 0] };
  for (let y = 0; y < height; y++) {
    const up = Math.PI * (0.5 - (y + 0.5) / height), flat = Math.cos(up), piece = ((2 * Math.PI) / width) * (Math.PI / height) * flat, to = Math.floor((y * tall) / height);
    for (let x = 0; x < width; x++) {
      const light = read(y * width + x), value = bright(light), turn = ((x + 0.5) / width - 0.5) * 2 * Math.PI, over = value > most ? 1 - most / value : 0;
      if (up > 0 && value > peak.value) peak = { value, way: [flat * Math.cos(turn), Math.sin(up), flat * Math.sin(turn)] };
      if (over && up > 0) { const e = value * over * piece; [flat * Math.cos(turn), Math.sin(up), flat * Math.sin(turn)].forEach((v, k) => { sun.at[k]! += v * e; }); light.forEach((v, k) => { sun.light[k]! += v * over * piece; }); }
      const at = (to * WIDE + Math.floor((x * WIDE) / width)) * 4;
      for (let k = 0; k < 3; k++) less[at + k]! += light[k]! * (1 - over);
      less[at + 3]!++;
      if (up > 0 && up < 0.12) { for (let k = 0; k < 3; k++) haze[k]! += Math.min(light[k]!, most); haze[3]!++; }
    }
  }
  const small = Buffer.alloc(WIDE * tall * 4);
  for (let y = 0; y < tall; y++) for (let x = 0; x < WIDE; x++) {
    const from = (y * WIDE + x) * 4, to = ((tall - 1 - y) * WIDE + x) * 4, light = [0, 1, 2].map((k) => less[from + k]! / less[from + 3]!), top = Math.max(...light);
    if (top < 1e-9) continue;
    const e = Math.ceil(Math.log2(top) + 1e-6);
    light.forEach((v, k) => { small[to + k] = Math.min(255, Math.floor((v / 2 ** e) * 256)); }); small[to + 3] = e + 128;
  }
  const strength = bright(sun.light), long = Math.hypot(...sun.at), top = Math.max(...sun.light);
  const by = Math.max(1, Math.ceil(width / BACK)), picture = await shrink(bmp(Math.floor(width / by), Math.floor(height / by), (x, y) => shown(read(y * by * width + x * by))), "image/bmp", BACK);
  return {
    picture, light: small.toString("base64"), wide: WIDE,
    sun: { at: (long > 1e-6 ? sun.at.map((v) => v / long) : peak.way) as [number, number, number], strength, color: (top > 1e-6 ? sun.light.map((v) => v / top) : [1, 1, 1]) as [number, number, number] },
    haze: `#${shown(haze.slice(0, 3).map((v) => v / haze[3]!) as [number, number, number]).map((v) => v.toString(16).padStart(2, "0")).join("")}`,
  };
}
