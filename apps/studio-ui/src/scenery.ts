import { Folk, type Paper } from "./folk";
import { ground, paintLand } from "./land";
import { Ride, type Band, sizeAt, Stroll, type Spot } from "./ride";
import { CELL, Ledge, type Drift, type Season } from "./seasons";

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  /** 0 far away, 1 in front of the eye. */
  near: number;
  phase: number;
  spin: number;
  sprite: number;
  /** Shaken off the glass: falls once, and does not come back. */
  loose?: boolean;
}
interface Shelf {
  left: number;
  top: number;
  width: number;
  radius: number;
  snow: Ledge;
}
interface Cord {
  from: number;
  to: number;
  y: number;
}

const STRIP = 132; // px of the window that the upper canvas covers
const between = ([low, high]: readonly [number, number], share: number) => low + (high - low) * share;

/** What the page tells the worker. */
export type Cue =
  | { is: "begin"; season: Season; still: boolean; calm: boolean; air: OffscreenCanvas; glass: OffscreenCanvas }
  | {
      is: "room";
      width: number;
      height: number;
      /** Device px for one px. */
      sharp: number;
      /** The capsules of the bar. */
      bars: Array<{ left: number; top: number; width: number; height: number }>;
      share: Record<"flakes" | "folk" | "ground", number>;
    }
  /** Where nobody reads: a stripe of the window to fly in, and whether the ground is free. */
  | { is: "clear"; sky: Band | undefined; ground: boolean }
  | { is: "stroke"; x: number; y: number; at: number }
  | { is: "knock"; x: number; y: number }
  /** The person works in another window, or only looks on. */
  | { is: "away"; away: boolean };

/** Slow things look the same 60 times a second as 300 times, which is what some screens ask for, and take a fifth of the work. */
const BEAT = 1000 / 60;

export class Scenery {
  private flakes: Flake[] = [];
  private shelves: Shelf[] = [];
  private cords: Cord[] = [];
  private readonly sprites: OffscreenCanvas[];
  private readonly bulbs: Array<{ glow: OffscreenCanvas; globe: OffscreenCanvas; star: OffscreenCanvas }>;
  /** The snow on the glass, drawn again only when it changed: the lights over it move all the time. */
  private readonly snow = new OffscreenCanvas(1, 1);
  private readonly season: Season;
  private readonly air: OffscreenCanvas;
  private readonly glass: OffscreenCanvas;
  private readonly still: boolean;
  private readonly calm: boolean;
  private valley: Valley | undefined;
  /** How much of each is seen now, and how much should be. */
  private share = { flakes: 1, folk: 1, ground: 0 };
  private goal: typeof this.share | undefined;
  private away = false;
  private odd = false;
  private full = false;
  private pointer = { x: -999, y: -999, vx: 0, vy: 0, at: 0, told: -999 };
  private frame = false;
  private time = 0;
  private stale = true;
  private width = 0;
  private height = 0;
  private sharp = 1;

  constructor({ season, still, calm, air, glass }: Extract<Cue, { is: "begin" }>) {
    [this.season, this.still, this.calm, this.air, this.glass] = [season, still, calm, air, glass];
    this.sprites = season.drift.colours.map((c) => draw(season.drift.kind, c));
    this.bulbs = (season.lights ?? []).map((c) => ({ glow: glow(c), globe: globe(c), star: star(c) }));
  }

  hear(cue: Exclude<Cue, { is: "begin" }>) {
    if (cue.is === "room") this.measure(cue);
    else if (cue.is === "stroke") this.stroke(cue);
    else if (cue.is === "knock") this.knock(cue);
    else if (cue.is === "clear") {
      this.valley?.free(cue);
      this.wake();
    }
    else this.away = cue.away;
  }

