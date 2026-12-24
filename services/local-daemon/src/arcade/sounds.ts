import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { ArcadeDesign } from "@zoawu/contracts";
import { PolicyBroker, PolicyViolationError, recordingLicense, seedOf, type SafePathBroker } from "@zoawu/core";
import type { WebSound } from "@zoawu/engine-adapters";
import { readTake } from "../play/takes.js";
import { recordEffects, type Foley } from "../play/things.js";
import type { VoiceProgram } from "../runtime/tools.js";

const HOME = "arcade", AT = "sounds", RATE = 24_000, HEADER = 44;
const MAX_WAV = HEADER + 3 * RATE * 2;
const policy = new PolicyBroker();
const hash = (...words: unknown[]) => createHash("sha256").update(JSON.stringify(words)).digest("hex");
const maker = (program: VoiceProgram) => ({ model: path.basename(program.model), license: program.license });

function orderOf({ caption, seconds }: NonNullable<ArcadeDesign["sounds"]>[number]) {
  const id = hash(caption, seconds);
  return { id, caption, seconds, seed: seedOf(id), rate: RATE };
}
const named = (id: string, by: ReturnType<typeof maker>) => `${id}-${hash(by.model, by.license)}`;

function heard(root: SafePathBroker, order: ReturnType<typeof orderOf>, id: string) {
  const take = readTake(root, `${HOME}/${AT}/${id}.wav`, { ...order, id }, HEADER + Math.floor(order.seconds * RATE) * 2);
  if (!take || typeof take.slip.model !== "string" || named(order.id, { model: take.slip.model, license: take.license }) !== id) return;
  const { wav } = take;
  // The worker writes a plain mono PCM file, with nothing between its header and samples.
  if (wav.length < HEADER + RATE * 2 / 5 || wav.length % 2 || wav.toString("ascii", 0, 4) !== "RIFF"
    || wav.readUInt32LE(4) !== wav.length - 8 || wav.toString("ascii", 8, 16) !== "WAVEfmt " || wav.readUInt32LE(16) !== 16
    || wav.readUInt32LE(20) !== 0x10001 || wav.readUInt32LE(24) !== RATE || wav.readUInt16LE(34) !== 16
    || wav.toString("ascii", 36, 40) !== "data" || wav.readUInt32LE(40) !== wav.length - HEADER) return;
  return { wav, model: take.slip.model, license: take.license, sha256: take.sha256 };
}

/** When the kit has been removed, the last take that fit still belongs to the game. */
function keptNames(root: SafePathBroker) {
  try {
    const folder = root.resolveRelative(`${HOME}/${AT}`);
    return readdirSync(folder, { withFileTypes: true }).flatMap((file) => file.isFile() && /^[a-f0-9]{64}-[a-f0-9]{64}\.wav$/.test(file.name)
      ? [{ name: file.name.slice(0, -4), at: statSync(path.join(folder, file.name), { throwIfNoEntry: false })?.mtimeMs ?? 0 }]
      : []).sort((a, b) => b.at - a.at).map(({ name }) => name);
  } catch {
    return [];
  }
}

export function arcadeSounds(root: SafePathBroker, design: ArcadeDesign, program: VoiceProgram | null) {
  if (!design.sounds?.length) return [];
  const by = program && maker(program);
  const files = by ? [] : keptNames(root);
  return design.sounds.flatMap((sound) => {
    const order = orderOf(sound);
    const names = by ? [named(order.id, by)] : files.filter((name) => name.startsWith(`${order.id}-`));
    for (const name of names) {
      const take = heard(root, order, name);
      if (take) return [{ id: sound.id, ...take }];
    }
    return [];
  });
}

export function soundsForPage(takes: ReturnType<typeof arcadeSounds>, release: boolean): Record<string, WebSound> {
  return Object.fromEntries(takes.flatMap(({ id, wav, ...slip }) => {
    if (release) {
      try {
        policy.evaluateAssetReleaseRights(recordingLicense(slip.license), "allowed");
      } catch (error) {
        if (!(error instanceof PolicyViolationError)) throw error;
        return [];
      }
    }
    return [[id, { wav: wav.toString("base64"), ...slip }]];
  }));
}

export async function makeArcadeSounds(root: SafePathBroker, design: ArcadeDesign, program: VoiceProgram, make: Foley, signal: AbortSignal, tell: (said: string) => void, again = false) {
  const by = maker(program);
  const orders = [...new Map(design.sounds?.map((sound) => {
    const order = orderOf(sound);
    return [order.id, order] as const;
  })).values()].flatMap((order) => {
    const id = named(order.id, by);
    return again || !heard(root, order, id) ? [{ ...order, id }] : [];
  });
  if (orders.length) return recordEffects({ root, home: HOME, at: AT, orders, by, maxBytes: MAX_WAV }, program, make, signal, tell, again);
}
