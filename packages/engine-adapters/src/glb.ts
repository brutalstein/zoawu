import { MeshoptDecoder } from "meshoptimizer";

/** A 4x4 matrix as glTF writes it: one column after the other. */
export type M4 = number[];
export type V3 = [number, number, number];
/** x, y, z, w. */
export type Turn = [number, number, number, number];

export interface Gltf {
  asset?: { version: string; generator?: string };
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{ name?: string; children?: number[]; mesh?: number; skin?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  skins?: Array<{ joints: number[]; inverseBindMatrices?: number; skeleton?: number }>;
  meshes?: Array<{ primitives: Array<{ attributes: Record<string, number>; indices?: number; material?: number; mode?: number }> }>;
  materials?: Array<{ alphaMode?: string; doubleSided?: boolean; normalTexture?: { index: number }; extras?: { holes?: number }; pbrMetallicRoughness?: { baseColorTexture?: { index: number }; baseColorFactor?: number[]; metallicFactor?: number; roughnessFactor?: number; metallicRoughnessTexture?: { index: number } } }>;
  textures?: Array<{ source?: number }>;
  images?: Array<{ bufferView?: number; uri?: string; mimeType?: string }>;
  animations?: Array<{ name?: string; channels: Array<{ sampler: number; target: { node?: number; path: string } }>; samplers: Array<{ input: number; output: number; interpolation?: string }> }>;
  accessors?: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; min?: number[]; max?: number[] }>;
  bufferViews?: Array<{ buffer?: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: { EXT_meshopt_compression?: { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } } }>;
  buffers?: Array<{ byteLength: number }>;
}

export const ONE: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const times = (a: M4, b: M4): M4 => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)]! * b[(i >> 2) * 4 + k]!, 0));
export const put = (m: M4, [x, y, z]: ArrayLike<number> & Iterable<number>, w = 1) => [0, 1, 2].map((r) => m[r]! * x! + m[4 + r]! * y! + m[8 + r]! * z! + m[12 + r]! * w) as V3;
export function placed({ matrix, translation: [x, y, z] = [0, 0, 0], rotation: [a, b, c, d] = [0, 0, 0, 1], scale: [u, v, w] = [1, 1, 1] }: NonNullable<Gltf["nodes"]>[number]): M4 {
  if (matrix) return matrix;
  return [
    (1 - 2 * (b! * b! + c! * c!)) * u!, 2 * (a! * b! + c! * d!) * u!, 2 * (a! * c! - b! * d!) * u!, 0,
    2 * (a! * b! - c! * d!) * v!, (1 - 2 * (a! * a! + c! * c!)) * v!, 2 * (b! * c! + a! * d!) * v!, 0,
    2 * (a! * c! + b! * d!) * w!, 2 * (b! * c! - a! * d!) * w!, (1 - 2 * (a! * a! + b! * b!)) * w!, 0,
    x!, y!, z!, 1,
  ];
}
/** How a matrix turns, whatever it scales. */
export function turnOf(m: M4): Turn {
  const [sx, sy, sz] = [0, 4, 8].map((c) => Math.hypot(m[c]!, m[c + 1]!, m[c + 2]!) || 1) as V3;
  const [a, b, c, d, e, f, g, h, i] = [m[0]! / sx, m[4]! / sy, m[8]! / sz, m[1]! / sx, m[5]! / sy, m[9]! / sz, m[2]! / sx, m[6]! / sy, m[10]! / sz] as [number, number, number, number, number, number, number, number, number];
  const t = a + e + i;
  if (t > 0) { const s = 2 * Math.sqrt(t + 1); return [(h - f) / s, (c - g) / s, (d - b) / s, s / 4]; }
  if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); return [s / 4, (b + d) / s, (c + g) / s, (h - f) / s]; }
  if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); return [(b + d) / s, s / 4, (f + h) / s, (c - g) / s]; }
  const s = 2 * Math.sqrt(1 + i - a - e); return [(c + g) / s, (f + h) / s, s / 4, (d - b) / s];
}
export const after = ([a, b, c, d]: Turn, [e, f, g, h]: Turn): Turn => [d * e + a * h + b * g - c * f, d * f - a * g + b * h + c * e, d * g + a * f - b * e + c * h, d * h - a * e - b * f - c * g];
export const undo = ([a, b, c, d]: Turn): Turn => [-a, -b, -c, d];

