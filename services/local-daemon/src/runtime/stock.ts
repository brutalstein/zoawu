import { existsSync, readdirSync, statSync } from "node:fs";
import { lstat, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Stock, StockItem } from "@zoawu/contracts";
import { OrchestratorError, SafePathBroker } from "@zoawu/core";
import { OLLAMA, packsOf, playBook } from "@zoawu/engine-adapters";
import { KITS } from "./kits.js";
import { musicProgram, program, type Tools } from "./tools.js";

const FRESH_MS = 10 * 60_000;
const HANDS = 16;
/** Folders that the engine makes in every project, and what Zoawu itself has made. None of them came as a pack. */
const NO_PACK = /^(?:_|\.|(?:Collections|Developers|Movies|Zoawu\w*)$)/;
const GOING = ".going-";

interface Size {
  /** What becomes free when the folder goes. */
  bytes: number;
  /** What a game holds as well: a pack is linked into a game, so the disk keeps it until the game goes too. */
  shared: number;
}

/** What lies in a folder. A link counts nothing: what it leads to lies elsewhere. */
export async function sizeOf(folder: string): Promise<Size> {
  const size = { bytes: 0, shared: 0 }, open = [folder];
  if ((await lstat(folder)).isSymbolicLink()) return size;
  const work = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) open.push(at);
      else if (entry.isFile()) {
        const file = await lstat(at).catch(() => undefined); // it may just have gone
        if (file) size[file.nlink > 1 ? "shared" : "bytes"] += file.size;
      }
    }
  };
  while (open.length) await Promise.all(open.splice(0, HANDS).map(work));
  return size;
}

interface Thing extends Omit<StockItem, "bytes" | "shared"> {
  size: Size | (() => string);
  remove(): Promise<void>;
}

