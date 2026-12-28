import { hidePaths } from "../play/takes.js";

/** What somebody draws from words while the person does something else: places and people, two at a time. */
export interface Sketch {
  /** Who draws it. */
  by: string;
  waits: boolean;
  /** When it was begun. */
  since?: number;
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
  private readonly queue: Array<() => Promise<void>> = [];
  private busy = 0;

  /** Nothing is begun twice at the same time. `work` answers with what there is to say about it. */
  begin(key: string, by: string, work: (signal: AbortSignal, goes: (go: number, of: number) => void) => Promise<string | void>): void {
    if (this.works(key)) return;
    const sketch: Sketch = { by, waits: true };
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
      }
    });
    this.next();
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
