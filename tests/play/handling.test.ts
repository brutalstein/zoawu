import { describe, expect, it } from "vitest";
import { type HandlingPose, type WeaponInput, type WeaponState, WeaponSpecSchema } from "@zoawu/contracts";
import {
  checkHandling, createWeaponState, distanceTable, launchProjectile, matchGait, plantFoot, resolveImpact,
  restRecoil, solveAim, stepBallistics, stepRecoil, stepWeapon, turnInPlace, wallAvoidance,
} from "@zoawu/core";

const weapon = WeaponSpecSchema.parse({
  mass_kg: 2,
  barrel: { rear_m: [0, 0, 0], front_m: [0, 0, 0.4] },
  calibre: { speed_mps: 20, mass_kg: 0.025, drag_per_s: 0.5 },
  sight: { rear_m: [0, 0.1, 0], front_m: [0, 0.1, 0.3] },
  grip: {
    main: { at_m: [0, -0.1, 0], rotation_xyzw: [0, 0, 0, 1] },
    support: { at_m: [0, -0.05, 0.2], rotation_xyzw: [0, 0, 0, 1] },
  },
  finger: { frame_m: [0.03, -0.04, 0.05], trigger_m: [0, -0.04, 0.05], trigger_radius_m: 0.01 },
  recoil: {
    wrist: { recovery_hz: 4, gain_rad_per_m: 2 },
    elbow: { recovery_hz: 3, gain_rad_per_m: 1 },
    shoulder: { recovery_hz: 2, gain_rad_per_m: 0.5 },
  },
  ejection: { at_m: [0.025, 0, 0.07], rotation_xyzw: [0, 0, 0, 1] },
  slide_travel_m: 0.04,
  cycle_s: 0.125,
  flash_s: 0.015,
  magazine_capacity: 3,
});

function tick(state: WeaponState, action?: WeaponInput["action"], input?: Partial<WeaponInput>) {
  return stepWeapon(weapon, state, { dt_s: 0, obstructed: false, action, ...input });
}

