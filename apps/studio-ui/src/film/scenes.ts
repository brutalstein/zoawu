import type { CutSheet, Feeling, FilmBeat, FilmRecipe, FilmShot } from "@zoawu/contracts";
import { LEAD_S } from "@zoawu/core/studio";
import { freeName, type Vector } from "../shared/eyeline";

// ---------------------------------------------------------------- the time

/** How far the time of the page may be off that of the editor before it is put right. A smaller step would only be seen as a jump. */
const DRIFT_S = 0.4;
/** The editor needs a moment to do what it was asked. What it says until then is old. */
const PATIENCE_S = 1.5;
const TICK_MS = 100;

/**
 * The second that the scene is at. It lives beside the page: whoever shows it listens to it, and nothing else is drawn again.
 * `leap` counts the moments in which the time did not simply go on.
 */
export class Clock {
  length = 0;
  playing = false;
  leap = 0;
  private from = 0;
  private since = 0;
  private asked: { until: number } | undefined;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly now = () => performance.now() / 1000) {}

  at = (): number => Math.min(this.length, this.playing ? this.from + this.now() - this.since : this.from);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.run();
    return () => {
      this.listeners.delete(listener);
      this.run();
    };
  };

  /** From the beginning again when it is at the end. */
  play(from = this.at()) {
    this.jump(from >= this.length - 0.05 ? 0 : from, this.length > 0);
  }
  pause() {
    this.jump(this.at(), false);
  }
  seek(to: number) {
    this.jump(Math.max(0, to), false);
  }
  /** The scene became longer or shorter. */
  measure(length: number) {
    if (length === this.length) return;
    const at = this.at();
    this.length = length;
    this.jump(at, this.playing && at < length);
  }

  /** The editor was asked to follow. */
  ask() {
    this.asked = { until: this.now() + PATIENCE_S };
  }
  /** What the editor shows. It leads, except while it still has to do what it was asked. */
  hear(time: number, playing: boolean) {
    const off = Math.abs(time - this.at());
    if (this.asked && this.now() < this.asked.until) {
      if (playing !== this.playing || off > DRIFT_S) return;
    }
    this.asked = undefined;
    if (playing !== this.playing || off > (playing ? DRIFT_S : 0.05)) this.jump(time, playing);
  }

  private jump(at: number, playing: boolean) {
    Object.assign(this, { from: at, since: this.now(), playing });
    this.leap++;
    this.run();
    this.tell();
  }
  private tell() {
    for (const listener of [...this.listeners]) listener();
  }
  /** It only ticks while something moves and somebody looks. */
  private run() {
    const needed = this.playing && this.listeners.size > 0;
    if (needed === (this.timer !== undefined)) return;
    clearInterval(this.timer);
    this.timer = needed ? setInterval(() => (this.at() >= this.length ? this.pause() : this.tell()), TICK_MS) : undefined;
  }
}

/** What is there at a second: the last one that has begun. */
export const during = <T extends { at: number; length: number }>(laid: readonly T[], time: number): T | undefined => laid.findLast((x) => x.length > 0 && x.at <= time + 1e-3);

/** The recordings that are still to be heard from a second on: in how long each begins, and what of it is over already. */
export const cues = (sheet: CutSheet, from: number) =>
  sheet.beats.flatMap(({ at, length, voice }) => {
    if (!voice || at + length <= from) return [];
    const begins = at + LEAD_S - from;
    return [{ file: voice, wait: Math.max(0, begins), skip: Math.max(0, -begins) }];
  });

export const clockTime = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;

/** Marks on the ruler, in seconds, so that they do not crowd each other. */
export function marks(length: number, most = 14): number[] {
  const step = [1, 2, 5, 10, 15, 30, 60].find((s) => length / s <= most) ?? 120;
  return Array.from({ length: Math.ceil(length / step) }, (_, i) => i * step);
}

/** How long work still takes, from how it went so far. Nothing as long as that would be a guess. */
export function timeLeft(done: number, total: number, seconds: number): string | undefined {
  if (done < 5 || seconds < 3) return undefined;
  const left = ((total - done) * seconds) / done;
  if (left < 50) return "Less than a minute left";
  const minutes = Math.round(left / 60);
  return minutes <= 1 ? "About a minute left" : `About ${minutes} minutes left`;
}

/** The tension as a hill over the whole scene, in a box of 100 by 100. */
export function tensionHill(sheet: CutSheet, beats: readonly FilmBeat[]): string {
  if (sheet.length <= 0 || beats.length === 0) return "";
  const tension = new Map(beats.map((b) => [b.id, b.tension]));
  const n = (value: number) => Number(value.toFixed(2));
  const points = sheet.beats.map((b) => [n(((b.at + b.length / 2) / sheet.length) * 100), n(100 - (tension.get(b.id) ?? 0) * 100)] as const);
  const way = [[0, points[0]![1]] as const, ...points, [100, points.at(-1)![1]] as const];
  const curve = way.slice(1).map(([x, y], i) => {
    const [px, py] = way[i]!;
    const middle = n((px + x) / 2);
    return `C${middle} ${py} ${middle} ${y} ${x} ${y}`;
  });
  return `M0 100V${way[0]![1]}${curve.join("")}V100Z`;
}

// ---------------------------------------------------------------- the words

