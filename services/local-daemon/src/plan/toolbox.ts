import { CastIdSchema } from "@zoawu/contracts";
import { z } from "zod";
import { recipeId, RECIPES } from "../arcade/recipes.js";
import { SCANS, STUDIO_SKILL, type Skill } from "../arcade/skills.js";
import { CAN } from "../play/talk.js";

/**
 * What a mind can make games with. It is told what each tool does and where it belongs, and picks by itself:
 * no kind of game has a way of its own, and no tool has to be taken.
 */
export interface GameTool {
  id: string;
  /** For the person, on the screen that shows the work. */
  name: string;
  engines: readonly string[];
  does: string;
  /** The games and moments that it is for, and those where something else does better. */
  good: string;
  not: string;
  /** What a step says to it: `of` is the id of what it makes or changes, `ask` its order, `takes` what it works with. */
  of: string;
  ask: string;
  takes?: string;
  /** Seconds that it takes as a rule. */
  usual: number;
  /** The room of the Studio where the result is seen and changed. */
  room: "game" | "world" | "cast" | "film" | "play" | "create" | "pipeline";
  /** It tries again and puts right by itself, so nobody else plans anew when it fails. */
  minds?: true;
}

export const GAME_TOOLS = [
  {
    id: "story", name: "Story", engines: ["unreal"], usual: 90, room: "game",
    does: "Writes the story board: what the game is about, who is in it if anybody is, its places, and what is played there from start to end. The other tools read it.",
    good: "Games that live from a tale, from people or from several places: cinematic adventures, dramas, mysteries, horror with a plot. Take it first there, so that places, people and scenes fit together.",
    not: "Games without a tale. A single place or one mission needs no board.",
    of: "story", ask: "what the board has to hold, in full: every person, place and turn that was settled",
  },
  {
    id: "place", name: "Place", engines: ["unreal"], usual: 420, room: "world",
    does: "Designs one place piece by piece from thousands of ready scans of real things, ground, walls and skies (Poly Haven, ambientCG) and the owner's own models, with lamps, sun, weather and a start for the player. It is built when it is opened in the Unreal editor, where one walks through it.",
    good: "Every game that is walked through or filmed: streets, rooms, houses, ruins, woods, harbours. It is the most lifelike way to a world, because everything in it was photographed.",
    not: "The place of a mission: the mission makes its own.",
    of: "id of the place", ask: "what stands there, size, light, hour, weather, what draws the eye, what the player does there", takes: "ids of own models that shall stand in it",
  },
  {
    id: "person", name: "Person", engines: ["unreal"], usual: 240, room: "cast",
    does: "Makes one MetaHuman: face, age, hair, build, clothes. They hold up in close-up and can speak.",
    good: "Games in which somebody is seen: a hero in third person, the people of a tale, whoever acts in a scene.",
    not: "Games without people, a hero who is never seen, crowds, animals. The people of a mission come with the mission.",
    of: "id of the person", ask: "sex, age, origin, face, hair, build, clothes, what life left on them",
  },
  {
    id: "scene", name: "Film scene", engines: ["unreal"], usual: 90, room: "film",
    does: "Writes and stages an acted scene with one or more people in a place: who stands where, what they do and say. A director then sets cameras, lenses, cuts and light by the genre.",
    good: "Cinematic games: an opening, a turn, a dialogue, an ending. Several scenes tell a tale.",
    not: "Games that want to be played and not watched. Never as an ornament that nobody asked for.",
    of: "id of the scene", ask: "what happens, what each wants, how it ends, mood and genre, how long", takes: "the id of the one place, and the ids of all who play in it",
  },
  {
    id: "voices", name: "Voices", engines: ["unreal"], usual: 240, room: "film",
    does: "Speaks the lines of a scene in natural English voices that are made for each person.",
    good: "Scenes in which somebody talks.",
    not: "Scenes without words. Other languages: these stay subtitles.",
    of: "id of the scene", ask: "",
  },
  {
    id: "mission", name: "Mission", engines: ["unreal"], usual: 1900, room: "play", minds: true,
    does: `Makes a whole playable stealth mission in third person, with its own place, people, voices, music and rules of play, and has it play itself to its end. ${CAN}`,
    good: "Stealth, infiltration, assassination sandboxes: one place, a target, guards, and more than one way.",
    not: "Every other game: it knows no other goal than to reach a target and leave.",
    of: "id of the mission", ask: "the place, the target, how it is guarded, the ways that were wished, the mood, how large it is",
  },
  {
    id: "room", name: "Room with goals", engines: ["unreal", "unity"], usual: 900, room: "pipeline", minds: true,
    does: "Makes a small whole game in first person: one closed room, one to five goals (power terminal, keycard, valve, crates, barrels, wall lamp), a door that opens when they are done, a voice on the radio, time limit if wished. It is built, packed and played to its end by itself.",
    good: "Escape rooms, getting a locked door open, repairs against the clock, short tense puzzles in one room.",
    not: "Enemies, weapons, several rooms, the open air, people who are seen. A game holds one of it.",
    of: "room", ask: "the room, the goals in their order, colours, mood, time limit, what the voice says",
  },
  {
    id: "light-game", name: "The game", engines: ["web"], usual: 900, room: "play", minds: true,
    does: "Writes a whole game in two or three dimensions that runs on phones and computers, or for computers alone, also in first person with mouse and keys. It has the game play itself there, puts right what breaks, polishes the look and gives it a way in as from a studio: its name, a painted cover, a title in letters of its own, a menu. When the person is content they pack it at the press of a button: a Windows program with a window of its own, an Android app, a page. It can be anything for one player without a network: arcade, puzzle, platformer, runner, shooter, racing, tower defence, idle, cards, board, words, quiz, roguelike, small strategy, a calm toy, a short tale.",
    good: "Every game of this project: it is the one tool that makes it playable.",
    not: "Playing together over a network, shops, advertisements. People and animals stay simple unless the owner made them as models.",
    of: "game", ask: "the whole game as it was settled: what the hand does, how it is won or lost or that it has no end, look, mood, pace, sound", takes: "ids of the crafts below that this game gains from, and of steps that make models for it",
  },
  {
    id: "model", name: "3D model", engines: ["unreal", "web"], usual: 720, room: "create",
    does: "Makes one own 3D model from words: it draws a picture and shapes it with colours and materials.",
    good: "The one thing that no library has and that the game is known for: a special door, a machine, a creature, a trophy. In a light game also a hero or a vehicle of its own.",
    not: "Ordinary things such as crates, chairs, rocks and trees: ready scans are finer and are there at once. Large places.",
    of: "id of the model", ask: "in English, one single object: form, material, colour, wear. Begin with its name, then a comma, and end with its longest side, such as: longest side 210 cm",
  },
] as const satisfies readonly GameTool[];

