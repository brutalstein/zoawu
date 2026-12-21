import {
  CONTRACT_SCHEMA_VERSION,
  GddRevisionSchema,
  type GddRevision,
  type Task,
} from "@zoawu/contracts";
import type { ZoawuEngine } from "./orchestrator.js";

export interface BriefInput {
  title: string;
  genre: string;
  core_loop: string;
  controls: string[];
  acceptance_scenarios: string[];
  approved_by_user?: boolean;
}

export interface SignalBelowPlanSummary {
  project_id: string;
  gdd_revision: number;
  tasks: Task[];
}

/** Everything the Signal Below room is built from. The door is sized to fill its 1.4 m doorway. */
const SIGNAL_BELOW_PROPS = [
  { key: "door", asset_id: "door_security_01", role: "interactable_locked_door", max_triangles: 5000, forge: { kit: "security_door", size_m: [1.4, 0.16, 2.4] } },
  { key: "keycard", asset_id: "keycard_access_01", role: "collectible_key_item", max_triangles: 1000, forge: { kit: "access_keycard" } },
  { key: "terminal", asset_id: "power_terminal_01", role: "interactable_power_switch", max_triangles: 6000, forge: { kit: "power_terminal" } },
  { key: "wall_panel", asset_id: "wall_panel_01", role: "modular_architecture", max_triangles: 4000, forge: { kit: "wall_panel" } },
  { key: "light", asset_id: "bulkhead_light_01", role: "light_fixture", max_triangles: 3000, forge: { kit: "bulkhead_light" } },
  { key: "crate", asset_id: "supply_crate_01", role: "static_cover", max_triangles: 4000, forge: { kit: "supply_crate" } },
  { key: "barrel", asset_id: "fuel_barrel_01", role: "static_prop", max_triangles: 4000, forge: { kit: "fuel_barrel" } },
  { key: "pipe", asset_id: "valve_pipe_01", role: "set_dressing", max_triangles: 6000, forge: { kit: "valve_pipe" } },
];

/**
 * Virtual Studio Producer & Planner (U06):
 * Turns a structured project brief into a versioned GDD and a deterministic
 * dependency DAG for the P0 vertical slice ("Signal Below").
 * Updating the GDD revision invalidates affected downstream tasks cleanly.
 */
export class StudioPlanner {
  constructor(private readonly engine: ZoawuEngine) {}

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

