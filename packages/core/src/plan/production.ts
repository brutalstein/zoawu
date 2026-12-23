import {
  GATE_CAPABILITY,
  type BibleEntryBody,
  type ForgeKit,
  type GamePlan,
  type Language,
  type Scene,
  type Shot,
  type Task,
  type TaskPolicy,
} from "@zoawu/contracts";
import { cameraPath, hasCamera, PLAY_LENS_MM, shotNeeds, shotsOf, type CameraPath } from "../film/camera.js";
import type { Level } from "./layout.js";
import type { ZoawuEngine } from "../orchestration/orchestrator.js";
import { languagesOf, sceneId } from "../script/script.js";
import { readingTime } from "../script/subtitles.js";

/** One step of the pipeline, before it becomes a task. Adding a department adds definitions here. */
export interface StepDefinition {
  /** Unique within a plan. A new plan reuses the finished step of the same name when nothing it uses changed. */
  name: string;
  capability: string;
  department: string;
  /**
   * Names of steps that must finish first. Earlier in the list than this one. A sync point only opens
   * the way: name the steps whose output is used as well, because those put this one out of date.
   */
  after: string[];
  /** Production bible entries it works from. */
  reads: string[];
  output_contract: string;
  payload?: Record<string, unknown>;
  policy?: Partial<TaskPolicy>;
}

/** Silence between two lines. */
const PAUSE_S = 0.2;
const round = (s: number) => Math.round(s * 100) / 100;

type Timing = Extract<BibleEntryBody, { kind: "timing" }>;
const lineId = (scene: Scene, line: { id: string }, language: Language) => `script.${sceneId(scene.when)}.${line.id}.${language}`;
const shotId = (scene: Scene, name: string) => `shot.${sceneId(scene.when)}.${name}`;

/** Every scene that goes on as play ends with the camera in the player's eyes. */
const HANDOVER = {
  subject: "player",
  size: "wide",
  move: "handover",
  lens_mm: Math.round(PLAY_LENS_MM),
  focus: "deep",
  at_least_s: 0,
  why: "The player takes over without a cut.",
} as const;

/** The shots of a scene as the bible and the timing sheet name them. */
function shotList(scene: Scene, goals: Array<{ id: string }>) {
  const shots = shotsOf(scene, goals).map(({ line, shot }) => ({ id: shotId(scene, line), line, shot: shot as Shot | typeof HANDOVER }));
  return scene.when.on === "intro" ? [...shots, { id: shotId(scene, "handover"), line: "", shot: HANDOVER }] : shots;
}

/**
 * When every line of a scene is heard and every shot begins. The languages share one sheet, so a
 * line lasts as long as its slowest translation takes to read. A shot begins with its line, and that
 * line waits until the camera is done with the shot before, in this room.
 */
export function sceneTiming(scene: Scene, languages: Language[], level: Level): Timing {
  const { when } = scene;
  const shots = shotList(scene, level.goals);
  const needs = hasCamera(when) ? shotNeeds(level, when.on, shots.map((s) => s.shot)) : [];
  const rows: Timing["rows"] = [];
  const starts: number[] = [];
  let t = 0;
  let free = 0;
  for (const line of scene.lines) {
    const shot = shots.findIndex((s) => s.line === line.id);
    if (shot >= 0) {
      t = Math.max(t, free);
      starts.push(round(t));
      free = t + needs[shot]!;
    }
    const at_s = round(t);
    const length_s = Math.max(...languages.map((l) => readingTime(line.text[l] ?? "")));
    rows.push(...languages.map((l) => ({ ref: lineId(scene, line, l), at_s, length_s })));
    t = at_s + length_s + PAUSE_S;
  }
  let length_s = Math.max(t - PAUSE_S, free);
  if (starts.length < shots.length) {
    // The way back to the player may run under the last words.
    const back = needs.at(-1)!;
    const at = Math.max(free, length_s - back);
    starts.push(round(at));
    length_s = at + back;
  }
  length_s = round(length_s);
  const timed = shots.map((s, i) => ({ ref: s.id, at_s: starts[i]!, length_s: round((starts[i + 1] ?? length_s) - starts[i]!) }));
  return { kind: "timing", length_s, rows: [...timed, ...rows] };
}

/** The camera of a scene as the camera step will film it, or nothing for a scene that plays over the game. */
export function filmScene(scene: Scene, timing: Timing, level: Level): CameraPath | undefined {
  if (!hasCamera(scene.when)) return undefined;
  const shots = shotList(scene, level.goals).map(({ id, shot }) => {
    const { at_s, length_s } = timing.rows.find((r) => r.ref === id)!;
    return { ...shot, id, at_s, length_s };
  });
  return cameraPath(level, scene.when.on, timing.length_s, shots);
}