describe("weapon handling", () => {
  it("validates asset geometry, cycle, flash and magazine counts", () => {
    expect(WeaponSpecSchema.safeParse({ ...weapon, cycle_s: 0 }).success).toBe(false);
    expect(WeaponSpecSchema.safeParse({ ...weapon, flash_s: weapon.cycle_s * 2 }).success).toBe(false);
    expect(WeaponSpecSchema.safeParse({
      ...weapon, sight: { ...weapon.sight, front_m: weapon.sight.rear_m },
    }).success).toBe(false);
    expect(WeaponSpecSchema.safeParse({
      ...weapon, finger: { ...weapon.finger, frame_m: weapon.finger.trigger_m },
    }).success).toBe(false);
    expect(() => createWeaponState(weapon, 4, true)).toThrow(RangeError);
    expect(() => tick(createWeaponState(weapon, null, false), { kind: "insert", rounds: -1 })).toThrow();
    expect(() => tick({ ...createWeaponState(weapon, 1, true), slide_locked: true })).toThrow();
  });

  it("blocks shots in holster, low ready, obstruction and an active cycle", () => {
    const start = createWeaponState(weapon, 1, true);
    const fire = { kind: "fire" } as const;
    const holster = tick(start, fire);
    expect(holster).toMatchObject({ mode: "holstered", events: [], grip: { main: null, support: null } });
    const low = tick(start, fire, { stance: "low_ready" });
    expect(low).toMatchObject({ mode: "low_ready", events: [], grip: weapon.grip, finger_m: weapon.finger.frame_m });
    const blocked = tick(low.state, fire, { stance: "aim", obstructed: true });
    expect(blocked).toMatchObject({ mode: "obstructed", events: [], aiming: false, state: { chambered: true } });

    const shot = tick(blocked.state, fire);
    expect(shot).toMatchObject({
      mode: "fire", state: { chambered: false, magazine_rounds: 1 },
      events: [{ kind: "shot", impulse_ns: 0.5 }], muzzle_light: 1, finger_m: weapon.finger.trigger_m,
    });
    expect(tick(shot.state, fire).events).toEqual([]);
    const ejected = tick(shot.state, undefined, { dt_s: weapon.cycle_s / 2 });
    expect(ejected).toMatchObject({ events: [{ kind: "casing" }], slide_m: weapon.slide_travel_m, muzzle_light: 0 });
    const fed = tick(ejected.state, undefined, { dt_s: weapon.cycle_s / 2 });
    expect(fed).toMatchObject({
      mode: "aim", events: [], slide_m: 0, state: { chambered: true, magazine_rounds: 0 },
    });
    const last = tick(fed.state, fire);
    const heldOpen = tick(last.state, undefined, { dt_s: weapon.cycle_s * 0.75 });
    expect(heldOpen).toMatchObject({ mode: "fire", events: [{ kind: "casing" }], slide_m: weapon.slide_travel_m });
    expect(tick(heldOpen.state, undefined, { dt_s: 1 }).events).toEqual([]);
    const empty = tick(last.state, undefined, { dt_s: 1 });
    expect(empty).toMatchObject({ mode: "empty", events: [{ kind: "casing" }], slide_m: weapon.slide_travel_m });
    expect(tick(empty.state, fire).events).toEqual([{ kind: "dry_fire" }]);
    expect(start).toMatchObject({ stance: "holstered", chambered: true, magazine_rounds: 1 });
  });

  it("keeps ammo consistent across all reload interruption points", () => {
    const load = { kind: "reload" } as const;
    const cancel = { kind: "cancel" } as const;
    const insert = { kind: "insert", rounds: 3 } as const;
    const chamber = { kind: "chamber" } as const;
    const remove = { kind: "remove" } as const;
    const start = createWeaponState(weapon, 2, false);
    const begun = tick(start, load, { stance: "aim" });
    expect(begun).toMatchObject({ mode: "reload", grip: { support: null }, state: { reload: "remove" } });
    const beforeRemove = tick(begun.state, cancel);
    expect(tick(beforeRemove.state, remove)).toMatchObject({ events: [], state: { magazine_rounds: 2 } });
    expect(tick(begun.state, { kind: "fire" }).events).toEqual([]);

    const detached = tick(begun.state, remove);
    expect(detached).toMatchObject({ state: { magazine_rounds: null, reload: "insert" }, events: [{ kind: "magazine_removed", rounds: 2 }] });
    expect(tick(detached.state, remove).events).toEqual([]);
    const afterRemove = tick(detached.state, cancel);
    expect(tick(afterRemove.state, insert).state.magazine_rounds).toBeNull();
    const resumed = tick(afterRemove.state, load);
    expect(resumed.state.reload).toBe("insert");

    const inserted = tick(resumed.state, insert);
    expect(inserted).toMatchObject({ mode: "chamber", state: { magazine_rounds: 3, chambered: false } });
    expect(tick(inserted.state, insert).state.magazine_rounds).toBe(3);
    const afterInsert = tick(inserted.state, undefined, { stance: "holstered" });
    expect(tick(afterInsert.state, chamber, { stance: "aim" }).state).toMatchObject({ magazine_rounds: 3, chambered: false });
    const racking = tick(afterInsert.state, { kind: "rack" }, { stance: "aim" });
    const ready = tick(racking.state, chamber);
    expect(ready).toMatchObject({ mode: "aim", state: { magazine_rounds: 2, chambered: true, reload: null } });
    expect(tick(ready.state, chamber).state).toEqual(ready.state);

    const swap = tick(tick(ready.state, load).state, remove);
    expect(tick(swap.state, insert).state).toMatchObject({ magazine_rounds: 3, chambered: true, reload: null });
  });

  it("returns bounded pullback and detects alignment, grip and finger faults after IK", () => {
    expect(wallAvoidance(1, 0.5, 0.05, 0.2)).toMatchObject({ pull_m: 0, obstructed: false });
    const near = wallAvoidance(0.25, 0.5, 0.05, 0.2);
    expect(near).toMatchObject({ pull_m: 0.2, obstructed: true });
    expect(near.remaining_m).toBeCloseTo(0.1);
    const aim = solveAim([0, 0.1, -0.2], weapon.sight, weapon.barrel.front_m, [0, 0.1, 2]);
    expect(aim.sight).toEqual(weapon.sight);
    expect(aim.sight_error_rad).toBe(0);
    expect(aim.parallax_rad).toBeGreaterThan(0);
    const limits = { grip_m: 0.01, eye_m: 0.005, angle_rad: 0.02 };
    const good: HandlingPose = {
      ...weapon.grip, aim: { eye_m: [0, 0.1, -0.2], target_m: [0, 0.1, 2] },
      index_finger_m: [weapon.finger.frame_m, weapon.finger.trigger_m], finger_clearances_m: [0, 0.005],
    };
    expect(checkHandling(weapon, good, limits)).toEqual([]);
    expect(checkHandling(weapon, { ...good, aim: { eye_m: [0, 0.1, 0.5], target_m: [0, 0.1, 2] } }, limits))
      .toEqual(["sights_off"]);
    expect(checkHandling(weapon, {
      ...good, aim: { eye_m: [0.03, 0.1, -0.2], target_m: [0.03, 0.1, 2] },
    }, limits)).toEqual(["sights_off"]);
    expect(checkHandling(weapon, {
      ...good, aim: null, index_finger_m: [[-0.03, -0.04, 0.05], [0.03, -0.04, 0.05]],
      finger_clearances_m: [-0.01],
      main: { ...weapon.grip.main, rotation_xyzw: [0, 1, 0, 0] },
      support: { ...weapon.grip.support, at_m: [0, 0, 0] },
    }, limits)).toEqual(["finger_in_trigger", "finger_in_mesh", "main_off_grip", "support_off_grip"]);
  });
});