  private measure({ width, height, sharp, bars, share }: Extract<Cue, { is: "room" }>) {
    if (width !== this.width || height !== this.height || sharp !== this.sharp) {
      [this.width, this.height, this.sharp] = [width, height, sharp];
      for (const [canvas, tall] of [[this.air, height], [this.glass, STRIP], [this.snow, STRIP]] as const) {
        canvas.width = Math.round(width * sharp);
        canvas.height = Math.round(tall * sharp);
        canvas.getContext("2d")!.scale(sharp, sharp);
      }
      const count = this.still || this.calm ? 0 : Math.round((this.season.drift.count * width * height) / (1440 * 900));
      while (this.flakes.length < count) this.flakes.push(this.flake(Math.random() * height));
      this.flakes.length = count;
      if (this.season.guests && !this.still) {
        this.valley ??= new Valley(width, this.calm);
        this.valley.measure(width, height, sharp);
      }
    }
    this.share = this.goal ? this.share : { ...share };
    this.goal = share;
    if (this.season.drift.settles) {
      this.shelves = bars.map(({ left, top, width: wide, height: tall }, i) => {
        const old = this.shelves[i];
        if (old && Math.abs(old.width - wide) < 1) return { ...old, left, top };
        const snow = new Ledge(wide);
        snow.cover(0.62);
        return { left, top, width: wide, radius: tall / 2, snow };
      });
    }
    if (this.season.lights) {
      const row = bars.filter((r) => Math.abs(r.top - bars[0]!.top) < 4).sort((a, b) => a.left - b.left);
      this.cords = row.slice(1).flatMap((right, i) => {
        const [from, to] = [row[i]!.left + row[i]!.width, right.left];
        return to - from > 90 ? [{ from, to, y: right.top + right.height / 2 }] : [];
      });
    }
    this.stale = true;
    this.wake();
  }

  private flake(y: number): Flake {
    const { fall, size } = this.season.drift;
    const near = Math.random() ** 2.2; // most are far away
    return {
      x: Math.random() * (this.width + 80) - 40,
      y,
      vx: 0,
      vy: between(fall, near * 0.8 + Math.random() * 0.2),
      size: between(size, near),
      near,
      phase: Math.random() * 7,
      spin: (Math.random() - 0.5) * 2,
      sprite: Math.floor(Math.random() * this.sprites.length),
    };
  }

  /** The hand is a wind to what floats. */
  private stroke({ x, y, at }: { x: number; y: number; at: number }) {
    const seconds = Math.max(0.008, (at - this.pointer.told) / 1000);
    const jump = this.pointer.x < -900 || seconds > 0.3;
    const [vx, vy] = jump ? [0, 0] : [(x - this.pointer.x) / seconds, (y - this.pointer.y) / seconds];
    this.pointer = { x, y, vx, vy, at: performance.now(), told: at };
  }

  /** A press on the bar shakes the snow off where it was pressed. */
  private knock({ x: at, y }: { x: number; y: number }) {
    for (const { left, top, width, snow } of this.shelves) {
      if (at < left || at > left + width || y < top || y > top + 46) continue;
      for (const { x, amount } of snow.shake(at - left, 74)) {
        if (this.calm || Math.random() > 0.55) continue;
        this.flakes.push({
          ...this.flake(top - 2),
          x: left + x,
          vx: (left + x - at) * 0.9 + (Math.random() - 0.5) * 40,
          vy: -30 - Math.random() * 50,
          size: 2 + amount * 0.5,
          near: 0.8,
          loose: true,
        });
      }
      this.stale = true;
      this.wake();
    }
  }

