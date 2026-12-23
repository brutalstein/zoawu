import type { CutSheet, FilmRecipe } from "@zoawu/contracts";
import { LEAD_S } from "../film/direction.js";

/** One subtitle on screen: up to two lines, shown from `at_s` for `length_s` seconds. */
export interface Cue {
  at_s: number;
  length_s: number;
  text: string;
}

/** Broadcast limits: 42 characters a line, two lines a subtitle, 17 characters a second, 5/6 s on screen. */
export const LINE_CHARS = 42;
export const CUE_LINES = 2;
export const MAX_CPS = 17;
export const MIN_CUE_S = 5 / 6;
/** Reading speed a line without its own timing gets, below MAX_CPS. */
export const READING_CPS = 15;

const round = (s: number) => Math.round(s * 100) / 100;

/** Breaks text into lines at spaces. A word longer than a line gets a line of its own. */
export function wrap(text: string, width = LINE_CHARS): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    if (line && line.length + 1 + word.length > width) (lines.push(line), (line = word));
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Words a line should not end on, and words a second line reads well starting with (English and Turkish). */
const DANGLING = /\b(a|an|the|and|or|but|to|of|in|on|at|for|with|ve|ile|bir)$/i;
const OPENING = /^(and|or|but|so|then|because|when|ve|ama|sonra|çünkü)\b/i;

/**
 * Two lines of about equal length, when the text fits in two, broken where a reader would pause:
 * after a comma or before a conjunction, never after an article or a preposition.
 */
function balance(text: string): string[] {
  const lines = wrap(text);
  if (lines.length !== 2) return lines;
  const cost = ([first, second]: string[]) =>
    Math.abs(first!.length - second!.length) +
    (DANGLING.test(first!) ? 10 : 0) -
    (/[,;:]$/.test(first!) || OPENING.test(second!) ? 6 : 0);
  let best = lines;
  for (let i = text.indexOf(" "); i > 0; i = text.indexOf(" ", i + 1)) {
    const pair = [text.slice(0, i), text.slice(i + 1)];
    if (pair.every((l) => l.length <= LINE_CHARS) && cost(pair) < cost(best)) best = pair;
  }
  return best;
}

/** One text per subtitle. A sentence starts a new one, so none ends on the first words of the next. */
function split(text: string): string[] {
  const groups: string[] = [];
  for (const sentence of text.trim().split(/(?<=[.!?])\s+/)) {
    const lines = balance(sentence);
    for (let i = 0; i < lines.length; i += CUE_LINES) groups.push(lines.slice(i, i + CUE_LINES).join("\n"));
  }
  return groups;
}

/** The seconds a subtitle needs, with a little more than MIN_CUE_S so that rounding cannot cut into it. */
const needOf = (cue: string) => Math.max(MIN_CUE_S + 0.02, cue.length / READING_CPS);

/** How long a line stays up: long enough to read every subtitle of it, never under 2 seconds. */
export function readingTime(text: string): number {
  return round(Math.max(2, split(text).reduce((s, cue) => s + needOf(cue), 0.5)));
}

/** Splits a line into subtitles that share its time by how long each takes to read. */
export function cuesOf(text: string, at_s: number, length_s: number): Cue[] {
  const groups = split(text);
  const total = groups.reduce((s, cue) => s + needOf(cue), 0);
  let t = at_s;
  return groups.map((g, i) => {
    const length = i === groups.length - 1 ? at_s + length_s - t : (length_s * needOf(g)) / total;
    const cue = { at_s: round(t), length_s: round(length), text: g };
    t += length;
    return cue;
  });
}

/** Dialogue subtitles use the recording's span when known and leave the beat's rest clear. */
export function filmSubtitles(recipe: FilmRecipe, sheet: CutSheet, voiceSeconds: ReadonlyMap<string, number> = new Map()): Cue[] {
  const beats = new Map(recipe.beats.map((beat) => [beat.id, beat]));
  return sheet.beats.flatMap(({ id, at, length }) => {
    const beat = beats.get(id);
    if (!beat?.says) return [];
    const start = at + LEAD_S;
    const span = Math.min(length - beat.rest - LEAD_S, sheet.length - start, voiceSeconds.get(id) ?? readingTime(beat.says));
    return span > 0 ? cuesOf(beat.says, start, span) : [];
  });
}

/** UTF-8 text for a selectable subtitle track. Serialize on the millisecond clock of the container. */
export function subtitleTrack(cues: readonly Cue[], format: "srt" | "vtt"): string {
  const stamp = (ms: number) => [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60]
    .map((part) => String(part).padStart(2, "0")).join(":") + (format === "srt" ? "," : ".") + String(ms % 1000).padStart(3, "0");
  const ordered = [...cues].sort((a, b) => a.at_s - b.at_s);
  const blocks: string[] = [];
  for (const [i, cue] of ordered.entries()) {
    const start = Math.max(0, Math.round(cue.at_s * 1000));
    const end = Math.round(Math.min(cue.at_s + cue.length_s, ordered[i + 1]?.at_s ?? Infinity) * 1000);
    const text = cue.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("\n")
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    if (end > start && text) blocks.push(`${blocks.length + 1}\n${stamp(start)} --> ${stamp(end)}\n${text}\n`);
  }
  return (format === "vtt" ? "WEBVTT\n\n" : "") + blocks.join("\n");
}

/** What breaks the limits, or nothing. */
export function subtitleProblems(cues: Cue[]): string[] {
  const problems: string[] = [];
  for (const cue of cues) {
    const lines = cue.text.split("\n");
    if (lines.length > CUE_LINES) problems.push(`"${cue.text}" has ${lines.length} lines.`);
    for (const line of lines) {
      if (line.length > LINE_CHARS) problems.push(`"${line}" is longer than ${LINE_CHARS} characters.`);
    }
    if (cue.length_s < MIN_CUE_S) problems.push(`"${cue.text}" is on screen for less than ${MIN_CUE_S.toFixed(2)} s.`);
    const cps = cue.text.replace(/\n/g, " ").length / cue.length_s;
    if (cps > MAX_CPS) problems.push(`"${cue.text}" needs ${cps.toFixed(1)} characters a second to read.`);
  }
  return problems;
}
