import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { CastIdSchema, CastRecipeSchema, FilmRecipeSchema, LicenseClassificationSchema, WorldRecipeSchema, type LicenseClassification } from "@zoawu/contracts";
import type { SafePathBroker } from "../storage/path-broker.js";
import { PolicyViolationError, type PolicyBroker } from "./policy-and-ledger.js";

/** What the owner wrote about the program that made a recording. */
export function recordingLicense(said: unknown): LicenseClassification {
  if (typeof said === "string") said = said.toLowerCase();
  if (said === "commercial") return "proprietary_cleared";
  const license = LicenseClassificationSchema.safeParse(said).data ?? "unknown";
  return license === "cc_by" ? "unknown" : license; // the notices of a release do not name the recordings yet
}

/** Where a scan must say it comes from, for its license to be believed: both libraries give everything away as CC0. */
export const scanPage = (scan: string): string => (scan.startsWith("acg-") ? `https://ambientcg.com/a/${scan.slice(4)}` : `https://polyhaven.com/a/${scan}`);

/** What the paper of a model says that Zoawu made from words, with programs whose license it names. */
export const MADE_HERE = "made here";

/** Studio files travel with a project and have no asset revision in the database. */
export function studioReleaseBlockers(root: SafePathBroker, policy: PolicyBroker): string[] {
  const blockers: string[] = [];
  const check = (subject: string, replacement: string, license: LicenseClassification) => {
    try {
      policy.evaluateAssetReleaseRights(license, license === "unknown" ? "unknown" : "allowed");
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
    for (const { item } of [...(clothes ?? []), ...Object.values(wear ?? {}).filter((p) => p.item.startsWith("/Game/"))]) {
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
      const assets = piece.what === "asset" ? [piece.asset] :
        piece.what === "grow" ? piece.kinds.flatMap(({ asset, skins }) => [...(asset ? [asset] : []), ...Object.values(skins ?? {})]) :
        piece.what === "wares" ? piece.kinds.flatMap(({ asset }) => asset ?? []) : [];
      for (const asset of assets) check(`Place ${parsed.data.name}'s asset ${asset}`, "it with one cleared for commercial use", "unknown");
      const scans = piece.what === "scan" ? [piece.scan.split("#")[0]] :
        piece.what === "grow" || piece.what === "wares" ? piece.kinds.map(({ scan }) => scan?.split("#")[0]) :
        piece.what === "shape" ? [piece.surface] :
        piece.what === "land" ? Object.values(piece.layers ?? {}) :
        piece.what === "house" ? Object.values(piece.of ?? {}).map(({ surface }) => surface) : [];
      for (const scan of scans) {
        if (!scan) continue;
        const source = read(`Scans/${scan}/source.json`) as { source?: unknown; license?: unknown; model_sha256?: unknown } | undefined;
        const model = root.resolveRelative(`Scans/${scan}/${scan}.bin`);
        const ours = source?.source === MADE_HERE && existsSync(model) && source.model_sha256 === createHash("sha256").update(readFileSync(model)).digest("hex");
        check(`Place ${parsed.data.name}'s scan ${scan}`, "it with a scan cleared for commercial use", ours ? recordingLicense(source.license) : source?.license === "cc0" && source.source === scanPage(scan) ? "cc0" : "unknown");
      }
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
      if (beat.says) for (const mark of ["_", "-"]) voices.set(`film/voice/${id}${mark}${beat.id}.wav`, `Scene ${name} voice ${beat.id}`);
    }
  }
  const checkRecordings = (folder: string, subject: (file: string) => string) => {
    for (const name of files(folder)) {
      if (!name.toLowerCase().endsWith(".wav")) continue;
      const file = `${folder}/${name}`;
      const take = read(`${file}.json`) as { license?: unknown; sha256?: unknown } | undefined;
      const told = recordingLicense(take?.license);
      // The slip speaks for exactly the recording that it was written with.
      const same = told === "non_commercial" || take?.sha256 === createHash("sha256").update(readFileSync(root.resolveRelative(file))).digest("hex");
      check(subject(file), "the recording with one cleared for commercial use", same ? told : "unknown");
    }
  };
  for (const folder of ["cast/voice", "film/voice"]) checkRecordings(folder, (file) => voices.get(file) ?? `Voice recording ${file}`);
  for (const id of files("Content/Zoawu/Play").filter((name) => CastIdSchema.safeParse(name).success)) {
    checkRecordings(`Content/Zoawu/Play/${id}`, (file) => `Voice recording ${file}`);
    checkRecordings(`Content/Zoawu/Play/${id}/music`, (file) => `Music recording ${file}`);
    checkRecordings(`Content/Zoawu/Play/${id}/sounds`, (file) => `Sound ${file}`);
  }
  // The local film has no record of which takes, clothes or scans went into its frames.
  for (const id of files("Saved/Film").filter((name) => CastIdSchema.safeParse(name).success)) {
    if (existsSync(root.resolveRelative(`Saved/Film/${id}/film.mp4`))) {
      check(`Rendered scene ${scenes.get(id) ?? id}`, "or remove the unverified movie", "unknown");
    }
  }
  return [...new Set(blockers)];
}