  private wake() {
    if (this.frame) return;
    this.time = performance.now();
    this.frame = true;
    requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, now - this.time) / 1000);
    this.time = now;
    this.move(dt, now / 1000);
    this.paint(dt, now / 1000);
    this.frame = this.flakes.length > 0 || Boolean(this.valley && !this.calm) || (this.cords.length > 0 && !this.calm);
    // It sleeps through the pictures in between, and is up again just before the next one that counts.
    if (this.frame) setTimeout(() => requestAnimationFrame(this.tick), Math.max(0, BEAT * (this.away ? 2 : 1) - 3 - (performance.now() - now)));
  };

  private move(dt: number, t: number) {
    const { drift } = this.season;
    const wind = 9 * Math.sin(t * 0.21) + 6 * Math.sin(t * 0.53 + 2);
    const blow = performance.now() - this.pointer.at < 120;
    for (const f of this.flakes) {
      const before = f.y;
      if (f.loose) f.vy += 420 * dt;
      f.vx *= Math.exp(-2.2 * dt);
      if (blow && !f.loose) {
        const far = Math.hypot(f.x - this.pointer.x, f.y - this.pointer.y);
        if (far < 130) f.vx += this.pointer.vx * (1 - far / 130) * 2.4 * dt;
      }
      f.x += (f.vx + (f.loose ? 0 : wind * (0.4 + f.near) + Math.cos(t * 0.9 + f.phase) * drift.sway * (0.3 + f.near * 0.5))) * dt;
      f.y += f.vy * dt;
      if (drift.settles && !f.loose && f.vy > 0) {
        const shelf = this.shelves.find((s) => f.x > s.left + 6 && f.x < s.left + s.width - 6 && before <= s.top - 2 && f.y > s.top - 2);
        if (shelf) {
          shelf.snow.rest(f.x - shelf.left, 0.16 + f.size * 0.05);
          this.stale = true;
          Object.assign(f, this.flake(-12));
          continue;
        }
      }
      const gone = drift.fall[1] < 0 ? f.y < -24 : f.y > this.height + 24;
      if (gone && !f.loose) Object.assign(f, this.flake(drift.fall[1] < 0 ? this.height + 16 : -16));
      if (f.x < -44) f.x += this.width + 84;
      else if (f.x > this.width + 44) f.x -= this.width + 84;
    }
    this.flakes = this.flakes.filter((f) => !f.loose || f.y < this.height + 24);
  }

  private paint(dt: number, t: number) {
    // Where a picture is judged the air stays as empty as it is: to draw nothing over a live picture has its price as well.
    const full = this.flakes.length > 0 || Boolean(this.valley);
    if (full || this.full) this.fill(dt, t);
    this.full = full;
    // The lights are so slow that every other picture is enough for them.
    this.odd = !this.odd;
    if (!this.stale && (this.odd || this.calm || this.cords.length === 0)) return;
    if (this.stale) {
      this.stale = false;
      const snow = this.snow.getContext("2d")!;
      snow.clearRect(0, 0, this.width, STRIP);
      for (const shelf of this.shelves) lie(snow, shelf);
    }
    const glass = this.glass.getContext("2d")!;
    glass.imageSmoothingQuality = "high";
    glass.clearRect(0, 0, this.width, STRIP);
    for (const cord of this.cords) this.string(glass, cord, this.calm ? 0 : t);
    glass.drawImage(this.snow, 0, 0, this.width, STRIP);
  }

  private fill(dt: number, t: number) {
    const air = this.air.getContext("2d")!;
    air.clearRect(0, 0, this.width, this.height);
    const { share, goal = share } = this;
    share.folk = goal.folk;
    share.ground = goal.ground;
    share.flakes += (goal.flakes - share.flakes) * (1 - Math.exp(-dt * 6));
    this.valley?.show(air, dt, t, share);
    const { kind } = this.season.drift;
    for (const f of this.flakes) {
      const s = f.size * (kind === "snow" ? 1.9 : 2);
      air.globalAlpha = share.flakes * (kind === "mote" ? 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.1 + f.phase)) : f.near > 0.75 && !f.loose ? 0.4 : 0.32 + f.near * 0.5);
      if (kind === "snow" || kind === "mote") {
        air.drawImage(this.sprites[f.sprite]!, f.x - s / 2, f.y - s / 2, s, s);
        continue;
      }
      // A petal turns over while it falls.
      air.save();
      air.translate(f.x, f.y);
      air.rotate(t * f.spin * 0.7 + f.phase + Math.sin(t * 0.9 + f.phase) * 0.6);
      air.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(t * (0.8 + Math.abs(f.spin) * 0.5) + f.phase)));
      air.drawImage(this.sprites[f.sprite]!, -s / 2, -s / 2, s, s);
      air.restore();
    }
    air.globalAlpha = 1;
  }

  /** Little lamps on a cord that hangs through. A breath of air is always in them, and each glows in its own time. */
  private string(to: Paper, { from, to: end, y }: Cord, t: number) {
    const wide = end - from;
    const deep = Math.min(20, wide * 0.12);
    const air = Math.sin(t * 0.7 + from) + 0.5 * Math.sin(t * 1.13 + from * 2);
    const at = (s: number) => {
      const slack = 4 * s * (1 - s);
      return [from + wide * s + air * 1.1 * slack, y - 3 + slack * (deep + 0.7 * Math.sin(t * 0.9 + s * 5))] as const;
    };
    to.beginPath();
    for (let i = 0; i <= 24; i++) to.lineTo(...at(i / 24));
    to.strokeStyle = "rgb(214 226 220 / 0.3)";
    to.lineWidth = 1.2;
    to.stroke();
    const count = Math.max(3, Math.round(wide / 32));
    for (let i = 0; i < count; i++) {
      const [x, top] = at((i + 0.5) / count);
      const { glow, globe, star } = this.bulbs[i % this.bulbs.length]!;
      const bright = 0.78 + 0.22 * Math.sin(t * (0.8 + (i % 3) * 0.23) + i * 2.4);
      to.save();
      to.translate(x, top);
      to.rotate(-air * 0.045 + 0.05 * Math.sin(t * 1.5 + i * 1.7));
      to.globalCompositeOperation = "lighter";
      to.globalAlpha = bright;
      to.drawImage(glow, -25, 9 - 25, 50, 50);
      to.globalCompositeOperation = "source-over";
      to.globalAlpha = 0.86 + 0.14 * bright;
      to.drawImage(i % 4 === 2 ? star : globe, -9, -1, 18, 18);
      to.restore();
    }
  }
}

