import { z } from "zod";
import { LanguageSchema, localized, type Language, type Localized } from "./common.js";
import { ForgeSpecSchema, HexColorSchema } from "./forge.js";

/** Names inside a plan: `g1`, `control`, `l2`. They stay when the text around them changes. */
const LocalIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "Names are lower case letters and digits.");
const NoteSchema = z.string().trim().min(1).max(200);
/** Wall panels are 2 m wide, so rooms grow in 2 m steps. */
const RoomSideSchema = z.union([6, 8, 10, 12, 14].map((side) => z.literal(side)));

const IdeaItemSchema = z.object({
  forge: ForgeSpecSchema,
  count: z.number().int().min(1).max(6),
});
const IdeaObjectiveSchema = IdeaItemSchema.extend({
  id: LocalIdSchema,
  action: z.enum(["activate", "collect"]),
  label: localized(60),
});

export const CharacterSchema = z.object({
  id: LocalIdSchema,
  /** As subtitles show it. */
  name: localized(24),
  role: NoteSchema,
});
export type Character = z.infer<typeof CharacterSchema>;

/** When the game plays a scene. A new kind of moment is added here and in the game template. */
export const MomentSchema = z.discriminatedUnion("on", [
  z.object({ on: z.literal("intro") }),
  z.object({ on: z.literal("goal"), goal: LocalIdSchema }),
  z.object({ on: z.literal("ending") }),
]);
export type Moment = z.infer<typeof MomentSchema>;

/**
 * What the camera does from a line on. Described the way a film crew would, so that no engine is
 * named: `packages/core/src/film/camera.ts` works out where the camera stands in a given room.
 */
export const ShotSchema = z.object({
  /** `room`, `door`, or a goal as `goal.g1`. */
  subject: z.string().regex(/^(room|door|goal\.[a-z][a-z0-9_]{0,31})$/, "A shot shows the room, the door or a goal."),
  /** How much of the picture the subject fills. */
  size: z.enum(["wide", "medium", "close"]),
  move: z.enum(["push_in", "pull_out", "drift", "hold"]),
  /** Focal length on a sensor 24 mm high. */
  lens_mm: z.number().int().min(16).max(85),
  /** `subject` lets everything in front of and behind it go soft. */
  focus: z.enum(["deep", "subject"]),
  /** The shot stays at least this long, whatever is said. */
  at_least_s: z.number().min(0).max(30).default(0),
  /** What the viewer has to understand or feel. */
  why: NoteSchema,
});
export type Shot = z.infer<typeof ShotSchema>;

export const ScriptLineSchema = z.object({
  id: LocalIdSchema,
  /** Null for a caption nobody says. */
  speaker: LocalIdSchema.nullable(),
  text: localized(160),
  /** The shot that begins with this line. Without one the camera stays with the shot before. */
  shot: ShotSchema.optional(),
});
export type ScriptLine = z.infer<typeof ScriptLineSchema>;

/** Purpose, place and both states are notes for the departments. Only the lines are heard or read in the game. */
export const SceneSchema = z.object({
  when: MomentSchema,
  purpose: NoteSchema,
  place: NoteSchema,
  first_state: NoteSchema,
  last_state: NoteSchema,
  lines: z.array(ScriptLineSchema).min(1).max(12),
});
export type Scene = z.infer<typeof SceneSchema>;

export const ScriptSchema = z.object({
  characters: z.array(CharacterSchema).max(6),
  scenes: z.array(SceneSchema).min(2).max(7),
});
export type Script = z.infer<typeof ScriptSchema>;

/**
 * What a brief comes down to: one room, goals that unlock its door, and dressing. This is the part
 * a person edits and approves. Asset names and positions are worked out from it.
 */
const IdeaShape = z.object({
  title: z.string().trim().min(1).max(60),
  genre: z.string().trim().min(1).max(80),
  /** The language the script is written in. The game starts in it; the others are translations. */
  language: LanguageSchema,
  colors: z.object({
    background: HexColorSchema,
    wall: HexColorSchema,
    accent: HexColorSchema,
    signal: HexColorSchema,
  }),
  lighting_kelvin: z.number().int().min(1800).max(12000),
  brightness: z.number().min(0.4).max(1.6),
  /** The background sound. Plans from before games had sound get the first one. */
  ambience: z.enum(["station", "machines", "water", "wind", "none"]).default("station"),
  room_m: z.tuple([RoomSideSchema, RoomSideSchema]),
  /** 0 means no limit. */
  time_limit_s: z.number().int().min(0).max(1800),
  script: ScriptSchema,
  door: ForgeSpecSchema,
  objectives: z.array(IdeaObjectiveSchema).min(1).max(5),
  props: z.array(IdeaItemSchema).max(8),
});

/** What the field types cannot say: names are unique and point at something, and the main language is complete. */
function checkScript(
  idea: { language: Language; objectives: Array<{ id: string; label: Localized }>; script: Script },
  ctx: z.RefinementCtx,
): void {
  const { characters, scenes } = idea.script;
  const issue = (path: Array<string | number>, message: string) => ctx.addIssue({ code: "custom", path, message });
  const unique = (names: string[], path: Array<string | number>) => {
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice) issue(path, `'${twice}' is there twice.`);
  };
  const written = (text: Localized, path: Array<string | number>) => {
    if (!text[idea.language]) issue([...path, idea.language], "This text is missing.");
  };
  unique(idea.objectives.map((o) => o.id), ["objectives"]);
  unique(characters.map((c) => c.id), ["script", "characters"]);
  unique(scenes.map((s) => (s.when.on === "goal" ? `goal ${s.when.goal}` : s.when.on)), ["script", "scenes"]);
  for (const on of ["intro", "ending"]) {
    if (!scenes.some((s) => s.when.on === on)) issue(["script", "scenes"], `The script has no ${on}.`);
  }
  idea.objectives.forEach((o, i) => written(o.label, ["objectives", i, "label"]));
  characters.forEach((c, i) => written(c.name, ["script", "characters", i, "name"]));
  scenes.forEach((scene, s) => {
    const { when } = scene;
    if (when.on === "goal" && !idea.objectives.some((o) => o.id === when.goal)) {
      issue(["script", "scenes", s, "when"], `There is no goal '${when.goal}'.`);
    }
    unique(scene.lines.map((l) => l.id), ["script", "scenes", s, "lines"]);
    scene.lines.forEach((line, l) => {
      written(line.text, ["script", "scenes", s, "lines", l, "text"]);
      if (line.speaker !== null && !characters.some((c) => c.id === line.speaker)) {
        issue(["script", "scenes", s, "lines", l, "speaker"], `There is no character '${line.speaker}'.`);
      }
    });
  });
}

export const PlanIdeaSchema = IdeaShape.superRefine(checkScript);
export type PlanIdea = z.infer<typeof PlanIdeaSchema>;

const AssetSchema = z.object({ asset_id: z.string().min(1), forge: ForgeSpecSchema });

/** An idea with an asset behind every object in it. */
export const GamePlanSchema = IdeaShape.extend({
  door: AssetSchema,
  wall: AssetSchema,
  lamp: AssetSchema,
  objectives: z.array(IdeaObjectiveSchema.extend({ asset_id: z.string().min(1) })).min(1),
  props: z.array(IdeaItemSchema.extend({ asset_id: z.string().min(1) })),
}).superRefine(checkScript);
export type GamePlan = z.infer<typeof GamePlanSchema>;
