import { MUSIC_STATES, type Mission, type MusicCue } from "@zoawu/contracts";

export interface MusicBook {
  caption: string;
  bpm: number;
  key: string;
  states: Record<MusicCue["id"], { caption: string; seconds: number; loop: boolean }>;
}

/** Every part of the score takes its sound from the same place and story. */
export function musicCues({ title, place, briefing }: Mission, book: MusicBook): MusicCue[] {
  const context = book.caption.replace(/\{(title|place|briefing)\}/g, (_, name: "title" | "place" | "briefing") => ({ title, place, briefing })[name]);
  return MUSIC_STATES.map((id) => {
    const { caption, seconds, loop } = book.states[id];
    const words = `${caption} ${context}`;
    let seed = 2166136261;
    for (let i = 0; i < words.length; i++) seed = Math.imul(seed ^ words.charCodeAt(i), 16777619);
    return { id, caption: words, bpm: book.bpm, key: book.key, seconds, seed: seed & 0x7fffffff, loop };
  });
}
