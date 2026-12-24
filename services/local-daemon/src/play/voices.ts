import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Mission } from "@zoawu/contracts";
import { castVoices, writeFileAtomicSync, type BarkBook, type SafePathBroker, type SpokenLine } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import { python, voiceEnv } from "../film/recordings.js";
import type { VoiceProgram } from "../runtime/tools.js";
import { runAudioWorker } from "./audio-worker.js";

/** Records the list in a folder and tells of each line that is done. Tests put their own in place. */
export type Speaker = (input: { list: string; voice: VoiceProgram; ear: VoiceProgram | null; signal: AbortSignal; done: () => void }) => Promise<void>;

export const speakLines: Speaker = async ({ list, voice, ear, signal, done }) => {
  const env = { ...voiceEnv(voice), ...(ear && { ZOAWU_EAR_CLI: ear.cli, ZOAWU_EAR_MODEL: ear.model }) };
  return runAudioWorker(python(), "voice/lines.py", list, { env }, signal, done, "The voice program stopped.");
};

const folderOf = (id: string) => `Content/Zoawu/Play/${id}`;
const fileOf = (line: SpokenLine) => `${line.person}-${line.of ?? createHash("sha256").update(line.says).digest("hex").slice(0, 8)}.wav`;

/** Has everybody in a mission speak their lines. What did not change is not spoken again. */
export async function recordVoices(root: SafePathBroker, id: string, mission: Mission, speak: Speaker, how: { voice: VoiceProgram; ear: VoiceProgram | null; signal: AbortSignal; tell: (said: string) => void }): Promise<string> {
  const { voices, lines } = castVoices(mission, playBook("barks") as BarkBook);
  const list = root.resolveRelative(`${folderOf(id)}/lines.json`);
  mkdirSync(path.dirname(list), { recursive: true });
  writeFileAtomicSync(list, JSON.stringify({ voices, lines: lines.map((l) => ({ file: fileOf(l), voice: l.person, says: l.says, how: l.how })) }, null, 1));
  how.tell(`Finds a voice for each of ${Object.keys(voices).length} people`);
  let n = 0;
  await speak({ list, voice: how.voice, ear: how.ear, signal: how.signal, done: () => how.tell(`${++n} of ${lines.length} lines`) });
  const here = spokenLines(root, id, mission).filter((l) => l.file).length;
  return `${Object.keys(voices).length} voices, ${here} of ${lines.length} lines${how.ear ? ", each one listened to" : ""}`;
}

/** Everything that is said in a mission, with the recording where there is one of just these words. */
export function spokenLines(root: SafePathBroker, id: string, mission: Mission): Array<SpokenLine & { file?: string }> {
  return castVoices(mission, playBook("barks") as BarkBook).lines.map((line) => {
    const file = root.resolveRelative(`${folderOf(id)}/${fileOf(line)}`);
    if (!existsSync(file) || !existsSync(`${file}.json`)) return line;
    try {
      const slip = JSON.parse(readFileSync(`${file}.json`, "utf8")) as { says?: unknown } | null;
      return slip?.says === line.says ? { ...line, file: `${id}/${fileOf(line)}` } : line;
    } catch {
      return line; // a truncated or unreadable receipt is treated as missing
    }
  });
}
