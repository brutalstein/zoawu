/** The lie of the land, by numbers alone. `workers/unreal/nature.py` makes the ground and counts the same way. */
export interface LandShape {
  at: [number, number, number];
  size: [number, number];
  seed?: number | undefined;
  high?: number | undefined;
  beach?: number | undefined;
  lagoon?: number | undefined;
  deep?: number | undefined;
  wild?: number | undefined;
  flat?: Array<{ at: [number, number]; size: [number, number]; high: number; yaw?: number | undefined; soft?: number | undefined }> | undefined;
}

const smooth = (low: number, high: number, x: number) => {
  const t = high === low ? Number(x >= high) : Math.min(1, Math.max(0, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

function noise(seed: number) {
  const known = new Map<string, readonly [number, number]>();
  const way = (i: number, j: number) => {
    const key = `${i},${j}`;
    let got = known.get(key);
    if (!got) {
      let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 69069)) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      const turn = ((h ^ (h >>> 16)) >>> 0) / 4294967296 * 2 * Math.PI;
      known.set(key, (got = [Math.cos(turn), Math.sin(turn)]));
    }
    return got;
  };
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const corner = (i: number, j: number) => {
      const [a, b] = way(xi + i, yi + j);
      return a * (fx - i) + b * (fy - j);
    };
    const low = corner(0, 0) + u * (corner(1, 0) - corner(0, 0)), high = corner(0, 1) + u * (corner(1, 1) - corner(0, 1));
    return (low + v * (high - low)) * 1.5;
  };
}

export class Land {
  private readonly n: (x: number, y: number) => number;
  private readonly beach: number;
  private readonly lagoon: number;
  constructor(readonly shape: LandShape) {
    this.n = noise(shape.seed ?? 1);
    this.beach = shape.beach ?? 2500;
    this.lagoon = shape.lagoon ?? 9000;
  }

  /** cm from the water's edge, less than nothing in the sea. */
  shore(x: number, y: number): number {
    const { at, size: [w, d], wild = 0.5 } = this.shape;
    const u = (x - at[0]) / (w / 2), v = (y - at[1]) / (d / 2), r = Math.hypot(u, v);
    const [a, b] = r > 1e-6 ? [u / r, v / r] : [1, 0];
    const edge = 0.82 + wild * (0.26 * this.n(a * 1.3 + 7, b * 1.3) + 0.1 * this.n(a * 3.7, b * 3.7 + 19));
    return (edge - r) * Math.min(w, d) / 2 + 160 * this.n(x / 1900, y / 1900);
  }

  /** cm over the sea. */
  height(x: number, y: number): number {
    const { at, high = 300, deep = 2500, flat = [] } = this.shape;
    const s = this.shore(x, y), n = this.n;
    let h: number;
    if (s < 0) {
      const low = 170 * smooth(0, 3500, -s) * (1 + 0.25 * n(x / 2600, y / 2600)) + 0.02 * Math.min(-s, 1000);
      h = -(low + (deep - low) * smooth(this.lagoon, this.lagoon * 1.6, -s));
    } else {
      const rise = 150 * smooth(0, this.beach, s) + 0.03 * Math.min(s, 600);
      const inland = smooth(this.beach * 0.8, this.beach * 0.8 + 6000, s);
      h = rise + (high - 150) * inland * (0.55 + 0.45 * n(x / 5200 + 3, y / 5200)) + 26 * n(x / 640, y / 640) * smooth(this.beach * 0.4, this.beach, s);
    }
    for (const pad of flat) {
      const turn = (-(pad.yaw ?? 0) * Math.PI) / 180, px = x - pad.at[0], py = y - pad.at[1];
      const dx = px * Math.cos(turn) - py * Math.sin(turn), dy = px * Math.sin(turn) + py * Math.cos(turn);
      const out = Math.hypot(Math.max(0, Math.abs(dx) - pad.size[0] / 2), Math.max(0, Math.abs(dy) - pad.size[1] / 2));
      h = pad.high + (h - pad.high) * smooth(60, pad.soft ?? 900, out);
    }
    return h + at[2];
  }
}
