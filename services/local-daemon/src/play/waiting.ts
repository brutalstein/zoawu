import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicSync } from "@zoawu/core";
import type { Wish } from "./play.js";

/** Two wishes that are done in one go. The later one says who does it. */
export const joined = (a: Wish, b: Wish): Wish => {
  const papers = [...(a.papers ?? []), ...(b.papers ?? [])];
  return { ask: `${a.ask}\n${b.ask}`, mind: b.mind, ...(papers.length && { papers }) };
};

/** What was asked for while something else was being made. It lies in a file, so that it is still there when the daemon ends in the middle. */
export class Waiting {
  private closing = false;

  constructor(private readonly fileOf: (projectId: string, id: string) => string) {}

  has = (projectId: string, id: string): boolean => existsSync(this.fileOf(projectId, id));

  add(projectId: string, id: string, wish: Wish): void {
    const before = this.read(projectId, id), file = this.fileOf(projectId, id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(before ? joined(before, wish) : wish));
  }

  /** Hands it out to be done now. A daemon that is about to end does nothing new. */
  take(projectId: string, id: string): Wish | undefined {
    if (this.closing) return undefined;
    const wish = this.read(projectId, id);
    this.drop(projectId, id);
    return wish;
  }

  /** Nobody wants it any more. What the end of the daemon cuts short is still wanted. */
  drop(projectId: string, id: string): void {
    if (!this.closing) rmSync(this.fileOf(projectId, id), { force: true });
  }

  close(): void {
    this.closing = true;
  }

  private read(projectId: string, id: string): Wish | undefined {
    try {
      const wish = JSON.parse(readFileSync(this.fileOf(projectId, id), "utf8")) as Wish;
      return typeof wish.ask === "string" && typeof wish.mind?.tool === "string" ? wish : undefined;
    } catch {
      return undefined; // nothing waits, or nobody can read it
    }
  }
}
