/** What falls or rises behind the glass. Speeds are px per second, sizes px. */
export interface Drift {
  kind: "snow" | "petal" | "leaf" | "mote";
  /** On a window of 1440 x 900. */
  count: number;
  fall: readonly [number, number];
  size: readonly [number, number];
  sway: number;
  colours: readonly string[];
  /** It comes to rest on the glass. */
  settles?: boolean;
}
type Day = readonly [month: number, day: number];
export interface Season {
  id: string;
  name: string;
  /** First and last day. The first season in the list that has the day is the one of the day. */
  from: Day;
  to: Day;
  accent: string;
  accentHover: string;
  onAccent: string;
  /** The top of the sky, that the bar fades into. */
  top: string;
  sky: string;
  drift: Drift;
  /** Colours of a string of lights between the parts of the bar. */
  lights?: readonly string[];
  /** Somebody stands in the corner, and somebody flies by now and then. */
  guests?: boolean;
}

/** A look is only this: another one is another entry. */
export const SEASONS: readonly Season[] = [
  {
    id: "new-year",
    name: "New Year",
    from: [12, 10],
    to: [1, 7],
    accent: "#f5cb7a",
    accentHover: "#ffdb96",
    onAccent: "#231703",
    top: "#0f2030",
    sky: "radial-gradient(58% 46% at 14% -4%, rgb(43 112 108 / 0.5), transparent 72%), radial-gradient(52% 44% at 88% -2%, rgb(150 62 72 / 0.4), transparent 72%), radial-gradient(80% 50% at 50% 112%, rgb(120 150 180 / 0.2), transparent 70%), linear-gradient(#0f2030, #0b131f 46%, #090d14)",
    drift: { kind: "snow", count: 210, fall: [22, 78], size: [1.8, 10], sway: 16, colours: ["#ffffff", "#dcebfb"], settles: true },
    lights: ["#ffe2a3", "#ffb765", "#ff8f7c", "#8fe0bb"],
    guests: true,
  },
  {
    id: "winter",
    name: "Winter",
    from: [12, 1],
    to: [2, 29],
    accent: "#a9d6f7",
    accentHover: "#c4e4fb",
    onAccent: "#06192a",
    top: "#1b2836",
    sky: "radial-gradient(70% 50% at 30% -6%, rgb(120 170 214 / 0.38), transparent 72%), radial-gradient(90% 50% at 60% 114%, rgb(160 190 220 / 0.22), transparent 70%), linear-gradient(#1b2836, #111922 50%, #0c1117)",
    drift: { kind: "snow", count: 260, fall: [26, 96], size: [1.8, 11], sway: 20, colours: ["#ffffff", "#d5e8fa"], settles: true },
  },
  {
    id: "spring",
    name: "Spring",
    from: [3, 1],
    to: [5, 31],
    accent: "#f9aac6",
    accentHover: "#fcc3d7",
    onAccent: "#2c0716",
    top: "#262330",
    sky: "radial-gradient(60% 48% at 80% -4%, rgb(226 122 164 / 0.32), transparent 72%), radial-gradient(60% 50% at 12% 4%, rgb(110 160 120 / 0.26), transparent 72%), linear-gradient(#262330, #17161c 52%, #0f0f12)",
    drift: { kind: "petal", count: 42, fall: [24, 58], size: [7, 15], sway: 46, colours: ["#ffd3e1", "#f9aac6", "#fff0f4"] },
  },
  {
    id: "summer",
    name: "Summer",
    from: [6, 1],
    to: [8, 31],
    accent: "#ffb84d",
    accentHover: "#ffca78",
    onAccent: "#261500",
    top: "#142a31",
    sky: "radial-gradient(64% 46% at 74% -6%, rgb(255 158 84 / 0.36), transparent 72%), radial-gradient(70% 52% at 10% 2%, rgb(34 128 140 / 0.42), transparent 72%), linear-gradient(#142a31, #0f1a1f 50%, #0b1012)",
    drift: { kind: "mote", count: 46, fall: [-20, -5], size: [5, 13], sway: 26, colours: ["#ffe08a", "#ffc566", "#e9ffa8"] },
  },
  {
    id: "autumn",
    name: "Autumn",
    from: [9, 1],
    to: [11, 30],
    accent: "#f58f50",
    accentHover: "#fba671",
    onAccent: "#270d00",
    top: "#2a1f1a",
    sky: "radial-gradient(62% 48% at 20% -6%, rgb(206 104 44 / 0.36), transparent 72%), radial-gradient(56% 46% at 88% 2%, rgb(140 46 40 / 0.34), transparent 72%), linear-gradient(#2a1f1a, #191310 50%, #100d0b)",
    drift: { kind: "leaf", count: 30, fall: [34, 78], size: [10, 20], sway: 60, colours: ["#e98a3f", "#c9572f", "#e8b34b", "#9c4a2c"] },
  },
];