/** Everything a plan says, as production bible entries. */
export function bibleOf(plan: GamePlan, level: Level): Array<{ entry_id: string; body: BibleEntryBody }> {
  const props = new Map([plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props].map((p) => [p.asset_id, p.forge]));
  const languages = languagesOf(plan);
  const { characters, scenes } = plan.script;
  const nameOf = (id: string | null, language: Language) => characters.find((c) => c.id === id)?.name[language] ?? null;
  return [
    ...characters.map((c) => ({
      entry_id: `character.${c.id}`,
      body: { kind: "character" as const, name: c.name[plan.language]!, role: c.role },
    })),
    ...scenes.flatMap((scene) => [
      {
        entry_id: `scene.${sceneId(scene.when)}`,
        body: {
          kind: "scene" as const,
          purpose: scene.purpose,
          place: scene.place,
          characters: ["player", ...new Set(scene.lines.flatMap((l) => l.speaker ?? []))],
          first_state: scene.first_state,
          last_state: scene.last_state,
          lines: scene.lines.map((l) => l.id),
        },
      },
      ...scene.lines.flatMap((line) =>
        languages.map((language) => ({
          entry_id: lineId(scene, line, language),
          body: { kind: "line" as const, language, speaker: nameOf(line.speaker, language), text: line.text[language]! },
        })),
      ),
      { entry_id: `timing.${sceneId(scene.when)}`, body: sceneTiming(scene, languages, level) },
      ...shotList(scene, plan.objectives).map(({ id, shot }) => ({ entry_id: id, body: { kind: "shot" as const, ...shot } })),
    ]),
    ...plan.objectives.flatMap((goal) =>
      languages.map((language) => ({
        entry_id: `goal.${goal.id}.${language}`,
        body: { kind: "label" as const, language, text: goal.label[language]! },
      })),
    ),
    { entry_id: "look.main", body: { kind: "look", colors: plan.colors, lighting_kelvin: plan.lighting_kelvin } },
    { entry_id: "sound.main", body: { kind: "sound", ambience: plan.ambience } },
    { entry_id: "room.main", body: { kind: "room", level: level as unknown as Record<string, unknown> } },
    ...[...props].map(([assetId, forge]) => ({ entry_id: `prop.${assetId}`, body: { kind: "prop" as const, forge } })),
  ];
}

