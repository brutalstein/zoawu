/**
 * Live T2 proof: runs the same Signal Below pipeline Studio runs, on the sample Unity project.
 * Needs Blender and Unity. Every step has to leave real files; nothing here falls back to a mock.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Task } from "../packages/contracts/src/index.js";
import { LANGUAGES, SIGNAL_BELOW, writeFileAtomicSync, ZoawuEngine, type CameraPath, type WordFile } from "../packages/core/src/index.js";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  readUnityProject,
} from "../packages/engine-adapters/src/index.js";
import { createLiveLocalServices, Departments } from "../services/local-daemon/src/index.js";
import { oneTake } from "./one-take.js";

const repoRoot = process.cwd();
const projectDir = path.resolve(repoRoot, "samples", "signal-below-unity");
const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-t2-"));
const engine = new ZoawuEngine({
  dbPath: path.join(home, "state", "zoawu.db"),
  artifactsDir: path.join(home, "artifacts"),
  offlineMode: true,
});

async function main() {
  const services = createLiveLocalServices(engine);
  if (services.mode !== "live") throw new Error("Blender not found. Install it before running the live T2 proof.");

  const project = engine.createProject({
    name: "Signal Below",
    root_path: projectDir,
    engine: { id: "unity", version: "probe-required" },
    privacy: "local-only",
    budget: { currency: "USD", max_micros: 0 },
  } as never);
  services.prepareProject(project);
  if (!services.engineFor(project).buildSlice) throw new Error(`${projectDir} is not a Unity project.`);

  const first = services.planner.planGame(project.project_id, SIGNAL_BELOW);

  const nameOf = (task: Task) => String(task.payload.step ?? task.payload.asset_id ?? task.capability);
  const departments = new Departments(services, "t2");
  const began = Date.now();
  async function runReady() {
    const steps = await departments.run(project.project_id, {
      onFinished: (task) => console.log(`[T2] ${((Date.now() - began) / 1000).toFixed(1)} s: ${nameOf(task)} ${task.state}`),
    });
    for (const { task_id } of steps) {
      const task = engine.getTask(task_id);
      if (task.state !== "SUCCEEDED") throw new Error(`${nameOf(task)} failed: ${task.error_message}`);
      if (["recorded", "mock"].includes(String(task.result?.mode))) throw new Error(`${nameOf(task)} produced no real output.`);
    }
  }
  async function build(plan: typeof first) {
    await runReady();
    engine.recordApproval({
      projectId: project.project_id,
      taskId: plan.tasks.at(-1)!.task_id,
      scope: "publish",
      decision: "APPROVED",
      actor: "t2-script",
      reason: "Every earlier step passed.",
    });
    await runReady();
    const tasks = plan.tasks.map((t) => engine.getTask(t.task_id));
    const unfinished = tasks.filter((t) => t.state !== "SUCCEEDED" || t.stale);
    if (unfinished.length > 0) throw new Error(`Not finished: ${unfinished.map(nameOf).join(", ")}`);
    return tasks;
  }
  await build(first);

  // The opening becomes one take of a minute. The models, the look, the sound and the room are kept.
  const changedAt = Date.now();
  const idea = oneTake();
  const opening = idea.script.scenes[0]!;
  const plan = services.planner.planGame(project.project_id, { brief: SIGNAL_BELOW.brief, idea });
  const redone = plan.tasks.filter((t) => !plan.reused_steps.includes(nameOf(t))).map(nameOf);
  console.log(`[T2] Script change keeps ${plan.reused_steps.length} steps and redoes: ${redone.join(", ")}`);
  const tasks = await build(plan);
  const words = LANGUAGES.map((language) => {
    const file = path.join(projectDir, "Assets", "Zoawu", "Resources", "Words", `${language}.json`);
    const { scenes } = JSON.parse(readFileSync(file, "utf8")) as WordFile;
    const shown = scenes.find((s) => s.id === "intro")!.cues.map((c) => c.text.replace(/\n/g, " ")).join(" ");
    if (shown !== opening.lines.map((l) => l.text[language]).join(" ")) {
      throw new Error(`The subtitles in '${language}' do not carry the changed opening.`);
    }
    return { language, cues: scenes.reduce((n, s) => n + s.cues.length, 0) };
  });
  const release = plan.tasks.at(-1)!;

  // Seconds from the first step, as the event log recorded them.
  const events = engine.listEvents(0, project.project_id);
  const timeOf = (task: Task, type: string) =>
    Date.parse(events.findLast((e) => e.task_id === task.task_id && e.event_type === type)!.created_at);
  const start = Math.min(...tasks.map((t) => timeOf(t, "task.leased")));
  const seconds = (at: number) => Math.round((at - start) / 100) / 10;

  const packaged = tasks.find((t) => t.payload.package_and_play)?.result;
  const exe = path.join(projectDir, "Builds", "Win64", "Game.exe");
  const unity = readUnityProject(projectDir);
  const film = JSON.parse(readFileSync(path.join(projectDir, "Assets", "Zoawu", "Cinematics", "intro-camera.json"), "utf8")) as CameraPath;
  const evidencePath = path.resolve(repoRoot, "docs", "phase-1-t2-evidence.json");
  const evidence = {
    schema_version: 4,
    proof: "Phase 1 live T2 vertical slice: Signal Below, run through the Zoawu pipeline",
    recorded_at: new Date().toISOString(),
    engine: {
      id: "unity",
      version: unity.editorVersion,
      mcp_package: unity.hasUnityMcpPackage ? COPLAY_UNITY_MCP_UPM_URL : null,
      mode: "real",
    },
    dcc: {
      id: "blender",
      executable: path.basename(discoverBlenderExecutable().executable ?? ""),
      mode: "real",
    },
    production_bible: engine.bible.list(project.project_id).map((e) => ({ entry: e.entry_id, revision: e.revision })),
    opening: { length_s: film.length_s, shots: film.shots },
    script_change: {
      lines: opening.lines.length,
      kept_steps: plan.reused_steps,
      redone_steps: redone,
      seconds: Math.round((Date.now() - changedAt) / 100) / 10,
    },
    words,
    /** Measured in the packaged game, one playthrough per language. */
    subtitles: packaged?.subtitles,
    /** Measured in one more run of the packaged game that watches, reloads and skips the opening. */
    camera: packaged?.camera,
    steps: tasks.map((t) => ({
      step: nameOf(t),
      department: t.payload.department,
      started_s: seconds(timeOf(t, "task.leased")),
      finished_s: seconds(timeOf(t, "task.succeeded")),
      outputs: t.result?.outputs ?? [t.result?.relative_path],
    })),
    assets: engine.listAssetRevisions(project.project_id).map((a) => ({
      asset_id: a.asset_id,
      relative_path: a.local_relative_path,
      sha256: a.processed_hash,
      license: a.provenance.license_classification,
      commercial_use: a.provenance.commercial_use,
      recipe: a.recipe,
      metrics: {
        triangle_count: a.quality_metrics.triangle_count,
        material_count: a.quality_metrics.material_count,
        bytes: a.quality_metrics.bytes,
        bounds_m: a.quality_metrics.bounds_m,
      },
    })),
    packaged_build: {
      path: "Builds/Win64/Game.exe",
      bytes: statSync(exe).size,
      sha256: createHash("sha256").update(readFileSync(exe)).digest("hex"),
      reached_ending: true, // the package step fails otherwise
      rendered_frames: packaged?.frames,
      recorded_sound: packaged?.recording,
    },
    release: {
      // The release step unpacks the source elsewhere, builds it there and plays that build.
      source_rebuilt_and_played: true,
      files: engine.getTask(release.task_id).result?.files,
    },
  };
  writeFileAtomicSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`[T2] Passed. Evidence: ${path.relative(repoRoot, evidencePath)}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    engine.close();
    rmSync(home, { recursive: true, force: true });
  });
