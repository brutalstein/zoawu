/** Where somebody of the team is: px on the window, `z` 0 near to 1 far, `yaw` 0 to the right and a half turn to the left. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}
type Mark = Spot & { long: number };

const SPEED = 185; // px per second for somebody near
const DEEP = 620; // px from near to far
export const TEAM = 230; // px from the first nose to the end of the sleigh
export const sizeAt = (z: number) => 1.12 - 0.58 * z;

const within = (n: number, most: number) => Math.min(most, Math.max(-most, n));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * One flight over the window, never the same twice: in from one side, round a few places in the sky, near and far, and
 * out again. Who leads can only turn as fast as somebody who flies; all others go exactly where the first has been.
 */
export class Ride {
  private readonly trail: Mark[] = [];
  private readonly stops: Array<{ x: number; y: number; z: number }> = [];
  private lead: Mark;
  private turning = 0;
  private since = 0;

  constructor(
    private readonly width: number,
    height: number,
    random: () => number = Math.random,
  ) {
    const from = random() < 0.5 ? -1 : 1;
    // Mostly under what one reads and writes, where the window is empty.
    const sky = () => ({ x: width * (0.08 + 0.84 * random()), y: height * (random() < 0.75 ? 0.55 + 0.23 * random() : 0.12 + 0.3 * random()), z: random() });
    this.lead = { x: from < 0 ? -50 : width + 50, y: sky().y, z: 0.3 + 0.5 * random(), yaw: from < 0 ? 0 : Math.PI, pitch: 0, long: 0 };
    let last: { x: number; y: number } = this.lead;
    for (let i = 3 + Math.floor(random() * 3); i > 0; i--) {
      // Of three places the one that is farthest off: it is a flight, not a buzz.
      const next = [sky(), sky(), sky()].sort((a, b) => Math.hypot(b.x - last.x, b.y - last.y) - Math.hypot(a.x - last.x, a.y - last.y))[0]!;
      this.stops.push(next);
      last = next;
    }
    this.stops.push({ x: random() < 0.5 ? -2000 : width + 2000, y: height * (0.1 + 0.3 * random()), z: 0.4 + 0.4 * random() });
    this.trail.push({ ...this.lead });
  }

  /** One moment further. False when the last of them is out of sight. */
  step(dt: number): boolean {
    const { lead } = this;
    const to = this.stops[0]!;
    const size = sizeAt(lead.z);
    const [ahead, away] = [(to.x - lead.x) / size, (to.z - lead.z) * DEEP];
    const flat = Math.hypot(ahead, away);
    const wish = within(wrap(Math.atan2(away, ahead) - lead.yaw) * 1.8, 1.15);
    this.turning += (wish - this.turning) * Math.min(1, dt * 3);
    lead.yaw = wrap(lead.yaw + this.turning * dt);
    const climb = within(Math.atan2((lead.y - to.y) / size, flat), 0.42);
    lead.pitch += within((climb - lead.pitch) * 1.6, 0.6) * dt;
    const go = SPEED * dt;
    lead.x += Math.cos(lead.yaw) * Math.cos(lead.pitch) * go * size;
    lead.y -= Math.sin(lead.pitch) * go * size;
    lead.z = Math.min(1, Math.max(0, lead.z + (Math.sin(lead.yaw) * Math.cos(lead.pitch) * go) / DEEP));
    lead.long += go;
    this.trail.push({ ...lead });
    while (this.trail.length > 2 && this.trail[1]!.long < lead.long - TEAM) this.trail.shift();
    this.since += dt;
    // Somebody who cannot turn that tight would go round a place for ever.
    if (this.stops.length > 1 && (Math.hypot(ahead, lead.y - to.y) < 110 || this.since > 8)) {
      this.stops.shift();
      this.since = 0;
    }
    const last = this.at(TEAM);
    const out = (x: number) => x < -90 || x > this.width + 90;
    return this.stops.length > 1 || !out(lead.x) || !out(last.x);
  }

  /** The place that the first passed `behind` px ago. */
  at(behind: number): Spot {
    const long = this.lead.long - behind;
    const first = this.trail[0]!;
    // Before the flight began they came straight in.
    if (long <= first.long) return { ...first, x: first.x - Math.cos(first.yaw) * (first.long - long) };
    let [low, high] = [0, this.trail.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (this.trail[middle]!.long <= long) low = middle;
      else high = middle;
    }
    const [a, b] = [this.trail[low]!, this.trail[high]!];
    const share = (long - a.long) / (b.long - a.long || 1);
    const mix = (from: number, to: number) => from + (to - from) * share;
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), yaw: a.yaw + wrap(b.yaw - a.yaw) * share, pitch: mix(a.pitch, b.pitch) };
  }
}

export type Doing = "walk" | "stand" | "graze";
/** Somebody who strolls between two places on the ground, stops, looks up, eats a little. */
export class Stroll {
  doing: Doing = "stand";
  /** -1 looks to the left. */
  way: 1 | -1 = 1;
  private left = 0;
  private to: number;
  constructor(
    public x: number,
    private readonly random: () => number = Math.random,
  ) {
    this.to = x;
    this.left = 1 + random() * 4;
  }
  step(dt: number, from: number, until: number) {
    if (this.doing === "walk") {
      this.x += this.way * 20 * dt;
      if ((this.to - this.x) * this.way > 0) return;
      this.rest();
      return;
    }
    this.left -= dt;
    if (this.left > 0) return;
    if (this.random() < 0.45) return this.rest();
    this.to = from + (until - from) * this.random();
    this.way = this.to < this.x ? -1 : 1;
    this.doing = "walk";
  }
  private rest() {
    this.doing = this.doing !== "graze" && this.random() < 0.6 ? "graze" : "stand";
    this.left = 3 + this.random() * 5;
  }
}
