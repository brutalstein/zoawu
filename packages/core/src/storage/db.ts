import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "0001_initial_zoawu_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        engine_id TEXT NOT NULL,
        engine_version TEXT NOT NULL,
        target_json TEXT NOT NULL,
        root_handle TEXT NOT NULL UNIQUE,
        local_root_path TEXT NOT NULL,
        privacy TEXT NOT NULL,
        budget_currency TEXT NOT NULL,
        budget_max_micros INTEGER NOT NULL CHECK (budget_max_micros >= 0),
        gdd_revision INTEGER NOT NULL DEFAULT 0,
        style_revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        task_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        expected_project_revision INTEGER NOT NULL,
        capability TEXT NOT NULL,
        depends_on_json TEXT NOT NULL,
        inputs_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        output_contract TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        state TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        worker_id TEXT,
        lease_expires_at TEXT,
        stale INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_project_state ON tasks(project_id, state);

      CREATE TABLE IF NOT EXISTS editor_locks (
        project_id TEXT PRIMARY KEY REFERENCES projects(project_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        lease_expires_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assets (
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        asset_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        semantic_role TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        processed_hash TEXT NOT NULL,
        source_format TEXT NOT NULL,
        record_json TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, asset_id, revision)
      );

      CREATE TABLE IF NOT EXISTS budget_reservations (
        reservation_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        currency TEXT NOT NULL,
        reserved_micros INTEGER NOT NULL CHECK (reserved_micros >= 0),
        settled_micros INTEGER NOT NULL DEFAULT 0 CHECK (settled_micros >= 0),
        refunded_micros INTEGER NOT NULL DEFAULT 0 CHECK (refunded_micros >= 0),
        state TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS usage_events (
        usage_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        access_mode TEXT NOT NULL,
        provider_job_id TEXT,
        currency TEXT NOT NULL,
        actual_micros INTEGER NOT NULL CHECK (actual_micros >= 0),
        recorded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        approval_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        task_id TEXT,
        scope TEXT NOT NULL,
        max_cost_micros INTEGER NOT NULL DEFAULT 0,
        decision TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE TABLE IF NOT EXISTS evidence_records (
        evidence_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,
        record_json TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_events (
        cursor INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        task_id TEXT,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_job_events_project_cursor ON job_events(project_id, cursor);
    `,
  },
  {
    version: 2,
    name: "0002_gdd_and_style_bibles",
    sql: `
      CREATE TABLE IF NOT EXISTS gdd_revisions (
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        gdd_revision INTEGER NOT NULL,
        record_json TEXT NOT NULL,
        approved_by_user INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, gdd_revision)
      );

      CREATE TABLE IF NOT EXISTS style_bibles (
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        style_revision INTEGER NOT NULL,
        record_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, style_revision)
      );
    `,
  },
  {
    version: 3,
    name: "0003_production_bible",
    sql: `
      CREATE TABLE IF NOT EXISTS bible_entries (
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        entry_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        kind TEXT NOT NULL,
        body_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, entry_id, revision)
      );
      ALTER TABLE tasks ADD COLUMN reads_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE tasks ADD COLUMN read_revisions_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 4,
    name: "0004_removed",
    sql: `
      ALTER TABLE projects ADD COLUMN removed_at TEXT;
      CREATE TABLE IF NOT EXISTS removed_assets (
        project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
        asset_id TEXT NOT NULL,
        removed_at TEXT NOT NULL,
        PRIMARY KEY (project_id, asset_id)
      );
    `,
  },
  {
    version: 5,
    name: "0005_reservation_provider_job",
    sql: `
      ALTER TABLE budget_reservations ADD COLUMN provider_job_id TEXT;
    `,
  },
];

export class ZoawuDatabase {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  private txDepth = 0;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    try {
      this.db.exec("PRAGMA foreign_keys = ON;");
      this.db.exec("PRAGMA busy_timeout = 5000;");
      if (dbPath !== ":memory:") {
        this.db.exec("PRAGMA journal_mode = WAL;");
        this.db.exec("PRAGMA synchronous = NORMAL;");
      }
      this.migrate();
    } catch (err) {
      this.db.close();
      throw err;
    }
  }

  migrate(): number {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    let latest = appliedRows.at(-1)?.version ?? 0;
    const newest = MIGRATIONS.at(-1)!.version;
    if (latest > newest) throw new Error("This Zoawu folder was used by a newer version of Zoawu. Update Zoawu to open it.");
    if (latest > 0 && latest < newest && this.dbPath !== ":memory:") {
      const copy = `${this.dbPath}.before-${newest}.bak`;
      rmSync(copy, { force: true }); // of an update that did not go through: the database is still the same
      this.db.prepare("VACUUM INTO ?").run(copy);
    }
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, new Date().toISOString());
        this.db.exec("COMMIT");
        latest = migration.version;
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }
    return latest;
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth === 0) {
      this.db.exec("BEGIN IMMEDIATE");
      this.txDepth = 1;
      try {
        const result = fn();
        this.db.exec("COMMIT");
        return result;
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      } finally {
        this.txDepth = 0;
      }
    }

    const sp = `zoawu_sp_${this.txDepth}`;
    this.txDepth += 1;
    this.db.exec(`SAVEPOINT ${sp}`);
    try {
      const result = fn();
      this.db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      this.db.exec(`RELEASE SAVEPOINT ${sp}`);
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  getJournalMode(): string {
    const row = this.db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    return row.journal_mode;
  }

  close(): void {
    this.db.close();
  }
}
