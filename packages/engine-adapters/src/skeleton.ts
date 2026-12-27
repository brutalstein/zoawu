import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MeshoptDecoder } from "meshoptimizer";
import { clipsOf, openGlb, packGlb, put, times, type Clip, type Gltf, type OpenGlb, type Turn, type V3 } from "./glb.js";

/** The bodies that there is a skeleton for, with what each can do. From Mesh2Motion: its models, bones and moves are CC0. */
export const BODIES = ["human", "kaiju", "horse", "fox", "bird", "dragon", "spider", "snake", "fish"] as const;
export type Body = (typeof BODIES)[number];
const FILES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../vendor/mesh2motion");

interface Bone { name: string; up: number; to: number; at: V3 }
interface Cloud { at: Float32Array; up: Float32Array }
interface Pattern { bones: Bone[]; file: OpenGlb; nodes: number[]; at: Float32Array; up: Float32Array; holds: Array<Array<[bone: number, share: number]>> }

/** Always the same numbers: the same model gets the same skeleton. */
function dice(seed = 7) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const minus = (a: ArrayLike<number>, b: ArrayLike<number>) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!] as V3;
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const tip = (name: string) => /leaf|tip/i.test(name);

/** Points spread evenly over a surface. `of` says which corners each lies between. */
function spread(at: ArrayLike<number>, index: ArrayLike<number>, count: number): Cloud & { of: Array<[corner: number, share: number]>[] } {
  const areas = new Float64Array(index.length / 3), ups: V3[] = [], spot = (i: number) => [at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!] as V3;
  let all = 0;
  for (let t = 0; t < areas.length; t++) { const a = spot(index[t * 3]!), n = cross(minus(spot(index[t * 3 + 1]!), a), minus(spot(index[t * 3 + 2]!), a)); all += Math.hypot(...n); areas[t] = all; ups.push(unit(n)); }
  const roll = dice(), out = { at: new Float32Array(count * 3), up: new Float32Array(count * 3), of: [] as Array<[number, number]>[] };
  for (let i = 0, t = 0; i < count; i++) {
    const want = ((i + roll()) / count) * all; while (t < areas.length - 1 && areas[t]! < want) t++;
    let u = roll(), v = roll(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const of = [[index[t * 3]!, 1 - u - v], [index[t * 3 + 1]!, u], [index[t * 3 + 2]!, v]] as Array<[number, number]>;
    for (let k = 0; k < 3; k++) { out.at[i * 3 + k] = of.reduce((sum, [c, s]) => sum + at[c * 3 + k]! * s, 0); out.up[i * 3 + k] = ups[t]![k]!; }
    out.of.push(of);
  }
  return out;
}

/** All the triangles of a file where they stand in the world. */
function meshOf(file: OpenGlb): { at: Float32Array; index: Uint32Array; parts: Array<{ mesh: number; primitive: number; from: number; count: number; m: number[] }> } {
  const at: number[][] = [], index: number[][] = [], parts: Array<{ mesh: number; primitive: number; from: number; count: number; m: number[] }> = [];
  let from = 0;
  for (const [n, stood] of file.world) {
    const { mesh, skin } = file.gltf.nodes![n]!; if (mesh === undefined) continue;
    // What is bound stands where its bones hold it, not where its node is.
    const s = skin === undefined ? undefined : file.gltf.skins![skin]!;
    const m = s?.inverseBindMatrices === undefined ? stood : times(file.world.get(s.joints[0]!)!, [...file.read(s.inverseBindMatrices).subarray(0, 16)]);
    file.gltf.meshes![mesh]!.primitives.forEach((p, primitive) => {
      if ((p.mode ?? 4) !== 4) return;
      const points = file.read(p.attributes.POSITION!), count = points.length / 3, here = new Array<number>(points.length);
      for (let i = 0; i < count; i++) { const v = put(m, points.subarray(i * 3, i * 3 + 3)); here[i * 3] = v[0]; here[i * 3 + 1] = v[1]; here[i * 3 + 2] = v[2]; }
      at.push(here); index.push(Array.from(p.indices === undefined ? { length: count } : file.read(p.indices), (v, i) => from + (p.indices === undefined ? i : v)));
      parts.push({ mesh, primitive, from, count, m }); from += count;
    });
  }
  if (!parts.length) throw new Error("There is no mesh in this model.");
  const flat = <T extends Float32Array | Uint32Array>(into: T, lists: number[][]) => { let k = 0; for (const list of lists) { into.set(list, k); k += list.length; } return into; };
  return { at: flat(new Float32Array(from * 3), at), index: flat(new Uint32Array(index.reduce((sum, l) => sum + l.length, 0)), index), parts };
}
function box(at: ArrayLike<number>): { low: V3; high: V3 } {
  const low: V3 = [Infinity, Infinity, Infinity], high: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i++) { low[i % 3] = Math.min(low[i % 3]!, at[i]!); high[i % 3] = Math.max(high[i % 3]!, at[i]!); }
  return { low, high };
}

