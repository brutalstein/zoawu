import { useEffect, useRef } from "react";
import { calm } from "./motion";
import { Ride, sizeAt, Stroll, type Spot } from "./ride";

/** One shape for the back leg and the front leg; the far ones are in the shade. */
const Leg = ({ x, y, far, late }: { x: number; y: number; far?: boolean; late: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <g className="leg" style={{ animationDelay: `calc(var(--stride) * ${-late})` }}>
      <path d="M-2.200-1.500C-1.800 4-1 6-1.300 9.500L-1.600 17.500H1.100L1.500 9.500C2.200 6 2.800 3 2.600-1.500Z" fill={far ? "#6f472c" : "#94633e"} />
      <path d="M-1.700 17h3l.5 2.600h-3.800z" fill="#2c1b10" />
    </g>
  </g>
);

/** A reindeer from the side, looking to the right. */
export function Deer({ nose, dressed }: { nose?: boolean; dressed?: boolean }) {
  return (
    <svg viewBox="0 -6 64 60">
      <g className="bob">
        <Leg x={18} y={33} far late={0.5} />
        <Leg x={40} y={31} far late={0.2} />
        <path d="M10 27C6 26.500 4.500 23.500 5.500 21c3 0 5.500 2 6 4.500z" fill="#f4e9da" />
        <path d="M9 30C9 23.500 15 21.500 22 22 29 22.500 34 21.500 38.500 20.500 43 21 44.500 25 43 28.500 41.500 32.500 38.500 33.600 35 33.200 29 32.700 25 33 21 34.500 17 37.500 9.500 37 9 30Z" fill="url(#hide)" />
        <path d="M19 35C24 32.400 30 32.400 35 33.200 30 34.900 24 35.600 19 35Z" fill="#e4cdb0" />
        <Leg x={14} y={33} late={0} />
        <Leg x={37} y={31} late={0.7} />
        {dressed && (
          <>
            <path d="M20.500 21.900C25 22.500 29 22.400 33.500 21.600L35 30.400C30 32 24.500 32.200 19.800 31.300Z" fill="#c62f3a" />
            <path d="M19.800 31.300C24.500 32.200 30 32 35 30.400" fill="none" stroke="#f5cb7a" strokeWidth="1.500" />
          </>
        )}
        <g className="neck">
          <g fill="none" stroke="#e8d3ab" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round">
            <path d="M48 8.500C50 4.500 49.300 1 47.500-3M49.400 3.500C51.500 2.300 52.600.6 52.900-1.500" opacity=".7" />
            <path d="M46 8.500C45 3.500 42 1.500 38.500-1.500M44 3.700C41.500 2.800 39.500 3 37.300 4.200M41.800.8C41.600-1 42-2.500 43-4" />
          </g>
          <path d="M35.500 22C39 18 40.500 11 44.500 8.500 47.500 7 50 8.500 52 10.500L56 13.300C57.300 14.500 56.500 16.500 54.800 16.600L49.500 17C47.500 19.500 46.500 24 44 28 41 31 35 28 35.500 22Z" fill="url(#hide)" />
          <path d="M48.500 18C46.800 21 46 25 43.500 28.300 42 30.200 39.500 30 38 28.500 42 26.500 44.500 22 46 17.300Z" fill="#ecdcc5" />
          <path d="M45 10.500C41 10 38.500 8 38 5.800 41.300 5.400 44.300 7 46 9.300Z" fill="#8a5a38" />
          <circle cx="49.300" cy="11.600" r="1.050" fill="#1c110a" />
          <circle cx="49.700" cy="11.200" r=".35" fill="#fff" />
          {nose && <circle cx="56" cy="14.300" r="6.500" fill="url(#shine)" />}
          <circle cx="56" cy="14.300" r={nose ? 2.300 : 1.500} fill={nose ? "#ff4b3e" : "#2c1b10"} />
          {dressed && (
            <>
              <path d="M37.300 19.800C40 23 43 25 46.300 25.300" fill="none" stroke="#c62f3a" strokeWidth="2.600" strokeLinecap="round" />
              <circle cx="44.500" cy="26.600" r="1.700" fill="#f5cb7a" />
            </>
          )}
        </g>
      </g>
    </svg>
  );
}

function Santa() {
  return (
    <svg viewBox="0 0 80 64">
      <path d="M8 58H60C70 58 74 52 72 45 71 42 67 42 67 45" fill="none" stroke="#f0c36c" strokeWidth="2.200" strokeLinecap="round" />
      <path d="M22 50V58M50 50V58" stroke="#d9a550" strokeWidth="2" />
      <path d="M6 30C2 17 10 8 19 11 27 12 29 20 26 32Z" fill="#6d8a55" />
      <path d="M14 12C13 8 15 6 18 6 20 7 20 9 18.500 11.500Z" fill="#6d8a55" />
      <path d="M13.500 12.300L19.500 11.400" stroke="#f0c36c" strokeWidth="2" strokeLinecap="round" />
      <path d="M23 13l7-1 1.500 9-7 1.500z" fill="#e8b34b" />
      <path d="M26.500 12.500l1.600 9.300" stroke="#c62f3a" strokeWidth="1.500" />
      <path d="M30 42C28 26 33 19 40 19 48 19 51 28 52 42Z" fill="url(#coat)" />
      <path d="M43 27C48 28 52 31 56 34" fill="none" stroke="#c62f3a" strokeWidth="6.500" strokeLinecap="round" />
      <path d="M55.500 31.500l-2 5" stroke="#fff" strokeWidth="2.600" strokeLinecap="round" />
      <circle cx="58" cy="35" r="2.600" fill="#3c4a3a" />
      <circle cx="42" cy="14" r="6.400" fill="#f2c4a2" />
      <path d="M36 14C35 25 40 29 45 28 50 26 50.500 20 48.500 15.500 46 18.500 43.500 16.500 42 17 40 19 37.500 17.500 36 14Z" fill="#fff" />
      <circle cx="48.200" cy="14.600" r="1.500" fill="#e99c84" />
      <circle cx="45.800" cy="13" r=".9" fill="#1c110a" />
      <path d="M35.500 11C35 3 41 0 46 3 48.500 5 49 8 48.800 10.500Z" fill="#c62f3a" />
      <path d="M39 3C33 0 27 3 26 9.500" fill="none" stroke="#c62f3a" strokeWidth="4.400" strokeLinecap="round" />
      <circle cx="25.800" cy="11" r="2.800" fill="#fff" />
      <path d="M35.500 10.700C40 9 45 9 49 10.800" fill="none" stroke="#fff" strokeWidth="3.600" strokeLinecap="round" />
      <path d="M3 27C4 45 11 51 24 51H54C66 51 71 44 72 32 66 37 60 37.500 54 37.500H34C24 37.500 19 34 17 27 13 22 7 22 3 27Z" fill="url(#sledge)" />
      <path d="M3 27C7 22 13 22 17 27 19 34 24 37.500 34 37.500H54C60 37.500 66 37 72 32" fill="none" stroke="#f0c36c" strokeWidth="2" strokeLinecap="round" />
      <path d="M22 45C30 41 38 48 46 44 51 42 56 42 60 44" fill="none" stroke="#f0c36c" strokeWidth="1.200" strokeLinecap="round" opacity=".75" />
    </svg>
  );
}

function Snowman() {
  return (
    <svg viewBox="160 0 80 106">
      <ellipse cx="200" cy="103" rx="27" ry="3.500" fill="#0a1626" opacity=".45" />
      <path d="M180 62l-17-11m5.500 3.500l-1-7M218 62l18-8m-6 2.600l5 4.500" fill="none" stroke="#6b4a33" strokeWidth="2.400" strokeLinecap="round" />
      <circle cx="199" cy="85" r="20" fill="url(#ball)" />
      <circle cx="199" cy="58" r="14.500" fill="url(#ball)" />
      <g fill="#2a3644">
        <circle cx="196" cy="57" r="1.500" />
        <circle cx="196" cy="63.500" r="1.500" />
        <circle cx="195.500" cy="79" r="1.700" />
      </g>
      <g className="head">
        <circle cx="198" cy="37" r="11" fill="url(#ball)" />
        <circle cx="192.500" cy="35" r="1.400" fill="#1d2731" />
        <circle cx="200" cy="35" r="1.400" fill="#1d2731" />
        <path d="M195.500 37.500l-11 2.600 11 1.400z" fill="#f08a3c" />
        <path d="M192 42.500q4 3 8.500.4" fill="none" stroke="#1d2731" strokeWidth="1.200" strokeLinecap="round" />
        <circle cx="203.500" cy="40" r="2" fill="#f6a5a0" opacity=".6" />
        <g transform="rotate(7 199 27)">
          <path d="M190.500 27.500V13.500q8.500-3 17 0v14z" fill="#2b3947" />
          <path d="M190.500 26v-4.500h17V26z" fill="#c62f3a" />
          <rect x="184" y="26" width="30" height="3.600" rx="1.800" fill="#34475a" />
          <path d="M191 13.300q8-4 16 0-8 2.400-16 0z" fill="#fff" />
        </g>
      </g>
      <path d="M186.500 46q12 6 24 0l1 4.600q-13 6-25.500.4z" fill="#c62f3a" />
      <path d="M206 50l5 15 6-2-5-14.500z" fill="#a92833" />
      <path d="M211 65l6-2" stroke="#f0c36c" strokeWidth="1.600" />
    </svg>
  );
}

/** Colours that the figures share. */
const Paints = () => (
  <svg width="0" height="0">
    <defs>
      <linearGradient id="hide" gradientUnits="userSpaceOnUse" x1="0" y1="6" x2="0" y2="37">
        <stop stopColor="#c48f60" />
        <stop offset=".55" stopColor="#a87148" />
        <stop offset="1" stopColor="#7f5132" />
      </linearGradient>
      <radialGradient id="shine">
        <stop stopColor="#ff6a55" stopOpacity=".75" />
        <stop offset="1" stopColor="#ff6a55" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="coat" x2="0" y2="1">
        <stop stopColor="#dc4450" />
        <stop offset="1" stopColor="#a92833" />
      </linearGradient>
      <linearGradient id="sledge" x2="0" y2="1">
        <stop stopColor="#c23340" />
        <stop offset="1" stopColor="#711a26" />
      </linearGradient>
      <radialGradient id="ball" cx=".34" cy=".26" r=".85">
        <stop stopColor="#fff" />
        <stop offset=".55" stopColor="#dfeaf5" />
        <stop offset="1" stopColor="#8aa3bd" />
      </radialGradient>
    </defs>
  </svg>
);

/** Who runs where in the team: how far behind the first, on which side, and how large it is drawn. */
const TEAM = [
  { behind: 0, side: 0, wide: 46 },
  { behind: 44, side: -1, wide: 46 },
  { behind: 50, side: 1, wide: 46 },
  { behind: 90, side: -1, wide: 46 },
  { behind: 96, side: 1, wide: 46 },
  { behind: 164, side: 0, wide: 76 },
] as const;

/** The ground in px over the lower edge. */
const ground = (x: number, width: number) => 40 + 16 * Math.sin((x / width) * 5.2 + 0.7) + 7 * Math.sin((x / width) * 13 + 2);

/** New Year behind the rooms where one reads and plans: a small valley at night, and who comes by. */
export function Guests() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scene = new Valley(root.current!);
    return () => scene.stop();
  }, []);
  return (
    <div ref={root} className="guests" aria-hidden>
      <Paints />
      <canvas className="land" />
      <canvas className="dust" />
      <div className="walker" data-does="stand">
        <Deer />
      </div>
      <div className="walker small" data-does="stand">
        <Deer />
      </div>
      <div className="snowman">
        <Snowman />
      </div>
      {TEAM.map(({ wide }, i) => (
        <div key={i} className="flier" style={{ width: wide, "--stride": `${0.5 + (i % 3) * 0.04}s` } as React.CSSProperties}>
          {i === TEAM.length - 1 ? <Santa /> : <Deer dressed nose={i === 0} />}
        </div>
      ))}
    </div>
  );
}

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

