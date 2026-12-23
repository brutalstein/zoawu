/** Everything that a person can take hold of moves with this: springs that start from where a thing is, at the speed it has. */

export interface Feel {
  /** 1 settles without a bounce. Less than 1 swings past, for what was thrown. */
  damping?: number;
  /** Seconds in which it answers. Not a duration: a spring ends when it is at rest. */
  response?: number;
}

/** One spring, `dt` seconds later. Exact for any `dt`, so a slow frame never throws it off. */
export function spring(value: number, velocity: number, target: number, dt: number, { damping = 1, response = 0.36 }: Feel = {}): [number, number] {
  const w = (2 * Math.PI) / response;
  const x = value - target;
  if (damping >= 1) {
    const b = velocity + w * x;
    const fade = Math.exp(-w * dt);
    return [target + (x + b * dt) * fade, (b - w * (x + b * dt)) * fade];
  }
  const d = w * Math.sqrt(1 - damping * damping);
  const fade = Math.exp(-damping * w * dt);
  const [sin, cos] = [Math.sin(d * dt), Math.cos(d * dt)];
  return [
    target + fade * (x * cos + ((velocity + damping * w * x) / d) * sin),
    fade * (velocity * cos - ((damping * w * velocity + w * w * x) / d) * sin),
  ];
}

/** How far something thrown at this speed still glides, per second of speed. */
export const project = (velocity: number, rate = 0.99) => ((velocity / 1000) * rate) / (1 - rate);

/** Past an edge a thing follows less and less, and never further than `room`. */
export const rubberband = (over: number, room: number, give = 0.55) => (over * room * give) / (room + give * Math.abs(over));

/** Within the edges as it is, past them with resistance. */
export function held(value: number, low: number, high: number, room: number): number {
  if (value < low) return low + rubberband(value - low, room);
  if (value > high) return high + rubberband(value - high, room);
  return value;
}

export const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Values<K extends string> = Record<K, number>;

/** Values that move together, each with a speed of its own. A new goal bends the path; nothing ever waits or jumps. */
export class Springs<K extends string> {
  velocity: Values<K>;
  private goal: Partial<Values<K>> = {};
  private feel: Feel = {};
  private frame = 0;
  private last = 0;

  constructor(
    public value: Values<K>,
    private readonly show: (value: Values<K>, resting: boolean) => void,
    /** What is too small to see: one for all, or one for each. */
    private readonly fine: number | Values<K> = 0.05,
  ) {
    this.velocity = Object.fromEntries(Object.keys(value).map((k) => [k, 0])) as Values<K>;
  }

  /** Straight to a value, as a hand holds it. */
  set(value: Partial<Values<K>>, resting = false) {
    this.stop();
    this.value = { ...this.value, ...value };
    this.show(this.value, resting);
  }

  to(goal: Partial<Values<K>>, feel: Feel & { velocity?: Partial<Values<K>> } = {}) {
    const { velocity, ...rest } = feel;
    this.goal = { ...this.goal, ...goal };
    this.feel = rest;
    this.velocity = { ...this.velocity, ...velocity };
    if (calm()) return this.set(this.goal, true);
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Stays where it is. Who takes hold of a moving thing stops it there. */
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.goal = {};
    for (const key in this.velocity) this.velocity[key] = 0;
  }

  private readonly tick = (now: number) => {
    const dt = Math.min(0.064, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    let resting = true;
    const value = { ...this.value };
    for (const key in this.goal) {
      const goal = this.goal[key]!;
      const [x, v] = spring(value[key], this.velocity[key], goal, dt, this.feel);
      const fine = typeof this.fine === "number" ? this.fine : this.fine[key];
      const still = Math.abs(x - goal) < fine && Math.abs(v) < fine * 20;
      value[key] = still ? goal : x;
      this.velocity[key] = still ? 0 : v;
      resting &&= still;
    }
    this.value = value;
    if (resting) this.stop();
    else this.frame = requestAnimationFrame(this.tick);
    this.show(value, resting);
  };
}

/** The speed of a hand, from its last moments only: who stops before letting go throws nothing. */
export class Pace {
  private marks: Array<[time: number, x: number, y: number]> = [];
  add(time: number, x: number, y: number) {
    this.marks.push([time, x, y]);
    while (this.marks.length > 2 && time - this.marks[0]![0] > 90) this.marks.shift();
  }
  /** Units per second. */
  at(time: number): { x: number; y: number } {
    const [first, last] = [this.marks[0], this.marks.at(-1)];
    if (!first || !last || time - last[0] > 60 || last[0] - first[0] < 8) return { x: 0, y: 0 };
    const seconds = (last[0] - first[0]) / 1000;
    return { x: (last[1] - first[1]) / seconds, y: (last[2] - first[2]) / seconds };
  }
}

export interface Hold {
  /** From where the hold began, once it counts as a drag. */
  move?(dx: number, dy: number, event: PointerEvent): void;
  end?(speed: { x: number; y: number }, event: PointerEvent): void;
  /** Let go without having moved. */
  tap?(event: PointerEvent): void;
  /** Always, whatever became of it. */
  over?(): void;
}

/** Follows one pointer from press to release, wherever it goes. `slop` is how far it moves before it is a drag. */
export function hold(event: { pointerId: number; clientX: number; clientY: number; timeStamp: number }, element: Element, on: Hold, slop = 4) {
  const { pointerId, clientX: x0, clientY: y0 } = event;
  const pace = new Pace();
  pace.add(event.timeStamp, x0, y0);
  let dragging = false;
  let [ox, oy] = [0, 0];
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    pace.add(e.timeStamp, e.clientX, e.clientY);
    const [dx, dy] = [e.clientX - x0, e.clientY - y0];
    if (!dragging) {
      if (Math.hypot(dx, dy) < slop) return;
      dragging = true;
      // The way to here only told a drag from a tap. Counting it now would make the thing jump.
      if (slop > 0) [ox, oy] = [dx, dy];
      if (element.isConnected) element.setPointerCapture(pointerId);
    }
    on.move?.(dx - ox, dy - oy, e);
  };
  const done = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", done);
    removeEventListener("pointercancel", done);
    if (dragging) on.end?.(e.type === "pointercancel" ? { x: 0, y: 0 } : pace.at(e.timeStamp), e);
    else if (e.type === "pointerup") on.tap?.(e);
    on.over?.();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", done);
  addEventListener("pointercancel", done);
}