export type ToolId = (typeof GAME_TOOLS)[number]["id"];
export const toolOf = (id: string): GameTool | undefined => GAME_TOOLS.find((t) => t.id === id);

export interface Craft { id: string; name: string; does: string }

/** What a light game can take along. The mind takes what this game gains from, and nothing else goes with it. */
export function craftsOf(on: readonly Skill[], scans: boolean): Craft[] {
  return [
    ...(scans ? [{ id: SCANS, name: "Ready scans", does: "For 3D: thousands of photographed things, surfaces and skies to build the world of. The first choice wherever a 3D world shall look real, and how large studios build theirs. Leave it out for a drawn, toy-like, low-poly or abstract look, and in 2D." }] : []),
    ...on.map(({ id, name, does, engine }) => ({ id, name, does: engine === "jolt" ? `${does} The first choice for every 3D game in which something moves, falls, rolls or is driven.` : id === STUDIO_SKILL ? `${does} For new games of a known genre.` : does })),
    ...RECIPES.map((r) => ({ id: recipeId(r), name: r.kind, does: "What is known to work in this kind of game, with numbers." })),
  ];
}

/** What is there of a game already. A plan can change it, build on it, or add to it. */
export interface Holdings { story: boolean; places: string[]; people: string[]; scenes: string[]; missions: string[]; models: string[]; room: boolean; game: string | null }

