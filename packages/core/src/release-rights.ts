import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { CastIdSchema, CastRecipeSchema, FilmRecipeSchema, WorldRecipeSchema } from "@zoawu/contracts";
import type { SafePathBroker } from "./path-broker.js";
import { PolicyViolationError, type PolicyBroker } from "./policy-and-ledger.js";

/** Studio files travel with a project and have no asset revision in the database. */
export function studioReleaseBlockers(root: SafePathBroker, policy: PolicyBroker): string[] {
  const blockers: string[] = [];
  const check = (subject: string, replacement: string, license: "cc0" | "non_commercial" | "unknown") => {
    try {
      policy.evaluateAssetReleaseRights(license, license === "cc0" ? "allowed" : "unknown");
    } catch (error) {
      if (!(error instanceof PolicyViolationError)) throw error;
      const reason = license === "non_commercial" ? "is for non-commercial use only" : "has no verified commercial-use rights";
      blockers.push(`${subject} ${reason}, so replace ${replacement} before release.`);
    }
  };
  const files = (folder: string): string[] => {
    const dir = root.resolveRelative(folder);
    return existsSync(dir) ? readdirSync(dir).sort() : [];
  };
  const read = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(root.resolveRelative(file), "utf8"));
    } catch {
      return undefined;
    }
  };
  const recipes = (folder: string) => files(folder)
    .filter((name) => name.endsWith(".json") && CastIdSchema.safeParse(name.slice(0, -5)).success)
    .map((name) => [name.slice(0, -5), read(`${folder}/${name}`)] as const);
  const voices = new Map<string, string>();
  const people = new Set<string>();
  for (const [id, value] of recipes("cast")) {
    const parsed = CastRecipeSchema.safeParse(value);
    if (!parsed.success) {
      check(`Cast recipe ${id}`, "or repair that cast recipe", "unknown");
      continue;
    }
    people.add(id);
    const { clothes, wear, motions } = parsed.data;
    // The Fab shelf records listing labels, which do not establish rights for a project to ship a piece.
    for (const { item } of [...(clothes ?? []), ...Object.values(wear ?? {}).filter((p) => p.item.startsWith("/Game/Fab/"))]) {
      check(`Clothing on ${id} from ${item}`, "it with clothing cleared for commercial use", "unknown");
    }
    for (const motion of Object.values(motions ?? {})) {
      if (motion.speech) voices.set(`cast/${motion.speech.file}`, `Voice ${motion.speech.file} on ${id}`);
    }
  }
  const places = new Set<string>();
  for (const [id, value] of recipes("world")) {
    const parsed = WorldRecipeSchema.safeParse(value);
    if (!parsed.success) {
      check(`Place recipe ${id}`, "or repair that place recipe", "unknown");
      continue;
    }
    places.add(id);
    for (const piece of parsed.data.pieces) {
      const scan = piece.what === "scan" ? piece.scan.split("#")[0] : piece.what === "shape" ? piece.surface : undefined;
      if (!scan) continue;
      const source = read(`Scans/${scan}/source.json`) as { source?: unknown; license?: unknown } | undefined;
      check(`Place ${parsed.data.name}'s scan ${scan}`, "it with a scan cleared for commercial use", source?.license === "cc0" && source.source === `https://polyhaven.com/a/${scan}` ? "cc0" : "unknown");
    }
  }
  const scenes = new Map<string, string>();
  for (const [id, value] of recipes("film")) {
    const parsed = FilmRecipeSchema.safeParse(value);
    if (!parsed.success) {
      check(`Scene recipe ${id}`, "or repair that scene recipe", "unknown");
      continue;
    }
    const { name, place, people: cast, beats } = parsed.data;
    scenes.set(id, name);
    if (!places.has(place) || cast.some(({ who }) => !people.has(who))) {
      check(`Scene ${name}`, "its missing place or cast with project recipes", "unknown");
    }
    for (const beat of beats) {
      if (beat.says) voices.set(`film/voice/${id}-${beat.id}.wav`, `Scene ${name} voice ${beat.id}`);
    }
  }
  for (const folder of ["cast/voice", "film/voice"]) {
    for (const name of files(folder)) {
      if (!name.toLowerCase().endsWith(".wav")) continue;
      const file = `${folder}/${name}`;
      const take = read(`${file}.json`) as { license?: unknown; sha256?: unknown } | undefined;
      const license = take?.license === "non_commercial" ? "non_commercial" :
        take?.license === "cc0" && take.sha256 === createHash("sha256").update(readFileSync(root.resolveRelative(file))).digest("hex") ? "cc0" : "unknown";
      check(voices.get(file) ?? `Voice recording ${file}`, "the recording with one cleared for commercial use", license);
    }
  }
  // The local film has no record of which takes, clothes or scans went into its frames.
  for (const id of files("Saved/Film").filter((name) => CastIdSchema.safeParse(name).success)) {
    if (existsSync(root.resolveRelative(`Saved/Film/${id}/film.mp4`))) {
      check(`Rendered scene ${scenes.get(id) ?? id}`, "or remove the unverified movie", "unknown");
    }
  }
  return [...new Set(blockers)];
}
