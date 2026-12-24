import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CastIdSchema } from "@zoawu/contracts";
import { writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";
import { z } from "zod";

const PaceSchema = z.object({ fps: z.number(), usual: z.number(), most: z.number(), slow: z.number(), worst: z.number(), frames: z.number() });
const RecordSchema = z.object({
  version: z.literal(1),
  /** SHA-256 of all that a trial depends on. */
  inputs: z.record(z.string(), z.string()),
  trials: z.record(z.string(), z.object({ at: z.string(), seconds: z.number(), tries: z.number(), end: z.string(), pace: PaceSchema.optional() })),
  done: z.boolean(),
});
/** What a mission was made of, and which of its ways were won with exactly that. */
export type ProductionRecord = z.infer<typeof RecordSchema>;

export const recordFile = (id: string) => `Saved/Play/${CastIdSchema.parse(id)}.record.json`;

function hashOf(at: string): string {
  const hash = createHash("sha256");
  const add = (file: string, name: string): void => {
    if (!existsSync(file)) return;
    if (statSync(file).isDirectory()) for (const each of readdirSync(file).sort()) add(path.join(file, each), `${name}/${each}`);
    else hash.update(`${name}\0`).update(readFileSync(file)).update("\0");
  };
  add(at, "");
  return hash.digest("hex");
}

/** `place` is the recipe that the place was built from. The built place itself is known by when it was written, for it is large. */
export function inputsOf(root: SafePathBroker, id: string, place: string, engine: string): Record<string, string> {
  const map = root.resolveRelative(`Content/Zoawu/Worlds/${id}.umap`);
  return {
    engine,
    place,
    built: existsSync(map) ? String(statSync(map).mtimeMs) : "",
    mission: hashOf(root.resolveRelative(`Content/Zoawu/Play/${id}.json`)),
    rules: hashOf(root.resolveRelative("Plugins/ZoawuPlay/Source")),
  };
}

/** What was won before with the same inputs and was left unfinished. Anything else begins anew. */
export function openRecord(root: SafePathBroker, id: string, inputs: Record<string, string>): ProductionRecord {
  const fresh: ProductionRecord = { version: 1, inputs, trials: {}, done: false };
  const file = root.resolveRelative(recordFile(id));
  if (!existsSync(file)) return fresh;
  try {
    const old = RecordSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    const same = Object.keys(inputs).length === Object.keys(old.inputs).length && Object.entries(inputs).every(([what, is]) => old.inputs[what] === is);
    return same && !old.done ? old : fresh;
  } catch {
    return fresh; // It only spares work. One that cannot be read spares none.
  }
}

export function keepRecord(root: SafePathBroker, id: string, record: ProductionRecord): void {
  const file = root.resolveRelative(recordFile(id));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomicSync(file, `${JSON.stringify(record, null, 2)}\n`);
}