export interface Toolbox {
  engine: string;
  /** Those that this computer cannot use now, with the reason. */
  missing: Partial<Record<string, string>>;
  crafts: readonly Craft[];
  holds: Holdings;
}

const list = (what: string, ids: readonly string[]) => (ids.length ? `- ${what}: ${ids.join(", ")}` : "");
export function holdingsText({ story, places, people, scenes, missions, models, room, game }: Holdings): string {
  return [story && "- a story board", list("places", places), list("people", people), list("scenes", scenes), list("missions", missions), list("own models", models), room && "- a room with goals", game && `- the game itself: ${game}`].filter(Boolean).join("\n");
}

/** The tools as the mind is told of them. */
export function toolboxText({ engine, missing, crafts, holds }: Toolbox): string {
  const tools: GameTool[] = GAME_TOOLS.filter((t) => (t.engines as readonly string[]).includes(engine)), has = holdingsText(holds);
  return [
    `THE TOOLS. You are the one who decides. They are ready-made parts, and a game is made by putting the right ones together. Think first about what this person wants to see, do and feel, then take the tools that bring exactly that: one if one is enough, many if the game is large, each as often as it is needed. No tool is a must, and none belongs to a kind of game by itself.
${tools.map((t) => `# ${t.id}${missing[t.id] ? ` (cannot be used now: ${missing[t.id]})` : ""}
What it does: ${t.does}
Take it for: ${t.good}
Not for: ${t.not}
A step gives it: of = ${t.of}${t.ask ? `; ask = ${t.ask}` : ""}${"takes" in t && t.takes ? `; takes = ${t.takes}` : ""}`).join("\n")}`,
    crafts.length && tools.some((t) => t.id === "light-game") && `CRAFTS that light-game can take along, by id. Too many blur a game: take those that carry it.\n${crafts.map((c) => `- ${c.id}: ${c.name}. ${c.does}`).join("\n")}`,
    `What no tool can do yet: ${engine === "web" ? "play over a network, purchases, console or iPhone apps, film scenes with lifelike people" : "rules of play of their own in places of scans, such as fights, driving or puzzles beyond the room with goals and the mission; play over a network; phones"}. When the wish lives from that, say so openly and offer what comes nearest.`,
    has && `WHAT THIS GAME HAS ALREADY, by id. A step with the id of something that is there changes it, one with a new id adds to it. Touch only what the wish is about.\n${has}`,
  ].filter(Boolean).join("\n\n");
}

export const StepSchema = z.object({
  id: z.string().describe("short name of the step, a-z 0-9 and -"),
  tool: z.enum(GAME_TOOLS.map((t) => t.id) as [ToolId, ...ToolId[]]),
  of: z.string().describe("id of what is made or changed: a-z, 0-9 and -, speaking"),
  name: z.string().describe("what it is called, for the person, in their language"),
  ask: z.string().describe("the whole order to the tool. It knows what was agreed to, but not the other steps"),
  takes: z.array(z.string()).describe("ids that it works with; empty when none"),
  after: z.array(z.string()).describe("ids of steps that have to be done first; empty when none"),
  why: z.string().describe("one short sentence to the person, in their language: why this tool"),
});
export type PlanStep = z.infer<typeof StepSchema>;
const MOST_STEPS = 40;
/** The longest side that the order for a model names, in cm. */
export const sizeIn = (ask: string): number | undefined => {
  const cm = Number(/(\d+(?:\.\d+)?)\s*cm\b/i.exec(ask)?.[1]);
  return cm >= 1 && cm <= 10_000 ? Math.round(cm) : undefined;
};

