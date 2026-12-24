import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ToolStatus } from "@zoawu/contracts";
import { OrchestratorError, writeFileAtomicSync } from "@zoawu/core";
import { askTools, localTools, terminal, type Tool } from "@zoawu/engine-adapters";

/** A program that somebody has just installed or signed in to shows up after this long at the latest. */
const FRESH_MS = 30_000;

export interface VoiceProgram {
  name: string;
  cli: string;
  model: string;
  license: string;
}

export interface MusicProgram {
  name: string;
  python: string;
  root: string;
  model: string;
  license: string;
}

/** ACE-Step lives outside the daemon, with its own Python and checkpoints. */
export function musicProgram(homeDir: string): MusicProgram | null {
  const folder = path.join(homeDir, "tools", "music");
  try {
    const { name, python, root, model, license } = JSON.parse(readFileSync(path.join(folder, "music.json"), "utf8")) as Partial<MusicProgram>;
    if (typeof name !== "string" || !name || typeof python !== "string" || !python || typeof root !== "string" || !root || model !== "acestep-v15-turbo") return null;
    const music = { name, python: path.resolve(folder, python), root: path.resolve(folder, root), model, license: typeof license === "string" ? license.trim().toLowerCase() || "unknown" : "unknown" };
    return existsSync(music.python) && existsSync(path.join(music.root, "acestep", "inference.py")) ? music : null;
  } catch {
    return null;
  }
}

/** The voice program, if somebody has put one on this computer: `<home>/tools/voice/voice.json`. */
export const voiceProgram = (homeDir: string) => program(homeDir, "voice");
/** The one that listens to recordings and writes down what it hears: `<home>/tools/ear/ear.json`. */
export const earProgram = (homeDir: string) => program(homeDir, "ear");

function program(homeDir: string, kind: "voice" | "ear"): VoiceProgram | null {
  const folder = path.join(homeDir, "tools", kind);
  const file = path.join(folder, `${kind}.json`);
  if (!existsSync(file)) return null;
  const { name, cli, model, license } = JSON.parse(readFileSync(file, "utf8")) as Partial<VoiceProgram>;
  if (!name || !cli || !model) return null;
  const voice = { name, cli: path.resolve(folder, cli), model: path.resolve(folder, model), license: license ?? "unknown" };
  return existsSync(voice.cli) && existsSync(voice.model) ? voice : null;
}

/** What this computer has to make games with, and which online tools its owner has turned on. */
export class Tools {
  private seen: { at: number; answer: Promise<ToolStatus[]> } | undefined;

  constructor(
    private readonly homeDir: string,
    private readonly tools: Tool[] = localTools({ voice: () => voiceProgram(homeDir)?.name, music: () => musicProgram(homeDir)?.name, ear: () => earProgram(homeDir)?.name }),
    private readonly window: (command: string) => void = terminal,
  ) {}

  private get file() {
    return path.join(this.homeDir, "tools.json");
  }

  allowed(): ReadonlySet<string> {
    if (!existsSync(this.file)) return new Set();
    const { allowed } = JSON.parse(readFileSync(this.file, "utf8")) as { allowed?: string[] };
    return new Set(allowed ?? []);
  }

  list(again = false): Promise<ToolStatus[]> {
    if (again || !this.seen || Date.now() - this.seen.at > FRESH_MS) {
      this.seen = { at: Date.now(), answer: askTools(this.tools, this.allowed()) };
    }
    return this.seen.answer;
  }

  /** Turns an online tool on or off. This is the owner's consent, so only a person's click calls it. */
  allow(id: string, on: boolean): Promise<ToolStatus[]> {
    if (!this.find(id).sends) throw new OrchestratorError("TOOL_LOCAL", `${id} works on this computer and needs no permission.`);
    const allowed = new Set(this.allowed());
    if (on) allowed.add(id);
    else allowed.delete(id);
    writeFileAtomicSync(this.file, `${JSON.stringify({ allowed: [...allowed].sort() })}\n`);
    return this.list(true);
  }

  async start(id: string): Promise<void> {
    const { start, installer, probe, name } = this.find(id);
    const missing = installer && (await probe()).state === "missing";
    if (missing) this.window(installer.get);
    else if (start) start.run();
    else throw new OrchestratorError("TOOL_NO_START", `${name} cannot be started from here.`);
    this.seen = undefined;
  }

  /** Opens the program's own way to uninstall it. The person confirms there. */
  remove(id: string): void {
    const { installer, name } = this.find(id);
    if (!installer) throw new OrchestratorError("TOOL_NO_REMOVAL", `${name} is not removed from here.`);
    this.window(typeof installer.remove === "string" ? installer.remove : installer.remove());
    this.seen = undefined;
  }

  folders(): Array<[id: string, folder: string]> {
    return this.tools.flatMap(({ id, folder }): Array<[string, string]> => {
      const at = folder?.();
      return at ? [[id, at]] : [];
    });
  }

  private find(id: string): Tool {
    const tool = this.tools.find((t) => t.id === id);
    if (!tool) throw new OrchestratorError("TOOL_NOT_FOUND", `There is no tool called '${id}'.`);
    return tool;
  }
}
