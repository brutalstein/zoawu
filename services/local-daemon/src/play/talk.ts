import { SitePlanSchema, type Project } from "@zoawu/contracts";
import { lacking, readFeatures, tellLacking } from "@zoawu/core";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, unusable, type MindChoice } from "../runtime/minds.js";
import type { ArcadeStep } from "../arcade/arcade.js";
import type { PlayStep } from "./play.js";

/** What the Studio wants to know before it begins. The person takes an option, or says it in other words. */
const QuestionSchema = z.object({
  ask: z.string().min(3).max(240),
  options: z.array(z.string().min(1).max(60)).min(2).max(4),
});
export type Question = z.infer<typeof QuestionSchema>;
export const AnswersSchema = z.array(z.object({ ask: z.string().min(1).max(240), answer: z.string().trim().min(1).max(400) })).max(6);
export type Answer = z.infer<typeof AnswersSchema>[number];

/** One line of the chat about a mission: words of the person or the Studio, or a tool at work with what it reported. */
export type Said =
  | { at: number; who: "you" | "zoawu"; text: string; /** Files that came with the words. */ papers?: string[] }
  | { at: number; who: "tool"; step: PlayStep | ArcadeStep | "ask" | "papers" | "sounds"; tool: string; command: string; lines: string[]; seconds?: number; ok?: boolean };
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

/** Says at once, without a mind, what a wish asks for that this kind of game does not have. Nobody is left to find out at the end. */
export function sayLacking(talk: Said[], wish: string, engine: string): void {
  const text = tellLacking(lacking(readFeatures(wish), engine));
  if (text && !talk.some((s) => s.who === "zoawu" && s.text === text)) say(talk, { at: Date.now(), who: "zoawu", text });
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

/** What the plan is written from: the wish, and what the person settled. */
export const settled = (ask: string, answers: readonly Answer[]) => (answers.length ? `${ask}\n\nSettled with the person:\n${answers.map((a) => `- ${a.ask} ${a.answer}`).join("\n")}` : ask);

/** For when no mind can be asked. */
export const PLAIN_QUESTIONS: Question[] = [
  { ask: "When does it take place?", options: ["Bright day", "Sunset", "Night"] },
  { ask: "How well is the target guarded?", options: ["Lightly", "As in life", "Heavily"] },
  { ask: "What should it feel like?", options: ["Calm and clever", "Tense", "Darkly funny"] },
];

/** What a game can hold today, so that nobody is offered what they will not get. */
export const CAN = `The game can only have: ${SitePlanSchema.shape.land.shape.look.options.join(", ")} land by the sea, at any hour, clear to cloudy, no rain or snow; houses of one or two storeys; guards on foot with pistols, a bodyguard; disguises, a silenced pistol, a wire, coins; poison and staged accidents (crushed, electrocuted, drowned, blown up); escape by boat or on foot. No animals, vehicles to drive, cameras, rifles, dialogue to choose.`;

/** Cleans a mind's raw questions so one overlong option does not waste a retry or throw away the whole answer. */
export function parseQuestions(raw: unknown): Question[] | undefined {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { questions?: unknown }).questions)) return undefined;
  const list = (raw as { questions: unknown[] }).questions;
  const seen = new Set<string>();
  const kept: Question[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { ask, options } = item as { ask?: unknown; options?: unknown };
    const text = typeof ask === "string" ? ask.trim().slice(0, 160) : "";
    if (text.length < 3 || seen.has(text) || !Array.isArray(options)) continue;
    const choices = [...new Set(options.filter((o): o is string => typeof o === "string").map((o) => o.trim().slice(0, 60)).filter(Boolean))].slice(0, 4);
    if (choices.length < 2) continue;
    seen.add(text);
    kept.push({ ask: text, options: choices });
    if (kept.length === 4) break;
  }
  if (list.length > 0 && kept.length === 0) return undefined;
  return kept;
}

/** What a wish is for, what can come of it, and what is worth asking about. */
export interface Openness {
  of: string;
  can: string;
  about: string;
}
const MISSION: Openness = { of: "this mission of a stealth game", can: CAN, about: "place, time, target, guards, mood, a way they want to see" };

/** One short question to the mind, once for each new mission. The whole of what this chat costs: all else in it is told by the tools themselves. */
export async function openQuestions(services: LocalRuntimeServices, mind: MindChoice, input: { project: Project; ask: string; signal: AbortSignal }, { of, can, about } = MISSION): Promise<Question[]> {
  const raw = await askJson(services, mind, {
    project: input.project,
    schema: z.object({ questions: z.array(QuestionSchema).max(4) }),
    signal: input.signal,
    quick: true,
    prompt: `Somebody wants ${of}:\n${input.ask}\n\n${can} Offer nothing else. If the wish needs something else, the first question says in a few words what is not possible yet and offers what comes nearest.\n\nAsk up to 4 questions whose answers would change the game most and that the wish leaves open: ${about}. None if all is said. One short sentence each, 2 to 4 options of at most 5 words, in the language of the wish.`,
    raw: true,
  });
  const questions = parseQuestions(raw);
  if (!questions) throw unusable(mind, "wrong shape");
  return questions;
}
