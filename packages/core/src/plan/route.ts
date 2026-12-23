import type { Point } from "./layout.js";

const CELL = 0.2;
const round = (value: number) => Math.round(value * 100) / 100;

/** Finds ways through a room centered on the origin. What is in the way is up to the caller. */
export function router(width: number, depth: number, isBlocked: (x: number, z: number) => boolean) {
  const columns = Math.round(width / CELL) + 1;
  const rows = Math.round(depth / CELL) + 1;
  const at = (cell: number): Point => ({
    x: round((cell % columns) * CELL - width / 2),
    z: round(Math.floor(cell / columns) * CELL - depth / 2),
  });

  /** Nothing is in the way on the straight line between two points. */
  function isClear(a: Point, b: Point): boolean {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05);
    for (let i = 1; i < steps; i++) {
      if (isBlocked(a.x + ((b.x - a.x) * i) / steps, a.z + ((b.z - a.z) * i) / steps)) return false;
    }
    return true;
  }

  /** Drops the steps between two points that have a clear line between them. */
  function straighten(path: Point[]): Point[] {
    const out: Point[] = [];
    for (let i = 0; i < path.length - 1; ) {
      let next = path.length - 1;
      while (next > i + 1 && !isClear(path[i]!, path[next]!)) next--;
      out.push(path[next]!);
      i = next;
    }
    return out;
  }

  /** The corners of a way that ends within `reach` of `to`, without the start. */
  function findRoute(from: Point, to: Point, reach: number): Point[] | undefined {
    const start = Math.round((from.z + depth / 2) / CELL) * columns + Math.round((from.x + width / 2) / CELL);
    const cameFrom = new Map<number, number>([[start, -1]]);
    const queue = [start];
    for (const cell of queue) {
      const here = at(cell);
      if (Math.hypot(here.x - to.x, here.z - to.z) <= reach) {
        const path: Point[] = [];
        for (let c = cell; c !== -1; c = cameFrom.get(c) ?? -1) path.unshift(at(c));
        return straighten([from, ...path.slice(1)]);
      }
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (column + dx < 0 || column + dx >= columns || row + dz < 0 || row + dz >= rows) continue;
        const next = cell + dx + dz * columns;
        const spot = at(next);
        if (cameFrom.has(next) || isBlocked(spot.x, spot.z)) continue;
        cameFrom.set(next, cell);
        queue.push(next);
      }
    }
    return undefined;
  }

  /** Every free place on the grid. */
  const places = (): Point[] =>
    Array.from({ length: columns * rows }, (_, cell) => at(cell)).filter((p) => !isBlocked(p.x, p.z));

  return { findRoute, isClear, places };
}
