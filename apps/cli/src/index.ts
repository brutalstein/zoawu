#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { SIGNAL_BELOW, writeFileAtomicSync, ZoawuEngine } from "@zoawu/core";
import { runSystemDoctor } from "@zoawu/engine-adapters";
import {
  createLiveLocalServices,
  executeLeasedTask,
  startLocalDaemon,
} from "@zoawu/local-daemon";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function getDefaultHomeDir(): string {
  if (process.env.ZOAWU_HOME) return path.resolve(process.env.ZOAWU_HOME);
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "zoawu");
  }
  return path.join(os.homedir(), ".zoawu");
}

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function openEngine(homeDir: string): ZoawuEngine {
  return new ZoawuEngine({
    dbPath: path.join(homeDir, "state", "zoawu.db"),
    artifactsDir: path.join(homeDir, "artifacts"),
    offlineMode: true,
  });
}

export async function runCli(argv: string[]): Promise<CliResult> {
  const { positional, flags } = parseFlags(argv);
  const cmd = positional[0];
  const sub = positional[1];
  const homeDir = typeof flags.home === "string" ? path.resolve(flags.home) : getDefaultHomeDir();
  const asJson = Boolean(flags.json);

  if (!cmd || cmd === "help" || flags.help) {
    return {
      exitCode: 0,
      stdout: [
        "zoawu — local-first AI game production studio CLI",
        "",
        "Commands:",
        "  zoawu doctor [--json]",
        "  zoawu project create --name <name> --root <dir> [--engine unity|unreal|mock] [--budget-micros <n>]",
        "  zoawu project adopt  --name <name> --root <dir> [--engine unity|unreal|mock]",
        "  zoawu project list   [--json]",
        "  zoawu task create    --project <id> --capability <cap> --key <idempotencyKey> [--asset <id>] [--kit <forge kit>] [--depends-on <taskId>]",
        "  zoawu task list      --project <id> [--json]",
        "  zoawu task cancel    --task <id>",
        "  zoawu task rerun     --task <id>                 (requeue it and the steps after it)",
        "  zoawu plan           --project <id> [--brief <text>] [--json]     (without a brief: the Signal Below sample)",
        "  zoawu run            --project <id> [--json]",
        "  zoawu recover        [--json]",
        "  zoawu export         --project <id> [--out <file>]",
        "  zoawu serve          [--port <port>]",
      ].join("\n"),
      stderr: "",
    };
  }

  if (cmd === "doctor") {
    const report = runSystemDoctor();
    if (asJson) {
      return { exitCode: 0, stdout: JSON.stringify(report, null, 2), stderr: "" };
    }
    const lines = [
      `Zoawu Doctor (${report.platform} / ${report.arch}, Node ${report.node_version})`,
      `Offline Ready: ${report.offline_ready ? "YES" : "NO"}`,
      "",
      ...report.checks.map((c) => `  [${c.status.toUpperCase().padEnd(7)}] ${c.id}: ${c.summary}`),
    ];
    return { exitCode: 0, stdout: lines.join("\n"), stderr: "" };
  }

  const engine = openEngine(homeDir);
  try {
    if (cmd === "project" && (sub === "create" || sub === "adopt")) {
      const name = String(flags.name ?? "");
      const root = String(flags.root ?? "");
      if (!name || !root) {
        return { exitCode: 2, stdout: "", stderr: "Required flags: --name <name> --root <dir>" };
      }
      const engineId = (typeof flags.engine === "string" ? flags.engine : "unreal") as
        | "unreal"
        | "godot"
        | "unity"
        | "mock";
      const budgetMicros =
        typeof flags["budget-micros"] === "string" ? Number(flags["budget-micros"]) : 0;

      const input = {
        name,
        root_path: root,
        engine: { id: engineId, version: "probe-required" },
        target: { platform: "windows-x64" as const, resolution: [1920, 1080] as [number, number], fps_goal: 60 },
        privacy: "local-only" as const,
        budget: { currency: "USD", max_micros: budgetMicros },
      };
      const project = sub === "adopt" ? engine.adoptProject(input) : engine.createProject(input);
      if (sub === "create") createLiveLocalServices(engine).prepareProject(project);
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify(project, null, 2)
          : `Project ${sub === "adopt" ? "adopted" : "created"}: ${project.project_id} (${project.name}, engine=${project.engine.id}, rev=${project.revision})`,
        stderr: "",
      };
    }

    if (cmd === "project" && sub === "list") {
      const projects = engine.listProjects();
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify(projects, null, 2)
          : projects.length === 0
            ? "No projects found."
            : projects.map((p) => `${p.project_id}\t${p.name}\tengine=${p.engine.id}\trev=${p.revision}`).join("\n"),
        stderr: "",
      };
    }

    if (cmd === "task" && sub === "create") {
      const projectId = String(flags.project ?? "");
      const capability = String(flags.capability ?? "asset.generate_and_import");
      const key = String(flags.key ?? "");
      if (!projectId || !key) {
        return { exitCode: 2, stdout: "", stderr: "Required flags: --project <id> --key <idempotencyKey>" };
      }
      const project = engine.getProject(projectId);
      const dependsOn = typeof flags["depends-on"] === "string" ? [flags["depends-on"]] : [];
      const payload: Record<string, unknown> = {};
      if (typeof flags.asset === "string") payload.asset_id = flags.asset;
      if (typeof flags.kit === "string") payload.forge = { kit: flags.kit };
      const task = engine.createTask({
        project_id: projectId,
        expected_project_revision: project.revision,
        capability,
        depends_on: dependsOn,
        inputs: [],
        payload,
        output_contract: "zoawu-task-result.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: capability.startsWith("asset.") || capability.startsWith("engine."),
          requires_approval: false,
        },
        idempotency_key: key,
      });
      return {
        exitCode: 0,
        stdout: asJson ? JSON.stringify(task, null, 2) : `Task created: ${task.task_id} [${task.state}]`,
        stderr: "",
      };
    }

    if (cmd === "task" && sub === "list") {
      const projectId = String(flags.project ?? "");
      if (!projectId) return { exitCode: 2, stdout: "", stderr: "Required flag: --project <id>" };
      const tasks = engine.listTasks(projectId);
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify(tasks, null, 2)
          : tasks.map((t) => `${t.task_id}\t${t.state}\t${t.capability}\tattempt=${t.attempt}`).join("\n"),
        stderr: "",
      };
    }

    if (cmd === "task" && sub === "cancel") {
      const taskId = String(flags.task ?? "");
      if (!taskId) return { exitCode: 2, stdout: "", stderr: "Required flag: --task <id>" };
      const canceled = engine.cancelTask(taskId);
      return {
        exitCode: 0,
        stdout: asJson ? JSON.stringify(canceled, null, 2) : `Task canceled: ${canceled.task_id}`,
        stderr: "",
      };
    }

    if (cmd === "task" && sub === "rerun") {
      const taskId = String(flags.task ?? "");
      if (!taskId) return { exitCode: 2, stdout: "", stderr: "Required flag: --task <id>" };
      const task = engine.rerunTask(taskId);
      return {
        exitCode: 0,
        stdout: asJson ? JSON.stringify(task, null, 2) : `Requeued ${task.task_id} and the steps after it.`,
        stderr: "",
      };
    }

    if (cmd === "plan") {
      const projectId = String(flags.project ?? "");
      if (!projectId) return { exitCode: 2, stdout: "", stderr: "Required flag: --project <id>" };
      const services = createLiveLocalServices(engine);
      const project = engine.getProject(projectId);
      const brief = typeof flags.brief === "string" ? flags.brief : undefined;
      const draft = brief ? services.planner.draft(brief, project.name) : { ...SIGNAL_BELOW, notes: [], missing: [] };
      const plan = services.planner.planGame(projectId, { brief: brief ?? SIGNAL_BELOW.brief, idea: draft.idea });
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify({ ...plan, idea: draft.idea, notes: draft.notes, missing: draft.missing }, null, 2)
          : [
              `Planned "${draft.idea.title}" (GDD r${plan.gdd_revision}): ${plan.tasks.length} steps, ${plan.reused_asset_ids.length} finished props kept.`,
              ...draft.idea.objectives.map((o) => `  Goal: ${o.label}`),
              ...draft.notes.map((note) => `  Note: ${note}`),
              ...draft.missing.map((item) => `  Not in this game: ${item}`),
            ].join("\n"),
        stderr: "",
      };
    }

    if (cmd === "run") {
      const projectId = String(flags.project ?? "");
      if (!projectId) return { exitCode: 2, stdout: "", stderr: "Required flag: --project <id>" };
      const services = createLiveLocalServices(engine);
      const workerId = `cli-worker-${process.pid}`;
      const executed: Array<{ task_id: string; state: string; evidence_id: string }> = [];
      for (;;) {
        const leased = engine.leaseNextReadyTask(projectId, workerId);
        if (!leased) break;
        const out = await executeLeasedTask(services, leased, workerId);
        executed.push({
          task_id: out.task.task_id,
          state: out.task.state,
          evidence_id: out.evidenceId,
        });
      }
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify({ project_id: projectId, executed }, null, 2)
          : `Executed ${executed.length} task(s): ${executed.map((e) => `${e.task_id}=${e.state}`).join(", ") || "none ready"}`,
        stderr: "",
      };
    }

    if (cmd === "recover") {
      const recovered = engine.recoverExpiredLeases();
      return {
        exitCode: 0,
        stdout: asJson
          ? JSON.stringify({ recovered }, null, 2)
          : `Recovered ${recovered.length} expired lease(s).`,
        stderr: "",
      };
    }

    if (cmd === "export") {
      const projectId = String(flags.project ?? "");
      if (!projectId) return { exitCode: 2, stdout: "", stderr: "Required flag: --project <id>" };
      const bundle = engine.exportAuditReport(projectId);
      const serialized = JSON.stringify(bundle, null, 2);
      if (typeof flags.out === "string") {
        writeFileAtomicSync(path.resolve(flags.out), serialized);
        return { exitCode: 0, stdout: `Exported audit report to ${path.resolve(flags.out)}`, stderr: "" };
      }
      return { exitCode: 0, stdout: serialized, stderr: "" };
    }

    if (cmd === "serve") {
      const port = typeof flags.port === "string" ? Number(flags.port) : 0;
      const started = await startLocalDaemon({
        homeDir,
        engine,
        port,
        services: createLiveLocalServices(engine),
      });
      process.stdout.write(`Zoawu local daemon listening on ${started.url} (endpoint: ${started.endpointFile})\n`);
      await new Promise<void>((resolve) => {
        const shutdown = async () => {
          await started.close();
          engine.close();
          resolve();
        };
        process.once("SIGINT", () => void shutdown());
        process.once("SIGTERM", () => void shutdown());
      });
      return { exitCode: 0, stdout: "", stderr: "" };
    }

    return { exitCode: 2, stdout: "", stderr: `Unknown command: ${positional.join(" ")}` };
  } finally {
    if (cmd !== "serve") {
      engine.close();
    }
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("index.ts") || process.argv[1].endsWith("index.js"));

if (isMain) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (res.stdout) process.stdout.write(`${res.stdout}\n`);
      if (res.stderr) process.stderr.write(`${res.stderr}\n`);
      process.exitCode = res.exitCode;
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}
