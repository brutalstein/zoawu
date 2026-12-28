import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { Project } from "@zoawu/contracts";
import { OrchestratorError, writeFileAtomicSync, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { z } from "zod";
import type { Wish } from "../play/play.js";
import { hidePaths } from "../play/takes.js";
import { planFaults, StepSchema, toolboxText, toolOf, waitsFor, type PlanStep, type Toolbox } from "./toolbox.js";

/** How whoever wrote the plan goes on after seeing what came of it. */
export const LookSchema = z.object({
  say: z.string().trim().max(600).describe("one or two short sentences to the person, in their language: what stands now, and what you do about what is missing"),
  rest: z.array(StepSchema).describe("every step that is still to be done, whole; empty when what was agreed to is there"),
});
export type Look = z.infer<typeof LookSchema>;

export interface MadeStep extends PlanStep {
  is: "waits" | "works" | "done" | "failed" | "left";
  /** When it began, and how long it took. */
  since?: number;
  seconds?: number;
  /** What the tool said about it, or why it did not work. */
  note?: string;
  /** The id that its tool gave to what came out, when it is another one than was planned. */
  made?: string;
}
export interface MakingState {
  now: "works" | "looks" | null;
  problem: string | null;
  title: string;
  wish: Wish;
  steps: MadeStep[];
  said: string[];
  /** How often whoever wrote the plan has looked at it since the person last said go. */
  looks: number;
  /** The person has seen how it ended. */
  seen: boolean;
}

export interface MakingHands {
  /** Has one step done by its tool and answers with what there is to say about it. `again`: it was begun before. */
  work(project: Project, step: MadeStep, on: { wish: Wish; signal: AbortSignal; again: boolean; made: (id: string) => string }): Promise<{ said: string; made?: string }>;
  /** How far a tool is at this moment, in a few words. */
  doing?(projectId: string, step: MadeStep): string | undefined;
  look(project: Project, wish: Wish, prompt: string, signal: AbortSignal): Promise<Look>;
  box(project: Project): Toolbox;
}

const HOME = "making";
const MOST_LOOKS = 3;
const MOST_REPAIRS = 2;
const STOP_MS = 5_000;
const CUT = "It was stopped before it was done.";

/** What of a plan is told to a mind: its own words, and what came of them. */
const told = ({ id, tool, of, name, ask, takes, after, is, note, made }: MadeStep) => JSON.stringify({ id, tool, of: made ?? of, name, ask, takes, after, is, ...(note && { note }) });

export const lookPrompt = (box: Toolbox, { wish, steps }: Pick<MakingState, "wish" | "steps">, faults: readonly string[] = [], last?: Look): string => [
  "You planned a game and had it made with tools. Look at what came of it, as the one who answers for the game, and decide how it goes on.",
  `What the person agreed to:\n${wish.ask}`,
  toolboxText(box),
  `The steps until now, with what their tools said:\n${steps.map(told).join("\n")}`,
  `- rest holds what is still to be done and takes the place of every step that is not done. Is all there that was agreed to, rest is empty.
- What failed is tried in another way: another order, another tool, a smaller part, or without it when the game is whole without it. The same step with the same words fails again. Lies the cause outside, such as a program that is missing or a subscription that is used up, take that step out and say so.
- Add only what is needed for what was agreed to. No new ideas, people or scenes.
- A step that is done keeps its id; a new one needs an id that no other has.`,
  faults.length && `Your last answer was:\n${JSON.stringify(last)}\n\nIt cannot be carried out:\n${faults.map((f) => `- ${f}`).join("\n")}`,
].filter(Boolean).join("\n\n");

/** Carries out the plan that a mind wrote and the person agreed to: what does not wait for something else goes on at the same time. It stays on disk. */
export class Makings {
  private readonly running = new Map<string, { end: AbortController; over: Promise<void> }>();
  private readonly states = new Map<string, MakingState>();

  constructor(private readonly engine: ZoawuEngine, private readonly hands: MakingHands) {}

  busy = (projectId: string): boolean => this.running.has(projectId);

  state(projectId: string): MakingState | null {
    const held = this.states.get(projectId);
    if (held) return held;
    const file = this.file(projectId);
    if (!existsSync(file)) return null;
    const kept = JSON.parse(readFileSync(file, "utf8")) as MakingState;
    if (kept.now) {
      Object.assign(kept, { now: null, problem: CUT });
      rest(kept);
    }
    this.states.set(projectId, kept);
    return kept;
  }

  /** The person has not seen the end of it. A single tool that puts things right by itself shows all that in its own room. */
  open = (projectId: string): boolean => {
    const state = this.state(projectId);
    return state !== null && !state.seen && !(state.steps.length === 1 && toolOf(state.steps[0]!.tool)?.minds);
  };

  doing = (projectId: string, id: string): string | undefined => {
    const step = this.state(projectId)?.steps.find((s) => s.id === id);
    return step && this.hands.doing?.(projectId, step);
  };

  begin(projectId: string, title: string, steps: readonly PlanStep[], wish: Wish): void {
    this.free(projectId);
    this.states.set(projectId, { now: null, problem: null, title, wish, steps: steps.map((s) => ({ ...s, is: "waits" })), said: [], looks: 0, seen: false });
    this.start(projectId);
  }

  /** Goes on with what is not done. */
  again(projectId: string): void {
    this.free(projectId);
    const state = this.need(projectId);
    state.looks = 0;
    for (const step of state.steps) if (step.is === "failed") step.is = "waits";
    this.start(projectId);
  }

  /** The person goes on to the game. What is not done stays undone, and what is there stays. */
  async leave(projectId: string): Promise<void> {
    await this.stop(projectId);
    const state = this.need(projectId);
    for (const step of state.steps) if (step.is !== "done") step.is = "left";
    Object.assign(state, { now: null, problem: null, seen: true });
    this.keep(projectId, state);
  }

  async stop(projectId?: string): Promise<void> {
    const all = [...this.running].filter(([id]) => projectId === undefined || id === projectId).map(([, run]) => run);
    for (const { end } of all) end.abort();
    await Promise.race([Promise.all(all.map(({ over }) => over)), sleep(STOP_MS, undefined, { ref: false })]);
  }

  private root = (projectId: string): SafePathBroker => this.engine.getProjectPathBroker(projectId);
  private file = (projectId: string) => this.root(projectId).resolveRelative(`${HOME}/state.json`);
  private keep = (projectId: string, state: MakingState) => writeFileAtomicSync(this.file(projectId), JSON.stringify(state));
  private plain = (projectId: string, error: unknown) => hidePaths(error instanceof Error ? error.message : String(error), [this.root(projectId).canonicalRoot]);
  private free(projectId: string): void {
    if (this.busy(projectId)) throw new OrchestratorError("MAKING_BUSY", "This game is being made at the moment. Wait until it is done, or stop it first.");
  }
  private need(projectId: string): MakingState {
    const state = this.state(projectId);
    if (!state) throw new OrchestratorError("MAKING_NOT_FOUND", "Nothing was planned for this game yet.");
    return state;
  }

  private start(projectId: string): void {
    const state = this.need(projectId), end = new AbortController();
    Object.assign(state, { now: "works", problem: null });
    this.keep(projectId, state);
    const over = this.go(projectId, state, end.signal)
      .catch((error: unknown) => void (state.problem = this.plain(projectId, error)))
      .then(() => {
        if (end.signal.aborted) state.problem = "Stopped.";
        state.now = null;
        rest(state);
        this.running.delete(projectId);
        this.keep(projectId, state);
      })
      .catch((error: unknown) => console.error(`The making of ${projectId} could not be kept: ${hidePaths(String(error))}`));
    this.running.set(projectId, { end, over });
  }

  private async go(projectId: string, state: MakingState, signal: AbortSignal): Promise<void> {
    const project = this.engine.getProject(projectId);
    for (;;) {
      await this.through(projectId, project, state, signal);
      if (signal.aborted) return;
      const failed = state.steps.filter((s) => s.is === "failed"), stuck = failed.find((s) => toolOf(s.tool)?.minds);
      // Such a tool has tried again by itself. How it goes on is said in its room.
      if (stuck) return void (state.problem = `${stuck.name}: ${stuck.note}`);
      if (!failed.length && state.steps.length === 1) return;
      if (state.looks >= MOST_LOOKS) return void (failed[0] && (state.problem = `${failed[0].name}: ${failed[0].note}`));
      state.now = "looks";
      state.looks++;
      this.keep(projectId, state);
      let look: Look;
      try {
        look = await this.look(project, state, signal);
      } catch (error) {
        // What is made is not worse because nobody could look at it.
        if (failed[0] && !signal.aborted) state.problem = `${failed[0].name}: ${failed[0].note}`;
        else if (!signal.aborted) state.said.push(`Nobody could look at the whole: ${this.plain(projectId, error)}`);
        return;
      }
      if (look.say) state.said.push(look.say);
      for (const step of state.steps) if (step.is !== "done") step.is = "left";
      if (!look.rest.length) return;
      // A step that comes back under its name is the same one, said in other words.
      state.steps = [...state.steps.filter((s) => s.is === "done" || !look.rest.some((r) => r.id === s.id)), ...look.rest.map((s): MadeStep => ({ ...s, is: "waits" }))];
      state.now = "works";
      this.keep(projectId, state);
    }
  }

  private async look(project: Project, state: MakingState, signal: AbortSignal): Promise<Look> {
    const done = state.steps.filter((s) => s.is === "done");
    let faults: string[] = [], last: Look | undefined;
    for (let i = 0; ; i++) {
      const box = this.hands.box(project);
      last = await this.hands.look(project, state.wish, lookPrompt(box, state, faults, last), signal);
      signal.throwIfAborted();
      faults = planFaults(last.rest, box, done);
      if (!faults.length) return last;
      if (i === MOST_REPAIRS) throw new Error(`The new plan does not hold together: ${faults[0]}`);
    }
  }

  /** Does everything that can be done, and ends when nothing more can begin. */
  private async through(projectId: string, project: Project, state: MakingState, signal: AbortSignal): Promise<void> {
    const at = new Map<string, Promise<void>>(), plan = state.steps.filter((s) => s.is !== "left");
    const done = (id: string) => plan.some((s) => s.id === id && s.is === "done");
    for (;;) {
      for (const step of plan) {
        if (signal.aborted || step.is !== "waits" || !waitsFor(step, plan).every(done)) continue;
        at.set(step.id, this.step(projectId, project, state, step, signal).finally(() => at.delete(step.id)));
      }
      if (!at.size) return;
      await Promise.race(at.values());
    }
  }

  private async step(projectId: string, project: Project, state: MakingState, step: MadeStep, signal: AbortSignal): Promise<void> {
    const again = step.since !== undefined;
    Object.assign(step, { is: "works", since: Date.now(), note: undefined, seconds: undefined });
    this.keep(projectId, state);
    try {
      const { said, made } = await this.hands.work(project, step, { wish: state.wish, signal, again, made: (id) => state.steps.find((s) => s.made && (s.of === id || s.id === id))?.made ?? id });
      signal.throwIfAborted();
      Object.assign(step, { is: "done", note: said, seconds: Math.round((Date.now() - step.since!) / 1000), ...(made && { made }) });
    } catch (error) {
      Object.assign(step, { is: signal.aborted ? "waits" : "failed", note: signal.aborted ? undefined : this.plain(projectId, error) });
    }
    this.keep(projectId, state);
  }
}

/** Nothing is at work any more: what was not done waits for the next go. What failed says so until then. */
function rest(state: MakingState): void {
  for (const step of state.steps) if (step.is === "works") step.is = "waits";
}
