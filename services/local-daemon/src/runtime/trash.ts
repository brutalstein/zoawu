import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync } from "@zoawu/core";

export interface Thing {
  what: "place" | "person" | "scene" | "model" | "mission";
  /** The name it has in the project. */
  of: string;
  /** The name that is shown. */
  name: string;
}
export interface Removed extends Thing {
  id: string;
  at: string;
}

const HOME = ".zoawu-trash";
const TRIES = 40;
const WAIT_MS = 500;

/**
 * What somebody took out of a game. It lies in the game's own folder under the path it had, until it is
 * brought back or thrown away for good.
 */
export class Trash {
  /** Files that an editor still holds follow later. */
  private readonly moving = new Map<string, Promise<void>>();

  /** `files`: paths in the project, the one it is known by first. That one goes at once, the others when `free` says so. */
  put(root: SafePathBroker, thing: Thing, files: readonly string[], free: Promise<void> = Promise.resolve()): Removed {
    const removed: Removed = { ...thing, id: `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, at: new Date().toISOString() };
    const folder = root.resolveRelative(`${HOME}/${removed.id}`);
    mkdirSync(folder, { recursive: true });
    writeFileAtomicSync(root.resolveRelative(`${HOME}/.gitignore`), "*\n");
    writeFileAtomicSync(path.join(folder, "thing.json"), JSON.stringify({ ...removed, files }));
    const [first, ...rest] = files;
    try {
      move(root.resolveRelative(first!), root.resolveRelative(`${HOME}/${removed.id}/files/${first}`));
    } catch (error) {
      rmSync(folder, { recursive: true, force: true });
      throw error;
    }
    const later = free.then(async () => {
      for (const file of rest) {
        for (let tries = 0; tries < TRIES && existsSync(root.resolveRelative(file)); tries++) {
          try {
            move(root.resolveRelative(file), root.resolveRelative(`${HOME}/${removed.id}/files/${file}`));
          } catch {
            await sleep(WAIT_MS); // an editor has it open; what cannot be moved in the end stays where it is
          }
        }
      }
    });
    this.moving.set(removed.id, later.finally(() => this.moving.delete(removed.id)));
    return removed;
  }

  list(root: SafePathBroker): Removed[] {
    const home = root.resolveRelative(HOME);
    return (existsSync(home) ? readdirSync(home) : [])
      .filter((id) => existsSync(path.join(home, id, "thing.json")))
      .map((id) => {
        const { files: _files, ...removed } = this.read(root, id);
        return removed;
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  async bringBack(root: SafePathBroker, id: string): Promise<Removed> {
    const { files, ...removed } = this.read(root, id);
    await this.moving.get(id);
    const there = files.filter((file) => existsSync(root.resolveRelative(`${HOME}/${id}/files/${file}`)));
    if (there.some((file) => existsSync(root.resolveRelative(file)))) {
      throw new OrchestratorError("NAME_TAKEN", `There is something new under the name of ${removed.name} now. Remove that first, then bring this back.`);
    }
    // What it is known by comes last: until then it is still here, and can be asked for again.
    for (const file of there.toReversed()) move(root.resolveRelative(`${HOME}/${id}/files/${file}`), root.resolveRelative(file));
    rmSync(root.resolveRelative(`${HOME}/${id}`), { recursive: true, force: true });
    return removed;
  }

  /** For good. */
  async forget(root: SafePathBroker, id: string): Promise<void> {
    this.read(root, id);
    await this.moving.get(id);
    rmSync(root.resolveRelative(`${HOME}/${id}`), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /** Everything is where it belongs. */
  async settled(id?: string): Promise<void> {
    if (id !== undefined) await this.moving.get(id);
    else await Promise.all(this.moving.values());
  }

  private read(root: SafePathBroker, id: string): Removed & { files: string[] } {
    const file = /^[a-z0-9]+-[a-f0-9]{6}$/.test(id) ? root.resolveRelative(`${HOME}/${id}/thing.json`) : undefined;
    if (!file || !existsSync(file)) throw new OrchestratorError("NOT_FOUND", "This is not among the removed things any more.");
    return JSON.parse(readFileSync(file, "utf8")) as Removed & { files: string[] };
  }
}

function move(from: string, to: string) {
  mkdirSync(path.dirname(to), { recursive: true });
  renameSync(from, to);
}
