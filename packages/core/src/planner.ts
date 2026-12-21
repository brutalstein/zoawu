import {
  CONTRACT_SCHEMA_VERSION,
  GamePlanSchema,
  GddRevisionSchema,
  PlanIdeaSchema,
  type CreateTaskInput,
  type ForgeKit,
  type ForgeSpec,
  type GamePlan,
  type GddRevision,
  type PlanIdea,
  type Task,
} from "@zoawu/contracts";
import { draftPlan, type Draft } from "./brief.js";
import { assemblePlan, layOut } from "./layout.js";
import { OrchestratorError, type ZoawuEngine } from "./orchestrator.js";

export interface BriefInput {
  title: string;
  genre: string;
  core_loop: string;
  controls: string[];
  acceptance_scenarios: string[];
  approved_by_user?: boolean;
  brief?: string;
  plan?: GamePlan;
}

export interface GamePlanSummary {
  project_id: string;
  gdd_revision: number;
  /** Finished props of the previous revision that this one keeps. */
  reused_asset_ids: string[];
  tasks: Task[];
}

/**
 * Virtual Studio Producer & Planner (U06):
 * Turns an approved plan into a versioned GDD and the dependency DAG that builds the game.
 * A new revision replaces the old steps, but keeps props whose look did not change.
 */
export class StudioPlanner {
  constructor(
    private readonly engine: ZoawuEngine,
    private readonly kits: ForgeKit[],
  ) {}

  saveGddRevision(projectId: string, brief: BriefInput): {
    gdd: GddRevision;
    invalidatedTaskIds: string[];
  } {
    return this.engine.zdb.transaction(() => {
      const project = this.engine.getProject(projectId);
      const nextRev = project.gdd_revision + 1;
      const now = new Date().toISOString();

      const gdd = GddRevisionSchema.parse({
        schema_version: CONTRACT_SCHEMA_VERSION,
        project_id: projectId,
        gdd_revision: nextRev,
        title: brief.title,
        genre: brief.genre,
        core_loop: brief.core_loop,
        controls: brief.controls,
        acceptance_scenarios: brief.acceptance_scenarios,
        approved_by_user: brief.approved_by_user ?? false,
        brief: brief.brief,
        plan: brief.plan,
        created_at: now,
      });

      this.engine.zdb.db
        .prepare(
          "INSERT INTO gdd_revisions (project_id, gdd_revision, record_json, approved_by_user, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(projectId, nextRev, JSON.stringify(gdd), gdd.approved_by_user ? 1 : 0, now);

      this.engine.zdb.db
        .prepare("UPDATE projects SET gdd_revision = ?, updated_at = ? WHERE project_id = ?")
        .run(nextRev, now, projectId);

      // If this is a scope change (revision > 1), invalidate downstream GDD-dependent tasks
      const invalidatedTaskIds: string[] = [];
      if (nextRev > 1) {
        const tasks = this.engine.listTasks(projectId);
        for (const task of tasks) {
          const boundGddRev =
            typeof task.payload.gdd_revision === "number" ? task.payload.gdd_revision : 0;
          if (boundGddRev > 0 && boundGddRev < nextRev) {
            this.engine.zdb.db
              .prepare("UPDATE tasks SET stale = 1, updated_at = ? WHERE task_id = ?")
              .run(now, task.task_id);
            invalidatedTaskIds.push(task.task_id);
          }
        }
      }

      return { gdd, invalidatedTaskIds };
    });
  }

  getLatestGdd(projectId: string): GddRevision | undefined {
    const row = this.engine.zdb.db
      .prepare(
        "SELECT record_json FROM gdd_revisions WHERE project_id = ? ORDER BY gdd_revision DESC LIMIT 1",
      )
      .get(projectId) as { record_json: string } | undefined;
    if (!row) return undefined;
    return GddRevisionSchema.parse(JSON.parse(row.record_json));
  }

  draft(brief: string, projectName: string): Draft {
    return draftPlan(brief, this.kits, projectName);
  }

  /** Records the plan as an approved GDD revision and creates the steps that build it. */
  planGame(projectId: string, input: { brief: string; idea: PlanIdea }): GamePlanSummary {
    const parsed = PlanIdeaSchema.safeParse(input.idea);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new OrchestratorError("INVALID_PLAN", `Plan field '${issue?.path.join(".")}': ${issue?.message}`);
    }
    const plan = GamePlanSchema.parse(assemblePlan(parsed.data, this.kits));
    const { level, problems } = layOut(plan, this.kits);
    if (problems.length > 0) throw new OrchestratorError("INVALID_PLAN", problems.join(" "));

    return this.engine.zdb.transaction(() => {
      const steps = this.engine.listTasks(projectId).filter((t) => typeof t.payload.gdd_revision === "number");
      const current = this.getLatestGdd(projectId);
      if (current?.brief === input.brief && JSON.stringify(current.plan) === JSON.stringify(plan)) {
        const tasks = steps.filter((t) => t.payload.gdd_revision === current.gdd_revision);
        return { project_id: projectId, gdd_revision: current.gdd_revision, reused_asset_ids: [], tasks };
      }
      if (steps.some((t) => t.state === "RUNNING")) {
        throw new OrchestratorError("PLAN_BUSY", "A step is still running. Wait for it before changing the plan.");
      }

      const { gdd } = this.saveGddRevision(projectId, {
        title: plan.title,
        genre: plan.genre,
        core_loop: `${plan.objectives.map((o) => o.label).join(", ")}, then leave through the door.`,
        controls: ["WASD move", "Mouse look", "E interact", "Space skip intro", "R restart"],
        acceptance_scenarios: [
          ...plan.objectives.map((o) => `The player can reach and finish: ${o.label}`),
          "The door opens only after every goal, and the packaged game plays itself to the ending",
          ...(plan.time_limit_s ? [`The ending is reached within ${plan.time_limit_s} seconds`] : []),
        ],
        approved_by_user: true,
        brief: input.brief,
        plan,
      });
      return this.createSteps(projectId, gdd.gdd_revision, plan, level, steps);
    });
  }