// ---------------------------------------------------------------- who comes by

/** Who runs where in the team: how far behind the first, and on which side. */
const TEAM = [
  { behind: 0, side: 0 },
  { behind: 44, side: -1 },
  { behind: 50, side: 1 },
  { behind: 90, side: -1 },
  { behind: 96, side: 1 },
  { behind: 164, side: 0 },
] as const;
const LAND = 170; // px over the lower edge
const BOW_S = 1.3; // to bring the head down to the ground

interface Speck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  colour: string;
}
type Flier = Spot & { size: number };

/** New Year behind the rooms where one reads and plans: a small valley at night, and who comes by. */
class Valley {
  private readonly land = new OffscreenCanvas(1, 1);
  private readonly walkers: Array<{ stroll: Stroll; size: number; bow: number }>;
  private folk = new Folk(1);
  private ride: Ride | undefined;
  private wait = 2.5;
  /** Nobody comes by over something to read. Until the page has said where that is, nobody comes at all. */
  private clear: { sky: Band | undefined; ground: boolean } = { sky: undefined, ground: false };
  private seen = 0;
  private bare = 0;
  private specks: Speck[] = [];
  private width = 0;
  private height = 0;

  constructor(
    width: number,
    private readonly calm: boolean,
  ) {
    this.walkers = [1, 0.72].map((size, i) => ({ size, bow: 0, stroll: new Stroll(width * (0.58 + i * 0.05)) }));
  }

  measure(width: number, height: number, sharp: number) {
    [this.width, this.height] = [width, height];
    this.land.width = Math.round(width * sharp);
    this.land.height = Math.round(LAND * sharp);
    const to = this.land.getContext("2d")!;
    to.scale(sharp, sharp);
    paintLand(to, width, LAND);
    this.folk = new Folk(sharp);
  }

  free(clear: typeof this.clear) {
    this.clear = clear;
  }

  show(to: Paper, dt: number, t: number, share: { folk: number; ground: number }) {
    const fade = (now: number, on: boolean) => (this.calm ? Number(on) : now + (Number(on) - now) * (1 - Math.exp(-dt * 14)));
    this.bare = fade(this.bare, this.clear.ground);
    if (share.ground > 0) this.below(to, dt, t, share.ground);
    if (this.calm) return;
    const { sky } = this.clear;
    if (this.ride) {
      const [top, bottom] = this.ride.band;
      const open = sky !== undefined && sky[0] <= top && sky[1] >= bottom;
      this.seen = fade(this.seen, open);
      if (!this.ride.step(dt) || (!open && this.seen < 0.02)) {
        if (!open) this.specks = [];
        this.ride = undefined;
        this.wait = 9 + Math.random() * 16;
      }
    } else if ((this.wait -= dt) < 0 && sky) this.ride = new Ride(this.width, this.height, Math.random, sky);
    if (!this.ride && !sky) this.specks = [];
    if (this.ride || this.specks.length > 0) this.fly(to, dt, t, share.folk * this.seen);
  }

