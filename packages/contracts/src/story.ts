import { z } from "zod";
import { CastIdSchema } from "./cast.js";

/**
 * What a game is about, before and while it is made: who is in it, where it happens, and what happens there.
 * A person is the one of the same name in `cast/`, a place the one in `world/`, as soon as they are made.
 */
const Line = z.string().trim().max(1200);
const Name = z.string().trim().min(1).max(60);

export const StoryPersonSchema = z.object({
  id: CastIdSchema,
  name: Name,
  role: z.string().trim().max(120).describe("who they are in the story, in a few words"),
  look: Line.describe("what somebody sees who meets them: age, face, hair, build, marks"),
});
export type StoryPerson = z.infer<typeof StoryPersonSchema>;

export const StoryPlaceSchema = z.object({
  id: CastIdSchema,
  name: Name,
  look: Line.describe("what the place is like: size, what stands there, light, weather, what draws the eye"),
});
export type StoryPlace = z.infer<typeof StoryPlaceSchema>;

export const StoryBeatSchema = z.object({
  id: CastIdSchema,
  name: Name,
  place: z.string().max(41).describe("id of the place"),
  people: z.array(z.string().max(41)).max(12).describe("ids of those who are there"),
  play: Line.describe("what the player does, with which means, and what stands against it"),
  turn: Line.describe("what is different afterwards"),
});
export type StoryBeat = z.infer<typeof StoryBeatSchema>;

const once = (list: ReadonlyArray<{ id: string }>) => new Set(list.map(({ id }) => id)).size === list.length;
export const StorySchema = z.object({
  title: Name,
  pitch: Line.describe("two or three sentences: who, what they want, what is in the way"),
  mood: z.string().trim().max(400).describe("how it looks, sounds and feels"),
  /** The one the player is. */
  hero: z.string().max(41),
  people: z.array(StoryPersonSchema).max(16).refine(once, "Two people have the same id."),
  places: z.array(StoryPlaceSchema).max(16).refine(once, "Two places have the same id."),
  beats: z.array(StoryBeatSchema).max(40).refine(once, "Two scenes have the same id."),
});
export type Story = z.infer<typeof StorySchema>;
