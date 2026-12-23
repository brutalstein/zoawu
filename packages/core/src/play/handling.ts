import {
  HandlingPoseSchema,
  ImpactSurfaceSchema,
  RecoilJointSchema,
  WeaponInputSchema,
  WeaponStateSchema,
  type Calibre,
  type HandlingPose,
  type HandlingVector,
  type ImpactSurface,
  type ProjectileState,
  type RecoilState,
  type WeaponEvent,
  type WeaponInput,
  type WeaponMode,
  type WeaponSpec,
  type WeaponState,
} from "@zoawu/contracts";

type Vector = HandlingVector;

// Standard gravity in m/s²: https://physics.nist.gov/cgi-bin/cuu/Value?gn=
const GRAVITY = 9.80665;
const add = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vector, n: number): Vector => [a[0] * n, a[1] * n, a[2] * n];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
const length = (a: Vector) => Math.hypot(...a);
const angle = (a: Vector, b: Vector) => Math.atan2(length(cross(a, b)), dot(a, b));

function unit(a: Vector): Vector {
  const size = length(a);
  if (!(size > 0) || !Number.isFinite(size)) throw new RangeError("Expected a nonzero direction");
  return [a[0] / size, a[1] / size, a[2] / size];
}

function nonnegative(...values: number[]) {
  if (values.some((n) => !Number.isFinite(n) || n < 0)) throw new RangeError("Expected finite nonnegative values");
}

export function launchProjectile(calibre: Calibre, muzzle_m: Vector, forward: Vector): ProjectileState {
  return { at_m: [...muzzle_m], velocity_mps: scale(unit(forward), calibre.speed_mps) };
}

/** Exact over one step with constant gravity and linear game drag. Sweep between endpoints in the engine. */
export function stepBallistics(
  state: ProjectileState, calibre: Calibre, dt_s: number, gravity_mps2 = GRAVITY,
): ProjectileState {
  nonnegative(dt_s, gravity_mps2);
  const drag = calibre.drag_per_s;
  const x = drag * dt_s;
  const decay = Math.exp(-x);
  const travel = x === 0 ? dt_s : -Math.expm1(-x) / drag;
  // The series keeps the gravity term accurate when t and travel are nearly equal.
  const fall = x < 1e-4 ? dt_s ** 2 * (0.5 - x / 6 + x ** 2 / 24) : (dt_s - travel) / drag;
  return {
    at_m: add(add(state.at_m, scale(state.velocity_mps, travel)), [0, -gravity_mps2 * fall, 0]),
    velocity_mps: add(scale(state.velocity_mps, decay), [0, -gravity_mps2 * travel, 0]),
  };
}

/** Samples a level virtual launch by horizontal distance. A row with no crossing has sample=null. */
export function distanceTable(calibre: Calibre, distances_m: readonly number[], gravity_mps2 = GRAVITY) {
  const start = launchProjectile(calibre, [0, 0, 0], [0, 0, 1]);
  nonnegative(gravity_mps2);
  return distances_m.map((distance_m) => {
    nonnegative(distance_m);
    const drag = calibre.drag_per_s;
    const fraction = (distance_m / calibre.speed_mps) * drag;
    if (fraction >= 1) return { distance_m, sample: null };
    const time_s = fraction === 0 ? distance_m / calibre.speed_mps : -Math.log1p(-fraction) / drag;
    const { at_m, velocity_mps } = stepBallistics(start, calibre, time_s, gravity_mps2);
    return { distance_m, sample: { time_s, drop_m: -at_m[1], speed_mps: length(velocity_mps) } };
  });
}

export function restRecoil(): RecoilState {
  return {
    wrist: { angle_rad: 0, speed_rad_s: 0 },
    elbow: { angle_rad: 0, speed_rad_s: 0 },
    shoulder: { angle_rad: 0, speed_rad_s: 0 },
  };
}

