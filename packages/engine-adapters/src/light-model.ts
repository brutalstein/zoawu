import { MeshoptSimplifier } from "meshoptimizer";
import { after, clipsOf, ONE, openGlb, placed, put, times, type Clip, type Turn, type V3 } from "./glb.js";

interface LightMesh { points: string; normals: string; spots?: string; tints?: string; index: string }
/** A model, as small as a light game takes it along. All numbers are packed as base64. Its foot stands in the middle at zero. */
export interface LightModel {
  name: string;
  /** Width, height and depth in metres. */
  size: [number, number, number];
  parts: Array<LightMesh & {
    joints?: string; weights?: string; picture?: string; color: number[]; metal: number; rough: number;
    /** How light falls on its small bumps, and its shade, roughness and metal in red, green and blue. */
    bumps?: string; shine?: string;
    /** Seen from both sides, and whether the picture has holes, as leaves do. */
    both?: boolean; holes?: boolean;
    /** The same with a tenth of the triangles, for when it is small in the picture. */
    far?: LightMesh;
  }>;
  /** Its skeleton, each bone after the one that carries it: where it stands, and by whom it is carried. */
  bones?: Array<{ up: number; at: [number, number, number] }>;
  /** What it can do. `pace`: how many metres a second its feet go in it. */
  clips?: Array<{ name: string; rate: number; count: number; turns: string; moves: string; pace?: number }>;
}

/** What ground and walls are made of: its colour, its bumps as DirectX has them, its shade, roughness and metal, and how many metres one repeat of it is wide. */
export interface LightSurface { picture: string; bumps: string; shine: string; tile: number }

/** A picture of a model, not wider than so many points, as a data address. `holes` is a second one, black where the first is not there. */
export type Shrink = (picture: Buffer, type: string, side: number, holes?: Buffer) => Promise<string>;

const packed = (list: ArrayBufferView) => Buffer.from(list.buffer, list.byteOffset, list.byteLength).toString("base64");

/** The pieces of a mesh that hang together with nothing: which vertices, and how long each is. */
function piecesOf(index: Uint32Array, at: Float32Array) {
  const lead = Uint32Array.from({ length: at.length / 3 }, (_, i) => i), of = (v: number): number => { while (lead[v] !== v) v = lead[v] = lead[lead[v]!]!; return v; };
  for (let i = 0; i < index.length; i += 3) { const a = of(index[i]!); lead[of(index[i + 1]!)] = a; lead[of(index[i + 2]!)] = of(a); }
  const pieces = new Map<number, { vertices: number[]; triangles: number[] }>();
  for (const v of new Set(index)) { const one = of(v), piece = pieces.get(one); if (piece) piece.vertices.push(v); else pieces.set(one, { vertices: [v], triangles: [] }); }
  for (let i = 0; i < index.length; i += 3) pieces.get(of(index[i]!))!.triangles.push(i);
  return [...pieces.values()].map((piece) => {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (const v of piece.vertices) for (let k = 0; k < 3; k++) { low[k] = Math.min(low[k]!, at[v * 3 + k]!); high[k] = Math.max(high[k]!, at[v * 3 + k]!); }
    return { ...piece, middle: low.map((l, k) => (l + high[k]!) / 2), long: Math.hypot(...low.map((l, k) => high[k]! - l)) };
  });
}
interface Less { index: Uint32Array; at: Float32Array }
const areaOf = (index: Uint32Array, at: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < index.length; i += 3) { const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3] as const, u = [0, 1, 2].map((k) => at[b + k]! - at[a + k]!), v = [0, 1, 2].map((k) => at[c + k]! - at[a + k]!); sum += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!); }
  return sum;
};

