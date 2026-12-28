export interface Step {
  id: string;
  label: string;
  is: "done" | "now" | "later" | "bad";
  /** What is said of it at the moment. */
  note?: string | undefined;
  since?: number | undefined;
  /** Seconds that it takes as a rule. */
  usual: number;
  /** How much of it is done, from 0 to 1, when that was counted and need not be guessed. */
  part?: number | undefined;
  /** Those that it waits for. Without them it waits for all that stand before it. */
  after?: readonly string[] | undefined;
}

const gone = ({ since }: Step, at: number) => (since === undefined ? 0 : Math.max(0, at - since) / 1000);

/** How far it is, in percent, from what the steps take as a rule. A step that takes longer comes closer to its end and never passes it. */
export function howFar(steps: readonly Step[], at: number): number {
  const all = steps.reduce((sum, s) => sum + s.usual, 0);
  const done = steps.reduce((sum, s) => {
    if (s.is === "later") return sum;
    if (s.is !== "now") return sum + s.usual;
    return sum + s.usual * (s.part ?? 0.95 * (1 - Math.exp((-1.5 * gone(s, at)) / s.usual)));
  }, 0);
  return all ? Math.min(99, Math.floor((done / all) * 100)) : 0;
}

/** Seconds until all is done, as far as one can tell. What is done at the same time counts once. */
export function leftOf(steps: readonly Step[], at: number): number {
  const rest = (s: Step) => {
    if (s.is === "later") return s.usual;
    if (s.is !== "now") return 0;
    // What was counted tells the pace of this very time, once there is enough of it.
    return s.part !== undefined && s.part > 0.05 ? (gone(s, at) * (1 - s.part)) / s.part : Math.max(s.usual - gone(s, at), s.usual * 0.1);
  };
  const ends = new Map<string, number>();
  const end = (s: Step, i: number): number => {
    const known = ends.get(s.id);
    if (known !== undefined) return known;
    ends.set(s.id, 0); // whoever waits for themselves is not waited for
    const before = s.is === "later" ? steps.map((o, n) => [o, n] as const).filter(([o, n]) => (s.after ? s.after.includes(o.id) : n < i)) : [];
    const is = rest(s) + Math.max(0, ...before.map(([o, n]) => end(o, n)));
    ends.set(s.id, is);
    return is;
  };
  return Math.max(0, ...steps.map(end));
}

/** A step without a count that takes much longer than it does as a rule. */
export const slow = (steps: readonly Step[], at: number): boolean => steps.some((s) => s.is === "now" && s.part === undefined && gone(s, at) > s.usual * 1.5);

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function sayLeft(steps: readonly Step[], at: number): string {
  if (slow(steps, at)) return "takes longer than usual, and goes on";
  const minutes = Math.round(leftOf(steps, at) / 60);
  return minutes < 1 ? "less than a minute left" : `about ${minutes} min left`;
}
