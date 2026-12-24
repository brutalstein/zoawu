import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";

/** Recordings of one kind beside a mission. Each has a slip with its order and with the program that made it. */
export interface Takes {
  root: SafePathBroker;
  /** `<mission>/<kind>`. */
  at: string;
  orders: Array<{ id: string }>;
  /** Whose recordings count. Without it those of any program do. */
  by: { model?: string; license?: string };
}

const HOME = "Content/Zoawu/Play";

/** Only a recording with a matching order and slip belongs in this version of the mission. */
export function stagedTakes({ root, at, orders, by }: Takes): Record<string, string> {
  return Object.fromEntries(orders.flatMap((order) => {
    const file = `${at}/${order.id}.wav`, full = `${HOME}/${file}`;
    try {
      const slip = JSON.parse(readFileSync(root.resolveRelative(`${full}.json`), "utf8")) as Record<string, unknown>;
      if (typeof slip.license !== "string" || !Object.entries({ ...order, ...by }).every(([key, value]) => slip[key] === value)) return [];
      if (slip.sha256 === createHash("sha256").update(readFileSync(root.resolveRelative(full))).digest("hex")) return [[order.id, file]];
    } catch {
      // A missing or unreadable take is not heard.
    }
    return [];
  }));
}

/** Has everything recorded that is not there yet, and says how much there is. `what` is what they are called. */
export async function recordTakes(takes: Takes, what: string, record: (list: string, done: () => void) => Promise<void>, signal: AbortSignal, tell: (said: string) => void): Promise<string> {
  const { root, at, orders } = takes, kept = Object.keys(stagedTakes(takes)).length;
  let done = 0, problem = "";
  try {
    const list = root.resolveRelative(`${HOME}/${at}/orders.json`);
    for (const { id } of orders) {
      root.resolveRelative(`${HOME}/${at}/${id}.wav`);
      root.resolveRelative(`${HOME}/${at}/${id}.wav.json`);
    }
    mkdirSync(path.dirname(list), { recursive: true });
    writeFileAtomicSync(list, JSON.stringify(orders, null, 1));
    await record(list, () => tell(`${++done} of ${orders.length} ${what}`));
  } catch (error) {
    signal.throwIfAborted();
    problem = error instanceof Error ? error.message : String(error);
  }
  return `${Object.keys(stagedTakes(takes)).length} of ${orders.length} ${what} (${kept} kept)${problem ? ` · ${problem}` : ""}`;
}
