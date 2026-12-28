import { SitePlanSchema } from "@zoawu/contracts";
import type { ArcadeStep } from "../arcade/arcade.js";
import type { PlayStep } from "./play.js";

/** One line of the chat about a mission: words of the person or the Studio, or a tool at work with what it reported. */
export type Said =
  | { at: number; who: "you" | "zoawu"; text: string; /** Files that came with the words. */ papers?: string[] }
  | { at: number; who: "tool"; step: PlayStep | ArcadeStep | "papers" | "sounds"; tool: string; command: string; lines: string[]; seconds?: number; ok?: boolean };
export type ToolLine = Extract<Said, { who: "tool" }>;

const MOST_SAID = 120;
const MOST_LINES = 40;

/** What does a step, by the name of its sign, and what is run for it. The writer is whoever the person took. */
export const HANDS: Record<PlayStep, readonly [tool: string, command: string]> = {
  plan: ["", "writes the plan"],
  place: ["zoawu", "buildSite"],
  voices: ["voice", "python lines.py"],
  music: ["ace-step", "python compose.py, effects.py"],
  packs: ["zoawu", "bringPacks, dressPeople"],
  plugin: ["unreal", "Build.bat Win64 Development"],
  world: ["unreal", "UnrealEditor world.py"],
  test: ["unreal", "UnrealEditor -game -ZwTest"],
  pack: ["unreal", "RunUAT BuildCookRun"],
};

export function say(talk: Said[], said: Said): void {
  talk.push(said);
  if (talk.length > MOST_SAID) talk.splice(0, talk.length - MOST_SAID);
}

/** A tool tells how far it is. Counting on, as in "3 of 40 lines", goes over the line before. */
export function report(card: ToolLine, line: string): void {
  const shape = (s: string) => s.replace(/\d+/g, "#");
  const last = card.lines.at(-1);
  if (last === line) return;
  if (last !== undefined && shape(last) === shape(line)) card.lines.pop();
  card.lines.push(line);
  if (card.lines.length > MOST_LINES) card.lines.shift();
}

const DEEDS: Record<string, (what: string) => string> = {
  used: (what) => `Used the ${what}`,
  has: (what) => `Has the ${what}`,
  wears: (what) => `Is dressed as ${what}`,
  dead: (what) => `${what[0]!.toUpperCase()}${what.slice(1)} is dead`,
};

/** The last thing that the self-player did, in what was added to its log. Lines of numbers are for the judge. */
export function lastDeed(log: string): string | undefined {
  return [...log.matchAll(/ZoawuPlay test [\d.]+ ([^\r\n]+)[\r\n]/g)].map((m) => m[1]!.trim()).filter((s) => !/\w=[\d-]/.test(s)).at(-1)
    ?.replace(/^done (\w+):(.+)$/, (_, did: string, what: string) => (DEEDS[did] ?? ((w) => `${did} ${w}`))(what.replaceAll("-", " ")))
    .slice(0, 160);
}

/** What a game can hold today, so that nobody is offered what they will not get. */
export const CAN = `The game can only have: ${SitePlanSchema.shape.land.shape.look.options.join(", ")} land by the sea, at any hour, clear to cloudy, no rain or snow; houses of one or two storeys; guards on foot with pistols, a bodyguard; disguises, a silenced pistol, a wire, coins; poison and staged accidents (crushed, electrocuted, drowned, blown up); escape by boat or on foot. No animals, vehicles to drive, cameras, rifles, dialogue to choose.`;