/** Each joint gets an authored pitch response to one impulse and recovers without an integration step limit. */
export function stepRecoil(weapon: WeaponSpec, state: RecoilState, dt_s: number, impulse_ns = 0): RecoilState {
  nonnegative(dt_s, impulse_ns);
  const next = restRecoil();
  for (const joint of RecoilJointSchema.options) {
    const { angle_rad, speed_rad_s } = state[joint];
    const { recovery_hz, gain_rad_per_m } = weapon.recoil[joint];
    const speed = speed_rad_s + (impulse_ns / weapon.mass_kg) * gain_rad_per_m;
    const rate = 2 * Math.PI * recovery_hz;
    const decay = Math.exp(-rate * dt_s);
    const bend = speed + rate * angle_rad;
    next[joint] = {
      angle_rad: (angle_rad + bend * dt_s) * decay,
      speed_rad_s: (speed - rate * bend * dt_s) * decay,
    };
  }
  return next;
}

/** Sweep from the arm pivot toward the unretracted pose, far enough to include the buffer. */
export function wallAvoidance(clear_m: number, reach_m: number, buffer_m: number, max_pull_m: number) {
  nonnegative(clear_m, reach_m, buffer_m, max_pull_m);
  const needed_m = Math.max(0, reach_m + buffer_m - clear_m);
  const pull_m = Math.min(needed_m, max_pull_m);
  return { pull_m, remaining_m: needed_m - pull_m, obstructed: needed_m > 0 };
}

/** Inputs share a space. Keep the rig's roll while fitting the two desired sight points. */
export function solveAim(eye_m: Vector, sight: WeaponSpec["sight"], muzzle_m: Vector, target_m: Vector) {
  const eyeToRear = sub(sight.rear_m, eye_m);
  const sightLine = sub(sight.front_m, sight.rear_m);
  const sightDirection = unit(sightLine);
  const eye_direction = unit(sub(target_m, eye_m));
  const muzzle_direction = unit(sub(target_m, muzzle_m));
  const rear_m = add(eye_m, scale(eye_direction, length(eyeToRear)));
  return {
    sight: { rear_m, front_m: add(rear_m, scale(eye_direction, length(sightLine))) },
    eye_direction,
    muzzle_direction,
    eye_off_m: length(cross(eyeToRear, sightDirection)),
    eye_behind_sight: dot(eyeToRear, sightDirection) > 0,
    sight_error_rad: angle(sightDirection, eye_direction),
    parallax_rad: angle(eye_direction, muzzle_direction),
  };
}

type HandlingFault = "finger_in_trigger" | "finger_in_mesh" | "sights_off" | "main_off_grip" | "support_off_grip";

/** Check the measured held pose in weapon space, after the engine has solved the rig. */
export function checkHandling(
  weapon: WeaponSpec, pose: HandlingPose, limits: { grip_m: number; eye_m: number; angle_rad: number },
): HandlingFault[] {
  nonnegative(limits.grip_m, limits.eye_m, limits.angle_rad);
  const sample = HandlingPoseSchema.parse(pose);
  const faults: HandlingFault[] = [];
  if (sample.aim === null) {
    const [base, tip] = sample.index_finger_m;
    const finger = sub(tip, base);
    const toTrigger = sub(weapon.finger.trigger_m, base);
    const size = dot(finger, finger);
    const nearest = size === 0 ? 0 : Math.max(0, Math.min(1, dot(finger, toTrigger) / size));
    if (length(sub(toTrigger, scale(finger, nearest))) <= weapon.finger.trigger_radius_m) {
      faults.push("finger_in_trigger");
    }
  }
  if (sample.finger_clearances_m.some((clearance) => clearance < 0)) faults.push("finger_in_mesh");
  if (sample.aim) {
    const aim = solveAim(sample.aim.eye_m, weapon.sight, weapon.barrel.front_m, sample.aim.target_m);
    if (!aim.eye_behind_sight || aim.eye_off_m > limits.eye_m || aim.sight_error_rad > limits.angle_rad) {
      faults.push("sights_off");
    }
  }
  for (const hand of ["main", "support"] as const) {
    const frame = weapon.grip[hand];
    const actual = sample[hand];
    const a = frame.rotation_xyzw;
    const b = actual.rotation_xyzw;
    const cosine = a.reduce((sum, n, i) => sum + n * b[i]!, 0) / (Math.hypot(...a) * Math.hypot(...b));
    const error = 2 * Math.acos(Math.min(1, Math.abs(cosine)));
    if (length(sub(actual.at_m, frame.at_m)) > limits.grip_m || error > limits.angle_rad) {
      faults.push(hand === "main" ? "main_off_grip" : "support_off_grip");
    }
  }
  return faults;
}