describe("mechanics math", () => {
  it("advances gravity and drag consistently and samples horizontal distance", () => {
    const start = launchProjectile(weapon.calibre, [0, 0, 0], [0, 0, 4]);
    expect(start.velocity_mps).toEqual([0, 0, 20]);
    const noDrag = { ...weapon.calibre, drag_per_s: 0 };
    expect(stepBallistics(start, noDrag, 1).at_m).toEqual([0, -4.903325, 20]);
    const one = stepBallistics(start, weapon.calibre, 1);
    const parts = stepBallistics(stepBallistics(start, weapon.calibre, 0.4), weapon.calibre, 0.6);
    expect(parts.at_m[1]).toBeCloseTo(one.at_m[1], 12);
    expect(parts.at_m[2]).toBeCloseTo(one.at_m[2], 12);
    expect(parts.velocity_mps[2]).toBeCloseTo(one.velocity_mps[2], 12);
    expect(stepBallistics(start, { ...noDrag, drag_per_s: 1e-12 }, 1).at_m[1]).toBeCloseTo(-4.903325, 10);
    const [row, unreachable] = distanceTable(weapon.calibre, [one.at_m[2], 40]);
    expect(row?.sample?.time_s).toBeCloseTo(1, 12);
    expect(row?.sample?.drop_m).toBeCloseTo(-one.at_m[1], 12);
    expect(unreachable?.sample).toBeNull();
    expect(() => stepBallistics(start, noDrag, -1)).toThrow(RangeError);
  });

  it("adds kick to all three springs and recovers after repeated shots", () => {
    const rest = restRecoil();
    const first = stepRecoil(weapon, rest, 0.02, 0.5);
    expect(first.wrist.angle_rad).toBeGreaterThan(first.elbow.angle_rad);
    expect(first.elbow.angle_rad).toBeGreaterThan(first.shoulder.angle_rad);
    expect(first.shoulder.angle_rad).toBeGreaterThan(0);
    const second = stepRecoil(weapon, first, 0, 0.5);
    expect(second.wrist.speed_rad_s - first.wrist.speed_rad_s).toBeCloseTo(0.5);
    const settled = stepRecoil(weapon, second, 3);
    expect(Object.values(settled).every((joint) => Math.abs(joint.angle_rad) < 1e-9)).toBe(true);
    expect(rest).toEqual(restRecoil());
  });

  it("uses the authored surface and hit angle to stop, continue or reflect", () => {
    const surface = { resistance: 0.6, ricochet_max_cos: 0.3, bounce: 0.5, fragments: 2, decal_id: "mark", sound_id: "tap" };
    const normal = [0, 1, 0] as const;
    const effects = { fragments: 2, decal_id: "mark", sound_id: "tap" };
    expect(resolveImpact(surface, [0, -1, 0], [...normal], 0.3)).toEqual({
      kind: "stop", direction: null, power: 0, ...effects,
    });
    expect(resolveImpact(surface, [0, -1, 0], [...normal], 0.8)).toMatchObject({ kind: "penetrate", ...effects });
    const bounce = resolveImpact(surface, [1, -0.1, 0], [...normal], 0.8);
    expect(bounce).toMatchObject({ kind: "ricochet", power: 0.4, ...effects });
    expect(bounce.direction?.[1]).toBeGreaterThan(0);
    expect(resolveImpact({ ...surface, bounce: 0 }, [1, -0.1, 0], [...normal], 0.8).kind).toBe("stop");
    expect(() => resolveImpact(surface, [0, 1, 0], [...normal], 0.8)).toThrow(RangeError);
  });

  it("matches stride, holds planted contacts and limits the shortest idle turn", () => {
    expect(matchGait(1.8, 1.2, 0.8)).toMatchObject({ strides_per_s: 1.5 });
    expect(matchGait(1.8, 1.2, 0.8).playback_rate).toBeCloseTo(1.2);
    const anchor = plantFoot(null, [1, 0.1, 2], true);
    expect(plantFoot(anchor, [9, 0, 9], true)).toEqual([1, 0.1, 2]);
    expect(plantFoot(anchor, [9, 0, 9], false)).toBeNull();
    expect(turnInPlace(3, -3, 0, 0.1, 1, 0.1)).toBeCloseTo(0.1);
    expect(turnInPlace(3, -3, 0.2, 0.1, 1, 0.1)).toBe(0);
  });
});