/** The steps that build a planned game, in an order where every step comes after what it needs. */
export function planSteps(plan: GamePlan, kits: ForgeKit[]): StepDefinition[] {
  const propIds = [...new Set([plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props].map((p) => p.asset_id))];
  const kitOf = (assetId: string) => {
    const forge = [plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props].find((p) => p.asset_id === assetId)!.forge;
    const kit = kits.find((k) => k.id === forge.kit);
    if (!kit) throw new Error(`Unknown prop kit '${forge.kit}'.`);
    return kit;
  };
  const sync = (name: string, label: string, after: string[], reads: string[], payload: Record<string, unknown> = {}) => ({
    name,
    capability: GATE_CAPABILITY,
    department: "Studio Director",
    after,
    reads,
    output_contract: "sync-report.v1",
    payload: { sync: label, ...payload },
  });
  const props = propIds.map((assetId) => ({
    name: `asset_${assetId}`,
    capability: "asset.generate_and_import",
    department: "3D/Environment Artist",
    after: [],
    reads: [`prop.${assetId}`],
    output_contract: "engine-import-report.v1",
    payload: { asset_id: assetId, semantic_role: kitOf(assetId).role, max_triangles: kitOf(assetId).max_triangles },
  }));

  const languages = languagesOf(plan);
  const { characters, scenes } = plan.script;
  const timings = scenes.map((s) => `timing.${sceneId(s.when)}`);
  const linesIn = (language: Language) => [
    ...scenes.flatMap((s) => s.lines.map((l) => lineId(s, l, language))),
    ...plan.objectives.map((o) => `goal.${o.id}.${language}`),
  ];
  const script = [
    ...characters.map((c) => `character.${c.id}`),
    ...scenes.map((s) => `scene.${sceneId(s.when)}`),
    ...languages.flatMap(linesIn),
    ...timings,
  ];
  const subtitles = languages.map((language) => ({
    name: `subtitles_${language}`,
    capability: "text.subtitles",
    department: "Subtitles",
    after: ["script_lock"],
    reads: [...linesIn(language), ...timings],
    output_contract: "subtitles.v2",
    // All languages, because this step also removes the files of those the game no longer has.
    payload: { language, main: language === plan.language, languages },
  }));
  const words = subtitles.map((s) => s.name);
  const filmed = scenes.filter((s) => hasCamera(s.when));
  const shots = [
    ...filmed.map((s) => `timing.${sceneId(s.when)}`),
    ...filmed.flatMap((s) => shotList(s, plan.objectives).map((shot) => shot.id)),
  ];

  return [
    { name: "style_bible", capability: "design.style_bible", department: "Art Director", after: [], reads: ["look.main"], output_contract: "style-bible.v1" },
    { name: "sound", capability: "audio.synthesize", department: "Sound Designer", after: [], reads: ["sound.main"], output_contract: "sound-set.v1" },
    // Opening and compiling the project takes a minute. Doing it now costs nothing: the modellers are busy.
    {
      name: "game_code",
      capability: "engine.prepare_project",
      department: "Gameplay Engineer",
      after: [],
      reads: [],
      output_contract: "engine-project.v1",
      policy: { requires_editor_lock: true },
    },
    ...props,
    // Approving the plan in Studio approves its script and its look.
    sync("script_lock", "Script lock", [], script, { approved_plan: true }),
    sync("look_lock", "Look lock", ["style_bible"], ["look.main"], { approved_plan: true }),
    ...subtitles,
    {
      name: "level_graybox",
      capability: "level.graybox_room",
      department: "Level Designer",
      after: ["look_lock", "sound", "game_code", ...props.map((p) => p.name)],
      reads: ["room.main"],
      output_contract: "level-graybox.v1",
      payload: { shared_asset_ids: propIds },
      policy: { requires_editor_lock: true },
    },
    // Needs the room only as the planner laid it out, so it is done before the engine has built it.
    {
      name: "camera",
      capability: "cinematic.stage_camera",
      department: "Camera",
      after: ["script_lock"],
      reads: ["room.main", ...shots],
      output_contract: "camera-path.v1",
      payload: { scenes: filmed.map((s) => sceneId(s.when)) },
    },
    {
      name: "cinematics",
      capability: "cinematic.author_sequence",
      department: "Cinematic Director",
      after: ["script_lock", "camera", "level_graybox"],
      reads: [],
      output_contract: "native-sequence.v2",
      policy: { requires_editor_lock: true },
    },
    sync("previs_lock", "Previs lock", ["camera", "cinematics"], shots),
    sync("content_lock", "Content lock", ["previs_lock", "cinematics", ...words], [...new Set([...script, ...shots, ...propIds.map((id) => `prop.${id}`)])]),
    {
      name: "qa_compile_smoke",
      capability: "engine.compile_check",
      department: "QA Engineer",
      after: ["content_lock", "cinematics", ...words],
      reads: [],
      output_contract: "qa-report.v1",
      payload: { package_and_play: true },
    },
    // Picture lock: a person decides before anything is released.
    {
      name: "release_gate",
      capability: "release.export_bundle",
      department: "Release Manager",
      after: ["qa_compile_smoke"],
      reads: [],
      output_contract: "release-bundle.v1",
      policy: { max_attempts: 1, requires_approval: true },
    },
  ];
}

/**
 * Why a sync point cannot pass, or nothing. Every step before it must have finished on current
 * entries, and every entry it names must exist, with every timing reference pointing at one.
 */
export function syncProblems(engine: ZoawuEngine, task: Task): string[] {
  const problems: string[] = [];
  const tasks = new Map(engine.listTasks(task.project_id).map((t) => [t.task_id, t]));
  const before = new Set<string>();
  const visit = (ids: string[]) => {
    for (const id of ids) if (!before.has(id)) (before.add(id), visit(tasks.get(id)?.depends_on ?? []));
  };
  visit(task.depends_on);

  const name = (t: Task) => String(t.payload.step ?? t.payload.asset_id ?? t.capability);
  for (const id of before) {
    const step = tasks.get(id);
    if (!step || step.state !== "SUCCEEDED") problems.push(`${step ? name(step) : id} has not finished.`);
    else if (step.stale) problems.push(`${name(step)} is out of date.`);
    else {
      for (const entryId of step.reads) {
        const latest = engine.bible.get(task.project_id, entryId)?.revision;
        if (step.read_revisions[entryId] !== latest) problems.push(`${name(step)} used an older ${entryId}.`);
      }
    }
  }
  for (const entryId of task.reads) {
    const entry = engine.bible.get(task.project_id, entryId);
    if (!entry) problems.push(`${entryId} is missing from the production bible.`);
    else if (entry.body.kind === "timing") {
      for (const row of entry.body.rows) {
        if (!engine.bible.get(task.project_id, row.ref)) problems.push(`${entryId} points at ${row.ref}, which does not exist.`);
      }
    }
  }
  return problems;
}
