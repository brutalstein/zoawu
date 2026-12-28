import { hidePaths } from "../play/takes.js";

/** What somebody draws from words while the person does something else: places and people, two at a time. */
export interface Sketch {
  /** Who draws it. */
  by: string;
  waits: boolean;
  /** When it was begun. */
  since?: number;
  /** Seconds that it takes as a rule. */
  usual?: number;
  /** Which go of how many, for what is not drawn at once. */
  go?: [number, number];
  problem?: string;
  /** It is done, and this is what they say about it. */
  said?: string;
}

const HANDS = 2;

export class Easel {
  private readonly sketches = new Map<string, Sketch>();
  private readonly ends = new Map<Sketch, AbortController>();
  private readonly heard = new Map<string, Array<(sketch: Sketch | null) => void>>();
  private readonly queue: Array<() => Promise<void>> = [];
  private busy = 0;

  /** Nothing is begun twice at the same time. `work` answers with what there is to say about it. */
  begin(key: string, by: string, work: (signal: AbortSignal, goes: (go: number, of: number) => void) => Promise<string | void>, usual?: number): void {
    if (this.works(key)) return;
    const sketch: Sketch = { by, waits: true, ...(usual && { usual }) };
    this.sketches.set(key, sketch);
    this.queue.push(async () => {
      if (this.sketches.get(key) !== sketch) return; // taken back while it waited
      sketch.waits = false;
      sketch.since = Date.now();
      const end = new AbortController();
      this.ends.set(sketch, end);
      try {
        sketch.said = (await work(end.signal, (go, of) => void (sketch.go = [go, of]))) ?? "";
      } catch (error) {
        sketch.problem = hidePaths(error instanceof Error ? error.message : String(error));
      } finally {
        this.ends.delete(sketch);
        if (this.sketches.get(key) === sketch) this.tell(key, sketch);
      }
    });
    this.next();
  }

  /** What came of it, once it is done. Nothing when it was taken back. */
  async done(key: string): Promise<Sketch | null> {
    if (!this.works(key)) return this.of(key);
    return new Promise((resolve) => this.heard.set(key, [...(this.heard.get(key) ?? []), resolve]));
  }

  works(key: string): boolean {
    const sketch = this.sketches.get(key);
    return sketch !== undefined && sketch.problem === undefined && sketch.said === undefined;
  }

  of(key: string): Sketch | null {
    return this.sketches.get(key) ?? null;
  }

  /** Nobody wants it any more: whoever is at it stops, and what they say is not laid down. */
  drop(key: string): void {
    const sketch = this.sketches.get(key);
    if (sketch) this.ends.get(sketch)?.abort();
    this.sketches.delete(key);
    this.tell(key, null);
  }

  /** Stops every running or queued sketch that belongs to one project. */
  dropProject(projectId: string): void {
    const prefix = `${projectId}/`;
    for (const key of [...this.sketches.keys()]) if (key.startsWith(prefix)) this.drop(key);
  }

  /** The Studio closes: nobody is left to read an answer, and a mind may think for minutes. */
  close(): void {
    this.queue.length = 0;
    for (const key of [...this.sketches.keys()]) this.drop(key);
  }

  private tell(key: string, sketch: Sketch | null): void {
    const waiting = this.heard.get(key) ?? [];
    this.heard.delete(key);
    for (const hear of waiting) hear(sketch);
  }

  private next(): void {
    while (this.busy < HANDS && this.queue.length > 0) {
      this.busy++;
      void this.queue.shift()!().finally(() => {
        this.busy--;
        this.next();
      });
    }
  }
}