/** A virtual surface has art-authored response values and effect IDs. */
export function resolveImpact(surface: ImpactSurface, direction: Vector, normal: Vector, power: number) {
  const { resistance, ricochet_max_cos, bounce, fragments, decal_id, sound_id } = ImpactSurfaceSchema.parse(surface);
  nonnegative(power);
  if (power > 1) throw new RangeError("Impact power must be in [0, 1]");
  const incoming = unit(direction);
  const facing = unit(normal);
  const incidence = -dot(incoming, facing);
  if (incidence < -1e-8) throw new RangeError("Impact normal must face the incoming segment");
  const effects = { fragments, decal_id, sound_id };
  if (power > 0 && bounce > 0 && ricochet_max_cos > 0 && incidence <= ricochet_max_cos) {
    return { kind: "ricochet", direction: unit(add(incoming, scale(facing, 2 * incidence))), power: power * bounce, ...effects } as const;
  }
  if (power * incidence > resistance) {
    return { kind: "penetrate", direction: incoming, power: power - resistance / incidence, ...effects } as const;
  }
  return { kind: "stop", direction: null, power: 0, ...effects } as const;
}

function checkMagazine(weapon: WeaponSpec, count: number | null) {
  if (count !== null && (!Number.isSafeInteger(count) || count < 0 || count > weapon.magazine_capacity)) {
    throw new RangeError("Magazine count is outside its capacity");
  }
}

export function createWeaponState(weapon: WeaponSpec, magazine_rounds: number | null, chambered: boolean): WeaponState {
  checkMagazine(weapon, magazine_rounds);
  return WeaponStateSchema.parse({
    stance: "holstered", magazine_rounds, chambered, reload: null, cycle_elapsed_s: null, slide_locked: false,
  });
}