const WIDE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const KINDS: Record<number, readonly [bytes: number, read: (v: DataView, at: number) => number, most: number]> = {
  5120: [1, (v, at) => v.getInt8(at), 127], 5121: [1, (v, at) => v.getUint8(at), 255], 5122: [2, (v, at) => v.getInt16(at, true), 32767],
  5123: [2, (v, at) => v.getUint16(at, true), 65535], 5125: [4, (v, at) => v.getUint32(at, true), 1], 5126: [4, (v, at) => v.getFloat32(at, true), 1],
};

export interface OpenGlb {
  gltf: Gltf;
  bin: Buffer;
  read(accessor: number): Float64Array;
  wide(accessor: number): number;
  /** Where each node of the scene stands, and which node carries it. */
  world: Map<number, M4>;
  carrier: Map<number, number>;
}
/** Moves that come packed (Meshopt) are unpacked: wait for `MeshoptDecoder.ready` first. */
export function openGlb(glb: Buffer): OpenGlb {
  const long = glb.readUInt32LE(12), gltf = JSON.parse(glb.toString("utf8", 20, 20 + long)) as Gltf, bin = glb.subarray(28 + long);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), views = (gltf.bufferViews ?? []).map((v) => {
    const e = v.extensions?.EXT_meshopt_compression; if (!e) return { ...v, data: view };
    const out = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength), e.mode, e.filter);
    return { byteOffset: 0, byteStride: e.byteStride, data: new DataView(out.buffer) };
  });
  const read = (index: number): Float64Array => {
    const a = gltf.accessors![index]!, v = views[a.bufferView]!, wide = WIDE[a.type]!, [bytes, get, most] = KINDS[a.componentType]!, step = v.byteStride ?? wide * bytes, from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return Float64Array.from({ length: a.count * wide }, (_, i) => get(v.data, from + Math.floor(i / wide) * step + (i % wide) * bytes) / (a.normalized ? most : 1));
  };
  const nodes = gltf.nodes ?? [], carrier = new Map<number, number>();
  for (const [n, { children }] of nodes.entries()) for (const child of children ?? []) carrier.set(child, n);
  return { gltf, bin, read, wide: (index) => WIDE[gltf.accessors![index]!.type]!, world: standing(gltf, (n) => placed(nodes[n]!)), carrier };
}
/** Where the nodes of the scene stand when each lies in the one that carries it as `local` says. */
export function standing(gltf: Gltf, local: (node: number) => M4): Map<number, M4> {
  const nodes = gltf.nodes ?? [], world = new Map<number, M4>();
  const walk = (n: number, above: M4) => { const m = times(above, local(n)); world.set(n, m); for (const child of nodes[n]!.children ?? []) walk(child, m); };
  for (const n of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? nodes.map((_, i) => i)) if (!world.has(n)) walk(n, ONE);
  return world;
}
export function packGlb(gltf: Gltf, bin: Buffer): Buffer {
  const full = (part: Buffer, by: string) => Buffer.concat([part, Buffer.alloc((4 - (part.length % 4)) % 4, by)]), head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  const body = full(bin, "\0"), json = full(Buffer.from(JSON.stringify({ ...gltf, buffers: [{ byteLength: body.length }] })), " ");
  return Buffer.concat([head(0x46546c67, 2, 28 + json.length + body.length, json.length, 0x4e4f534a), json, head(body.length, 0x004e4942), body]);
}