const on = (day: number, { from, to }: Season) => {
  const [first, last] = [from[0] * 100 + from[1], to[0] * 100 + to[1]];
  return first <= last ? day >= first && day <= last : day >= first || day <= last;
};
export function seasonOf(date: Date): Season {
  const day = (date.getMonth() + 1) * 100 + date.getDate();
  return SEASONS.find((s) => on(day, s))!;
}

/** What the person chose: a season by its name, the one of the calendar, or none. */
export type Choice = "auto" | "none" | (string & {});
export const chosenSeason = (choice: Choice, date: Date): Season | undefined =>
  choice === "none" ? undefined : (SEASONS.find((s) => s.id === choice) ?? seasonOf(date));

/** Snow on a ledge, as heights in px over cells of `CELL` px. It lies no steeper than snow can. */
export const CELL = 3;
const DEEPEST = 8;
const STEEPEST = 1.5;
export class Ledge {
  readonly heights: Float32Array;
  constructor(readonly width: number) {
    this.heights = new Float32Array(Math.max(2, Math.ceil(width / CELL) + 1));
  }
  /** As it lies after a while: never the same twice. */
  cover(share: number, random: () => number = Math.random) {
    const [a, b] = [random() * 9, random() * 9];
    this.heights.forEach((_, i) => (this.heights[i] = DEEPEST * share * (0.72 + 0.2 * Math.sin(i / 7 + a) + 0.1 * Math.sin(i / 2.6 + b))));
  }
  at(x: number): number {
    return this.heights[Math.min(this.heights.length - 1, Math.max(0, Math.round(x / CELL)))]!;
  }
  /** A flake comes to rest. */
  rest(x: number, amount: number) {
    const middle = x / CELL;
    for (let i = Math.max(0, Math.floor(middle - 3)); i <= Math.min(this.heights.length - 1, middle + 3); i++) {
      this.heights[i] = Math.min(DEEPEST, this.heights[i]! + amount * Math.exp(-((i - middle) ** 2) / 3));
    }
    this.slide();
  }
  /** Takes the snow off around `x`, and says how much came off where. */
  shake(x: number, reach: number): Array<{ x: number; amount: number }> {
    const loose: Array<{ x: number; amount: number }> = [];
    this.heights.forEach((h, i) => {
      const near = 1 - Math.abs(i * CELL - x) / reach;
      if (near <= 0 || h < 0.4) return;
      const amount = h * Math.min(1, near * 1.8);
      this.heights[i] = h - amount;
      loose.push({ x: i * CELL, amount });
    });
    this.slide();
    return loose;
  }
  private slide() {
    for (let round = 0; round < 4; round++) {
      for (let i = 1; i < this.heights.length; i++) {
        const over = this.heights[i]! - this.heights[i - 1]!;
        if (Math.abs(over) <= STEEPEST) continue;
        const moves = (over - Math.sign(over) * STEEPEST) / 2;
        this.heights[i]! -= moves;
        this.heights[i - 1]! += moves;
      }
    }
  }
}