const POINTS = 1400;
function patternOf(body: Body): Pattern {
  const file = openGlb(readFileSync(path.join(FILES, body, "model.glb"))), { gltf } = file, skin = gltf.skins![0]!;
  const depth = (n: number): number => (file.carrier.has(n) ? 1 + depth(file.carrier.get(n)!) : 0);
  // The root only says where all of it is; the first bone after it carries the others.
  const nodes = skin.joints.filter((n) => gltf.nodes![n]!.name !== "root").sort((a, b) => depth(a) - depth(b));
  const bones = nodes.map((n): Bone => {
    const next = (gltf.nodes![n]!.children ?? []).filter((c) => nodes.includes(c)), to = next.find((c) => !gltf.nodes![c]!.children?.length && tip(gltf.nodes![c]!.name!)) ?? next[0];
    return { name: gltf.nodes![n]!.name!, up: nodes.indexOf(file.carrier.get(n)!), to: to === undefined ? -1 : nodes.indexOf(to), at: put(file.world.get(n)!, [0, 0, 0]) };
  });
  const mesh = meshOf(file), points = spread(mesh.at, mesh.index, POINTS), hold = mesh.parts.map((p) => { const { attributes } = gltf.meshes![p.mesh]!.primitives[p.primitive]!; return { ...p, joints: file.read(attributes.JOINTS_0!), weights: file.read(attributes.WEIGHTS_0!) }; });
  const holds = points.of.map((of) => {
    const sum = new Map<number, number>();
    for (const [corner, share] of of) { const p = hold.find((h) => corner < h.from + h.count)!, i = (corner - p.from) * 4; for (let k = 0; k < 4; k++) { const b = nodes.indexOf(skin.joints[p.joints[i + k]!]!), w = p.weights[i + k]! * share; if (w > 0) sum.set(Math.max(0, b), (sum.get(Math.max(0, b)) ?? 0) + w); } }
    return [...sum];
  });
  return { bones, file, nodes, at: points.at, up: points.up, holds };
}

/** For each point of one cloud the nearest of the other that faces the same way, or -1. */
function nearest(from: Cloud, to: Cloud): Int32Array {
  const out = new Int32Array(from.at.length / 3), a = from.at, b = to.at, u = from.up, v = to.up;
  for (let i = 0; i < a.length; i += 3) {
    let best = Infinity, who = -1; const x = a[i]!, y = a[i + 1]!, z = a[i + 2]!, p = u[i]!, q = u[i + 1]!, r = u[i + 2]!;
    for (let k = 0; k < b.length; k += 3) { const dx = b[k]! - x, dy = b[k + 1]! - y, dz = b[k + 2]! - z, d = dx * dx + dy * dy + dz * dz; if (d < best && p * v[k]! + q * v[k + 1]! + r * v[k + 2]! > 0.1) { best = d; who = k / 3; } }
    out[i / 3] = who;
  }
  return out;
}
/** Solves m x = b for three right sides at once; m is symmetric and positive. */
function solve(m: Float64Array, b: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) { let s = m[i * n + j]!; for (let k = 0; k < j; k++) s -= m[i * n + k]! * m[j * n + k]!; m[i * n + j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / m[j * n + j]!; }
    for (let c = 0; c < 3; c++) { let s = b[i * 3 + c]!; for (let k = 0; k < i; k++) s -= m[i * n + k]! * b[k * 3 + c]!; b[i * 3 + c] = s / m[i * n + i]!; }
  }
  for (let i = n - 1; i >= 0; i--) for (let c = 0; c < 3; c++) { let s = b[i * 3 + c]!; for (let k = i + 1; k < n; k++) s -= m[k * n + i]! * b[k * 3 + c]!; b[i * 3 + c] = s / m[i * n + i]!; }
}