/** Leaves on cards: each becomes one flat card between its ends and its sides. Of too many some go, small ones sooner than large ones, and the others grow, so that a crown stays as full. */
function cards(index: Uint32Array, at: Float32Array, wanted: number): Less {
  const point = (v: number) => [at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]!] as const, most = (list: number[], of: (v: number) => number) => list.reduce((best, v) => (of(v) > of(best) ? v : best));
  const stay = piecesOf(index, at).map((piece, n) => ({ ...piece, late: -Math.log(((n + 1) * 0.618034) % 1) / piece.long ** 2 })).sort((a, b) => a.late - b.late).slice(0, Math.max(1, Math.floor(wanted / 6)));
  const made = stay.map(({ vertices, middle }) => {
    const far = (from: number) => { const p = point(from); return most(vertices, (v) => { const q = point(v); return Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); }); }, a = far(vertices[0]!), c = far(a);
    const p = point(a), way = point(c).map((v, k) => v - p[k]!), long = way.reduce((sum, v) => sum + v * v, 0) || 1;
    const aside = (v: number) => { const q = point(v).map((x, k) => x - p[k]!), on = q.reduce((sum, x, k) => sum + x * way[k]!, 0) / long; return q.map((x, k) => x - way[k]! * on); };
    const b = most(vertices, (v) => Math.hypot(...aside(v))), side = aside(b), d = most(vertices, (v) => -aside(v).reduce((sum, x, k) => sum + x * side[k]!, 0));
    return { middle, corners: [a, b, c, d] };
  });
  const list = Uint32Array.from(made.flatMap(({ corners: [a, b, c, d] }) => [a!, b!, c!, a!, c!, d!])), larger = Math.min(4.5, Math.max(1, Math.sqrt(areaOf(index, at) / (areaOf(list, at) || 1)))), out = Float32Array.from(at);
  for (const { middle, corners } of made) for (const v of new Set(corners)) for (let k = 0; k < 3; k++) out[v * 3 + k] = middle[k]! + (at[v * 3 + k]! - middle[k]!) * larger;
  return { index: list, at: out };
}

function fewer({ index, at }: Less, up: Float32Array, wanted: number, leaves?: boolean): Less {
  if (index.length <= wanted) return { index, at };
  // An error is a part of the whole: what is fine for a rock takes every twig from a tree.
  const less = (error: number) => MeshoptSimplifier.simplifyWithAttributes(index, at, 3, up, 3, [0.5, 0.5, 0.5], null, wanted, error)[0];
  const careful = less(0.004);
  if (careful.length <= wanted * 1.2 && (!leaves || areaOf(careful, at) > areaOf(index, at) * 0.8)) return { index: careful, at };
  if (leaves) return cards(index, at, wanted);
  const pieces = piecesOf(careful, at);
  if (pieces.length < 60) {
    const rough = less(0.05);
    return { index: rough.length <= wanted * 1.5 ? rough : MeshoptSimplifier.simplifySloppy(index, at, 3, null, wanted, 0.1)[0], at };
  }
  // Of twigs and stones the large ones stay.
  const kept: number[] = [];
  for (const { triangles } of pieces.sort((a, b) => b.long - a.long)) { if (kept.length + triangles.length * 3 > wanted) break; for (const i of triangles) kept.push(careful[i]!, careful[i + 1]!, careful[i + 2]!); }
  return { index: kept.length ? Uint32Array.from(kept) : MeshoptSimplifier.simplifySloppy(index, at, 3, null, wanted, 0.1)[0], at };
}