  private below(to: Paper, dt: number, t: number, share: number) {
    to.globalAlpha = share;
    to.drawImage(this.land, 0, this.height - LAND, this.width, LAND);
    if (this.bare < 0.02) return void (to.globalAlpha = 1);
    to.globalAlpha = share * this.bare;
    for (const walker of this.walkers) {
      const { stroll, size } = walker;
      if (!this.calm) stroll.step(dt, this.width * 0.3, this.width * 0.86);
      const bowed = stroll.doing === "graze" ? 1 : 0;
      walker.bow += Math.max(-dt / BOW_S, Math.min(dt / BOW_S, bowed - walker.bow));
      to.save();
      to.translate(stroll.x, this.height - ground(stroll.x, this.width) + 6 * size);
      to.scale(stroll.way * size, size);
      to.translate(-26, -46);
      to.scale(52 / 64, 52 / 64);
      to.translate(0, 6);
      this.folk.deer(to, { who: "wild", stride: stroll.doing === "walk" ? t / 1.1 : undefined, bow: soft(walker.bow) });
      to.restore();
    }
    const x = this.width - Math.max(70, this.width * 0.075);
    to.save();
    to.translate(x - 38, this.height - ground(x, this.width) - 92);
    to.scale(72 / 80, 72 / 80);
    to.translate(-160, 0);
    this.folk.snowman(to, this.calm ? 0 : look((t / 11) % 1));
    to.restore();
    to.globalAlpha = 1;
  }

  private fly(to: Paper, dt: number, t: number, share: number) {
    const fliers: Array<Flier & { front: number }> = [];
    if (this.ride) {
      TEAM.forEach(({ behind, side }, i) => {
        const spot = this.ride!.at(behind);
        const size = sizeAt(spot.z);
        fliers.push({
          ...spot,
          size,
          x: spot.x - Math.sin(spot.yaw) * side * 9 * size,
          y: spot.y + (side * 7 + Math.sin(t * 4.2 + i * 1.9) * 1.8) * size,
          front: spot.z * -100 + side,
        });
      });
      to.globalAlpha = share;
      this.reins(to, fliers);
      const sleigh = fliers.at(-1)!;
      for (let n = dt * 46; n > Math.random(); n--) {
        this.specks.push({
          x: sleigh.x - Math.cos(sleigh.yaw) * (10 + Math.random() * 28) * sleigh.size,
          y: sleigh.y + (20 + Math.random() * 6) * sleigh.size,
          vx: (Math.random() - 0.5) * 16,
          vy: 4 + Math.random() * 14,
          age: 0,
          life: 1 + Math.random() * 1.6,
          size: (0.7 + Math.random() * 1.5) * sleigh.size,
          colour: Math.random() < 0.6 ? "#ffdf9a" : "#ffffff",
        });
      }
    }
    for (const s of this.specks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const left = Math.max(0, 1 - s.age / s.life);
      const r = s.size * (0.5 + left * 0.8);
      to.globalAlpha = share * left * (0.55 + 0.45 * Math.sin(t * 9 + s.life * 40));
      to.fillStyle = s.colour;
      // A spark with four points.
      to.beginPath();
      to.moveTo(s.x, s.y - r * 2.2);
      to.quadraticCurveTo(s.x, s.y, s.x + r * 2.2, s.y);
      to.quadraticCurveTo(s.x, s.y, s.x, s.y + r * 2.2);
      to.quadraticCurveTo(s.x, s.y, s.x - r * 2.2, s.y);
      to.quadraticCurveTo(s.x, s.y, s.x, s.y - r * 2.2);
      to.fill();
    }
    this.specks = this.specks.filter((s) => s.age < s.life);
    to.globalAlpha = share;
    fliers
      .map((flier, i) => ({ flier, i }))
      .sort((a, b) => a.flier.front - b.flier.front)
      .forEach(({ flier: { x, y, yaw, pitch, size }, i }) => {
        // Seen from the front it is narrow, never flat.
        const turn = Math.cos(yaw);
        const across = (turn < 0 ? -1 : 1) * Math.max(0.42, Math.abs(turn));
        const santa = i === TEAM.length - 1;
        to.save();
        to.translate(x - (santa ? 0 : 3), y + (santa ? 0.4 : -2.4));
        to.scale(across * size, size);
        to.rotate(-pitch);
        const unit = santa ? 76 / 80 : 46 / 64;
        to.scale(unit, unit);
        if (santa) {
          to.translate(-40, -32);
          this.folk.santa(to);
        } else {
          to.translate(-32, -24);
          this.folk.deer(to, { who: i ? "team" : "lead", stride: t / (0.5 + (i % 3) * 0.04), bow: 0 });
        }
        to.restore();
      });
    to.globalAlpha = 1;
  }