/**
 * Lays the bones of the pattern into the target. The skin of the pattern goes with its bones, and is drawn step by step
 * to the surface of the target, first as if it were stiff, then softer. `off`: how far apart they are in the end.
 */
/** Others who wait get their turn in between: this works beside everything else that the daemon does. */
const breathe = () => new Promise<void>((go) => setImmediate(go));
async function lay({ bones, at, up, holds }: Pattern, target: Cloud, pose: number): Promise<{ joints: V3[]; off: number }> {
  const n = bones.length, { low, high } = box(target.at), tall = high[1] - low[1];
  // What goes with an arm, when the arms hang down instead of standing out.
  const arm = bones.map(({ name }, i) => { for (let b = i; b >= 0; b = bones[b]!.up) if (/^upperarm_[lr]$/.test(bones[b]!.name)) return b; return -1; });
  const drop = (p: ArrayLike<number>, b: number): V3 => {
    if (b < 0 || !pose) return [p[0]!, p[1]!, p[2]!];
    const c = bones[b]!.at, a = c[0] > 0 ? -pose : pose, x = p[0]! - c[0], y = p[1]! - c[1];
    return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a), p[2]!];
  };
  const start = bones.map(({ at: p }, i) => drop(p, arm[i]!)), skin = new Float32Array(at.length);
  holds.forEach((hold, i) => { const whose = hold.reduce((a, b) => (b[1] > a[1] ? b : a))[0]; skin.set(drop(at.subarray(i * 3, i * 3 + 3), arm[whose]!), i * 3); });
  const mine = box(skin), k = [0, 1, 2].map((c) => (high[c]! - low[c]!) / (mine.high[c]! - mine.low[c]!)) as V3, fit = (p: ArrayLike<number>) => [0, 1, 2].map((c) => low[c]! + (p[c]! - mine.low[c]!) * k[c]!) as V3;
  const joints0 = start.map(fit), skin0 = new Float32Array(skin.length); for (let i = 0; i < skin.length; i += 3) skin0.set(fit(skin.subarray(i, i + 3)), i);
  const facing = new Float32Array(up.length); for (let i = 0; i < up.length; i += 3) facing.set(unit([up[i]! / k[0], up[i + 1]! / k[1], up[i + 2]! / k[2]]), i);
  // How much each point follows each joint: along a bone it goes from its one end to the other.
  const follow = holds.map((hold, i) => {
    const sum = new Map<number, number>(), add = (j: number, w: number) => sum.set(j, (sum.get(j) ?? 0) + w);
    for (const [b, w] of hold) {
      const to = bones[b]!.to; if (to < 0) { add(b, w); continue; }
      const a = joints0[b]!, d = minus(joints0[to]!, a), v = minus(skin0.subarray(i * 3, i * 3 + 3), a), t = Math.min(1, Math.max(0, (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1)));
      add(b, w * (1 - t)); add(to, w * t);
    }
    return [...sum];
  });
  const twin = bones.map(({ name }) => { const other = name.replace(/_([lr])$/i, (_, s: string) => `_${({ l: "r", r: "l", L: "R", R: "L" } as Record<string, string>)[s]}`); return other === name ? -1 : bones.findIndex((b) => b.name === other); });
  let move = new Float64Array(n * 3); const now = { at: skin0.slice(), up: facing };
  const STEPS = 36;
  for (let step = 0; step < STEPS; step++) {
    await breathe();
    const there = nearest(now, target), back = nearest(target, now), m = new Float64Array(n * n), b = new Float64Array(n * 3);
    const pull = (i: number, to: number, w: number) => { for (const [j, s] of follow[i]!) { for (const [l, t] of follow[i]!) m[j * n + l]! += w * s * t; for (let c = 0; c < 3; c++) b[j * 3 + c]! += w * s * (target.at[to * 3 + c]! - skin0[i * 3 + c]!); } };
    there.forEach((to, i) => { if (to >= 0) pull(i, to, 1); }); back.forEach((i, to) => { if (i >= 0) pull(i, to, 1); });
    const stiff = 400 * 0.86 ** step + 6;
    bones.forEach(({ up: u }, j) => {
      m[j * n + j]! += 1e-3;
      if (u >= 0) { m[j * n + j]! += stiff; m[u * n + u]! += stiff; m[j * n + u]! -= stiff; m[u * n + j]! -= stiff; }
    });
    // Left and right are alike in height and depth, as long as the target does not clearly say otherwise. Sideways they are mirrored, which one matrix for all three axes cannot say.
    solve(m, b, n); move = b;
    for (let j = 0; j < n; j++) { const t = twin[j]!; if (t > j) for (let c = 0; c < 3; c++) { const x = move[j * 3 + c]!, y = move[t * 3 + c]!, sign = c ? 1 : -1, same = 0.35; move[j * 3 + c] = x * (1 - same / 2) + sign * y * (same / 2); move[t * 3 + c] = y * (1 - same / 2) + sign * x * (same / 2); } }
    follow.forEach((f, i) => { for (let c = 0; c < 3; c++) now.at[i * 3 + c] = skin0[i * 3 + c]! + f.reduce((sum, [j, s]) => sum + s * move[j * 3 + c]!, 0); });
  }
  const gap = (from: Cloud, to: Cloud) => nearest(from, to).reduce((sum, k, i) => sum + (k < 0 ? tall * 0.2 : Math.hypot(...minus(from.at.subarray(i * 3, i * 3 + 3), to.at.subarray(k * 3, k * 3 + 3)))), 0) / (from.at.length / 3);
  return { joints: joints0.map((p, j) => p.map((v, c) => v + move[j * 3 + c]!) as V3), off: (gap(now, target) + gap(target, now)) / 2 / tall };
}

