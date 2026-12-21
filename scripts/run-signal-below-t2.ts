/**
 * Live T2 proof: runs the same Signal Below pipeline Studio runs, on the sample Unity project.
 * Needs Blender and Unity. Every step has to leave real files; nothing here falls back to a mock.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Task } from "../packages/contracts/src/index.js";
import { SIGNAL_BELOW, writeFileAtomicSync, ZoawuEngine } from "../packages/core/src/index.js";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  readUnityProject,
} from "../packages/engine-adapters/src/index.js";
import { createLiveLocalServices, Departments } from "../services/local-daemon/src/index.js";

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

  const plan = services.planner.planGame(project.project_id, SIGNAL_BELOW);
  const release = plan.tasks.at(-1)!;

  const nameOf = (task: Task) => String(task.payload.asset_id ?? task.capability);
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
  await runReady();
  engine.recordApproval({
    projectId: project.project_id,
    taskId: release.task_id,
    scope: "publish",
    decision: "APPROVED",
    actor: "t2-script",
    reason: "Every earlier step passed.",
  });
  await runReady();

  const tasks = engine.listTasks(project.project_id);
  const unfinished = tasks.filter((t) => t.state !== "SUCCEEDED");
  if (unfinished.length > 0) throw new Error(`Not finished: ${unfinished.map((t) => t.capability).join(", ")}`);

  // Seconds from the first step, as the event log recorded them.
  const events = engine.listEvents(0, project.project_id);
  const timeOf = (task: Task, type: string) =>
    Date.parse(events.findLast((e) => e.task_id === task.task_id && e.event_type === type)!.created_at);
  const first = Math.min(...tasks.map((t) => timeOf(t, "task.leased")));
  const seconds = (at: number) => Math.round((at - first) / 100) / 10;

  const packaged = tasks.find((t) => t.payload.package_and_play)?.result;
  const exe = path.join(projectDir, "Builds", "Win64", "Game.exe");
  const unity = readUnityProject(projectDir);
  const evidencePath = path.resolve(repoRoot, "docs", "phase-1-t2-evidence.json");
  const evidence = {
    schema_version: 2,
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
