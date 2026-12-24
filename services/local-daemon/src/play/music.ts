import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Mission, MusicCue } from "@zoawu/contracts";
import { musicCues, writeFileAtomicSync, type MusicBook, type SafePathBroker } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import { WORKERS } from "../runtime/room.js";
import type { MusicProgram } from "../runtime/tools.js";

export type Composer = (input: { list: string; program: MusicProgram; signal: AbortSignal; done: () => void }) => Promise<void>;

export const composeMusic: Composer = ({ list, program, signal, done }) =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, ZOAWU_MUSIC_ROOT: program.root, ZOAWU_MUSIC_MODEL: program.model, ZOAWU_MUSIC_LICENSE: program.license, PYTHONIOENCODING: "utf-8", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" };
    // The program keeps a cache of its own in the folder that it is started from.
    const worker = spawn(program.python, ["-B", path.join(WORKERS, "music", "compose.py"), list], { cwd: tmpdir(), env, signal, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let wrong = "";
    worker.stderr.on("data", (part: Buffer) => (wrong = (wrong + part.toString("utf8")).slice(-4000)));
    createInterface({ input: worker.stdout }).on("line", done);
    worker.once("error", reject);
    worker.once("close", (code) => (code === 0 ? resolve() : reject(new Error(wrong.trim().split("\n").at(-1) || "The music program stopped."))));
  });

const folderOf = (id: string) => `Content/Zoawu/Play/${id}/music`;
const cuesFor = (mission: Mission) => musicCues(mission, playBook("music") as MusicBook);

/** Only a recording with a matching order and slip belongs in this version of the mission. */
function take(root: SafePathBroker, id: string, cue: MusicCue, program: MusicProgram | null): string | undefined {
  const file = `${folderOf(id)}/${cue.id}.wav`;
  try {
    const slip = JSON.parse(readFileSync(root.resolveRelative(`${file}.json`), "utf8")) as Record<string, unknown>;
    if (slip.model !== (program?.model ?? "acestep-v15-turbo") || typeof slip.license !== "string" || (program && slip.license !== program.license)) return;
    if (!Object.entries(cue).every(([key, value]) => slip[key] === value)) return;
    if (slip.sha256 === createHash("sha256").update(readFileSync(root.resolveRelative(file))).digest("hex")) return `${id}/music/${cue.id}.wav`;
  } catch {
    // A missing or unreadable take leaves this state silent.
  }
}

export function stagedMusic(root: SafePathBroker, id: string, mission: Mission, program: MusicProgram | null): Partial<Record<MusicCue["id"], string>> {
  return Object.fromEntries(cuesFor(mission).flatMap((cue) => {
    const file = take(root, id, cue, program);
    return file ? [[cue.id, file]] : [];
  }));
}

export async function recordMusic(root: SafePathBroker, id: string, mission: Mission, program: MusicProgram, compose: Composer, signal: AbortSignal, tell: (said: string) => void): Promise<string> {
  const cues = cuesFor(mission), kept = Object.keys(stagedMusic(root, id, mission, program)).length;
  let done = 0, problem = "";
  try {
    const folder = folderOf(id), list = root.resolveRelative(`${folder}/cues.json`);
    for (const { id: state } of cues) {
      root.resolveRelative(`${folder}/${state}.wav`);
      root.resolveRelative(`${folder}/${state}.wav.json`);
    }
    mkdirSync(path.dirname(list), { recursive: true });
    writeFileAtomicSync(list, JSON.stringify(cues, null, 1));
    await compose({ list, program, signal, done: () => tell(`${++done} of ${cues.length} cues`) });
  } catch (error) {
    signal.throwIfAborted();
    problem = error instanceof Error ? error.message : String(error);
  }
  const ready = Object.keys(stagedMusic(root, id, mission, program)).length;
  return `${ready} of ${cues.length} cues (${kept} kept)${problem ? ` · ${problem}` : ""}`;
}