/** The steps that have to be done before this one: those it names, and those that make what it takes. */
export const waitsFor = (step: PlanStep, all: readonly PlanStep[]): string[] => {
  const at = all.indexOf(step);
  return all.filter((o, i) => o !== step && (step.after.includes(o.id) || step.takes.includes(o.of) || step.takes.includes(o.id)
    // The board is read by all that comes after it, and two steps never work on the same thing at once.
    || (i < at && (o.tool === "story" || (o.of === step.of && toolOf(o.tool)?.room === toolOf(step.tool)?.room))))).map((o) => o.id);
};

/** What keeps a plan from being carried out, in words that whoever wrote it can work with. */
export function planFaults(steps: readonly PlanStep[], { engine, missing, crafts, holds }: Toolbox, done: readonly PlanStep[] = []): string[] {
  const all = [...done, ...steps], wrong: string[] = [];
  if (all.length > MOST_STEPS) wrong.push(`${all.length} steps are more than ${MOST_STEPS}. Begin with a part of the game that stands by itself.`);
  const made = (...tools: ToolId[]) => all.filter((s) => tools.includes(s.tool)).map((s) => s.of);
  const places = [...holds.places, ...made("place")], people = [...holds.people, ...made("person")], scenes = [...holds.scenes, ...made("scene")];
  const models = [...holds.models, ...all.filter((s) => s.tool === "model").flatMap((s) => [s.of, s.id])];
  const missions = [...holds.missions, ...made("mission")];
  for (const step of steps) {
    const say = (what: string) => wrong.push(`Step ${step.id}: ${what}`), tool = toolOf(step.tool)!;
    if (!tool.engines.includes(engine)) say(`${step.tool} does not work in this kind of project.`);
    if (missing[step.tool]) say(`${step.tool} cannot be used now: ${missing[step.tool]}`);
    if (all.filter((o) => o.id === step.id).length > 1) say("another step has the same id.");
    if (!CastIdSchema.safeParse(step.of).success) say(`"${step.of}" is no id. Use a-z, 0-9 and -.`);
    if (step.tool !== "voices" && step.ask.trim().length < 3) say("ask is empty.");
    if (step.tool === "model" && !sizeIn(step.ask)) say("ask does not name the longest side in cm.");
    if (step.tool === "model" && step.ask.length > 600) say("ask is longer than 600 characters.");
    for (const id of step.after) if (!all.some((o) => o.id === id)) say(`there is no step "${id}" to come after.`);
    if (step.tool === "place" && missions.includes(step.of)) say(`"${step.of}" is the place of a mission. Take another id.`);
    if (step.tool === "mission" && made("place").includes(step.of)) say(`a place has the id "${step.of}" already.`);
    if (step.tool === "voices" && !scenes.includes(step.of)) say(`there is no scene "${step.of}".`);
    const allowed = step.tool === "scene" ? [...places, ...missions, ...people] : step.tool === "place" ? models : step.tool === "light-game" ? [...crafts.map((c) => c.id), ...models] : undefined;
    if (allowed) for (const id of step.takes) if (!allowed.includes(id)) say(`it takes "${id}", which is not there.`);
    if (step.tool === "scene") {
      const at = step.takes.filter((id) => places.includes(id) || missions.includes(id));
      // A scene that is there keeps its place.
      if (at.length > 1 || (at.length === 0 && !holds.scenes.includes(step.of))) say("a scene takes exactly one place.");
      if (!holds.scenes.includes(step.of) && !step.takes.some((id) => people.includes(id))) say("nobody plays in it. Name people in takes.");
    }
  }
  for (const only of ["light-game", "room", "story"] as const) if (steps.filter((s) => s.tool === only).length > 1) wrong.push(`${only} can be in a plan once.`);
  if (!wrong.length && circles(all)) wrong.push("Some steps wait for each other, so that none can begin.");
  return wrong;
}

function circles(all: readonly PlanStep[]): boolean {
  const done = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const step of all) if (!done.has(step.id) && waitsFor(step, all).every((id) => done.has(id))) grew = Boolean(done.add(step.id));
  }
  return done.size < all.length;
}
