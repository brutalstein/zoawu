export interface Step {
  id: string;
  label: string;
  is: "done" | "now" | "later" | "bad";
  /** What is said of it at the moment. */
  note?: string | undefined;
  since?: number | undefined;
  /** Seconds that it takes as a rule. */
  usual: number;
}

/** How far it is, in percent, from what the steps take as a rule. A step that takes longer comes closer to its end and never passes it. */
export function howFar(steps: readonly Step[], at: number): number {
  const all = steps.reduce((sum, s) => sum + s.usual, 0);
  const done = steps.reduce((sum, s) => {
    if (s.is === "later") return sum;
    if (s.is !== "now") return sum + s.usual;
    return s.since === undefined ? sum : sum + s.usual * 0.95 * (1 - Math.exp((-1.5 * Math.max(0, at - s.since)) / 1000 / s.usual));
  }, 0);
  return all ? Math.min(99, Math.floor((done / all) * 100)) : 0;
}
