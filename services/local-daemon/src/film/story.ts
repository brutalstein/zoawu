import { existsSync, readFileSync } from "node:fs";
import { StorySchema, type Project, type Story } from "@zoawu/contracts";
import { OrchestratorError, writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";
import type { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, unusable, type MindChoice } from "../runtime/minds.js";
import { revisionOf } from "../runtime/room.js";

const fileOf = (root: SafePathBroker) => root.resolveRelative("story.json");

export function readStory(root: SafePathBroker): { story: Story | null; revision: string } {
  const file = fileOf(root);
  if (!existsSync(file)) return { story: null, revision: "" };
  const bytes = readFileSync(file);
  return { story: StorySchema.parse(JSON.parse(bytes.toString("utf8"))), revision: revisionOf(bytes) };
}

/** `revision` is the one the change was made on, so nobody's work is written over. */
export function saveStory(root: SafePathBroker, revision: string, story: unknown): { story: Story; revision: string } {
  const next = StorySchema.parse(story);
  if (readStory(root).revision !== revision) throw new OrchestratorError("STORY_CHANGED", "The story was changed somewhere else in the meantime. Load it again.");
  const bytes = Buffer.from(`${JSON.stringify(next, null, 1)}\n`);
  writeFileAtomicSync(fileOf(root), bytes);
  return { story: next, revision: revisionOf(bytes) };
}

const RULES = `You are the lead writer and level designer of a studio that makes games of the class of the best in the industry. Together with the person you lay down what the game is. The kind of game, its length and its mood come from the brief: a quiet walk is laid down as faithfully as a thriller. Everything you write is built afterwards: every place in Unreal Engine 5, every person, if there are any, as a MetaHuman.

- people: only those whom the brief or the person names or asks for, and no others. If nobody is wished, the list is empty and hero is "". Invent no names: somebody without one is called by what they are, such as "The guard". look is what a casting director needs: sex, age, where they come from, face, hair, build, and what life left on them. No clothes that hide the face, no real or famous people, nobody under 18 unless the brief needs a child.
- places: as many as the brief needs, one if one is enough, each worth its cost: as large as what is played there needs and no larger, since a dense place is worth more than a wide one, with what the player uses there, and light that leads. look says what stands there, the light, the weather, and the one thing that draws the eye.
- beats: the game from start to end, as many as the brief needs, in the order they are played. They are what the player does, not film scenes, unless the brief asks for those. Each happens in one place. play says what the player does with their hands, and what stands against it, if anything does. turn says what is different afterwards.
- Add no story, person, twist or theme that the brief does not have. What it says stands above every habit of the trade.
- ids are short and speaking, a-z 0-9 and -. hero is the id of the one the player is. place and people of a beat are ids from the lists.
- Plain, exact words that can be built and acted. No praise of the game, no "immersive", no "cinematic".
- Write in the language of the brief. ids are English.`;

/** The story of a game from its brief, or a change of the one there is. */
export async function tellStory(
  services: LocalRuntimeServices,
  mind: MindChoice,
  input: { project: Project; brief: string; story: Story | null; ask?: string | undefined; signal?: AbortSignal | undefined },
): Promise<Story> {
  const { story } = input;
  const answer = await askJson(services, mind, {
    signal: input.signal,
    project: input.project,
    schema: StorySchema,
    prompt: `${RULES}

The brief: ${input.brief || input.project.name}
${story ? `\nThe game as it is now:\n${JSON.stringify(story)}\n` : ""}
${input.ask ? `What the person wants: ${input.ask}\n\nAnswer with the whole game. Leave everything as it is, word for word, that the person did not ask about, and keep the ids.` : "Lay down the whole game."}`,
  });
  return whole(answer, mind);
}

/** A beat names only who and what there is. */
export function whole(story: z.infer<typeof StorySchema>, mind: MindChoice): Story {
  const [first] = story.places;
  if (!first) throw unusable(mind, "no place in it");
  const people = new Set(story.people.map((p) => p.id));
  const places = new Set(story.places.map((p) => p.id));
  return {
    ...story,
    hero: people.has(story.hero) ? story.hero : (story.people[0]?.id ?? ""),
    beats: story.beats.map((b) => ({ ...b, place: places.has(b.place) ? b.place : first.id, people: b.people.filter((p) => people.has(p)) })),
  };
}

/** What somebody who draws a place has to know. */
export function placeAsk(story: Story, id: string): string {
  const place = story.places.find((p) => p.id === id)!;
  const beats = story.beats.filter((b) => b.place === id);
  return [`Build this place from the ground up: ${place.name}. ${place.look}`, `The mood of the game: ${story.mood}`, ...beats.map((b) => `Here is played: ${b.name}. ${b.play}`)].join("\n");
}

export function personAsk(story: Story, id: string): string {
  const person = story.people.find((p) => p.id === id)!;
  return `Make this person: ${person.name}, ${person.role}. ${person.look}`;
}