/** Reads a .glb and makes a light copy: at most so many triangles, pictures not larger than `side`. `fine` takes along all that the material knows, and a second copy for the distance. */
export async function lightModel(glb: Buffer, { name, triangles, side, fine, shrink }: { name: string; triangles: number; side: number; fine?: boolean; shrink: Shrink }): Promise<LightModel> {
  const file = openGlb(glb), { gltf, bin, read, world, carrier } = file, nodes = gltf.nodes ?? [];
  const skin = [...world.keys()].map((n) => nodes[n]!).find((n) => n.mesh !== undefined && n.skin !== undefined)?.skin;
  // Whoever carries another bone comes first.
  const depth = (n: number): number => (carrier.has(n) ? 1 + depth(carrier.get(n)!) : 0);
  const order = skin === undefined ? [] : [...gltf.skins![skin]!.joints].sort((a, b) => depth(a) - depth(b));
  if (order.length > 255) throw new Error("The skeleton has more than 255 bones.");
  const places = new Map(order.map((n, i) => [n, i]));

  const raw = [...world].flatMap(([n, m]) => (nodes[n]!.mesh === undefined ? [] : gltf.meshes![nodes[n]!.mesh!]!.primitives.filter((p) => (p.mode ?? 4) === 4).map((p) => {
    const points = read(p.attributes.POSITION!), count = points.length / 3, bound = nodes[n]!.skin !== undefined && p.attributes.JOINTS_0 !== undefined;
    const joints = bound ? read(p.attributes.JOINTS_0!) : undefined, weights = bound ? read(p.attributes.WEIGHTS_0!) : undefined;
    const s = bound ? gltf.skins![nodes[n]!.skin!]! : undefined, back = s?.inverseBindMatrices === undefined ? undefined : read(s.inverseBindMatrices);
    const bind = s?.joints.map((j, i) => times(world.get(j)!, back ? [...back.subarray(i * 16, i * 16 + 16)] : ONE));
    const normals = p.attributes.NORMAL === undefined ? undefined : read(p.attributes.NORMAL), at = new Float32Array(count * 3), up = new Float32Array(count * 3);
    if (!bind && m.every((v, i) => v === ONE[i])) { at.set(points); if (normals) up.set(normals); }
    else for (let i = 0; i < count; i++) {
      // Where the skeleton holds it at rest. A bound mesh does not care where its own node stands.
      const by = bind ? Array.from({ length: 16 }, (_, k) => [0, 1, 2, 3].reduce((sum, j) => sum + weights![i * 4 + j]! * bind[joints![i * 4 + j]!]![k]!, 0)) : m;
      at.set(put(by, points.subarray(i * 3, i * 3 + 3) as unknown as number[]), i * 3);
      if (normals) { const v = put(by, normals.subarray(i * 3, i * 3 + 3) as unknown as number[], 0), l = Math.hypot(...v) || 1; up.set(v.map((c) => c / l), i * 3); }
    }
    const index = p.indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : Uint32Array.from(read(p.indices));
    if (!normals) facing(at, index, up);
    return { at, up, index, spots: p.attributes.TEXCOORD_0 === undefined ? undefined : read(p.attributes.TEXCOORD_0), tints: p.attributes.COLOR_0 === undefined ? undefined : { of: read(p.attributes.COLOR_0), wide: file.wide(p.attributes.COLOR_0) }, joints: joints && Float64Array.from(joints, (j) => places.get(s!.joints[j]!)!), weights, made: gltf.materials?.[p.material ?? -1] };
  })));
  if (!raw.length) throw new Error("There is no mesh in this model.");

  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const { at } of raw) for (let i = 0; i < at.length; i++) { low[i % 3] = Math.min(low[i % 3]!, at[i]!); high[i % 3] = Math.max(high[i % 3]!, at[i]!); }
  const foot = [(low[0]! + high[0]!) / 2, low[1]!, (low[2]! + high[2]!) / 2] as const, size = high.map((h, i) => h - low[i]!) as [number, number, number];

  await MeshoptSimplifier.ready;
  const pictureOf = (texture?: { index: number }) => { const image = texture && gltf.images?.[gltf.textures?.[texture.index]?.source ?? -1]; return image?.bufferView === undefined ? undefined : { bytes: cut(image.bufferView), type: image.mimeType ?? "image/png" }; };
  const cut = (view: number) => { const { byteOffset = 0, byteLength } = gltf.bufferViews![view]!; return bin.subarray(byteOffset, byteOffset + byteLength); };
  // A trunk shall not vanish because its crown has a hundred times as many leaves.
  const all = raw.reduce((sum, { index }) => sum + Math.sqrt(index.length), 0);
  const parts: LightModel["parts"] = [];
  // Whoever stands before a cliff or a house sees every point of its picture, but not of bark behind leaves.
  const wide = fine && Math.max(...size) > 2 && !raw.some(({ made }) => made?.extras?.holes !== undefined) ? side * 2 : side;
  for (const { at, up, index, spots, tints, joints, weights, made } of raw) {
    const material = made?.pbrMetallicRoughness, base = pictureOf(material?.baseColorTexture), holes = made?.extras?.holes, open = holes !== undefined || (made?.alphaMode === "MASK" && base?.type !== "image/jpeg");
    const leaves = open && !joints, near = fewer({ index, at }, up, Math.max(3, Math.floor((triangles * Math.sqrt(index.length)) / all) * 3), leaves);
    // A crown is lit as one round thing, more from above than from below, not as thousands of cards.
    if (leaves && near.at !== at) for (let v = 0; v < up.length; v += 3) { const way = [0, 1, 2].map((k) => (at[v + k]! - (low[k]! + high[k]!) / 2) / (high[k]! - low[k]! || 1)), l = Math.hypot(...way) || 1, n = way.map((w, k) => up[v + k]! * 0.35 + w / l + (k === 1 ? 0.6 : 0)), m = Math.hypot(...n) || 1; for (let k = 0; k < 3; k++) up[v + k] = n[k]! / m; }
    const pack = ({ index: list, at: points }: Less) => {
      const kept = new Map<number, number>(), to = new Uint32Array(list.length);
      list.forEach((v, i) => { if (!kept.has(v)) kept.set(v, kept.size); to[i] = kept.get(v)!; });
      const old = [...kept.keys()], take = (from: ArrayLike<number>, wide: number, change: (v: number, k: number) => number = (v) => v) => old.flatMap((v) => Array.from({ length: wide }, (_, k) => change(from[v * wide + k]!, k)));
      return { take, mesh: {
        points: packed(Float32Array.from(take(points, 3, (v, k) => v - foot[k]!))), normals: packed(Int8Array.from(take(up, 3, (v) => Math.round(v * 127)))),
        ...(spots && { spots: packed(Float32Array.from(take(spots, 2))) }),
        ...(tints && { tints: packed(Uint8Array.from(old.flatMap((v) => [0, 1, 2].map((k) => Math.round(Math.min(1, tints.of[v * tints.wide + k]!) * 255))))) }),
        index: packed(to),
      } };
    };
    const { take, mesh } = pack(near), bumps = fine ? pictureOf(made?.normalTexture) : undefined, shine = fine ? pictureOf(material?.metallicRoughnessTexture) : undefined;
    parts.push({
      ...mesh,
      ...(joints && weights && { joints: packed(Uint8Array.from(take(joints, 4))), weights: packed(Float32Array.from(take(weights, 4))) }),
      ...(base && { picture: await shrink(base.bytes, base.type, wide, holes === undefined ? undefined : cut(holes)) }),
      ...(bumps && { bumps: await shrink(bumps.bytes, bumps.type, wide) }), ...(shine && { shine: await shrink(shine.bytes, shine.type, side / 2) }),
      ...(fine && { both: Boolean(made?.doubleSided) }), ...(open && { holes: true }),
      ...(fine && near.index.length > 1500 && { far: pack(fewer(near, up, Math.floor(near.index.length / 30) * 3, leaves)).mesh }),
      // What a second picture says of shine is left out: then nothing is a mirror.
      color: material?.baseColorFactor?.slice(0, 3) ?? [1, 1, 1], metal: shine ? 1 : material?.metallicRoughnessTexture ? 0.1 : Math.min(material?.metallicFactor ?? 0, 0.9), rough: shine ? 1 : material?.metallicRoughnessTexture ? 0.75 : material?.roughnessFactor ?? 0.8,
    });
  }
  const bones = order.map((n) => { let up = carrier.get(n); while (up !== undefined && !places.has(up)) up = carrier.get(up); return { up: up === undefined ? -1 : places.get(up)!, at: put(world.get(n)!, [0, 0, 0]).map((v, k) => v - foot[k]!) as [number, number, number] }; });
  return { name, size, parts, ...(bones.length && { bones, clips: clipsOf(file, order).map((clip) => ({ name: clip.name, rate: clip.rate, count: clip.count, turns: packed(Int16Array.from(clip.turns, (v) => Math.round(v * 32767))), moves: packed(clip.moves), ...paceOf(clip, bones) })) }) };
}

