import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, type Stats } from "node:fs";
import os from "node:os";
import path from "node:path";
import { launch, MINDS, run, withoutPaidKeys } from "./tools.js";

type Call = { exe: string; args: string[] };
/** A program of a subscription that draws a picture when it is asked to. It is no drawing program, so the picture has to be fetched from where it keeps its own. */
export interface Artist {
  tool: string;
  name: string;
  call(): Call | undefined;
  signedIn(call: Call): Promise<boolean>;
  args(prompt: string): string[];
  /** What goes in on standard input, for a program that reads the question there. */
  input?(prompt: string): string;
  /** Under what name it keeps what belongs to this one call, from what it printed. */
  id(printed: string): string | undefined;
  /** The folders where the picture may lie, the likeliest first. */
  folders(id: string): string[];
  /** It may end before its picture is saved. So long is waited for it. */
  lateMs: number;
  /** Nobody finds the folder of a call that leaves no trace in the program's own history, so it goes after the picture is read. */
  tidy?: boolean;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const idIn = (printed: string, name: string) => {
  const id = new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`).exec(printed)?.[1];
  return id && UUID.test(id) ? id : undefined; // it becomes a part of a path
};
/** Antigravity may hand the drawing to a helper, whose picture lies in a folder of its own. */
export function helpersOf(folder: string): string[] {
  try {
    return readdirSync(path.join(folder, ".system_generated", "subagents")).map((file) => path.basename(file, ".json")).filter((id) => UUID.test(id));
  } catch {
    return []; // there are none
  }
}
const codex = MINDS.find(({ tool }) => tool === "codex")!;

export const ARTISTS: Artist[] = [
  {
    tool: "codex",
    name: "ChatGPT",
    call: () => launch(codex.program, codex.script),
    signedIn: async (call) => (await codex.signedIn(call)).yes,
    args: () => ["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "--json", "-"],
    input: (prompt) => prompt,
    id: (printed) => idIn(printed, "thread_id"),
    folders: (id) => [path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "generated_images", id)],
    lateMs: 0,
    tidy: true,
  },
  {
    tool: "agy",
    name: "Antigravity",
    call: () => launch("agy"),
    signedIn: async (call) => (await run(call, ["login", "--status"], { env: withoutPaidKeys() })).ok,
    args: (prompt) => ["--disable-slash-commands", "--output-format", "json", "--print-timeout", "8m", `--print=${prompt}`],
    id: (printed) => idIn(printed, "conversation_id"),
    folders: (id) => {
      const brain = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");
      return [id, ...helpersOf(path.join(brain, id))].flatMap((who) => [path.join(brain, who), path.join(brain, who, ".tempmediaStorage")]);
    },
    lateMs: 90_000,
  },
];

/** The newest picture in the first of these folders that has one. One that is still being written is left alone. */
export function pictureIn(folders: readonly string[], now = Date.now()): string | undefined {
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue; // it was not made yet
    }
    const found = names
      .filter((name) => /\.(png|jpe?g)$/i.test(name))
      .map((name) => ({ file: path.join(folder, name), ...pick(statSync(path.join(folder, name), { throwIfNoEntry: false })) }))
      .filter(({ size, at }) => size > 0 && now - at > 500)
      .sort((a, b) => b.at - a.at)[0];
    if (found) return found.file;
  }
  return undefined;
}
/** One that went between the two looks counts as empty. */
const pick = (info: Stats | undefined) => ({ size: info?.size ?? 0, at: info?.mtimeMs ?? 0 });

const LOOK_MS = 1000;
/** Has one picture drawn by a subscription. It runs in an empty folder of its own, and without the keys that would cost money. */
export async function drawnBy(artist: Artist, prompt: string, signal: AbortSignal): Promise<Buffer> {
  const { name } = artist, call = artist.call();
  if (!call) throw new Error(`${name} is not installed on this computer.`);
  if (!(await artist.signedIn(call))) throw new Error(`${name} is not signed in with a subscription. Sign in under Tools.`);
  signal.throwIfAborted();
  const folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-artist-"));
  try {
    const { ok, out, err } = await run(call, artist.args(prompt), { input: artist.input?.(prompt) ?? "", cwd: folder, env: withoutPaidKeys(), timeoutMs: 600_000, signal });
    signal.throwIfAborted();
    const id = artist.id(out);
    const full = /no capacity|overloaded|\b503\b/i.test(err + out);
    const until = full ? 0 : Date.now() + Math.max(artist.lateMs, 2 * LOOK_MS);
    while (ok && id) {
      const file = pictureIn(artist.folders(id));
      if (file) {
        const picture = readFileSync(file);
        if (artist.tidy) rmSync(path.dirname(file), { recursive: true, force: true });
        return picture;
      }
      if (Date.now() > until) break;
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      signal.throwIfAborted();
    }
    const reason = /(?:usage|rate|hit your|daily|weekly|plan)[\s\w-]{0,20}limit|limit (?:reached|exceeded)|quota|\b429\b/i.test(err + out) ? "its plan has no pictures left for now" : full ? "its servers are full just now, try again later" : ok ? "no picture came" : "it stopped";
    throw new Error(`${name} did not draw it: ${reason}.`);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); // a program that was stopped still holds it for a moment
  }
}