export type Names = Readonly<Record<string, string>>;
export const nameOf = (names: Names, who: string) => names[who] ?? who.replaceAll("-", " ").replace(/^./, (first) => first.toUpperCase());

/** The daemon speaks of people by their ids. Here they have names. */
export const plain = (text: string, people: readonly string[], names: Names) =>
  people.length === 0 ? text : text.replace(new RegExp(`(?<![\\w-])(${[...people].sort((a, b) => b.length - a.length).join("|")})(?![\\w-])`, "g"), (who) => nameOf(names, who));

export const FEELINGS: ReadonlyArray<readonly [Feeling, string]> = [
  ["calm", "Calm"],
  ["happy", "Happy"],
  ["sad", "Sad"],
  ["angry", "Angry"],
  ["afraid", "Afraid"],
  ["surprised", "Surprised"],
];
export const SIZES: ReadonlyArray<readonly [FilmShot["size"], string]> = [
  ["wide", "The place around them"],
  ["full", "From head to foot"],
  ["medium", "From the waist up"],
  ["close", "The face"],
  ["detail", "The eyes"],
];

/** What a shot shows, in a few words. */
export function showsOf(shot: Pick<FilmShot, "of" | "size" | "over">, names: Names): string {
  if (shot.of === "all") return "Everybody, and the place";
  const how = SIZES.find(([size]) => size === shot.size)![1];
  return `${nameOf(names, shot.of)}, ${how.charAt(0).toLowerCase()}${how.slice(1)}${shot.over ? `, past ${nameOf(names, shot.over)}` : ""}`;
}

export const tenseWord = (tension: number) => (tension < 0.2 ? "At rest" : tension < 0.45 ? "Uneasy" : tension < 0.7 ? "Tense" : tension < 0.9 ? "Very tense" : "Breaking point");

// ---------------------------------------------------------------- changes of a scene

const without = <T extends object, K extends keyof T>(from: T, key: K): Omit<T, K> => {
  const { [key]: _gone, ...rest } = from;
  return rest;
};

/** One moment, changed. Nobody talks to themselves, and silence is no empty line. */
export function changeBeat(film: FilmRecipe, id: string, next: Partial<FilmBeat>): FilmRecipe {
  return {
    ...film,
    beats: film.beats.map((beat) => {
      if (beat.id !== id) return beat;
      let made: FilmBeat = { ...beat, ...next };
      if (!made.to || made.to === made.who) made = without(made, "to");
      if (!made.says) made = without(made, "says");
      // They walked from where they stood; somebody else stands elsewhere.
      if (!made.walk || made.who !== beat.who) made = without(made, "walk");
      return made;
    }),
  };
}

/** The shots of what is gone go too. The daemon plans new ones. */
const cleared = (film: FilmRecipe): FilmRecipe => {
  const [beats, people] = [new Set(film.beats.map((b) => b.id)), new Set(film.people.map((p) => p.who))];
  return { ...film, shots: film.shots.filter((s) => beats.has(s.beat) && (s.of === "all" || people.has(s.of)) && (!s.over || people.has(s.over))) };
};
export const removeBeat = (film: FilmRecipe, id: string) => cleared({ ...film, beats: film.beats.filter((b) => b.id !== id) });

/** A new moment behind another one, or at the end. Whoever was spoken to is next. */
export function addBeat(film: FilmRecipe, behind?: string): { film: FilmRecipe; id: string } | undefined {
  const at = behind === undefined ? film.beats.length - 1 : film.beats.findIndex((b) => b.id === behind);
  const before = film.beats[at];
  const who = before?.to ?? before?.who ?? film.people[0]?.who;
  if (!who || film.beats.length >= 60) return undefined;
  const to = before && before.who !== who ? before.who : film.people.find((p) => p.who !== who)?.who;
  const id = freeName(film.beats.map((b) => b.id), "moment", true);
  const beat: FilmBeat = { id, who, ...(to && { to }), feeling: before?.feeling ?? "calm", meaning: "", tension: before?.tension ?? 0.2, rest: 0.5 };
  return { film: { ...film, beats: film.beats.toSpliced(at + 1, 0, beat) }, id };
}

export function moveBeat(film: FilmRecipe, id: string, by: -1 | 1): FilmRecipe {
  const at = film.beats.findIndex((b) => b.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= film.beats.length) return film;
  return { ...film, beats: film.beats.toSpliced(at, 1).toSpliced(to, 0, film.beats[at]!) };
}

const APART_CM = 150;
/** Somebody more plays in it: an arm's length and a half beside who came before, and turned to them. The editor finds the free floor. */
export function addPerson(film: FilmRecipe, who: string, start: Vector = [0, 0, 0]): FilmRecipe {
  const last = film.people.at(-1);
  const person = last ? { who, at: [last.at[0] + APART_CM, last.at[1], last.at[2]] as Vector, turn: 180 } : { who, at: start, turn: 0 };
  return { ...film, people: [...film.people, person] };
}
/** Whoever leaves takes along what they did and said. */
export function removePerson(film: FilmRecipe, who: string): FilmRecipe {
  const beats = film.beats.filter((b) => b.who !== who).map((b) => (b.to === who ? without(b, "to") : b));
  return cleared({ ...film, people: film.people.filter((p) => p.who !== who), beats });
}

export const changeShot = (film: FilmRecipe, shot: FilmShot): FilmRecipe => ({ ...film, shots: film.shots.map((s) => (s.id === shot.id ? shot : s)) });
