import { MIN_CUE_S, type WordFile } from "@zoawu/core";

/** On screen within 100 ms of its time on the sheet (scorecard, roadmap 07). */
export const MAX_SUBTITLE_DELAY_S = 0.1;

/** What Dialogue.cs writes at the end of a playthrough. */
export interface SubtitleRecord {
  language: string;
  size: string;
  shown: Array<{ scene: string; line: string; speaker: string; text: string; due_s: number; shown_s: number; left_s: number; fits: boolean }>;
  /** Scenes the game ended early, for example because the time was running out. */
  cut: string[];
}

export interface SubtitleProof {
  language: string;
  size: string;
  /** Subtitles that were on screen, and how many the word file has. */
  shown: number;
  planned: number;
  worst_delay_ms: number;
  problems: string[];
}

/** Compares what the packaged game showed with what the subtitles department wrote. */
export function proveSubtitles(words: WordFile, record: SubtitleRecord): SubtitleProof {
  const problems: string[] = [];
  if (record.language !== words.language) problems.push(`The game played in '${record.language}', not '${words.language}'.`);
  const cut = new Set(record.cut);
  let shown = 0;
  let worst = 0;
  for (const scene of words.scenes) {
    if (cut.has(scene.id)) {
      if (!scene.id.startsWith("goal_")) problems.push(`The ${scene.id} was cut short.`);
      continue;
    }
    for (const cue of scene.cues) {
      const quote = `"${cue.text.replace(/\n/g, " ")}"`;
      const seen = record.shown.find((s) => s.scene === scene.id && s.text === cue.text && Math.abs(s.due_s - cue.at_s) < 0.005);
      if (!seen) {
        problems.push(`${quote} was never on screen.`);
        continue;
      }
      shown++;
      const delay = Math.abs(seen.shown_s - cue.at_s);
      worst = Math.max(worst, delay);
      if (delay > MAX_SUBTITLE_DELAY_S) problems.push(`${quote} came ${Math.round(delay * 1000)} ms off its time.`);
      if (seen.left_s - seen.shown_s < MIN_CUE_S - MAX_SUBTITLE_DELAY_S) problems.push(`${quote} was gone too soon.`);
      if (seen.speaker !== cue.speaker) problems.push(`${quote} does not name its speaker.`);
      if (!seen.fits) problems.push(`${quote} does not fit on the screen.`);
    }
  }
  const planned = words.scenes.reduce((n, s) => n + s.cues.length, 0);
  return { language: words.language, size: record.size, shown, planned, worst_delay_ms: Math.round(worst * 1000), problems };
}