  /**
   * Generates the deterministic dependency DAG for the P0 one-room vertical slice
   * ("Signal Below": door, keycard, power terminal, graybox, intro cinematic, compile QA, release pack).
   */
  planSignalBelowVerticalSlice(projectId: string): SignalBelowPlanSummary {
    const project = this.engine.getProject(projectId);
    let gdd = this.getLatestGdd(projectId);
    if (!gdd) {
      gdd = this.saveGddRevision(projectId, {
        title: "Signal Below — Sector 01 Vertical Slice",
        genre: "First-Person Sci-Fi Horror / Adventure",
        core_loop:
          "Explore compact research room, restore backup power at terminal, collect access keycard, unlock security door, trigger exit camera sequence.",
        controls: ["WASD move", "Mouse look", "E interact", "Esc pause / skip cutscene"],
        acceptance_scenarios: [
          "Opening camera cut transitions cleanly to first-person gameplay",
          "Keycard pickup updates inventory and unlocks security door without softlock",
          "Compiled project passes zero-error Blueprint check and exports rights manifest",
        ],
        approved_by_user: true,
      }).gdd;
    }

    const rev = this.engine.getProject(projectId).revision;
    const gddRev = gdd.gdd_revision;
    const prefix = `sb_r${gddRev}`;

    const styleTask = this.engine.createTask({
      task_id: `${projectId}_${prefix}_style_bible`,
      project_id: projectId,
      expected_project_revision: rev,
      capability: "design.style_bible",
      depends_on: [],
      inputs: [],
      payload: {
        gdd_revision: gddRev,
        department: "Art Director",
        colors: { background: "#05070A", wall: "#3D454D", accent: "#FFC27A", signal: "#26E673" },
        lighting_kelvin: 7500,
      },
      output_contract: "style-bible.v1",
      policy: {
        cloud_allowed: false,
        max_cost_micros: 0,
        max_attempts: 2,
        requires_editor_lock: false,
        requires_approval: false,
      },
      idempotency_key: `${prefix}:style_bible`,
    });

    const assetTasks = SIGNAL_BELOW_PROPS.map((prop) =>
      this.engine.createTask({
        task_id: `${projectId}_${prefix}_asset_${prop.key}`,
        project_id: projectId,
        expected_project_revision: rev,
        capability: "asset.generate_and_import",
        depends_on: [styleTask.task_id],
        inputs: [],
        payload: {
          gdd_revision: gddRev,
          department: "3D/Environment Artist",
          asset_id: prop.asset_id,
          semantic_role: prop.role,
          forge: prop.forge,
          max_triangles: prop.max_triangles,
        },
        output_contract: "engine-import-report.v1",
        policy: {
          cloud_allowed: false,
          max_cost_micros: 0,
          max_attempts: 2,
          requires_editor_lock: true,
          requires_approval: false,
        },
        idempotency_key: `${prefix}:asset_${prop.key}`,
      }),
    );

    const grayboxTask = this.engine.createTask({
      task_id: `${projectId}_${prefix}_level_graybox`,
      project_id: projectId,
      expected_project_revision: rev,
      capability: "level.graybox_room",
      depends_on: assetTasks.map((task) => task.task_id),
      inputs: [],
      payload: {
        gdd_revision: gddRev,
        department: "Level Designer",
        room_dimensions_m: [8, 8, 3.4],
        shared_asset_ids: SIGNAL_BELOW_PROPS.map((prop) => prop.asset_id),
      },
      output_contract: "level-graybox.v1",
      policy: {
        cloud_allowed: false,
        max_cost_micros: 0,
        max_attempts: 2,
        requires_editor_lock: true,
        requires_approval: false,
      },
      idempotency_key: `${prefix}:level_graybox`,
    });

    const cinematicTask = this.engine.createTask({
      task_id: `${projectId}_${prefix}_cinematic_intro`,
      project_id: projectId,
      expected_project_revision: rev,
      capability: "cinematic.author_sequence",
      depends_on: [grayboxTask.task_id],
      inputs: [],
      payload: {
        gdd_revision: gddRev,
        department: "Cinematic Director",
        sequence_id: "SEQ_Sector01_Intro",
        shared_asset_ids: ["door_security_01", "power_terminal_01"],
        skippable: true,
        subtitles_enabled: true,
      },
      output_contract: "native-sequence.v1",
      policy: {
        cloud_allowed: false,
        max_cost_micros: 0,
        max_attempts: 2,
        requires_editor_lock: true,
        requires_approval: false,
      },
      idempotency_key: `${prefix}:cinematic_intro`,
    });

    const qaTask = this.engine.createTask({
      task_id: `${projectId}_${prefix}_qa_compile_smoke`,
      project_id: projectId,
      expected_project_revision: rev,
      capability: "engine.compile_check",
      depends_on: [cinematicTask.task_id],
      inputs: [],
      payload: {
        gdd_revision: gddRev,
        department: "QA Engineer",
        package_and_play: true,
      },
      output_contract: "qa-report.v1",
      policy: {
        cloud_allowed: false,
        max_cost_micros: 0,
        max_attempts: 2,
        requires_editor_lock: false,
        requires_approval: false,
      },
      idempotency_key: `${prefix}:qa_compile_smoke`,
    });

    const releaseGateTask = this.engine.createTask({
      task_id: `${projectId}_${prefix}_release_gate`,
      project_id: projectId,
      expected_project_revision: rev,
      capability: "release.export_bundle",
      depends_on: [qaTask.task_id],
      inputs: [],
      payload: {
        gdd_revision: gddRev,
        department: "Release Manager",
      },
      output_contract: "release-bundle.v1",
      policy: {
        cloud_allowed: false,
        max_cost_micros: 0,
        max_attempts: 1,
        requires_editor_lock: false,
        requires_approval: true, // Explicit human gate before release pack
      },
      idempotency_key: `${prefix}:release_gate`,
    });

    return {
      project_id: projectId,
      gdd_revision: gddRev,
      tasks: [
        styleTask,
        ...assetTasks,
        grayboxTask,
        cinematicTask,
        qaTask,
        releaseGateTask,
      ],
    };
  }
}