/** How a skeleton moves in one clip. Bones are taken as unturned while they rest, so that a turn is one from the rest. */
export interface Clip {
  name: string;
  /** Pictures a second, and how many. */
  rate: number;
  count: number;
  /** For each picture each bone's turn against the bone that carries it. */
  turns: Float32Array;
  /** For each picture how far the first bone is from where it rests. */
  moves: Float32Array;
}
const RATE = 20;
/** The clips of a file, for its bones in the order given: whoever carries another comes first. `bend` is what to undo of each bone first, seen from the world. */
export function clipsOf({ gltf, read, world, carrier }: OpenGlb, bones: readonly number[], bend?: readonly (Turn | undefined)[]): Clip[] {
  const nodes = gltf.nodes ?? [], up = bones.map((n) => { let at = carrier.get(n); while (at !== undefined && !bones.includes(at)) at = carrier.get(at); return at === undefined ? -1 : bones.indexOf(at); });
  const rest = bones.map((n) => undo(turnOf(world.get(n)!))), home = put(world.get(bones[0]!)!, [0, 0, 0]);
  return (gltf.animations ?? []).flatMap(({ name = "", channels, samplers }) => {
    const tracks = channels.filter(({ target: { node, path } }) => node !== undefined && (path === "rotation" || path === "translation")).map(({ sampler, target }) => {
      const s = samplers[sampler]!, wide = target.path === "rotation" ? 4 : 3, cubic = s.interpolation === "CUBICSPLINE";
      return { node: target.node!, path: target.path as "rotation" | "translation", at: read(s.input), of: read(s.output), wide, step: s.interpolation === "STEP", skip: cubic ? wide : 0, long: cubic ? wide * 3 : wide };
    });
    const end = Math.max(0, ...tracks.map(({ at }) => at.at(-1)!)), count = Math.min(400, Math.round(end * RATE) + 1);
    if (!tracks.length || end <= 0) return [];
    const turns = new Float32Array(count * bones.length * 4), moves = new Float32Array(count * 3);
    for (let f = 0; f < count; f++) {
      const t = (f / (count - 1 || 1)) * end, now = new Map<number, Record<string, number[]>>();
      for (const { node, path, at, of, wide, step, skip, long } of tracks) {
        let k = 0; while (k < at.length - 2 && at[k + 1]! <= t) k++;
        const k2 = Math.min(at.length - 1, k + 1), share = step || k === k2 ? 0 : Math.min(1, Math.max(0, (t - at[k]!) / (at[k2]! - at[k]! || 1)));
        const a = [...of.subarray(k * long + skip, k * long + skip + wide)], b = [...of.subarray(k2 * long + skip, k2 * long + skip + wide)];
        const flip = wide === 4 && a.reduce((sum, v, i) => sum + v * b[i]!, 0) < 0 ? -1 : 1, v = a.map((x, i) => x + (b[i]! * flip - x) * share), l = wide === 4 ? Math.hypot(...v) || 1 : 1;
        now.set(node, { ...now.get(node), [path]: v.map((x) => x / l) });
      }
      const there = standing(gltf, (n) => placed({ ...nodes[n]!, ...now.get(n) }));
      const from = bones.map((n, i) => { const turn = after(turnOf(there.get(n)!), rest[i]!); return bend?.[i] ? after(turn, undo(bend[i])) : turn; });
      from.forEach((turn, i) => {
        const q = up[i]! < 0 ? turn : after(undo(from[up[i]!]!), turn), before = f ? turns.subarray(((f - 1) * bones.length + i) * 4) : q, sign = q.reduce((sum, v, k) => sum + v * before[k]!, 0) < 0 ? -1 : 1;
        turns.set(q.map((v) => v * sign), (f * bones.length + i) * 4);
      });
      moves.set(put(there.get(bones[0]!)!, [0, 0, 0]).map((v, k) => v - home[k]!), f * 3);
    }
    return [{ name, rate: (count - 1) / end, count, turns, moves }];
  });
}
