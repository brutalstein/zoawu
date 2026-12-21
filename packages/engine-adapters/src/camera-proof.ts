import type { CameraPath } from "@zoawu/core";

/** Scorecard, roadmap 07: between two frames the camera moves and turns at most this much more than before. */
export const MAX_STEP_CHANGE_M = 0.05;
export const MAX_TURN_CHANGE_DEG = 1;
/** Mean brightness below which a picture counts as black. */
const BLACK = 0.004;
/** So much camera movement on one unchanged picture is a frozen screen. Less than that may not show in a dark room. */
const FROZEN_M = 0.03;
const FROZEN_DEG = 1;
/** Measured this long before and after a scene as well, because that is where a seam would be. */
const AROUND_S = 1;

interface Xyz {
  x: number;
  y: number;
  z: number;
}
/** What CameraRecord.cs writes. `take` is how the opening was gone through: watched, reloaded or skipped. */
export interface CameraRecord {
  frames: Array<{ take: string; phase: string; dt: number; share: number; at: Xyz; turn: Xyz & { w: number }; light: number; change: number }>;
  worlds: Array<{ take: string; things: Array<{ name: string; values: number[] }> }>;
}

export interface CameraProof {
  frames: number;
  /** How often the camera went from a scene to the player or back. */
  handovers: number;
  /** The longest scene that was seen without a cut, up to the player's own view. */
  unbroken_s: number;
  /** The largest change of movement and of turning from one frame to the next. */
  worst_step_cm: number;
  worst_turn_deg: number;
  slowest_frame_ms: number;
  /** The ways through the opening that left the same world, and how many things were compared. */
  same_world: string[];
  things: number;
  problems: string[];
}

/** Compares what the camera of the packaged game did with the handover and story state rows of the scorecard. */
export function proveCamera(record: CameraRecord, opening: Pick<CameraPath, "length_s">): CameraProof {
  const problems: string[] = [];
  const proof = { frames: 0, handovers: 0, unbroken_s: 0, worst_step_cm: 0, worst_turn_deg: 0, slowest_frame_ms: 0 };
  let worst: { step: string; turn: string } = { step: "", turn: "" };

  for (const take of new Set(record.frames.map((f) => f.take))) {
    // Before the opening begins the first picture is held on purpose.
    const frames = record.frames.filter((f) => f.take === take && f.phase !== "Loading");
    let clock = 0;
    const times = frames.map((f) => (clock += f.dt));
    const scenes = times.filter((_, i) => frames[i]!.share > 0);
    const isMeasured = (i: number) => frames[i]!.share > 0 || scenes.some((t) => Math.abs(t - times[i]!) <= AROUND_S);

    let whole = 0;
    let frozen = 0; // 1 is the limit
    for (let i = 0; i < frames.length; i++) {
      const [now, before, first] = [frames[i]!, frames[i - 1], frames[i - 2]];
      if (before && (now.share > 0) !== (before.share > 0)) proof.handovers++;
      whole = now.share > 0 ? whole + now.dt : 0;
      if (!isMeasured(i)) continue;
      proof.frames++;
      const where = `${take}, ${times[i]!.toFixed(2)} s`;
      if (now.light >= 0 && now.light < BLACK) problems.push(`The picture was black (${where}).`);
      if (before && first) {
        const [a, b] = [moved(first, before), moved(before, now)];
        const step = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        const turn = Math.abs(turned(before, now) - turned(first, before));
        if (step * 100 > proof.worst_step_cm) (proof.worst_step_cm = step * 100), (worst.step = where);
        if (turn > proof.worst_turn_deg) (proof.worst_turn_deg = turn), (worst.turn = where);
        proof.slowest_frame_ms = Math.max(proof.slowest_frame_ms, now.dt * 1000);
        if (step > MAX_STEP_CHANGE_M || turn > MAX_TURN_CHANGE_DEG) whole = 0;
        const isFrozen = frozen >= 1;
        frozen = now.change === 0 ? frozen + Math.hypot(b.x, b.y, b.z) / FROZEN_M + turned(before, now) / FROZEN_DEG : 0;
        if (frozen >= 1 && !isFrozen) problems.push(`The picture stood still while the camera moved (${where}).`);
      }
      proof.unbroken_s = Math.max(proof.unbroken_s, whole);
    }
  }
  if (proof.worst_step_cm > MAX_STEP_CHANGE_M * 100) problems.push(`The camera jumped by ${proof.worst_step_cm.toFixed(1)} cm (${worst.step}).`);
  if (proof.worst_turn_deg > MAX_TURN_CHANGE_DEG) problems.push(`The camera jerked by ${proof.worst_turn_deg.toFixed(2)} degrees (${worst.turn}).`);
  // Out of the watched and out of the skipped opening, and into the ending.
  if (proof.handovers < 3) problems.push(`The camera changed between scene and player ${proof.handovers} times instead of 3.`);
  if (proof.unbroken_s < opening.length_s - 0.5) {
    problems.push(`The opening is ${opening.length_s.toFixed(1)} s long, but only ${proof.unbroken_s.toFixed(1)} s were seen without a break.`);
  }

  const [reference, ...others] = record.worlds;
  if (others.length < 2) problems.push("The game did not compare watching, reloading and skipping.");
  const same = reference ? [reference.take] : [];
  for (const world of others) {
    const different = differences(reference!, world);
    if (different.length === 0) same.push(world.take);
    else problems.push(`${reference!.take} and ${world.take} left different worlds: ${different.slice(0, 3).join(", ")}${different.length > 3 ? ` and ${different.length - 3} more` : ""}.`);
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    ...proof,
    unbroken_s: round(proof.unbroken_s),
    worst_step_cm: round(proof.worst_step_cm),
    worst_turn_deg: round(proof.worst_turn_deg),
    slowest_frame_ms: Math.round(proof.slowest_frame_ms),
    same_world: same,
    things: reference?.things.length ?? 0,
    problems: [...new Set(problems)].slice(0, 8),
  };
}

type Frame = CameraRecord["frames"][number];
const moved = (a: Frame, b: Frame): Xyz => ({ x: b.at.x - a.at.x, y: b.at.y - a.at.y, z: b.at.z - a.at.z });
/** Degrees between two frames. The chord stays exact where an arc cosine of nearly 1 does not. */
function turned({ turn: a }: Frame, { turn: b }: Frame): number {
  const sign = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
  const chord = Math.hypot(a.x - sign * b.x, a.y - sign * b.y, a.z - sign * b.z, a.w - sign * b.w);
  return (4 * Math.asin(Math.min(1, chord / 2)) * 180) / Math.PI;
}

/** Names of the things that are not where, or not as, they are in the other world. */
function differences(a: CameraRecord["worlds"][number], b: CameraRecord["worlds"][number]): string[] {
  const byName = ({ things }: typeof a) => {
    const groups = new Map<string, number[][]>();
    for (const { name, values } of things) groups.set(name, [...(groups.get(name) ?? []), values]);
    return groups;
  };
  const [mine, theirs] = [byName(a), byName(b)];
  return [...new Set([...mine.keys(), ...theirs.keys()])].filter((name) => {
    // Seconds left on the clock are part of the story, and frames do not fall on the same moment.
    const slack = name === "story" ? 0.1 : 0.02;
    const left = [...(theirs.get(name) ?? [])];
    for (const values of mine.get(name) ?? []) {
      const same = left.findIndex((other) => other.length === values.length && values.every((v, i) => Math.abs(v - other[i]!) <= slack));
      if (same < 0) return true;
      left.splice(same, 1);
    }
    return left.length > 0;
  });
}
