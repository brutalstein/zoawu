import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { CastIdSchema } from "@zoawu/contracts";
import { writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";
import { z } from "zod";

const PaceSchema = z.object({ fps: z.number(), usual: z.number(), most: z.number(), slow: z.number(), worst: z.number(), frames: z.number() });
const MadeWithSchema = z.object({
  /** Who wrote the plan last. */
  mind: z.string(),
  /** The models whose recordings lie with the mission, as their own slips name them. */
  recordings: z.array(z.object({ of: z.enum(["voices", "music", "sounds"]), model: z.string(), license: z.string(), files: z.number() })),
  /** A content plugin says its version. A pack has none, so it is known by the names and sizes of its files. */
  packs: z.array(z.object({ name: z.string(), version: z.string() })),
});
/** Tells how a mission came about. No trial has to be played again for it. */
export type MadeWith = z.infer<typeof MadeWithSchema>;
const RecordSchema = z.object({
  version: z.literal(1),
  /** SHA-256 of all that a trial depends on. */
  inputs: z.record(z.string(), z.string()),
  trials: z.record(z.string(), z.object({ at: z.string(), seconds: z.number(), tries: z.number(), end: z.string(), pace: PaceSchema.optional() })),
  done: z.boolean(),
  made_with: MadeWithSchema.optional(),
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

const filesIn = (folder: string) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : []).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort();

function packVersion(root: SafePathBroker, name: string): string | undefined {
  const content = root.resolveRelative(`Content/${name}`), files = filesIn(content);
  if (!files.length) return;
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${path.relative(content, file).replaceAll("\\", "/")}\0${statSync(file).size}\0`);
  return `sha256:${hash.digest("hex")}`;
}

function pluginVersion(root: SafePathBroker, name: string): string | undefined {
  const file = root.resolveRelative(`Plugins/${name}/${name}.uplugin`);
  if (!existsSync(file)) return;
  try {
    const { VersionName, Version } = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { VersionName?: unknown; Version?: unknown };
    return String(VersionName || Version || "unknown");
  } catch {
    return "unknown";
  }
}

export function madeWith(root: SafePathBroker, id: string, mind: string, packs: readonly string[], plugins: readonly string[]): MadeWith {
  const home = root.resolveRelative(`Content/Zoawu/Play/${CastIdSchema.parse(id)}`), found = new Map<string, MadeWith["recordings"][number]>();
  for (const [of, folder] of [["voices", home], ["music", path.join(home, "music")], ["sounds", path.join(home, "sounds")]] as const) {
    for (const name of existsSync(folder) ? readdirSync(folder).sort() : []) {
      if (!name.endsWith(".wav.json") || !existsSync(path.join(folder, name.slice(0, -5)))) continue;
      let slip = {} as { model?: unknown; license?: unknown } | null;
      try {
        slip = JSON.parse(readFileSync(path.join(folder, name), "utf8")) as typeof slip;
      } catch {
        // It is counted all the same, as one that nobody can tell the origin of.
      }
      const [model, license] = [slip?.model, slip?.license].map((v) => (typeof v === "string" && v ? v : "unknown")) as [string, string];
      const key = JSON.stringify([of, model, license]), had = found.get(key);
      if (had) had.files++;
      else found.set(key, { of, model, license, files: 1 });
    }
  }
  const versions = (names: readonly string[], versionOf: typeof packVersion) => names.flatMap((name) => {
    const version = versionOf(root, name);
    return version ? [{ name, version }] : [];
  });
  return { mind, recordings: [...found.values()], packs: [...versions(packs, packVersion), ...versions(plugins, pluginVersion)] };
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