const CELLS = 90, MOST = 4;
/**
 * Which bones hold each point. The way from a bone is measured inside the body: so a hand beside the hip is far from it,
 * though it is near. A mesh with holes has no inside; there the way goes along its surface.
 */
async function hold(at: Float32Array, index: Uint32Array, bones: readonly Bone[], joints: readonly V3[]): Promise<{ joints: Uint8Array; weights: Float32Array }> {
  const { low, high } = box(at), cell = Math.max(...minus(high, low)) / CELLS, size = [0, 1, 2].map((c) => Math.floor((high[c]! - low[c]!) / cell) + 4) as V3, [sx, sy, sz] = size, all = sx * sy * sz;
  const place = (p: ArrayLike<number>) => [0, 1, 2].map((c) => (p[c]! - low[c]!) / cell + 1.5) as V3, cellAt = (p: V3) => [0, 1, 2].reduce((sum, c) => sum + Math.min(size[c]! - 1, Math.max(0, Math.floor(p[c]!))) * [1, sx, sx * sy][c]!, 0);
  const kind = new Uint8Array(all); // 1 the skin, 2 outside
  for (let t = 0; t < index.length; t += 3) {
    if (t % 30_000 === 0) await breathe();
    const [a, b, c] = [0, 1, 2].map((k) => place(at.subarray(index[t + k]! * 3, index[t + k]! * 3 + 3))) as [V3, V3, V3], u = minus(b, a), v = minus(c, a), steps = Math.min(400, Math.ceil(Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(...minus(c, b))) * 1.6) + 1);
    for (let i = 0; i <= steps; i++) for (let k = 0; k <= steps - i; k++) kind[cellAt([a[0] + (u[0] * i + v[0] * k) / steps, a[1] + (u[1] * i + v[1] * k) / steps, a[2] + (u[2] * i + v[2] * k) / steps])] = 1;
  }
  const line = [0]; kind[0] = 2;
  const inside = (i: number, dx: number, dy: number, dz: number) => { const x = (i % sx) + dx, y = (Math.floor(i / sx) % sy) + dy, z = Math.floor(i / (sx * sy)) + dz; return x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? -1 : i + dx + dy * sx + dz * sx * sy; };
  while (line.length) { const i = line.pop()!; for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) { const o = inside(i, x, y, z); if (o >= 0 && !kind[o]) { kind[o] = 2; line.push(o); } } }
  const solid: number[] = [], name = new Int32Array(all).fill(-1); for (let i = 0; i < all; i++) if (kind[i] !== 2) { name[i] = solid.length; solid.push(i); }
  const around: Array<readonly [V3, number]> = []; for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) if (x || y || z) around.push([[x, y, z], [10, 14, 17][Math.abs(x) + Math.abs(y) + Math.abs(z) - 1]!]);
  const beside = new Int32Array(solid.length * 26).fill(-1); solid.forEach((i, s) => around.forEach(([[x, y, z]], k) => { const o = inside(i, x, y, z); if (o >= 0) beside[s * 26 + k] = name[o]!; }));

  // The ends of a chain only say where it points to, and hold nothing.
  const holding = bones.flatMap((b, i) => (tip(b.name) ? [] : [i])), way = new Uint16Array(solid.length), share = new Float32Array(solid.length * holding.length);
  const far = Math.max(...size) * 10 * 2;
  for (const [h, b] of holding.entries()) {
    await breathe();
    way.fill(65535); const lines: number[][] = [], from = place(joints[b]!), to = bones[b]!.to < 0 ? from : place(joints[bones[b]!.to]!), long = Math.hypot(...minus(to, from)), seeds = Math.ceil(long * 1.5) + 1;
    for (let i = 0; i <= seeds; i++) {
      // The very end belongs as much to the next one.
      const t = (i / seeds) * 0.92 + 0.04, p = from.map((v, c) => v + (to[c]! - v) * t) as V3; let s = name[cellAt(p)]!, d = 0;
      if (s < 0) { let best = Infinity; solid.forEach((o, k) => { const e = Math.hypot((o % sx) + 0.5 - p[0], (Math.floor(o / sx) % sy) + 0.5 - p[1], Math.floor(o / (sx * sy)) + 0.5 - p[2]); if (e < best) { best = e; s = k; } }); d = Math.round(best * 10); }
      if (d < way[s]!) { way[s] = d; (lines[d] ??= []).push(s); }
    }
    for (let d = 0; d < Math.min(far, lines.length); d++) for (const s of lines[d] ?? []) { if (way[s] !== d) continue; for (let k = 0; k < 26; k++) { const o = beside[s * 26 + k]!, e = d + around[k]![1]; if (o >= 0 && e < way[o]!) { way[o] = e; (lines[e] ??= []).push(o); } } }
    for (let s = 0; s < solid.length; s++) if (way[s]! < 65535) share[s * holding.length + h] = (way[s]! / 10 + 0.6) ** -4;
  }
  const H = holding.length, even = (s: number) => { let sum = 0; for (let h = 0; h < H; h++) sum += share[s * H + h]!; if (sum) for (let h = 0; h < H; h++) share[s * H + h]! /= sum; };
  for (let s = 0; s < solid.length; s++) even(s);
  // No sharp border between two bones, else the skin tears there.
  for (let round = 0; round < 3; round++) { await breathe(); const old = share.slice(); for (let s = 0; s < solid.length; s++) { for (let k = 0; k < 26; k++) { const o = beside[s * 26 + k]!; if (o >= 0 && around[k]![1] === 10) for (let h = 0; h < H; h++) share[s * H + h]! += old[o * H + h]!; } even(s); } }

  const count = at.length / 3, out = { joints: new Uint8Array(count * 4), weights: new Float32Array(count * 4) }, sum = new Float32Array(H);
  for (let i = 0; i < count; i++) {
    if (i % 10_000 === 0) await breathe();
    const p = place(at.subarray(i * 3, i * 3 + 3)), base = p.map((v) => Math.floor(v - 0.5)); sum.fill(0);
    for (let c = 0; c < 8; c++) { const q = base.map((v, k) => v + ((c >> k) & 1)) as V3, s = name[cellAt(q)]!, w = q.reduce((all, v, k) => all * Math.max(0, 1 - Math.abs(p[k]! - 0.5 - v)), 1); if (s >= 0 && w) for (let h = 0; h < H; h++) sum[h]! += share[s * H + h]! * w; }
    let best = [...sum.keys()].filter((h) => sum[h]! > 0).sort((a, b) => sum[b]! - sum[a]!).slice(0, MOST);
    // A loose piece that no way leads to goes with the bone that is nearest through the air.
    if (!best.length) { best = [holding.map((b, h) => [Math.hypot(...minus(at.subarray(i * 3, i * 3 + 3), joints[b]!)), h] as const).sort((a, b) => a[0] - b[0])[0]![1]]; sum[best[0]!] = 1; }
    const whole = best.reduce((all, h) => all + sum[h]!, 0);
    best.forEach((h, k) => { out.joints[i * 4 + k] = holding[h]!; out.weights[i * 4 + k] = sum[h]! / whole; });
  }
  return out;
}

