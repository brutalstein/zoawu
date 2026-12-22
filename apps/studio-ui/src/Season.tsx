import { CalendarBlank, CircleHalf, Flower, Leaf, Snowflake, Sun, TreeEvergreen, type Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Guests } from "./Guests";
import { calm } from "./motion";
import { chosenSeason, Ledge, CELL, seasonOf, SEASONS, type Choice, type Drift, type Season } from "./seasons";

const ICONS: Record<string, Icon> = { "new-year": TreeEvergreen, winter: Snowflake, spring: Flower, summer: Sun, autumn: Leaf };
const STORE = "zoawu.season";

export function useSeason() {
  const [choice, setChoice] = useState<Choice>(() => localStorage.getItem(STORE) ?? "auto");
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    // A window that stays open over midnight, or for weeks.
    const timer = setInterval(() => setToday(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const season = chosenSeason(choice, today);
  useLayoutEffect(() => {
    const { style, dataset } = document.documentElement;
    const facts = { "--accent": season?.accent, "--accent-hover": season?.accentHover, "--on-accent": season?.onAccent, "--sky-top": season?.top };
    for (const [name, value] of Object.entries(facts)) value ? style.setProperty(name, value) : style.removeProperty(name);
    dataset.season = season?.id ?? "none";
  }, [season]);
  return {
    choice,
    season,
    today,
    choose: (next: Choice) => {
      localStorage.setItem(STORE, next);
      setChoice(next);
    },
  };
}
export type SeasonHandle = ReturnType<typeof useSeason>;

// ---------------------------------------------------------------- the picker

const date = ([month, day]: readonly [number, number]) => new Date(2024, month - 1, day).toLocaleDateString("en", { day: "numeric", month: "long" });

export function SeasonPicker({ choice, season, today, choose }: SeasonHandle) {
  const Now = season ? ICONS[season.id]! : CircleHalf;
  const next = new Date(today.getFullYear() + 1, 0, 1);
  const days = Math.ceil((next.getTime() - today.getTime()) / 86_400_000);
  const own = seasonOf(today);
  return (
    <>
      <button type="button" className="btn icon" popoverTarget="season" aria-label="Look of the Studio" title="Look of the Studio">
        <Now aria-hidden weight={season ? "fill" : "regular"} />
      </button>
      <div id="season" popover="auto" className="seasons glass" role="group" aria-label="Look of the Studio">
        <div className="switch-row">
          <button type="button" className="switch" role="switch" aria-checked={choice === "auto"} aria-labelledby="by-calendar" onClick={() => choose(choice === "auto" ? (season?.id ?? "none") : "auto")}>
            <i aria-hidden />
          </button>
          <span id="by-calendar">
            Change with the seasons
            <small>
              {own.name} until {date(own.to)}
            </small>
          </span>
        </div>
        <div className="season-cards">
          {SEASONS.map((s) => {
            const Mark = ICONS[s.id]!;
            return (
              <button key={s.id} type="button" aria-pressed={season?.id === s.id} style={{ background: `radial-gradient(120% 90% at 100% 0%, color-mix(in oklab, ${s.accent} 62%, transparent), transparent 74%), ${s.top}`, color: s.accent }} onClick={() => choose(s.id)}>
                <Mark aria-hidden weight="fill" />
                <span>{s.name}</span>
              </button>
            );
          })}
          <button type="button" aria-pressed={!season} className="plain" onClick={() => choose("none")}>
            <CircleHalf aria-hidden weight="fill" />
            <span>Plain</span>
          </button>
        </div>
        {season?.id === "new-year" && days <= 31 && (
          <p>
            <CalendarBlank aria-hidden /> {days === 1 ? "One more day" : `${days} days`} to {next.getFullYear()}
          </p>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the weather

/** The sky behind the rooms and what falls in it, and what lies on the glass of the bar. `still`: a picture is judged in this room, so nothing moves. */
export function Weather({ season, still }: { season: Season | undefined; still: boolean }) {
  const air = useRef<HTMLCanvasElement>(null);
  const glass = useRef<HTMLCanvasElement>(null);
  const skies = useRef<Season[]>([]);
  if (season && skies.current.at(-1) !== season) skies.current = [...skies.current.slice(-1), season];
  useEffect(() => {
    if (!season || !air.current || !glass.current) return;
    const scene = new Scene(season, air.current, glass.current, still);
    return () => scene.stop();
  }, [season, still]);
  return (
    <>
      <div className="sky" aria-hidden>
        {season && skies.current.map((s) => <i key={s.id} style={{ background: s.sky }} />)}
      </div>
      {season?.guests && !still && <Guests />}
      <canvas ref={air} className="air" aria-hidden />
      <canvas ref={glass} className="on-glass" aria-hidden />
    </>
  );
}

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

class Scene {
  private flakes: Flake[] = [];
  private shelves: Shelf[] = [];
  private cords: Cord[] = [];
  private readonly sprites: HTMLCanvasElement[];
  private readonly bulbs: Array<{ glow: HTMLCanvasElement; globe: HTMLCanvasElement; star: HTMLCanvasElement }>;
  /** The snow on the glass, drawn again only when it changed: the lights over it move all the time. */
  private readonly snow = document.createElement("canvas");
  private readonly calm = calm();
  private odd = false;
  private readonly watch: ResizeObserver;
  private readonly end = new AbortController();
  private pointer = { x: -999, y: -999, vx: 0, vy: 0, at: 0 };
  private frame = 0;
  private time = 0;
  private stale = true;
  private width = 0;
  private height = 0;

  constructor(
    private readonly season: Season,
    private readonly air: HTMLCanvasElement,
    private readonly glass: HTMLCanvasElement,
    private readonly still: boolean,
  ) {
    this.sprites = season.drift.colours.map((c) => draw(season.drift.kind, c));
    this.bulbs = (season.lights ?? []).map((c) => ({ glow: glow(c), globe: globe(c), star: star(c) }));
    this.watch = new ResizeObserver(() => this.measure());
    this.watch.observe(document.documentElement);
    for (const capsule of document.querySelectorAll(".top > .capsule")) this.watch.observe(capsule);
    this.measure();
    const { signal } = this.end;
    addEventListener("pointermove", (e) => this.stroke(e), { passive: true, signal });
    addEventListener("pointerdown", (e) => this.knock(e), { passive: true, signal });
    document.addEventListener("visibilitychange", () => this.wake(), { signal });
  }

  stop() {
    this.end.abort();
    this.watch.disconnect();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const canvas of [this.air, this.glass]) canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
  }

  private measure() {
    const [width, height] = [innerWidth, innerHeight];
    const sharp = Math.min(2, devicePixelRatio);
    if (width !== this.width || height !== this.height) {
      [this.width, this.height] = [width, height];
      for (const [canvas, tall] of [[this.air, height], [this.glass, STRIP], [this.snow, STRIP]] as const) {
        canvas.width = Math.round(width * sharp);
        canvas.height = Math.round(tall * sharp);
        canvas.getContext("2d")!.scale(sharp, sharp);
      }
      const count = this.still || this.calm ? 0 : Math.round((this.season.drift.count * width * height) / (1440 * 900));
      while (this.flakes.length < count) this.flakes.push(this.flake(Math.random() * height));
      this.flakes.length = count;
    }
    const capsules = [...document.querySelectorAll(".top > .capsule")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
    if (this.season.drift.settles) {
      this.shelves = capsules.map(({ left, top, width: wide, height: tall }, i) => {
        const old = this.shelves[i];
        if (old && Math.abs(old.width - wide) < 1) return { ...old, left, top };
        const snow = new Ledge(wide);
        snow.cover(0.62);
        return { left, top, width: wide, radius: tall / 2, snow };
      });
    }
    if (this.season.lights) {
      const row = capsules.filter((r) => Math.abs(r.top - capsules[0]!.top) < 4).sort((a, b) => a.left - b.left);
      this.cords = row.slice(1).flatMap((right, i) => {
        const [from, to] = [row[i]!.right, right.left];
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
  private stroke(e: PointerEvent) {
    const seconds = Math.max(0.008, (e.timeStamp - this.pointer.at) / 1000);
    const [vx, vy] = [(e.clientX - this.pointer.x) / seconds, (e.clientY - this.pointer.y) / seconds];
    const jump = this.pointer.x < -900 || seconds > 0.3;
    this.pointer = { x: e.clientX, y: e.clientY, vx: jump ? 0 : vx, vy: jump ? 0 : vy, at: e.timeStamp };
  }

  /** A press on the bar shakes the snow off where it was pressed. */
  private knock(e: PointerEvent) {
    for (const { left, top, width, snow } of this.shelves) {
      if (e.clientX < left || e.clientX > left + width || e.clientY < top || e.clientY > top + 46) continue;
      for (const { x, amount } of snow.shake(e.clientX - left, 74)) {
        if (this.calm || Math.random() > 0.55) continue;
        this.flakes.push({
          ...this.flake(top - 2),
          x: left + x,
          vx: (left + x - e.clientX) * 0.9 + (Math.random() - 0.5) * 40,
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
    if (this.frame || document.hidden) return;
    this.time = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number) => {
    const dt = Math.min(0.05, (now - this.time) / 1000);
    this.time = now;
    this.move(dt, now / 1000);
    this.paint(now / 1000);
    const moving = this.flakes.length > 0 || (this.cords.length > 0 && !this.calm);
    this.frame = moving && !document.hidden ? requestAnimationFrame(this.tick) : 0;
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

  private paint(t: number) {
    const air = this.air.getContext("2d")!;
    air.clearRect(0, 0, this.width, this.height);
    const { kind } = this.season.drift;
    for (const f of this.flakes) {
      const s = f.size * (kind === "snow" ? 1.9 : 2);
      air.globalAlpha = kind === "mote" ? 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.1 + f.phase)) : f.near > 0.75 && !f.loose ? 0.4 : 0.32 + f.near * 0.5;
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

  /** Little lamps on a cord that hangs through. A breath of air is always in them, and each glows in its own time. */
  private string(to: CanvasRenderingContext2D, { from, to: end, y }: Cord, t: number) {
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

/** Snow along the upper edge of a capsule: it follows the round ends, and thins out where they get steep. */
function lie(to: CanvasRenderingContext2D, { left, top, width, radius, snow }: Shelf) {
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
function canvas(size: number, work: (to: CanvasRenderingContext2D) => void) {
  const made = document.createElement("canvas");
  made.width = made.height = size;
  const to = made.getContext("2d")!;
  to.translate(size / 2, size / 2);
  work(to);
  return made;
}
const round = (to: CanvasRenderingContext2D, radius: number, stops: ReadonlyArray<readonly [number, string]>) => {
  const light = to.createRadialGradient(0, 0, 0, 0, 0, radius);
  for (const [at, colour] of stops) light.addColorStop(at, colour);
  to.fillStyle = light;
  to.fillRect(-radius, -radius, radius * 2, radius * 2);
};
/** A small lamp, 18 px on the glass: its cap at the top, where it hangs. */
const lamp = (colour: string, body: (to: CanvasRenderingContext2D) => void) =>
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
