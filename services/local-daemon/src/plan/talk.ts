import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { Project } from "@zoawu/contracts";
import { lacking, OrchestratorError, readFeatures, tellLacking, writeFileAtomicSync, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { z } from "zod";
import { kindOf } from "../library/maker.js";
import { keepPaper, noted, openPapers, type Paper } from "../play/papers.js";
import type { Wish } from "../play/play.js";
import { hidePaths } from "../play/takes.js";
import { planFaults, StepSchema, toolboxText, toolOf, type PlanStep, type Toolbox } from "./toolbox.js";

const Text = (max: number) => z.string().trim().max(max);
/** The answer of the mind: either it asks, or it says how it understood the wish. */
export const TurnSchema = z.object({
  say: Text(400).describe("one or two short sentences to the person, about what they just said"),
  questions: z.array(z.object({
    ask: Text(200).min(3),
    options: z.array(z.object({ text: Text(80).min(1), picture: Text(500).describe("only where seeing helps to choose: in English, what an example picture of it shows. Otherwise empty") })).min(2).max(4),
  })).max(3),
  understood: z.object({
    title: Text(60).describe("the name that the person gave, otherwise a plain working name"),
    summary: Text(900).min(10).describe("how you understood the game, said to the person"),
    points: z.array(Text(240).min(1)).max(10).describe("what was settled, one thing each"),
    mine: z.array(Text(240).min(1)).max(6).describe("what the person left open and what you would do there, one thing each"),
    picture: Text(500).describe("in English, what an example picture of the finished game shows, as the player sees it"),
    steps: z.array(StepSchema).min(1).describe("your plan: every tool that you take, in the order in which you would go"),
  }).nullable(),
});
export type Turn = z.infer<typeof TurnSchema>;

/** Answers to what was asked, words of one's own, or that it is enough. */
const AnswersSchema = z.array(z.object({ ask: z.string().min(1).max(240), answer: z.string().trim().min(1).max(400) })).max(6);
export const SaySchema = z.object({ text: Text(2000).default(""), answers: AnswersSchema.default([]), enough: z.boolean().default(false) })
  .refine((s) => s.text || s.answers.length || s.enough, "Say something first.");

type Example = { n?: number; failed?: true };
interface Line { at: number; who: "you" | "zoawu"; text: string; papers?: string[] }
export interface TalkState {
  now: "reads" | "thinks" | null;
  /** When it began to read or think. */
  since: number;
  problem: string | null;
  wish: Wish;
  said: Line[];
  /** Waits for the person to answer. A picture comes later than its question. */
  asks: Array<{ ask: string; options: Array<{ text: string; example?: Example }> }>;
  /** Waits for the person to agree. */
  understood: (Omit<NonNullable<Turn["understood"]>, "picture"> & { example?: Example }) | null;
  enough: boolean;
  rounds: number;
  pictures: number;
  agreed: boolean;
  /** The person went back to the game without a yes. */
  left?: boolean;
  /** What was agreed to in the talks before, about the game as it is now. */
  before?: string;
}

export interface TalkHands {
  think(project: Project, wish: Wish, prompt: string, signal: AbortSignal): Promise<Turn>;
  read(project: Project, wish: Wish, papers: readonly Paper[], signal: AbortSignal): Promise<string>;
  /** Nobody who draws is there: nothing. */
  draw?(project: Project, words: string, signal: AbortSignal): Promise<Buffer> | undefined;
  /** The tools that are there for this game, and what it holds already. */
  box(project: Project): Toolbox;
  /** The person said yes to this plan. */
  begin(projectId: string, title: string, steps: readonly PlanStep[], wish: Wish): void;
}

const HOME = "talk";
/** Only so that a talk ends at all. When enough was said is up to the mind and the person. */
const MOST_ROUNDS = 15;
const MOST_REPAIRS = 2;
const MOST_BEFORE = 8000;
const STOP_MS = 5_000;

const RULES = `You talk with a person about the game they want, before anything is made. You are the game designer who listens to them and the one who plans how it is made. Nothing is made until they agree with how you understood them. There is no usual game and no usual way to make one: everything follows from what this person wants.

- Ask what only they can know and what changes this game most: what the player does, how it is seen, how it looks, how long and how hard, whether anybody is in it at all. Take the questions from their words. No list that would fit any game, and never what they said already.
- A small, clear wish may need no question at all; a large game needs a longer talk. 1 to 3 questions at a time, each one short sentence, each with 2 to 4 answers of a few words that differ clearly. They can always answer in their own words. Let their answers lead to the next questions.
- Where the look or the style is open, ask with examples: give those answers a picture. A picture is drawn for each, so 2 or 3 of them at most, and only in one question at a time.
- Invent nothing on your own: no people, no names, no story, no number of characters, no film scenes. A game may have nobody in it, no story, and no scenes. If people are wished, ask who and how many. If one of them needs a name, ask for it.
- If the wish needs what no tool can do yet, say so openly at once and offer what comes nearest.
- When you know enough to make what they mean, or they say that it is enough, ask nothing more and fill in understood. Otherwise understood is null.
- understood says it back in plain words, so that they can see whether you got it. points holds what they settled, also what there is none of (nobody in it, no film scenes). mine holds everything they left open together with what you would do there, so that nothing comes as a surprise. If somebody would be in the game whom they did not ask for, that is said there.
- steps is your plan, made by you for exactly this game out of THE TOOLS. A cinematic game with a tale wants other tools than a puzzle, and a puzzle other ones than a stealth mission. Take what the wish needs, in the number and order that it needs, and leave out what it does not. ask is an order that somebody can carry out who was not in this talk: whole, exact, with everything that was settled about it. What an order decides beyond that, such as the origin of a person, stands in mine too. What can be done at the same time does not wait for each other. A large wish may be made in parts: then say in mine what comes now and what later.
- When they correct how you understood them, put exactly that right, and keep the rest.
- Write in the language of the person, as one talks to a colleague. No praise, no advertising.`;

/** What the mind is told in one turn. */
export function turnPrompt(box: Toolbox, state: Pick<TalkState, "wish" | "said" | "enough" | "rounds" | "understood" | "before">, faults: readonly string[] = []): string {
  const { wish, said, understood } = state;
  const gaps = tellLacking(lacking(readFeatures([wish.ask, ...said.filter((l) => l.who === "you").map((l) => l.text)].join("\n")), box.engine));
  const last = state.enough || state.rounds >= MOST_ROUNDS;
  return [
    RULES,
    toolboxText(box),
    gaps && `Read from the words of the person by a list of what this engine can do. Tell them, unless they did not mean it: ${gaps}`,
    state.before && `What was agreed to about this game in earlier talks, and holds as long as they say nothing else:\n${state.before}`,
    `The wish of the person:\n${wish.ask}`,
    said.length > 1 && `The talk so far:\n${said.slice(1).map((l) => `${l.who === "you" ? "Person" : "You"}: ${l.text}`).join("\n")}`,
    understood && `How you understood it last, before what they said now:\n${JSON.stringify({ ...understood, example: undefined })}`,
    last ? "They have answered enough. Ask nothing more: questions is empty, and understood is filled in." : state.rounds === 0 && "This is your first answer. Ask, unless the wish leaves nothing open that matters.",
    faults.length && `You have answered already, but your steps cannot be carried out:\n${faults.map((f) => `- ${f}`).join("\n")}\nAnswer once more with everything, and with steps that can.`,
  ].filter(Boolean).join("\n\n");
}

/** What the game is made from: the wish, and what the person agreed to. */
export const agreedText = (ask: string, { title, summary, points, mine }: Pick<NonNullable<TalkState["understood"]>, "title" | "summary" | "points" | "mine">) =>
  [
    ask,
    `Talked over with the person, who agreed to exactly this. Where it differs from the wish above, this counts.\n${title}: ${summary}`,
    points.length && `Settled:\n${points.map((p) => `- ${p}`).join("\n")}`,
    mine.length && `Left to you, in the way they were told:\n${mine.map((p) => `- ${p}`).join("\n")}`,
    "Add no people, names, story or film scenes that are not named here.",
  ].filter(Boolean).join("\n\n");

/** The talk before a game: questions, how it was understood, and the yes of the person. It stays on disk, so it goes on after a pause. */
export class Talks {
  private readonly running = new Map<string, { end: AbortController; over: Promise<void> }>();
  private readonly drawing = new Map<string, AbortController>();
  private readonly states = new Map<string, TalkState>();

  constructor(private readonly engine: ZoawuEngine, private readonly hands: TalkHands) {}

  state(projectId: string): TalkState | null {
    const held = this.states.get(projectId);
    if (held) return held;
    const file = this.file(projectId);
    if (!existsSync(file)) return null;
    const kept = JSON.parse(readFileSync(file, "utf8")) as TalkState;
    // Whoever drew or thought is gone with the daemon that was closed.
    for (const e of examplesOf(kept)) if (e.n === undefined) e.failed = true;
    if (kept.now) Object.assign(kept, { now: null, problem: "It was stopped before it was done." });
    // From before a talk ended with a plan.
    if (!kept.agreed && kept.understood && !kept.understood.steps) Object.assign(kept, { understood: null, problem: "Zoawu has learned to plan since then. Try again, and it goes on from here." });
    this.states.set(projectId, kept);
    return kept;
  }

  open = (projectId: string): boolean => {
    const state = this.state(projectId);
    return state !== null && !state.agreed && !state.left;
  };

  /** What was agreed to, once it was. The last talk comes first and counts most. */
  agreed(projectId: string): string | undefined {
    const state = this.state(projectId);
    if (!state?.agreed || !state.understood) return state?.before;
    return [agreedText(state.wish.ask, state.understood), state.before && `Agreed to earlier, about what the game held before:\n${state.before}`].filter(Boolean).join("\n\n").slice(0, MOST_BEFORE);
  }

  bring = (projectId: string, name: string, bytes: Buffer): string => keepPaper(this.root(projectId), HOME, name, bytes);

  begin(projectId: string, wish: Wish): void {
    this.free(projectId);
    const before = this.agreed(projectId);
    this.states.set(projectId, {
      now: null, since: 0, problem: null, wish, said: [{ at: Date.now(), who: "you", text: wish.ask, ...(wish.papers?.length && { papers: wish.papers }) }],
      asks: [], understood: null, enough: false, rounds: 0, pictures: 0, agreed: false, ...(before && { before }),
    });
    this.think(projectId);
  }

  /** An answer, a correction, or that it is enough. */
  say(projectId: string, { text, answers, enough }: z.infer<typeof SaySchema>): void {
    this.free(projectId);
    const state = this.need(projectId);
    const hear = (who: Line["who"], text: string) => state.said.push({ at: Date.now(), who, text });
    for (const { ask, answer } of answers) {
      hear("zoawu", ask);
      hear("you", answer);
    }
    if (text) hear("you", text);
    else if (enough) hear("you", "That is enough. The rest is up to you.");
    Object.assign(state, { asks: [], enough: enough || state.enough });
    this.think(projectId);
  }

  again(projectId: string): void {
    this.free(projectId);
    this.need(projectId);
    this.think(projectId);
  }

  /** Back to the game as it is, without a yes. */
  async leave(projectId: string): Promise<void> {
    const state = this.need(projectId);
    await this.stop(projectId);
    state.left = true;
    this.keep(projectId, state);
  }

  /** The yes. Answers with the room of the only tool, when that one shows how it gets on by itself. */
  agree(projectId: string): { room: string; of: string } | null {
    this.free(projectId);
    const state = this.need(projectId);
    if (!state.understood || state.asks.length) throw new OrchestratorError("TALK_NOT_DONE", "There is nothing to agree to yet.");
    const { title, steps, summary, points, mine } = state.understood;
    this.drawing.get(projectId)?.abort();
    state.agreed = true;
    this.keep(projectId, state);
    try {
      this.hands.begin(projectId, title, steps, { mind: state.wish.mind, ask: agreedText(state.wish.ask, { title, summary, points, mine }) });
    } catch (error) {
      state.agreed = false; // the yes can be given again
      this.keep(projectId, state);
      throw error;
    }
    const only = steps.length === 1 ? toolOf(steps[0]!.tool) : undefined;
    return only?.minds ? { room: only.room, of: steps[0]!.of } : null;
  }

  picture(projectId: string, n: string): { bytes: Buffer; type: string } {
    const file = /^\d{1,3}$/.test(n) && this.root(projectId).resolveRelative(`${HOME}/pictures/${n}`);
    if (!file || !existsSync(file)) throw new OrchestratorError("TALK_NOT_FOUND", "There is no such picture.");
    const bytes = readFileSync(file);
    return { bytes, type: kindOf(bytes) === "png" ? "image/png" : "image/jpeg" };
  }

  async stop(projectId?: string): Promise<void> {
    const of = <T>(all: Map<string, T>) => [...all].filter(([id]) => projectId === undefined || id === projectId).map(([, v]) => v);
    for (const end of of(this.drawing)) end.abort();
    const all = of(this.running);
    for (const { end } of all) end.abort();
    await Promise.race([Promise.all(all.map(({ over }) => over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  private root = (projectId: string): SafePathBroker => this.engine.getProjectPathBroker(projectId);
  private file = (projectId: string) => this.root(projectId).resolveRelative(`${HOME}/state.json`);
  private keep = (projectId: string, state: TalkState) => writeFileAtomicSync(this.file(projectId), JSON.stringify(state));
  private free(projectId: string): void {
    if (this.running.has(projectId)) throw new OrchestratorError("TALK_BUSY", "It is still thinking about what you said last.");
  }
  private need(projectId: string): TalkState {
    const state = this.state(projectId);
    if (!state || state.agreed || state.left) throw new OrchestratorError("TALK_NOT_OPEN", "Nothing is being talked about at the moment.");
    return state;
  }

  private think(projectId: string): void {
    this.drawing.get(projectId)?.abort();
    const state = this.need(projectId), end = new AbortController();
    Object.assign(state, { now: "thinks", since: Date.now(), problem: null });
    this.keep(projectId, state);
    const over = this.turn(projectId, state, end.signal)
      .catch((error: unknown) => {
        state.problem = end.signal.aborted ? "Stopped." : hidePaths(error instanceof Error ? error.message : String(error), [this.root(projectId).canonicalRoot]);
      })
      .then(() => {
        state.now = null;
        this.running.delete(projectId);
        this.keep(projectId, state);
      })
      .catch((error: unknown) => console.error(`The talk about ${projectId} could not be kept: ${hidePaths(String(error))}`));
    this.running.set(projectId, { end, over });
  }

  private async turn(projectId: string, state: TalkState, signal: AbortSignal): Promise<void> {
    const project = this.engine.getProject(projectId), { papers, ...rest } = state.wish;
    if (papers?.length) {
      state.now = "reads";
      const notes = await this.hands.read(project, state.wish, openPapers(this.root(projectId), HOME, papers), signal);
      signal.throwIfAborted();
      state.wish = { ...rest, ask: noted(rest.ask, notes) };
      Object.assign(state, { now: "thinks", since: Date.now() });
      this.keep(projectId, state);
    }
    const last = state.enough || state.rounds >= MOST_ROUNDS;
    let turn: Turn, faults: string[] = [];
    for (let i = 0; ; i++) {
      const box = this.hands.box(project);
      turn = await this.hands.think(project, state.wish, turnPrompt(box, state, faults), signal);
      signal.throwIfAborted();
      if (turn.questions.length && !last) break;
      if (!turn.understood) throw new Error("No usable answer came. Try it once more.");
      faults = planFaults(turn.understood.steps, box);
      if (!faults.length) break;
      if (i === MOST_REPAIRS) throw new Error(`The plan does not hold together: ${faults[0]} Try it once more, or say it in other words.`);
    }
    state.rounds++;
    if (turn.say) state.said.push({ at: Date.now(), who: "zoawu", text: turn.say });
    const wanted: Array<[Example, string]> = [];
    const example = (words: string) => {
      if (!words || !this.hands.draw) return {};
      const e: Example = {};
      wanted.push([e, words]);
      return { example: e };
    };
    // Whoever still asks has not understood yet.
    if (turn.questions.length && !last) {
      state.asks = turn.questions.map(({ ask, options }) => ({ ask, options: options.map(({ text, picture }) => ({ text, ...example(picture) })) }));
      state.understood = null;
    } else {
      const { picture, ...understood } = turn.understood!;
      state.understood = { ...understood, ...example(picture) };
    }
    this.illustrate(projectId, project, state, wanted);
  }

  /** The examples are drawn while the person reads. Nobody has to wait for them, and one that fails is left out. */
  private illustrate(projectId: string, project: Project, state: TalkState, wanted: ReadonlyArray<[Example, string]>): void {
    if (!wanted.length) return;
    const end = new AbortController();
    this.drawing.set(projectId, end);
    void Promise.all(wanted.slice(0, 4).map(async ([example, words]) => {
      try {
        const bytes = await this.hands.draw!(project, words, end.signal);
        end.signal.throwIfAborted();
        if (!bytes) throw new Error("Nobody draws.");
        kindOf(bytes);
        const n = ++state.pictures;
        writeFileAtomicSync(this.root(projectId).resolveRelative(`${HOME}/pictures/${n}`), bytes);
        example.n = n;
      } catch {
        example.failed = true;
      }
      this.keep(projectId, state);
    })).catch(() => undefined).finally(() => this.drawing.get(projectId) === end && this.drawing.delete(projectId));
    for (const [example] of wanted.slice(4)) example.failed = true;
  }
}

const examplesOf = (state: TalkState): Example[] => [...state.asks.flatMap((q) => q.options), ...(state.understood ? [state.understood] : [])].flatMap((o) => (o.example ? [o.example] : []));