  private reins(to: Paper, spots: Flier[]) {
    const on = ({ x, y, yaw, pitch, size }: Flier, along: number, up: number) =>
      [x + Math.cos(yaw) * along * size, y - (up + Math.sin(pitch) * along) * size] as const;
    const sleigh = on(spots[5]!, 32, -4);
    to.strokeStyle = "rgb(240 195 108 / 0.75)";
    for (const line of [[3, 1, 0], [4, 2, 0]]) {
      to.lineWidth = 1.1 * spots[5]!.size;
      to.beginPath();
      to.moveTo(...sleigh);
      let last: readonly [number, number] = sleigh;
      for (const who of line) {
        const next = on(spots[who]!, 5, 3);
        to.quadraticCurveTo((last[0] + next[0]) / 2, (last[1] + next[1]) / 2 + 4 * spots[who]!.size, ...next);
        last = next;
      }
      to.stroke();
    }
  }
}

const soft = (share: number) => share * share * (3 - 2 * share);
/** The snowman looks one way, then the other: when, and how many degrees. */
const LOOKS = [[0, 0], [0.38, 0], [0.46, -7], [0.62, -7], [0.7, 5], [0.84, 5], [1, 0]] as const;
function look(share: number): number {
  const next = LOOKS.findIndex(([at]) => at > share);
  const [[from, a], [until, b]] = [LOOKS[next - 1]!, LOOKS[next]!];
  return a + (b - a) * soft((share - from) / (until - from));
}

// ---------------------------------------------------------------- how each thing looks

/** Snow along the upper edge of a capsule: it follows the round ends, and thins out where they get steep. */
function lie(to: Paper, { left, top, width, radius, snow }: Shelf) {
  const edge = (x: number) => {
    const in_ = Math.max(0, radius - x, x - (width - radius));
    return { down: radius - Math.sqrt(Math.max(0, radius * radius - in_ * in_)), hold: Math.max(0, 1 - (in_ / (radius * 0.82)) ** 3) };
  };
  const shape = new Path2D();
  for (let x = 0; x <= width; x += CELL) shape.lineTo(left + x, top + edge(x).down - snow.at(x) * edge(x).hold);
  for (let x = width; x >= 0; x -= CELL) {
    const { down, hold } = edge(x);
    shape.lineTo(left + x, top + down + Math.min(2.6, snow.at(x) * 0.42) * hold);
  }
  shape.closePath();
  const light = to.createLinearGradient(0, top - 8, 0, top + 5);
  light.addColorStop(0, "#ffffff");
  light.addColorStop(0.62, "#e8f1fb");
  light.addColorStop(1, "#b9cde2");
  to.save();
  to.shadowColor = "rgb(6 14 26 / 0.5)";
  to.shadowBlur = 5;
  to.shadowOffsetY = 2.5;
  to.fillStyle = light;
  to.fill(shape);
  to.restore();
}