/** The shortest turn from one way to another. */
function between(a: V3, b: V3): Turn { const [u, v] = [unit(a), unit(b)], [x, y, z] = cross(u, v), w = 1 + u[0] * v[0] + u[1] * v[1] + u[2] * v[2], l = Math.hypot(x, y, z, w); return l < 1e-6 ? [0, 0, 1, 0] : [x / l, y / l, z / l, w / l]; }
/** Limbs that hang differently in every model, and yet have to end up where the move wants them. */
const LIMB = /^(clavicle|upperarm|lowerarm|hand|thigh|calf)_/;

/** Lays a skeleton into a model that stands still, and gives it the moves of its body. It comes back as a .glb that looks along +z. On the processor alone, in seconds. */
export async function giveSkeleton(glb: Buffer, body: Body): Promise<{ glb: Buffer; off: number; turned: number }> {
  await MeshoptDecoder.ready;
  const file = openGlb(glb), mesh = meshOf(file), pattern = patternOf(body), { bones, nodes } = pattern;
  const spun = (at: ArrayLike<number>, quarter: number) => { const out = new Float32Array(at.length), [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][quarter]! as [number, number]; for (let i = 0; i < at.length; i += 3) out.set([at[i]! * c + at[i + 2]! * s, at[i + 1]!, at[i + 2]! * c - at[i]! * s], i); return out; };
  const points = spread(mesh.at, mesh.index, POINTS), poses = body === "human" ? [0, 0.7, 1.25] : [0];
  const tries: Array<{ quarter: number; joints: V3[]; off: number }> = [];
  for (const quarter of [0, 1, 2, 3]) for (const pose of poses) tries.push({ quarter, ...await lay(pattern, { at: spun(points.at, quarter), up: spun(points.up, quarter) }, pose) });
  // Models are made looking to the front: another way has to fit clearly better.
  const best = tries.reduce((a, b) => (b.off * (b.quarter ? 1.25 : 1) < a.off * (a.quarter ? 1.25 : 1) ? b : a)), { joints, quarter } = best;
  const at = spun(mesh.at, quarter), skin = await hold(at, mesh.index, bones, joints);

  const bend = bones.map(({ name, to, at: here }, i): Turn | undefined => (LIMB.test(name) && to >= 0 ? between(minus(bones[to]!.at, here), minus(joints[to]!, joints[i]!)) : undefined));
  const tall = (joints[0]![1] - box(at).low[1]) / (bones[0]!.at[1] || 1);
  const clips = readdirSync(path.join(FILES, body)).filter((f) => f !== "model.glb").map((f): Clip => {
    const move = openGlb(readFileSync(path.join(FILES, body, f))), by = new Map(move.gltf.nodes!.map((n, i) => [n.name, i]));
    return { ...clipsOf(move, nodes.map((n) => by.get(pattern.file.gltf.nodes![n]!.name)!), bend)[0]!, name: path.basename(f, ".glb") };
  });
  return { glb: write(file, mesh, at, quarter, skin, bones, joints, clips, Math.abs(tall)), off: best.off, turned: quarter * 90 };
}

