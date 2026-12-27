import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { ToolStatus } from "@zoawu/contracts";
import { OrchestratorError, PolicyBroker, PolicyViolationError, recordingLicense, writeFileAtomicSync } from "@zoawu/core";
import { askTools, localTools, terminal, type Tool } from "@zoawu/engine-adapters";
import { SKILLS, skillTools, type Skill } from "../arcade/skills.js";
import { Kits } from "./kits.js";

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

export function program(homeDir: string, kind: string): VoiceProgram | null {
  const folder = path.join(homeDir, "tools", kind);
  try {
    const { name, cli, model, license } = JSON.parse(readFileSync(path.join(folder, `${kind}.json`), "utf8")) as Partial<VoiceProgram>;
    if (typeof name !== "string" || !name || typeof cli !== "string" || !cli || typeof model !== "string" || !model) return null;
    const found = { name, cli: path.resolve(folder, cli), model: path.resolve(folder, model), license: typeof license === "string" ? license : "unknown" };
    const weights = statSync(found.model, { throwIfNoEntry: false });
    return statSync(found.cli, { throwIfNoEntry: false })?.isFile() && (kind === "shapes" ? weights?.isDirectory() : weights?.isFile()) ? found : null;
  } catch {
    return null;
  }
}

const policy = new PolicyBroker();
function replaceVoice(found: VoiceProgram): boolean {
  try {
    policy.evaluateAssetReleaseRights(recordingLicense(found.license), "allowed");
    return false;
  } catch (error) {
    if (!(error instanceof PolicyViolationError)) throw error;
    return true;
  }
}

/** What this computer has to make games with, and which online tools its owner has turned on. */
export class Tools {
  private seen: { at: number; answer: Promise<ToolStatus[]> } | undefined;

  constructor(
    private readonly homeDir: string,
    private readonly tools: Tool[] = [...localTools((id) => (id === "music" ? musicProgram(homeDir) : program(homeDir, id))?.name), ...skillTools()],
    private readonly window: (command: string) => void = terminal,
    private readonly kits = new Kits(homeDir),
  ) {}

  private get file() {
    return path.join(this.homeDir, "tools.json");
  }

  private get choices(): { allowed?: string[]; off?: string[] } {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as { allowed?: string[]; off?: string[] };
    } catch {
      return {}; // a consent that nobody can read is none
    }
  }

  allowed = (): ReadonlySet<string> => new Set(this.choices.allowed ?? []);

  /** What whoever writes a light game is told of. Nothing leaves this computer by it that would not anyway, so all are on until somebody turns one off. */
  skills(): Skill[] {
    const off = new Set(this.choices.off ?? []);
    return SKILLS.filter(({ id }) => !off.has(id));
  }

  async list(again = false): Promise<ToolStatus[]> {
    if (again || !this.seen || Date.now() - this.seen.at > FRESH_MS) {
      this.seen = { at: Date.now(), answer: askTools(this.tools, this.allowed()) };
    }
    const off = new Set(this.choices.off ?? []);
    return (await this.seen.answer).map((tool) => {
      if (tool.group === "skill") return { ...tool, state: off.has(tool.id) ? "off" : "ready" };
      const bytes = this.kits.bytes(tool.id);
      if (bytes === undefined) return tool;
      const found = program(this.homeDir, tool.id);
      const replace = found && tool.id === "voice" && replaceVoice(found);
      const progress = this.kits.state(tool.id);
      return {
        ...tool,
        state: found ? "ready" : "missing",
        note: replace ? `${found.name}. Recordings of this voice program may not be sold.` : found?.name,
        action: progress ? (progress.problem ? "Continue" : undefined) : replace ? "Replace" : found ? undefined : "Install",
        removal: found && (!progress || progress.problem) ? "Remove" : undefined,
        kit: { bytes, progress: progress && { done: progress.done, problem: progress.problem } },
      };
    });
  }

  /** Turns an online tool or a skill on or off. For a tool this is the owner's consent, so only a person's click calls it. */
  allow(id: string, on: boolean): Promise<ToolStatus[]> {
    const { group, sends } = this.find(id), skill = group === "skill";
    if (!skill && !sends) throw new OrchestratorError("TOOL_LOCAL", `${id} works on this computer and needs no permission.`);
    const allowed = new Set(this.allowed()), off = new Set(this.choices.off ?? []);
    if (skill) off[on ? "delete" : "add"](id);
    else allowed[on ? "add" : "delete"](id);
    writeFileAtomicSync(this.file, `${JSON.stringify({ allowed: [...allowed].sort(), ...(off.size && { off: [...off].sort() }) })}\n`);
    return this.list(true);
  }

  async start(id: string): Promise<void> {
    const { start, installer, probe, name } = this.find(id);
    if (this.hasKit(id)) {
      const found = program(this.homeDir, id);
      if (found && !(id === "voice" && replaceVoice(found))) throw new OrchestratorError("TOOL_NO_START", `${name} is already installed.`);
      void this.kits.fetch(id).catch(() => undefined); // The Tools room reads the problem from the job.
      return;
    }
    const missing = installer && (await probe()).state === "missing";
    if (missing) this.window(installer.get);
    else if (start) start.run();
    else throw new OrchestratorError("TOOL_NO_START", `${name} cannot be started from here.`);
    this.seen = undefined;
  }

  hasKit(id: string): boolean {
    return this.kits.bytes(id) !== undefined;
  }

  fetching(id: string): boolean {
    const progress = this.kits.state(id);
    return Boolean(progress && !progress.problem);
  }

  stop(id: string): void {
    const { name } = this.find(id);
    if (!this.hasKit(id)) throw new OrchestratorError("TOOL_NO_STOP", `${name} cannot be stopped from here.`);
    this.kits.stop(id);
  }

  stopAll(): Promise<void> {
    return this.kits.stopAll();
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
