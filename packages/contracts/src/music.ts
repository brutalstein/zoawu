import { z } from "zod";

export const MUSIC_STATES = ["calm", "tense", "hunted", "won", "lost"] as const;
export const MusicCueSchema = z.strictObject({
  id: z.enum(MUSIC_STATES),
  caption: z.string().min(1),
  bpm: z.number().int().positive(),
  key: z.string().min(1),
  seconds: z.number().positive(),
  seed: z.number().int().min(0).max(0x7fffffff),
  loop: z.boolean(),
});
export type MusicCue = z.infer<typeof MusicCueSchema>;