class Valley {
  private readonly land: HTMLCanvasElement;
  private readonly dust: HTMLCanvasElement;
  private readonly fliers: HTMLElement[];
  private readonly walkers: Array<{ who: HTMLElement; stroll: Stroll; size: number }>;
  private readonly snowman: HTMLElement;
  private readonly end = new AbortController();
  private ride: Ride | undefined;
  private wait = 2.5;
  private specks: Speck[] = [];
  private width = 0;
  private height = 0;
  private frame = 0;
  private time = 0;

  constructor(root: HTMLElement) {
    const all = (name: string) => [...root.querySelectorAll<HTMLElement>(name)];
    this.land = root.querySelector(".land")!;
    this.dust = root.querySelector(".dust")!;
    this.fliers = all(".flier");
    this.snowman = all(".snowman")[0]!;
    this.walkers = all(".walker").map((who, i) => ({ who, size: i ? 0.72 : 1, stroll: new Stroll(innerWidth * (0.58 + i * 0.05)) }));
    const { signal } = this.end;
    addEventListener("resize", () => this.measure(), { signal });
    document.addEventListener("visibilitychange", () => this.wake(), { signal });
    this.measure();
    this.wake();
  }

  stop() {
    this.end.abort();
    cancelAnimationFrame(this.frame);
  }

