import { z } from "zod";
import { SafeIdSchema } from "./common.js";

const number = z.number();
const fraction = number.min(0).max(1);
const rounds = number.int().min(0);
const seconds = number.min(0);

// Right-handed, Y up, +Z forward. Positions are in metres and angles in radians.
export const HandlingVectorSchema = z.tuple([number, number, number]);
export type HandlingVector = z.infer<typeof HandlingVectorSchema>;

export const GripFrameSchema = z.strictObject({
  at_m: HandlingVectorSchema,
  rotation_xyzw: z.tuple([number, number, number, number])
    .refine((q) => Math.abs(Math.hypot(...q) - 1) <= 1e-5, "Expected a unit quaternion"),
});

const line = z.strictObject({ rear_m: HandlingVectorSchema, front_m: HandlingVectorSchema })
  .refine(({ rear_m, front_m }) => rear_m.some((n, i) => n !== front_m[i]), "Line endpoints must differ");

/** Authored projectile parameters for a game asset. */
export const CalibreSchema = z.strictObject({
  speed_mps: number.positive(),
  mass_kg: number.positive(),
  drag_per_s: number.min(0),
});
export type Calibre = z.infer<typeof CalibreSchema>;

export const RecoilJointSchema = z.enum(["wrist", "elbow", "shoulder"]);
export const RecoilStateSchema = z.record(RecoilJointSchema, z.strictObject({
  angle_rad: number,
  speed_rad_s: number,
}));
export type RecoilState = z.infer<typeof RecoilStateSchema>;

/** Geometry is local to the virtual weapon. Frame and trigger points are fingertip targets. */
export const WeaponSpecSchema = z.strictObject({
  mass_kg: number.positive(),
  barrel: line,
  calibre: CalibreSchema,
  sight: line,
  grip: z.strictObject({ main: GripFrameSchema, support: GripFrameSchema }),
  finger: z.strictObject({
    frame_m: HandlingVectorSchema,
    trigger_m: HandlingVectorSchema,
    trigger_radius_m: number.positive(),
  }),
  recoil: z.record(RecoilJointSchema, z.strictObject({
    recovery_hz: number.positive(),
    gain_rad_per_m: number,
  })),
  ejection: GripFrameSchema,
  slide_travel_m: number.min(0),
  cycle_s: number.positive(),
  flash_s: number.positive(),
  magazine_capacity: rounds.positive(),
})
  .refine(({ flash_s, cycle_s }) => flash_s <= cycle_s, { path: ["flash_s"], message: "Flash must fit in the cycle" })
  .refine(
    ({ finger }) => Math.hypot(...finger.frame_m.map((n, i) => n - finger.trigger_m[i]!)) > finger.trigger_radius_m,
    { path: ["finger", "frame_m"], message: "The frame target must be outside the trigger zone" },
  );
export type WeaponSpec = z.infer<typeof WeaponSpecSchema>;

const stance = z.enum(["holstered", "low_ready", "aim"]);
const reload = z.enum(["remove", "insert", "chamber"]);
export const WeaponModeSchema = z.enum([...stance.options, "fire", "empty", "reload", "chamber", "obstructed"]);
export type WeaponMode = z.infer<typeof WeaponModeSchema>;

export const WeaponEventSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("shot"), impulse_ns: number.positive() }),
  z.strictObject({ kind: z.literal("magazine_removed"), rounds }),
  z.strictObject({ kind: z.enum(["casing", "dry_fire"]) }),
]);
export type WeaponEvent = z.infer<typeof WeaponEventSchema>;

export const WeaponStateSchema = z.strictObject({
  stance,
  chambered: z.boolean(),
  magazine_rounds: rounds.nullable(),
  reload: reload.nullable(),
  cycle_elapsed_s: seconds.nullable(),
  slide_locked: z.boolean(),
}).refine(
  ({ stance, chambered, magazine_rounds, reload, cycle_elapsed_s, slide_locked }) =>
    !(chambered && slide_locked)
    && (cycle_elapsed_s === null || (!chambered && !slide_locked && reload === null))
    && (reload === null || stance !== "holstered")
    && (reload !== "remove" || magazine_rounds !== null)
    && (reload !== "insert" || magazine_rounds === null)
    && (reload !== "chamber" || (!chambered && (magazine_rounds ?? 0) > 0)),
  "Inconsistent weapon state",
);
export type WeaponState = z.infer<typeof WeaponStateSchema>;

export const WeaponInputSchema = z.strictObject({
  dt_s: seconds,
  stance: stance.optional(),
  obstructed: z.boolean(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.enum(["fire", "reload", "remove", "rack", "chamber", "cancel"]) }),
    z.strictObject({ kind: z.literal("insert"), rounds }),
  ]).optional(),
});
export type WeaponInput = z.infer<typeof WeaponInputSchema>;

export const ProjectileStateSchema = z.strictObject({
  at_m: HandlingVectorSchema,
  velocity_mps: HandlingVectorSchema,
});
export type ProjectileState = z.infer<typeof ProjectileStateSchema>;

/** Surface response uses authored game power in [0, 1]. Cosine zero is grazing. */
export const ImpactSurfaceSchema = z.strictObject({
  resistance: fraction,
  ricochet_max_cos: fraction,
  bounce: fraction,
  fragments: rounds,
  decal_id: SafeIdSchema,
  sound_id: SafeIdSchema,
});
export type ImpactSurface = z.infer<typeof ImpactSurfaceSchema>;

/** Signed probe values come from the engine. Negative means a finger overlaps the mesh. */
export const HandlingPoseSchema = z.strictObject({
  main: GripFrameSchema,
  support: GripFrameSchema,
  index_finger_m: z.tuple([HandlingVectorSchema, HandlingVectorSchema]),
  finger_clearances_m: z.array(number).min(1),
  aim: z.strictObject({ eye_m: HandlingVectorSchema, target_m: HandlingVectorSchema }).nullable(),
});
export type HandlingPose = z.infer<typeof HandlingPoseSchema>;