function write(file: OpenGlb, mesh: ReturnType<typeof meshOf>, at: Float32Array, quarter: number, skin: Awaited<ReturnType<typeof hold>>, bones: readonly Bone[], joints: readonly V3[], clips: readonly Clip[], tall: number): Buffer {
  const { gltf } = file, bins: Buffer[] = [Buffer.concat([file.bin, Buffer.alloc((4 - (file.bin.length % 4)) % 4)])], views = [...gltf.bufferViews!], accessors = [...gltf.accessors!];
  let end = bins[0]!.length;
  const add = (list: Float32Array | Uint8Array | Int16Array, type: string, wide: number, componentType: number, more: object = {}) => {
    const bytes = Buffer.from(list.buffer, list.byteOffset, list.byteLength), full = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
    views.push({ buffer: 0, byteOffset: end, byteLength: bytes.length }); bins.push(full); end += full.length;
    return accessors.push({ bufferView: views.length - 1, componentType, count: list.length / wide, type, ...more }) - 1;
  };
  const turn = (v: V3): V3 => [[v[0], v[1], v[2]], [v[2], v[1], -v[0]], [-v[0], v[1], -v[2]], [-v[2], v[1], v[0]]][quarter] as V3;
  const primitives = mesh.parts.map(({ mesh: m, primitive, from, count, m: by }) => {
    const p = gltf.meshes![m]!.primitives[primitive]!, { POSITION: _p, NORMAL, TANGENT: _t, JOINTS_0: _j, WEIGHTS_0: _w, ...rest } = p.attributes, here = at.slice(from * 3, (from + count) * 3), { low, high } = box(here);
    const normals = NORMAL === undefined ? undefined : file.read(NORMAL), ups = normals && new Float32Array(count * 3);
    if (ups) for (let i = 0; i < count; i++) ups.set(unit(turn(put(by, normals.subarray(i * 3, i * 3 + 3), 0))), i * 3);
    return { ...p, attributes: { ...rest, POSITION: add(here, "VEC3", 3, 5126, { min: low.map(Math.fround), max: high.map(Math.fround) }), ...(ups && { NORMAL: add(ups, "VEC3", 3, 5126) }), JOINTS_0: add(skin.joints.slice(from * 4, (from + count) * 4), "VEC4", 4, 5121), WEIGHTS_0: add(skin.weights.slice(from * 4, (from + count) * 4), "VEC4", 4, 5126) } };
  });
  const local = joints.map((p, i) => (bones[i]!.up < 0 ? p : minus(p, joints[bones[i]!.up]!))), back = new Float32Array(bones.length * 16);
  joints.forEach((p, i) => back.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16));
  const nodes = [...bones.map(({ name }, i) => { const children = bones.flatMap((b, k) => (b.up === i ? [k] : [])); return { name, translation: local[i]!, ...(children.length && { children }) }; }), { name: "body", mesh: 0, skin: 0 }];
  const animations = clips.map(({ name, rate, count, turns, moves }) => {
    const input = add(Float32Array.from({ length: count }, (_, f) => f / rate), "SCALAR", 1, 5126, { min: [0], max: [Math.fround((count - 1) / rate)] });
    const samplers = [{ input, output: add(Float32Array.from(moves, (v, i) => local[0]![i % 3]! + v * tall), "VEC3", 3, 5126) }, ...bones.map((_, b) => ({ input, output: add(Int16Array.from({ length: count * 4 }, (_, i) => Math.round(turns[(Math.floor(i / 4) * bones.length + b) * 4 + (i % 4)]! * 32767)), "VEC4", 4, 5122, { normalized: true }) }))];
    return { name, samplers, channels: samplers.map((_, i) => ({ sampler: i, target: { node: Math.max(0, i - 1), path: i ? "rotation" : "translation" } })) };
  });
  const { extensionsUsed, extensionsRequired, ...known } = gltf as Gltf & Record<string, unknown>;
  return packGlb({ ...known, ...(extensionsUsed ? { extensionsUsed } : {}), ...(extensionsRequired ? { extensionsRequired } : {}), asset: { version: "2.0", generator: "Zoawu" }, scene: 0, scenes: [{ nodes: [...bones.flatMap((b, i) => (b.up < 0 ? [i] : [])), bones.length] }], nodes, meshes: [{ primitives }], skins: [{ joints: bones.map((_, i) => i), inverseBindMatrices: add(back, "MAT4", 16, 5126) }], animations, accessors, bufferViews: views }, Buffer.concat(bins));
}
