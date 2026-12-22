/**
 * A scan file of the library is one thing made of several bodies (a car and its wheels), or several things laid out
 * next to each other (four bottles, the pieces of a fence). Bodies that touch belong together. This tells them apart
 * and makes one mesh of each thing, with its foot in the middle at zero, so that an engine takes it in as it stands.
 */
type Vec = [number, number, number];
type Matrix = readonly number[]; // column by column, as glTF has it

interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
}
interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  [more: string]: unknown;
}
export interface Gltf {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{ name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  meshes?: Array<{ name?: string; primitives: Primitive[] }>;
  accessors?: Accessor[];
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }>;
  buffers?: Array<{ uri?: string; byteLength: number }>;
  [more: string]: unknown;
}
interface Body {
  name: string;
  mesh: number;
  matrix: Matrix;
  low: Vec;
  high: Vec;
}
export interface ScanPart {
  name: string;
  /** Width, depth and height in cm. */
  size: Vec;
}

const TOUCH = 0.01; // m
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function times(a: Matrix, b: Matrix): Matrix {
  return b.map((_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[(i % 4) + k * 4]! * b[Math.floor(i / 4) * 4 + k]!, 0));
}
function matrixOf(node: NonNullable<Gltf["nodes"]>[number]): Matrix {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = (node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number];
  const [sx, sy, sz] = (node.scale ?? [1, 1, 1]) as Vec;
  const [tx, ty, tz] = (node.translation ?? [0, 0, 0]) as Vec;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const put = (m: Matrix, [x, y, z]: Vec, w: 0 | 1): Vec => [0, 1, 2].map((i) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]! * w) as Vec;

function bodiesOf(gltf: Gltf): Body[] {
  const nodes = gltf.nodes ?? [];
  const found: Body[] = [];
  const walk = (index: number, above: Matrix) => {
    const node = nodes[index];
    if (!node) return;
    const matrix = times(above, matrixOf(node));
    const mesh = node.mesh === undefined ? undefined : gltf.meshes?.[node.mesh];
    if (mesh) {
      const [low, high]: [Vec, Vec] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
      for (const { attributes } of mesh.primitives) {
        const { min, max } = gltf.accessors![attributes.POSITION!]!;
        for (let corner = 0; corner < 8; corner++) {
          const at = put(matrix, [0, 1, 2].map((i) => ((corner >> i) & 1 ? max : min)![i]!) as Vec, 1);
          for (const i of [0, 1, 2] as const) {
            low[i] = Math.min(low[i], at[i]);
            high[i] = Math.max(high[i], at[i]);
          }
        }
      }
      found.push({ name: node.name ?? mesh.name ?? `body_${index}`, mesh: node.mesh!, matrix, low, high });
    }
    for (const child of node.children ?? []) walk(child, matrix);
  };
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) walk(root, IDENTITY);
  return found;
}

interface Thing {
  name: string;
  bodies: Body[];
  low: Vec;
  high: Vec;
}
const volume = ({ low, high }: Pick<Thing, "low" | "high">) => low.reduce((v, l, i) => v * Math.max(0.001, high[i]! - l), 1);

/** What touches is one thing. The largest comes first, and gives its name. */
function thingsOf(gltf: Gltf, together = false): Thing[] {
  const things: Thing[] = [];
  for (const body of bodiesOf(gltf)) {
    const thing: Thing = { name: body.name, bodies: [body], low: [...body.low], high: [...body.high] };
    // What it touches may touch something else in turn.
    for (let again = true; again; ) {
      again = false;
      for (const [i, other] of things.entries()) {
        if (!together && !other.bodies.some((o) => thing.bodies.some((t) => t.low.every((l, k) => l < o.high[k]! + TOUCH && t.high[k]! > o.low[k]! - TOUCH)))) continue;
        things.splice(i, 1);
        thing.bodies = [...other.bodies, ...thing.bodies];
        thing.low = thing.low.map((l, k) => Math.min(l, other.low[k]!)) as Vec;
        thing.high = thing.high.map((h, k) => Math.max(h, other.high[k]!)) as Vec;
        again = true;
        break;
      }
    }
    thing.name = thing.bodies.reduce((a, b) => (volume(b) > volume(a) ? b : a)).name;
    things.push(thing);
  }
  return things.sort((a, b) => volume(b) - volume(a));
}

/** Some files are ten times too large. The library says how large the real thing is, in cm. */
function scaleOf(things: Thing[], size: readonly number[]): number {
  const real = Math.max(...size) / 100;
  const long = Math.max(...[0, 1, 2].map((k) => Math.max(...things.map((t) => t.high[k]!)) - Math.min(...things.map((t) => t.low[k]!))));
  const factor = real / long;
  return Number.isFinite(factor) && factor > 0 && (factor < 0.6 || factor > 1.7) ? factor : 1;
}