/** What Zoawu keeps on this computer beside the games, how much room it takes, and how it goes. */
export class StockRoom {
  private readonly sizes = new Map<string, { at: number; stamp?: string; size?: Size }>();
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly homeDir: string, private readonly tools: Tools) {}

  async list(): Promise<Stock> {
    const things = await this.things();
    const items = things.map(({ remove: _, size, ...thing }) => ({ ...thing, ...((typeof size === "function" ? this.measured(size(), thing.kind === "program") : size) ?? { bytes: null, shared: null }) }));
    const programs = Object.fromEntries(this.tools.folders().map(([id, folder]) => [id, this.measured(folder)]).flatMap(([id, size]) => (size ? [[id, (size as Size).bytes + (size as Size).shared]] : [])));
    for (const item of items) if (item.kind === "program" && item.bytes !== null) programs[item.id.slice("program.".length)] = item.bytes + (item.shared ?? 0);
    return { items, programs, measuring: [...this.sizes.values()].some((s) => !s.size) };
  }

  /** Takes one thing off the disk. Only a person's click calls it, and only what `list` names can go. */
  async remove(id: string): Promise<Stock> {
    const thing = (await this.things()).find((t) => t.id === id);
    if (!thing) throw new OrchestratorError("STOCK_NOT_FOUND", "This is not on the computer any more.");
    await thing.remove();
    return this.list();
  }

  /** Big folders take a while: the first call answers nothing and begins, one folder after the other. */
  private measured(folder: string, changes = false): Size | undefined {
    const known = this.sizes.get(folder);
    const info = changes && statSync(folder, { throwIfNoEntry: false });
    const stamp = info ? `${info.dev}:${info.ino}:${info.mtimeMs}` : undefined;
    const same = known?.stamp === stamp ? known : undefined;
    if (same && (!same.size || Date.now() - same.at < FRESH_MS)) return same.size;
    const next = { at: Date.now(), ...(stamp !== undefined && { stamp }), ...(same?.size && { size: same.size }) };
    this.sizes.set(folder, next);
    this.turn = this.turn.then(async () => {
      const size = await sizeOf(folder).catch(() => ({ bytes: 0, shared: 0 }));
      if (this.sizes.get(folder) === next) this.sizes.set(folder, { ...next, at: Date.now(), size });
    });
    return same?.size;
  }

  private async things(): Promise<Thing[]> {
    return [...this.programs(), ...this.downloads(), ...this.packs(), ...(await models())];
  }

  private programs(): Thing[] {
    const of = [
      ["voice", "Voice studio", "Spoken lines are recorded with it."],
      ["ear", "Speech check", "Listens to recorded lines and finds words that went wrong."],
      ["music", "Music studio", "Missions get their music from it."],
      ["effects", "Sound effects", "Traps and switches get sounds of their own from it."],
      ["pictures", "Pictures", "Draws pictures."],
      ["shapes", "Shapes", "Makes 3D models."],
    ] as const;
    return of.flatMap(([kind, name, about]) => {
      const found = kind === "music" ? musicProgram(this.homeDir) : program(this.homeDir, kind);
      if (!found) return [];
      const location = "python" in found ? found.root : found.model, own = path.join(this.homeDir, "tools", kind);
      const relative = path.relative(own, location);
      const inside = relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
      return [{
        id: `program.${kind}`, name, kind: "program" as const, needed: true,
        about: `${about} ${found.name}.${inside ? "" : ` The program itself lies in ${"python" in found ? location : path.dirname(location)}. Zoawu did not put it there and leaves it; delete that folder by hand.`}`,
        back: this.tools.hasKit(kind) ? "Install it again under Tools." : "Set it up again as its guide says, under Tools.",
        size: () => own,
        remove: () => {
          if (this.tools.fetching(kind)) throw new OrchestratorError("KIT_BUSY", "Stop the download before removing this program.");
          return this.away(this.homeDir, `tools/${kind}`);
        },
      }];
    });
  }

  /** What a stopped download has left. The next try goes on from it. */
  private downloads(): Thing[] {
    return KITS.filter(({ id }) => !this.tools.fetching(id) && existsSync(path.join(this.homeDir, "tools", `${id}.coming`))).map(({ id, card }): Thing => ({
      id: `leftover.${id}`, name: `Unfinished download of ${card.name}`, kind: "leftover", needed: false,
      about: "It was stopped before it was done.", back: "Install it under Tools, and it is fetched from the beginning.",
      size: () => path.join(this.homeDir, "tools", `${id}.coming`),
      remove: () => this.away(this.homeDir, `tools/${id}.coming`),
    }));
  }

  private packs(): Thing[] {
    const store = path.join(this.homeDir, "warehouse");
    if (!existsSync(store)) return [];
    const needed = new Set([...packsOf(...(["goods", "looks", "moves", "people", "sounds"] as const).map(playBook)), ...((playBook("people") as { packs?: string[] }).packs ?? [])]);
    const at = (dir: string) => (existsSync(path.join(store, dir)) ? readdirSync(path.join(store, dir), { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name) : []);
    const packs = at("Content").filter((name) => !NO_PACK.test(name)).map((name): Thing => ({
      id: `pack.${name}`, name: name.replaceAll("_", " "), kind: "pack", needed: needed.has(name),
      about: needed.has(name) ? "New Unreal missions take things from it." : "No new mission asks for it.",
      back: "Add it to the warehouse project from Fab again.",
      size: () => path.join(store, "Content", name),
      remove: () => this.away(store, `Content/${name}`),
    }));
    const rebuilt = ["DerivedDataCache", "Intermediate"].filter((name) => existsSync(path.join(store, name))).map((name): Thing => ({
      id: `leftover.${name}`, name: name === "Intermediate" ? "Build leftovers" : "Prepared shaders and textures", kind: "leftover", needed: false,
      about: "Unreal has made it from the packs.", back: "Unreal makes it again when it needs it.",
      size: () => path.join(store, name),
      remove: () => this.away(store, name),
    }));
    return [...packs, ...rebuilt];
  }

  /**
   * It is set aside first, in one step: when a program still works with it, that fails and everything stays as it was.
   * The store may be a link to another disk, so the paths are held against the place that it leads to.
   */
  private async away(root: string, relative: string): Promise<void> {
    const broker = new SafePathBroker(root), from = broker.resolveRelative(relative), dir = path.posix.dirname(relative);
    const aside = broker.resolveRelative(path.posix.join(dir, `${GOING}${Date.now()}-${path.posix.basename(relative)}`));
    try {
      await rename(from, aside);
    } catch {
      throw new OrchestratorError("STOCK_IN_USE", "A program is using it right now, so nothing was deleted. Close Unreal or wait for the work to end, and try again.");
    }
    this.sizes.delete(path.join(root, relative));
    // What an earlier try left behind goes along.
    for (const name of await readdir(path.dirname(aside))) if (name.startsWith(GOING)) await rm(path.join(path.dirname(aside), name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** The models of Ollama. It is asked to delete them itself, since they share files. */
async function models(): Promise<Thing[]> {
  const answer = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json() as Promise<{ models?: Array<{ name: string; size: number }> }>).catch(() => undefined);
  return (answer?.models ?? []).map(({ name, size }) => ({
    id: `model.${name}`, name, kind: "model" as const, needed: false, about: "A model of Ollama that reads and writes on this computer.", back: `ollama pull ${name}`,
    size: { bytes: size, shared: 0 },
    remove: async () => {
      const gone = await fetch(`${OLLAMA}/api/delete`, { method: "DELETE", body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(30_000) });
      if (!gone.ok) throw new OrchestratorError("STOCK_IN_USE", `Ollama did not delete ${name}: ${(await gone.text()).slice(0, 200)}`);
    },
  }));
}