/** Advance the mechanical cycle first, then apply one command or animation marker at the end of the tick. */
export function stepWeapon(weapon: WeaponSpec, state: WeaponState, input: WeaponInput) {
  const next = WeaponStateSchema.parse(state);
  const { dt_s, stance, obstructed, action } = WeaponInputSchema.parse(input);
  checkMagazine(weapon, next.magazine_rounds);
  if (action?.kind === "insert") checkMagazine(weapon, action.rounds);
  if (next.cycle_elapsed_s !== null && next.cycle_elapsed_s >= weapon.cycle_s) {
    throw new RangeError("Saved cycle elapsed time is outside the cycle");
  }
  const events: WeaponEvent[] = [];
  if (next.cycle_elapsed_s !== null) {
    const elapsed = next.cycle_elapsed_s + dt_s;
    if (next.cycle_elapsed_s / weapon.cycle_s < 0.5 && elapsed / weapon.cycle_s >= 0.5) {
      events.push({ kind: "casing" });
    }
    next.cycle_elapsed_s = elapsed;
    if (elapsed >= weapon.cycle_s) {
      next.cycle_elapsed_s = null;
      if (next.magazine_rounds) {
        next.magazine_rounds--;
        next.chambered = true;
      } else {
        next.slide_locked = true;
      }
    }
  }

  next.stance = stance ?? next.stance;
  const holstered = next.stance === "holstered";
  const aimed = next.stance === "aim" && !obstructed;
  if (holstered || action?.kind === "cancel") next.reload = null;
  if (!holstered && next.cycle_elapsed_s === null) {
    switch (action?.kind) {
      case "fire":
        if (aimed && next.reload === null) {
          if (next.chambered) {
            next.chambered = false;
            next.cycle_elapsed_s = 0;
            events.push({ kind: "shot", impulse_ns: weapon.calibre.mass_kg * weapon.calibre.speed_mps });
          } else {
            events.push({ kind: "dry_fire" });
          }
        }
        break;
      case "reload":
        next.reload ??= next.magazine_rounds === null ? "insert" : "remove";
        break;
      case "remove":
        if (next.reload === "remove" && next.magazine_rounds !== null) {
          events.push({ kind: "magazine_removed", rounds: next.magazine_rounds });
          next.magazine_rounds = null;
          next.reload = "insert";
        }
        break;
      case "insert":
        if (next.reload === "insert" && next.magazine_rounds === null) {
          next.magazine_rounds = action.rounds;
          next.reload = !next.chambered && action.rounds > 0 ? "chamber" : null;
        }
        break;
      case "rack":
        if (next.reload === null && !next.chambered && next.magazine_rounds) next.reload = "chamber";
        break;
      case "chamber":
        if (next.reload === "chamber" && !next.chambered && next.magazine_rounds) {
          next.magazine_rounds--;
          next.chambered = true;
          next.reload = null;
          next.slide_locked = false;
        }
        break;
    }
  }

  const cycling = next.cycle_elapsed_s !== null;
  let mode: WeaponMode = next.stance;
  if (holstered) mode = "holstered";
  else if (next.reload === "chamber") mode = "chamber";
  else if (next.reload) mode = "reload";
  else if (obstructed) mode = "obstructed";
  else if (cycling) mode = "fire";
  else if (!next.chambered) mode = "empty";

  const elapsed = next.cycle_elapsed_s ?? weapon.cycle_s;
  const phase = elapsed / weapon.cycle_s;
  let travel = Number(next.slide_locked);
  if (cycling) {
    // A final cycle stays at full travel once the casing has cleared.
    const end = next.magazine_rounds ? 2 * (1 - phase) : 1;
    travel = Math.min(2 * phase, end);
  }
  return {
    state: next,
    mode,
    aiming: aimed && next.reload === null,
    events,
    slide_m: weapon.slide_travel_m * travel,
    muzzle_light: Math.max(0, 1 - elapsed / weapon.flash_s),
    grip: {
      main: holstered ? null : weapon.grip.main,
      support: holstered || next.reload !== null ? null : weapon.grip.support,
    },
    finger_m: holstered ? null : aimed && cycling ? weapon.finger.trigger_m : weapon.finger.frame_m,
  };
}

/** A stride is a full left-to-left cycle. The clip's native stride is in metres. */
export function matchGait(speed_mps: number, stride_m: number, clip_s: number) {
  nonnegative(speed_mps, stride_m, clip_s);
  if (stride_m === 0 || clip_s === 0) throw new RangeError("Stride and clip duration must be positive");
  const strides_per_s = speed_mps / stride_m;
  return { strides_per_s, playback_rate: strides_per_s * clip_s };
}

/** Save the contact in world space and reuse it until the clip releases the foot. */
export function plantFoot(previous_m: Vector | null, contact_m: Vector | null, in_stance: boolean): Vector | null {
  const anchor = in_stance ? previous_m ?? contact_m : null;
  return anchor === null ? null : [...anchor];
}

/** Shortest yaw change, gated by the rig's idle speed and capped by its clip's turn rate. */
export function turnInPlace(
  yaw_rad: number, target_rad: number, speed_mps: number, idle_mps: number, rate_rad_s: number, dt_s: number,
) {
  nonnegative(speed_mps, idle_mps, rate_rad_s, dt_s);
  if (!Number.isFinite(yaw_rad) || !Number.isFinite(target_rad)) throw new RangeError("Expected finite yaw");
  const delta = target_rad - yaw_rad;
  const shortest = Math.atan2(Math.sin(delta), Math.cos(delta));
  const limit = rate_rad_s * dt_s;
  return speed_mps <= idle_mps ? Math.max(-limit, Math.min(limit, shortest)) : 0;
}
