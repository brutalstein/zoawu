import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";

/** Recordings of one kind. Each has a slip with its order and with the program that made it. */
export interface Takes {
  root: SafePathBroker;
  home?: string;
  at: string;
  orders: Array<{ id: string }>;
  maxBytes?: number;
  /** Whose recordings count. Without it those of any program do. */
  by: { model?: string; license?: string };
}

const HOME = "Content/Zoawu/Play";

/** Strips local computer paths from messages shown to the user, keeping relative paths, URLs and Unreal `/Game/` paths. */
export function hidePaths(text: string, roots: readonly string[] = []): string {
  let out = text;
  for (const root of [...roots].sort((a, b) => b.length - a.length)) {
    const clean = root.replace(/[\\/]+$/, "");
    if (!clean) continue;
    const escaped = clean.split(/[\\/]/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]");
    out = out.replace(new RegExp(`${escaped}[\\\\/]?`, process.platform === "win32" ? "gi" : "g"), "");
  }
  out = out.replace(/(?:\\\\\?\\)?(?<![A-Za-z0-9_])[A-Za-z]:[\\/](?:[^'"\r\n<>|*?:\\/()]+[\\/])*([^\s'"<>|*?:\\/()]+)/g, "$1");
  out = out.replace(/(?<![:\w])\/(?:Users|home|tmp|var|private|opt|usr|etc|mnt|root)(?:\/[^\s'"<>|,\r\n()/]+)*\/([^\s'"<>|,\r\n()/]+)/g, "$1");
  return out;
}

/** The slip must fit both the order and the bytes it was written with. */
export function readTake(root: SafePathBroker, file: string, order: object, maxBytes?: number) {
  try {
    const slip = JSON.parse(readFileSync(root.resolveRelative(`${file}.json`), "utf8")) as Record<string, unknown>;
    if (typeof slip.license !== "string" || typeof slip.sha256 !== "string" || !Object.entries(order).every(([key, value]) => slip[key] === value)) return;
    const at = root.resolveRelative(file);
    if (maxBytes !== undefined && statSync(at).size > maxBytes) return;
    const wav = readFileSync(at);
    if (slip.sha256 === createHash("sha256").update(wav).digest("hex")) return { slip, wav, license: slip.license, sha256: slip.sha256 };
  } catch {
    // A missing or unreadable take is not heard.
  }
}

export function stagedTakes({ root, home = HOME, at, orders, by, maxBytes }: Takes): Record<string, string> {
  return Object.fromEntries(orders.flatMap((order) => {
    const file = `${at}/${order.id}.wav`;
    return readTake(root, `${home}/${file}`, { ...order, ...by }, maxBytes) ? [[order.id, file]] : [];
  }));
}

/** Has everything recorded that is not there yet, and says how much there is. `what` is what they are called. */
export async function recordTakes(takes: Takes, what: string, record: (list: string, done: () => void) => Promise<void>, signal: AbortSignal, tell: (said: string) => void): Promise<string> {
  const { root, home = HOME, at, orders } = takes, kept = Object.keys(stagedTakes(takes)).length;
  // Validate every output path before catching worker errors so path-escape checks are never swallowed.
  const list = root.resolveRelative(`${home}/${at}/orders.json`);
  for (const { id } of orders) {
    root.resolveRelative(`${home}/${at}/${id}.wav`);
    root.resolveRelative(`${home}/${at}/${id}.wav.json`);
  }
  let done = 0, problem = "";
  try {
    mkdirSync(path.dirname(list), { recursive: true });
    writeFileAtomicSync(list, JSON.stringify(orders, null, 1));
    await record(list, () => tell(`${++done} of ${orders.length} ${what}`));
  } catch (error) {
    signal.throwIfAborted();
    problem = hidePaths(error instanceof Error ? error.message : String(error), [root.canonicalRoot]);
  }
  return `${Object.keys(stagedTakes(takes)).length} of ${orders.length} ${what} (${kept} kept)${problem ? ` · ${problem}` : ""}`;
}
