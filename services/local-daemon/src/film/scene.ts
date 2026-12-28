import { FeelingSchema, FilmRecipeSchema, GenreSchema, type FilmRecipe, type Project, type Story, type WorldRecipe } from "@zoawu/contracts";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, unusable, type MindChoice } from "../runtime/minds.js";

/** Flat, and every field always there: the strictest of the minds takes no other shape. */
const AnswerSchema = z.object({
  say: z.string().describe("one short sentence to the person, in their language: what happens now, or what is new"),
  genres: z.array(z.object({ genre: GenreSchema, share: z.number() })).describe("what the scene is, one to three of them, with shares from 0 to 1"),
  people: z.array(z.object({ who: z.string(), x: z.number(), y: z.number(), floor: z.number(), turn: z.number() })),
  beats: z.array(
    z.object({
      id: z.string().describe("short and speaking, a-z 0-9 and -"),
      who: z.string(),
      to: z.string().describe("whom it is meant for; empty when nobody"),
      says: z.string().describe("English; empty when nothing is said"),
      feeling: FeelingSchema,
      meaning: z.string().describe("what the viewer understands here, not what is seen"),
      tension: z.number(),
      walks: z.boolean(),
      x: z.number(),
      y: z.number(),
      rest: z.number().describe("seconds of silence after it"),
    }),
  ),
});
type Answer = z.infer<typeof AnswerSchema>;

const RULES = `You write and stage a scene of a game that is played by real digital actors in Unreal Engine 5. The bar is the best of film and games. You decide who stands where, what they do and what they say. A director works out the shots from it afterwards.

What makes a scene
- What the person wants to see comes first: who, what happens, how it ends, how long, how loud or quiet. The craft below serves that.
- Whoever is in it wants something, and it is different at the end from what it was at the beginning.
- People do not say what they feel, and do not tell each other what both know. They dodge, ask back, change the subject, fall silent. Lines are short, 3 to 18 words, spoken English, as this person would say it: their age, place and trade are in the words.
- Moments without words count as much: somebody comes in, looks, waits. meaning says what the viewer has to understand. Two moments in a row do not mean the same.
- tension goes from 0 to 1. It moves: it rises, gives way once, and has one peak.
- As many moments and as long as the scene needs: a glance may take ten seconds, a turn of the story two minutes. rest is 0 to 0.6 between lines that follow on each other, 1 to 2.5 where something sinks in.

Where they stand
- cm. x and y lie flat, z is up. turn: 0 looks along +x, 90 along +y.
- Two who talk stand 110 to 190 apart and are turned towards each other, a little open to one side. Whoever does not trust stands farther away.
- They stand on free floor, 60 or more away from every thing in the list and from the walls, where a lamp reaches them, and with depth behind them. Leave 250 free on one side of them for the camera.
- floor is the height of the floor there.
- Somebody walks only when it says something: comes closer, turns away, leaves. In a straight line, over free floor, 150 to 600. x and y are where they arrive; without a walk they are 0.`;

/** A scene from words, or a change of one: who stands where, what happens and what is said. The shots are the director's work. */
export async function writeScene(
  services: LocalRuntimeServices,
  mind: MindChoice,
  input: { project: Project; film: () => FilmRecipe; place: WorldRecipe; cast: readonly string[]; story: Story | null; ask: string; brief?: string | undefined; signal?: AbortSignal | undefined },
): Promise<{ say: string; recipe: FilmRecipe; unknown: string[] }> {
  const { story, cast, place } = input;
  const film = input.film();
  const beat = story?.beats.find((b) => b.id === film.story);
  const people = cast.map((id) => {
    const told = story?.people.find((p) => p.id === id);
    return told ? `${id}: ${told.name}, ${told.role}. ${told.look}` : id;
  });
  const answer = await askJson(services, mind, {
    project: input.project,
    schema: AnswerSchema,
    signal: input.signal,
    prompt: `${RULES}

The game: ${story ? `${story.title}. ${story.pitch} ${story.mood}` : (input.brief ?? input.project.name)}
${beat ? `\nWhat this scene tells: ${beat.name}. ${beat.play} Afterwards: ${beat.turn}\n` : ""}
Who can play in it (use these ids):
${people.join("\n")}

The place, "${place.name}", with everything that stands there. at is the middle of the underside, size is width x depth x height in cm:
${JSON.stringify(place.pieces)}

${film.beats.length ? `The scene as it is now:\n${JSON.stringify({ genres: film.genres, people: film.people, beats: film.beats })}\n` : ""}
What the person wants: ${input.ask}

Answer with the whole scene.${film.beats.length ? " Leave everything as it is, word for word, that the person did not ask about, and keep the ids." : ""}`,
  });
  input.signal?.throwIfAborted();
  return sceneOf(film, answer, new Set(cast), mind);
}

export function sceneOf(film: FilmRecipe, answer: Answer, cast: ReadonlySet<string>, mind: MindChoice): { say: string; recipe: FilmRecipe; unknown: string[] } {
  const unknown = new Set<string>();
  const known = (who: string) => cast.has(who) || void unknown.add(who);
  const share = (n: number) => Math.min(1, Math.max(0, n));
  const people = answer.people.filter((p, i, all) => known(p.who) && all.findIndex((o) => o.who === p.who) === i);
  const here = new Map(people.map((p) => [p.who, p.floor]));
  const present = (who: string) => here.has(who) || void unknown.add(who);
  const names = new Set<string>();
  const beats = answer.beats
    .filter((b) => present(b.who) && (b.says.trim() || b.meaning.trim() || b.walks))
    .map((b) => {
      const name = b.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "moment";
      let id = name;
      for (let n = 2; names.has(id); n++) id = `${name}-${n}`;
      names.add(id);
      return {
        id,
        who: b.who,
        ...(b.to && b.to !== b.who && present(b.to) && { to: b.to }),
        ...(b.says.trim() && { says: b.says.trim().slice(0, 400) }),
        feeling: b.feeling,
        meaning: b.meaning.trim().slice(0, 400),
        tension: share(b.tension),
        ...(b.walks && { walk: [b.x, b.y, here.get(b.who)!] }),
        rest: Math.min(20, Math.max(0, b.rest)),
      };
    });
  if (beats.length === 0) throw unusable(mind, "nothing happens in it");
  const kept = film.shots.filter((s) => s.locked && names.has(s.beat) && (s.of === "all" || here.has(s.of)) && (!s.over || here.has(s.over)));
  const recipe = FilmRecipeSchema.parse({
    ...film,
    genres: Object.fromEntries(answer.genres.map(({ genre, share: n }) => [genre, share(n)])),
    people: people.map((p) => ({ who: p.who, at: [p.x, p.y, p.floor], turn: ((((p.turn + 180) % 360) + 360) % 360) - 180 })),
    beats,
    shots: kept,
  });
  return { say: answer.say, recipe, unknown: [...unknown] };
}