/** Drawn once, then only copied. */
function canvas(size: number, work: (to: Paper) => void) {
  const made = new OffscreenCanvas(size, size);
  const to = made.getContext("2d")!;
  to.translate(size / 2, size / 2);
  work(to);
  return made;
}
const round = (to: Paper, radius: number, stops: ReadonlyArray<readonly [number, string]>) => {
  const light = to.createRadialGradient(0, 0, 0, 0, 0, radius);
  for (const [at, colour] of stops) light.addColorStop(at, colour);
  to.fillStyle = light;
  to.fillRect(-radius, -radius, radius * 2, radius * 2);
};
/** A small lamp, 18 px on the glass: its cap at the top, where it hangs. */
const lamp = (colour: string, body: (to: Paper) => void) =>
  canvas(72, (to) => {
    to.fillStyle = "#59605f";
    to.beginPath();
    to.roundRect(-6, -33, 12, 13, 3);
    to.fill();
    const light = to.createRadialGradient(-3, 2, 0, 0, 5, 20);
    light.addColorStop(0, "#fffdf4");
    light.addColorStop(0.34, `color-mix(in oklab, ${colour} 55%, white)`);
    light.addColorStop(1, colour);
    to.fillStyle = light;
    body(to);
    to.fillStyle = "rgb(255 255 255 / 0.75)";
    to.beginPath();
    to.ellipse(-6, -3, 2.6, 4.4, 0.6, 0, 7);
    to.fill();
  });
const globe = (colour: string) =>
  lamp(colour, (to) => {
    to.beginPath();
    to.arc(0, 4, 16, 0, 7);
    to.moveTo(-6, -20);
    to.bezierCurveTo(-6, -14, -11, -12, -14, -4);
    to.lineTo(14, -4);
    to.bezierCurveTo(11, -12, 6, -14, 6, -20);
    to.fill();
  });
const star = (colour: string) =>
  lamp(colour, (to) => {
    to.beginPath();
    for (let i = 0; i < 10; i++) {
      const [far, way] = [i % 2 ? 11 : 20, (i * Math.PI) / 5 - Math.PI / 2];
      to.lineTo(Math.cos(way) * far, 4 + Math.sin(way) * far);
    }
    to.closePath();
    // The points are round.
    to.lineJoin = "round";
    to.lineWidth = 6;
    to.strokeStyle = colour;
    to.stroke();
    to.fill();
  });
const glow = (colour: string) => canvas(88, (to) => round(to, 44, [[0, `${colour}8c`], [0.3, `${colour}38`], [1, `${colour}00`]]));

function draw(kind: Drift["kind"], colour: string) {
  if (kind === "snow") return canvas(32, (to) => round(to, 16, [[0, colour], [0.42, `${colour}e6`], [1, `${colour}00`]]));
  if (kind === "mote") return canvas(48, (to) => round(to, 24, [[0, "#ffffff"], [0.12, colour], [0.3, `${colour}55`], [1, `${colour}00`]]));
  return canvas(64, (to) => {
    const shade = to.createLinearGradient(0, -28, 0, 28);
    shade.addColorStop(0, colour);
    shade.addColorStop(1, `${colour}b0`);
    to.fillStyle = shade;
    to.beginPath();
    if (kind === "petal") {
      to.moveTo(0, 26);
      to.bezierCurveTo(-26, 8, -20, -24, -4, -24);
      to.quadraticCurveTo(0, -16, 4, -24);
      to.bezierCurveTo(20, -24, 26, 8, 0, 26);
      to.fill();
    } else {
      to.moveTo(0, -28);
      to.bezierCurveTo(20, -14, 18, 12, 0, 22);
      to.bezierCurveTo(-18, 12, -20, -14, 0, -28);
      to.fill();
      to.strokeStyle = "rgb(40 16 4 / 0.4)";
      to.lineWidth = 1.6;
      to.beginPath();
      to.moveTo(0, -20);
      to.lineTo(0, 30);
      for (const y of [-8, 2, 12]) {
        to.moveTo(0, y);
        to.lineTo(9, y - 8);
        to.moveTo(0, y);
        to.lineTo(-9, y - 8);
      }
      to.stroke();
    }
  });
}