const partOf = ({ name, low, high }: Thing, scale: number): ScanPart => ({
  name,
  // glTF has Y up, and Z is the depth.
  size: ([0, 2, 1] as const).map((k) => Math.max(1, Math.round((high[k] - low[k]) * scale * 100))) as Vec,
});

export function partsOf(gltf: Gltf, size: readonly number[]): ScanPart[] {
  const things = thingsOf(gltf);
  const scale = scaleOf(things, size);
  return things.map((t) => partOf(t, scale));
}

/** The same file with one mesh for each thing, `<id>_000`, `<id>_001` and so on, in the order of `partsOf`; or with one for all of it `together`. */
export function assemble(id: string, gltf: Gltf, bin: Buffer, size: readonly number[], together = false): { gltf: Gltf; bin: Buffer; parts: ScanPart[] } {
  if (gltf.buffers?.length !== 1) throw new Error(`The model '${id}' is not in one piece.`);
  const things = thingsOf(gltf, together);
  const scale = scaleOf(things, size);
  const accessors = [...gltf.accessors!];
  const bufferViews = [...gltf.bufferViews!];
  const added: Buffer[] = [bin, Buffer.alloc((4 - (bin.length % 4)) % 4)];
  let length = bin.length + added[1]!.length;

  const moved = (index: number, wide: 3 | 4, change: (at: Vec) => Vec): number => {
    const old = gltf.accessors![index]!;
    const view = gltf.bufferViews![old.bufferView]!;
    if (old.componentType !== 5126) throw new Error(`The model '${id}' has packed vertices.`);
    const start = (view.byteOffset ?? 0) + (old.byteOffset ?? 0);
    const step = view.byteStride ?? wide * 4;
    const out = Buffer.alloc(old.count * wide * 4);
    const [min, max]: [Vec, Vec] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let n = 0; n < old.count; n++) {
      const at = change([0, 4, 8].map((o) => bin.readFloatLE(start + n * step + o)) as Vec);
      for (const k of [0, 1, 2] as const) {
        const value = Math.fround(at[k]);
        out.writeFloatLE(value, n * wide * 4 + k * 4);
        min[k] = Math.min(min[k], value);
        max[k] = Math.max(max[k], value);
      }
      if (wide === 4) out.writeFloatLE(bin.readFloatLE(start + n * step + 12), n * 16 + 12);
    }
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: out.length, target: 34962 });
    added.push(out);
    length += out.length;
    return accessors.push({ bufferView: bufferViews.length - 1, componentType: 5126, count: old.count, type: old.type, min, max }) - 1;
  };
  const straight = (v: Vec): Vec => {
    const long = Math.hypot(...v) || 1;
    return v.map((n) => n / long) as Vec;
  };

  const meshes = things.map((thing, n) => {
    const foot: Vec = [(thing.low[0] + thing.high[0]) / 2, thing.low[1], (thing.low[2] + thing.high[2]) / 2];
    const primitives = thing.bodies.flatMap(({ mesh, matrix }) => {
      const upright = turning(matrix);
      return gltf.meshes![mesh]!.primitives.map((p) => {
        const attributes = { ...p.attributes };
        attributes.POSITION = moved(attributes.POSITION!, 3, (v) => put(matrix, v, 1).map((c, k) => (c - foot[k]!) * scale) as Vec);
        if (attributes.NORMAL !== undefined) attributes.NORMAL = moved(attributes.NORMAL, 3, (v) => straight(put(upright, v, 0)));
        if (attributes.TANGENT !== undefined) attributes.TANGENT = moved(attributes.TANGENT, 4, (v) => straight(put(matrix, v, 0)));
        return { ...p, attributes };
      });
    });
    return { name: `${id}_${String(n).padStart(3, "0")}`, primitives };
  });
  const all = Buffer.concat(added);
  return {
    gltf: {
      ...gltf,
      accessors,
      bufferViews,
      buffers: [{ ...gltf.buffers[0]!, byteLength: all.length }],
      meshes,
      nodes: meshes.map(({ name }, mesh) => ({ name, mesh })),
      scenes: [{ nodes: meshes.map((_, i) => i) }],
      scene: 0,
    },
    bin: all,
    parts: things.map((t) => partOf(t, scale)),
  };
}

/** How faces turn under the matrix: not like points, when it stretches one way more than another. */
function turning(m: Matrix): Matrix {
  const [a, b, c, , d, e, f, , g, h, i] = m as number[] as [number, number, number, number, number, number, number, number, number, number, number];
  const side = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) < 0 ? -1 : 1;
  return [e * i - f * h, f * g - d * i, d * h - e * g, 0, c * h - b * i, a * i - c * g, b * g - a * h, 0, b * f - c * e, c * d - a * f, a * e - b * d, 0, 0, 0, 0, 1].map((n) => n * side);
}
