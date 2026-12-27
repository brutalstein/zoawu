export type Part = "loads" | "draws" | "saves" | "cuts" | "rough" | "fine" | "solid" | "paints" | "joins";
/** A part of the work of a program: what it writes when it begins, and the seconds it took on a laptop with an RTX 5070 of 8 GB. */
interface Stage {
  part: Part;
  begins?: RegExp;
  s: number;
}

const drawing = (s: number): Stage[] => [{ part: "loads", s: 6 }, { part: "draws", begins: /sampling started/, s }, { part: "saves", begins: /sampl\w* completed/, s: 3 }];
/** A program online says nothing while it draws, so the number only creeps. */
export const ONLINE: Stage[] = [{ part: "draws", s: 45 }];
export const DRAWING = drawing(16);
export const CHANGING = drawing(11);
export const SHAPING: Stage[] = [
  { part: "cuts", s: 25 },
  { part: "rough", begins: /^\[3\//, s: 20 },
  { part: "rough", begins: /^\[4\//, s: 25 },
  { part: "fine", begins: /-> quantized/, s: 100 },
  { part: "solid", begins: /^\[5\//, s: 65 },
  { part: "paints", begins: /^\[6\//, s: 130 },
  { part: "joins", begins: /^\[7\//, s: 240 },
];
/** Measured on a chest full of rivets. */
const BEST_S = [17, 70, 140, 835, 145, 75, 650];
export const SHAPING_BEST: Stage[] = SHAPING.map((stage, i) => ({ ...stage, s: BEST_S[i]! }));

/** How far a program is, read from what it writes. Where it is silent for long, the number still creeps, but never past the part that it is in. */
export class Progress {
  private at = 0;
  private from = 0;
  private to = 1;
  private since: number;
  private readonly began: number;

  constructor(private readonly stages: readonly Stage[], private readonly clock: () => number = Date.now) {
    this.began = this.since = clock();
  }

  readonly hear = (line: string): void => {
    const next = this.stages.findIndex(({ begins }, i) => i > this.at && begins?.test(line));
    // "3/12   24.4s" and "3/8 - 1.8s/it": what follows tells that the second number is there as a whole.
    const step = /(\d+)\/(\d+)(?: - |\s+[\d.]+s)/.exec(line);
    if (next > 0) [this.at, this.from, this.to] = [next, 0, 1];
    else if (step && this.stages[this.at]!.begins) [this.from, this.to] = [Number(step[1]) / Number(step[2]), Math.min(1, (Number(step[1]) + 1) / Number(step[2]))];
    else return;
    this.since = this.clock();
  };

  /** `done` from 0 to 1, `left` in seconds. */
  now(): { part: Part; done: number; left: number } {
    const { part, s } = this.stages[this.at]!, sum = (stages: readonly Stage[]) => stages.reduce((all, stage) => all + stage.s, 0);
    const all = sum(this.stages), span = this.to - this.from;
    const crept = span && span * (1 - Math.exp((-1.5 * (this.clock() - this.since)) / 1000 / (span * s)));
    const done = Math.min(0.99, (sum(this.stages.slice(0, this.at)) + s * (this.from + crept)) / all);
    // This computer may be quicker or slower than the one that was measured. Early on that cannot be told yet.
    const took = (this.clock() - this.began) / 1000, whole = done > 0.1 ? took / done : all;
    return { part, done, left: Math.round(whole * (1 - done)) };
  }
}