  private wake() {
    cancelAnimationFrame(this.frame);
    if (document.hidden || calm()) return;
    this.time = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private measure() {
    [this.width, this.height] = [innerWidth, innerHeight];
    const sharp = Math.min(2, devicePixelRatio);
    for (const [canvas, tall] of [[this.land, 170], [this.dust, this.height]] as const) {
      canvas.width = Math.round(this.width * sharp);
      canvas.height = Math.round(tall * sharp);
      canvas.getContext("2d")!.scale(sharp, sharp);
    }
    paintLand(this.land.getContext("2d")!, this.width, 170);
    const x = this.width - Math.max(70, this.width * 0.075);
    this.snowman.style.transform = `translate(${x - 38}px, ${this.height - ground(x, this.width) - 92}px)`;
    this.place();
  }

  private readonly tick = (now: number) => {
    const dt = Math.min(0.05, (now - this.time) / 1000);
    this.time = now;
    for (const { stroll } of this.walkers) stroll.step(dt, this.width * 0.3, this.width * 0.86);
    this.place();
    if (this.ride) {
      if (!this.ride.step(dt)) {
        this.ride = undefined;
        this.wait = 9 + Math.random() * 16;
        for (const flier of this.fliers) flier.style.visibility = "hidden";
      }
    } else if ((this.wait -= dt) < 0) this.ride = new Ride(this.width, this.height);
    if (this.ride || this.specks.length > 0) this.fly(dt, now / 1000);
    this.frame = requestAnimationFrame(this.tick);
  };

  private place() {
    for (const { who, stroll, size } of this.walkers) {
      const y = this.height - ground(stroll.x, this.width) + 6 * size;
      who.style.transform = `translate(${stroll.x}px, ${y}px) scale(${stroll.way * size}, ${size})`;
      if (who.dataset.does !== stroll.doing) who.dataset.does = stroll.doing;
    }
  }

  private fly(dt: number, t: number) {
    const to = this.dust.getContext("2d")!;
    to.clearRect(0, 0, this.width, this.height);
    if (this.ride) {
      const spots = TEAM.map(({ behind, side }, i) => {
        const spot = this.ride!.at(behind);
        const size = sizeAt(spot.z);
        return {
          ...spot,
          size,
          x: spot.x - Math.sin(spot.yaw) * side * 9 * size,
          y: spot.y + (side * 7 + Math.sin(t * 4.2 + i * 1.9) * 1.8) * size,
          front: spot.z * -100 + side,
        };
      });
      spots.forEach(({ x, y, yaw, pitch, size, front }, i) => {
        // Seen from the front it is narrow, never flat.
        const turn = Math.cos(yaw);
        const across = (turn < 0 ? -1 : 1) * Math.max(0.42, Math.abs(turn));
        const { style } = this.fliers[i]!;
        style.visibility = "visible";
        style.zIndex = String(200 + Math.round(front));
        style.transform = `translate(${x}px, ${y}px) scale(${across * size}, ${size}) rotate(${-pitch}rad)`;
      });
      this.reins(to, spots);
      const sleigh = spots.at(-1)!;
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
      to.globalAlpha = left * (0.55 + 0.45 * Math.sin(t * 9 + s.life * 40));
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
    to.globalAlpha = 1;
    this.specks = this.specks.filter((s) => s.age < s.life);
  }

  private reins(to: CanvasRenderingContext2D, spots: Array<Spot & { size: number }>) {
    const on = ({ x, y, yaw, pitch, size }: Spot & { size: number }, along: number, up: number) =>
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

/** Hills, firs and a hut with light in it. Dark enough to read over. */
function paintLand(to: CanvasRenderingContext2D, width: number, tall: number) {
  to.clearRect(0, 0, width, tall);
  const hill = (height: (x: number) => number, top: string, low: string) => {
    to.beginPath();
    to.moveTo(0, tall);
    for (let x = 0; x <= width + 8; x += 8) to.lineTo(x, tall - height(x));
    to.lineTo(width, tall);
    const light = to.createLinearGradient(0, tall - 95, 0, tall);
    light.addColorStop(0, top);
    light.addColorStop(1, low);
    to.fillStyle = light;
    to.fill();
  };
  const far = (x: number) => 72 + 18 * Math.sin((x / width) * 4 + 3.4) + 5 * Math.sin((x / width) * 17);
  // The same wood each time.
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const wood = (count: number, from: number, until: number, size: readonly [number, number], foot: (x: number) => number, dark: string, snow: string) => {
    for (let i = 0; i < count; i++) {
      const x = width * (from + (until - from) * ((i + random() * 0.9) / count));
      fir(to, x, tall - foot(x) + 3, size[0] + (size[1] - size[0]) * random(), dark, snow);
    }
  };
  hill(far, "#1c3044", "#101c2a");
  wood(Math.round(width / 46), 0, 1, [16, 30], far, "#13242f", "#2c465c");
  const near = (x: number) => ground(x, width);
  wood(5, 0.015, 0.11, [44, 78], (x) => near(x) + 4, "#17302f", "#7f9db6");
  wood(3, 0.185, 0.25, [36, 58], (x) => near(x) + 4, "#17302f", "#7f9db6");
  wood(3, 0.955, 1, [46, 74], (x) => near(x) + 4, "#17302f", "#7f9db6");
  hill(near, "#4a6680", "#1d2f43");
  hut(to, width * 0.148, tall - near(width * 0.148) + 4);
}

function fir(to: CanvasRenderingContext2D, x: number, foot: number, tall: number, dark: string, snow: string) {
  to.fillStyle = "#1d1712";
  to.fillRect(x - tall * 0.035, foot - tall * 0.12, tall * 0.07, tall * 0.14);
  for (let i = 0; i < 4; i++) {
    const [low, high, half] = [foot - tall * (0.08 + i * 0.2), foot - tall * (0.42 + i * 0.195), tall * (0.27 - i * 0.055)];
    to.fillStyle = dark;
    to.beginPath();
    to.moveTo(x, high);
    to.quadraticCurveTo(x + half * 0.35, (low + high) / 2, x + half, low);
    to.quadraticCurveTo(x, low + tall * 0.045, x - half, low);
    to.quadraticCurveTo(x - half * 0.35, (low + high) / 2, x, high);
    to.fill();
    // Snow lies on the side that the light comes from.
    to.fillStyle = snow;
    to.beginPath();
    to.moveTo(x, high);
    to.quadraticCurveTo(x - half * 0.35, (low + high) / 2, x - half, low);
    to.quadraticCurveTo(x - half * 0.45, low - tall * 0.03, x - half * 0.12, low - tall * 0.09);
    to.quadraticCurveTo(x - half * 0.1, (low + high) / 2, x, high);
    to.fill();
  }
}

function hut(to: CanvasRenderingContext2D, x: number, foot: number) {
  to.save();
  to.translate(x, foot);
  const warm = to.createRadialGradient(2, -10, 0, 2, -10, 46);
  warm.addColorStop(0, "rgb(255 186 92 / 0.34)");
  warm.addColorStop(1, "rgb(255 186 92 / 0)");
  to.fillStyle = warm;
  to.fillRect(-46, -56, 96, 92);
  to.fillStyle = "#3a261b";
  to.fillRect(-19, -20, 38, 21);
  to.strokeStyle = "rgb(0 0 0 / 0.28)";
  for (let y = -16; y < 0; y += 4) {
    to.beginPath();
    to.moveTo(-19, y);
    to.lineTo(19, y);
    to.stroke();
  }
  to.fillStyle = "#5e463a";
  to.fillRect(8, -42, 6, 14);
  to.fillStyle = "#c9dbea";
  to.fillRect(7, -44, 8, 3);
  to.beginPath();
  to.moveTo(-25, -18);
  to.quadraticCurveTo(-12, -30, 0, -40);
  to.quadraticCurveTo(12, -30, 25, -18);
  to.quadraticCurveTo(12, -21, 0, -31);
  to.quadraticCurveTo(-12, -21, -25, -18);
  to.fill();
  to.fillStyle = "#ffc873";
  to.fillRect(-14, -14, 9, 8);
  to.fillRect(9, -14, 6, 8);
  to.fillStyle = "#5b3420";
  to.fillRect(-2, -14, 8, 15);
  to.strokeStyle = "#3a261b";
  to.beginPath();
  to.moveTo(-9.5, -14);
  to.lineTo(-9.5, -6);
  to.moveTo(-14, -10);
  to.lineTo(-5, -10);
  to.stroke();
  to.restore();
}