  private createSteps(
    projectId: string,
    gddRev: number,
    plan: GamePlan,
    level: ReturnType<typeof layOut>["level"],
    earlier: Task[],
  ): GamePlanSummary {
    const rev = this.engine.getProject(projectId).revision;
    const step = (
      name: string,
      capability: string,
      depends_on: string[],
      output_contract: string,
      payload: Record<string, unknown>,
      policy: Partial<CreateTaskInput["policy"]> = {},
    ) =>
      this.engine.createTask({
        task_id: `${projectId}_r${gddRev}_${name}`,
        project_id: projectId,
        expected_project_revision: rev,
        capability,
        depends_on,
        inputs: [],
        payload: { gdd_revision: gddRev, ...payload },
        output_contract,
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: false,
          requires_approval: false,
          ...policy,
        },
        idempotency_key: `r${gddRev}:${name}`,
      });

    const style = step("style_bible", "design.style_bible", [], "style-bible.v1", {
      department: "Art Director",
      colors: plan.colors,
      lighting_kelvin: plan.lighting_kelvin,
    });

    const sound = step("sound", "audio.synthesize", [], "sound-set.v1", {
      department: "Sound Designer",
      ambience: plan.ambience,
    });

    // Opening and compiling the project takes a minute. Doing it now costs nothing: the modellers are busy.
    const code = step(
      "game_code",
      "engine.prepare_project",
      [],
      "engine-project.v1",
      { department: "Gameplay Engineer" },
      { requires_editor_lock: true },
    );

    const needed = new Map<string, ForgeSpec>();
    for (const { asset_id, forge } of [plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props]) {
      needed.set(asset_id, forge);
    }
    const reused: string[] = [];
    const assets = [...needed].map(([asset_id, forge]) => {
      const last = earlier.filter((t) => t.payload.asset_id === asset_id).at(-1);
      if (last?.state === "SUCCEEDED" && JSON.stringify(last.payload.forge) === JSON.stringify(forge)) {
        this.engine.zdb.db
          .prepare("UPDATE tasks SET stale = 0, payload_json = ? WHERE task_id = ?")
          .run(JSON.stringify({ ...last.payload, gdd_revision: gddRev }), last.task_id);
        reused.push(asset_id);
        return this.engine.getTask(last.task_id);
      }
      const kit = this.kits.find((k) => k.id === forge.kit);
      if (!kit) throw new OrchestratorError("INVALID_PLAN", `Unknown prop kit '${forge.kit}'.`);
      return step(
        `asset_${asset_id}`,
        "asset.generate_and_import",
        [],
        "engine-import-report.v1",
        {
          department: "3D/Environment Artist",
          asset_id,
          semantic_role: kit.role,
          forge,
          max_triangles: kit.max_triangles,
        },
      );
    });
    const kept = new Set(assets.map((t) => t.task_id));
    for (const task of earlier) {
      if (!kept.has(task.task_id)) this.engine.cancelTask(task.task_id, `Replaced by plan revision ${gddRev}`);
    }

    const room = step(
      "level_graybox",
      "level.graybox_room",
      [style, sound, code, ...assets].map((t) => t.task_id),
      "level-graybox.v1",
      { department: "Level Designer", level, shared_asset_ids: [...needed.keys()] },
      { requires_editor_lock: true },
    );
    const intro = step(
      "cinematic_intro",
      "cinematic.author_sequence",
      [room.task_id],
      "native-sequence.v1",
      { department: "Cinematic Director", skippable: true, subtitles_enabled: true },
      { requires_editor_lock: true },
    );
    const qa = step("qa_compile_smoke", "engine.compile_check", [intro.task_id], "qa-report.v1", {
      department: "QA Engineer",
      package_and_play: true,
    });
    const release = step(
      "release_gate",
      "release.export_bundle",
      [qa.task_id],
      "release-bundle.v1",
      { department: "Release Manager" },
      { max_attempts: 1, requires_approval: true }, // a person decides before anything is released
    );
    return {
      project_id: projectId,
      gdd_revision: gddRev,
      reused_asset_ids: reused,
      tasks: [style, sound, code, ...assets, room, intro, qa, release],
    };
  }
}
