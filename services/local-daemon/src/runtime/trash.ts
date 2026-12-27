import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync } from "@zoawu/core";

export interface Thing {
  what: "place" | "person" | "scene" | "model" | "mission" | "design";
  /** The name it has in the project. */
  of: string;
  /** The name that is shown. */
  name: string;
}
export interface Removed extends Thing {
  id: string;
  at: string;
}
interface FileIdentity {
  dev: string;
  ino: string;
  birth: string;
  dir: boolean;
}
type TrashEntry = Removed & { files: readonly string[]; pending?: boolean; identities?: Record<string, FileIdentity | null> };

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
  /** Items being restored or deleted right now, so the two cannot race on resume(). */
  private readonly busy = new Set<string>();

  constructor(private readonly tries = TRIES, private readonly waitMs = WAIT_MS) {}

  /** `files`: paths in the project, the one it is known by first. That one goes at once, the others when `free` says so. */
  put(root: SafePathBroker, thing: Thing, files: readonly string[], free: Promise<void> = Promise.resolve()): Removed {
    const removed: Removed = { ...thing, id: `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, at: new Date().toISOString() };
    const folder = root.resolveRelative(`${HOME}/${removed.id}`);
    mkdirSync(folder, { recursive: true });
    writeFileAtomicSync(root.resolveRelative(`${HOME}/.gitignore`), "*\n");
    const identities = Object.fromEntries(files.slice(1).map((file) => [file, identityOf(root.resolveRelative(file))]));
    const entry: TrashEntry = { ...removed, files, identities, pending: true };
    writeFileAtomicSync(root.resolveRelative(`${HOME}/${removed.id}/thing.json`), JSON.stringify(entry));
    const [first] = files;
    try {
      move(root.resolveRelative(first!), root.resolveRelative(`${HOME}/${removed.id}/files/${first}`));
    } catch (error) {
      rmSync(folder, { recursive: true, force: true });
      throw error;
    }
    this.resume(root, entry, free);
    return removed;
  }

  private resume(root: SafePathBroker, entry: TrashEntry, free?: Promise<void>): Promise<void> | undefined {
    if (!entry.pending) return;
    const { id } = entry;
    const running = this.moving.get(id);
    if (running) return running;
    const finish = async () => {
      const primary = root.resolveRelative(entry.files[0]!);
      for (const file of entry.files.slice(1)) {
        const from = root.resolveRelative(file);
        const to = root.resolveRelative(`${HOME}/${id}/files/${file}`);
        const expected = entry.identities?.[file];
        for (let tries = 0; !existsSync(to) && existsSync(from); tries++) {
          if (existsSync(primary)) break;
          if (entry.identities && !sameIdentity(expected, identityOf(from))) break;
          try {
            move(from, to);
          } catch (error) {
            if (tries === this.tries - 1) throw error;
            await sleep(this.waitMs);
          }
        }
      }
      writeFileAtomicSync(root.resolveRelative(`${HOME}/${id}/thing.json`), JSON.stringify({ ...entry, pending: false }));
    };
    const moving = (free ? free.then(finish) : finish()).finally(() => this.moving.delete(id));
    this.moving.set(id, moving);
    void moving.catch(() => {}); // The journal stays pending so the next attempt can finish.
    return moving;
  }

  list(root: SafePathBroker): Removed[] {
    const home = root.resolveRelative(HOME);
    return (existsSync(home) ? readdirSync(home) : [])
      .filter((id) => existsSync(path.join(home, id, "thing.json")))
      .flatMap((id) => {
        let entry: TrashEntry;
        try {
          entry = this.read(root, id);
        } catch {
          return []; // one that cannot be read does not take the others out of sight
        }
        if (!this.started(root, entry)) return [];
        this.resume(root, entry);
        const { files: _files, pending: _pending, identities: _identities, ...removed } = entry;
        return [removed];
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  async bringBack(root: SafePathBroker, id: string): Promise<Removed> {
    const entry = this.read(root, id);
    if (!this.started(root, entry)) throw new OrchestratorError("NOT_FOUND", "This is not among the removed things any more.");
    const folder = root.resolveRelative(`${HOME}/${id}`);
    if (this.busy.has(folder)) throw new OrchestratorError("TRASH_BUSY", "This removed item is already being restored or deleted.");
    this.busy.add(folder);
    try {
      await this.resume(root, entry);
      const fresh = this.read(root, id);
      const { files, pending: _pending, identities: _identities, ...removed } = fresh;
      const there = files.filter((file) => existsSync(root.resolveRelative(`${HOME}/${id}/files/${file}`)));
      if (there.length === 0) throw new OrchestratorError("NOT_FOUND", "This is not among the removed things any more.");
      if (there.some((file) => existsSync(root.resolveRelative(file)))) {
        throw new OrchestratorError("NAME_TAKEN", `There is something new under the name of ${removed.name} now. Remove that first, then bring this back.`);
      }
      // What it is known by comes last: until then it is still here, and can be asked for again.
      for (const file of there.toReversed()) move(root.resolveRelative(`${HOME}/${id}/files/${file}`), root.resolveRelative(file));
      rmSync(folder, { recursive: true, force: true });
      return removed;
    } finally {
      this.busy.delete(folder);
    }
  }

  /** For good. */
  async forget(root: SafePathBroker, id: string): Promise<void> {
    const entry = this.read(root, id);
    if (!this.started(root, entry)) throw new OrchestratorError("NOT_FOUND", "This is not among the removed things any more.");
    const folder = root.resolveRelative(`${HOME}/${id}`);
    if (this.busy.has(folder)) throw new OrchestratorError("TRASH_BUSY", "This removed item is already being restored or deleted.");
    this.busy.add(folder);
    try {
      await this.resume(root, entry);
      this.read(root, id);
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } finally {
      this.busy.delete(folder);
    }
  }

  /** Everything is where it belongs. */
  async settled(id?: string): Promise<void> {
    if (id !== undefined) await this.moving.get(id);
    else await Promise.all(this.moving.values());
  }

  private started(root: SafePathBroker, entry: TrashEntry): boolean {
    return !entry.pending || existsSync(root.resolveRelative(`${HOME}/${entry.id}/files/${entry.files[0]}`));
  }

  private read(root: SafePathBroker, id: string): TrashEntry {
    const file = /^[a-z0-9]+-[a-f0-9]{6}$/.test(id) ? root.resolveRelative(`${HOME}/${id}/thing.json`) : undefined;
    if (!file || !existsSync(file)) throw new OrchestratorError("NOT_FOUND", "This is not among the removed things any more.");
    return { ...JSON.parse(readFileSync(file, "utf8")) as TrashEntry, id };
  }
}

function identityOf(filePath: string): FileIdentity | null {
  const info = lstatSync(filePath, { bigint: true, throwIfNoEntry: false });
  if (!info) return null;
  return { dev: info.dev.toString(), ino: info.ino.toString(), birth: info.birthtimeNs.toString(), dir: info.isDirectory() };
}

function sameIdentity(a: FileIdentity | null | undefined, b: FileIdentity | null): boolean {
  return Boolean(a && b && a.dev === b.dev && a.ino === b.ino && a.dir === b.dir && (process.platform === "linux" || a.birth === b.birth));
}

function move(from: string, to: string) {
  mkdirSync(path.dirname(to), { recursive: true });
  renameSync(from, to);
}