function facing(at: Float32Array, index: Uint32Array, up: Float32Array): void {
  for (let i = 0; i + 2 < index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index[i + k]! * 3) as [number, number, number], u = [0, 1, 2].map((k) => at[b + k]! - at[a + k]!), v = [0, 1, 2].map((k) => at[c + k]! - at[a + k]!);
    [0, 1, 2].forEach((k) => { const n = u[(k + 1) % 3]! * v[(k + 2) % 3]! - u[(k + 2) % 3]! * v[(k + 1) % 3]!; for (const p of [a, b, c]) up[p + k]! += n; });
  }
  for (let i = 0; i < up.length; i += 3) { const l = Math.hypot(up[i]!, up[i + 1]!, up[i + 2]!) || 1; for (let k = 0; k < 3; k++) up[i + k]! /= l; }
}

/** How fast the ground goes by below it: while a foot is the lowest, it stands. */
function paceOf({ name, count, rate, turns, moves }: Clip, bones: NonNullable<LightModel["bones"]>): { pace?: number } {
  if (name !== "walk" && name !== "run") return {};
  const at = Array.from({ length: count }, (_, f) => {
    const spots: Array<{ q: Turn; p: V3 }> = [];
    bones.forEach(({ up, at: here }, i) => {
      const q = [...turns.subarray((f * bones.length + i) * 4, (f * bones.length + i) * 4 + 4)] as Turn, above = spots[up];
      const p = above ? put(placed({ rotation: above.q, translation: above.p }), here.map((v, k) => v - bones[up]!.at[k]!)) : (here.map((v, k) => v + (i ? 0 : moves[f * 3 + k]!)) as V3);
      spots.push({ q: above ? after(above.q, q) : q, p });
    });
    return spots.map(({ p }) => p);
  });
  let way = 0;
  for (let f = 1; f < count; f++) { const low = at[f]!.reduce((best, p, i) => (p[1] < at[f]![best]![1] ? i : best), 0); way += Math.max(0, at[f - 1]![low]![2] - at[f]![low]![2]); }
  return { pace: (way / (count - 1)) * rate };
}
