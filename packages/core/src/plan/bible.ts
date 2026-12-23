import {
  BibleEntryBodySchema,
  BibleEntrySchema,
  BibleIdSchema,
  CONTRACT_SCHEMA_VERSION,
  type BibleEntry,
  type BibleEntryBody,
} from "@zoawu/contracts";
import type { ZoawuDatabase } from "../storage/db.js";

/**
 * Every fact the departments build from, by ID and revision (ADR-0003). Entries are never changed
 * in place: a different body is a new revision, and its readers are told through `onRevised`.
 */
export class ProductionBible {
  constructor(
    private readonly zdb: ZoawuDatabase,
    private readonly onRevised: (projectId: string, revised: Array<{ entry_id: string; revision: number }>) => void,
  ) {}

  /** Stores the entries whose body changed and returns their IDs. */
  write(projectId: string, entries: Array<{ entry_id: string; body: BibleEntryBody }>): string[] {
    return this.zdb.transaction(() => {
      const revised: Array<{ entry_id: string; revision: number }> = [];
      const now = new Date().toISOString();
      for (const entry of entries) {
        const id = BibleIdSchema.parse(entry.entry_id);
        const body = BibleEntryBodySchema.parse(entry.body);
        const latest = this.get(projectId, id);
        // Parsed bodies list their fields in schema order, so equal content serializes equally.
        if (latest && JSON.stringify(latest.body) === JSON.stringify(body)) continue;
        const revision = (latest?.revision ?? 0) + 1;
        this.zdb.db
          .prepare(
            "INSERT INTO bible_entries (project_id, entry_id, revision, kind, body_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(projectId, id, revision, body.kind, JSON.stringify(body), now);
        revised.push({ entry_id: id, revision });
      }
      if (revised.length > 0) this.onRevised(projectId, revised);
      return revised.map((r) => r.entry_id);
    });
  }

  /** The latest revision, or the one asked for. */
  get(projectId: string, entryId: string, revision?: number): BibleEntry | undefined {
    const row = (
      revision === undefined
        ? this.zdb.db
            .prepare("SELECT * FROM bible_entries WHERE project_id = ? AND entry_id = ? ORDER BY revision DESC LIMIT 1")
            .get(projectId, entryId)
        : this.zdb.db
            .prepare("SELECT * FROM bible_entries WHERE project_id = ? AND entry_id = ? AND revision = ?")
            .get(projectId, entryId, revision)
    ) as Record<string, unknown> | undefined;
    return row && this.map(row);
  }

  /** The latest revision of every entry, by ID. */
  list(projectId: string): BibleEntry[] {
    const rows = this.zdb.db
      .prepare(
        `SELECT b.* FROM bible_entries b
         JOIN (SELECT entry_id, MAX(revision) AS revision FROM bible_entries WHERE project_id = ? GROUP BY entry_id) m
           ON b.entry_id = m.entry_id AND b.revision = m.revision
         WHERE b.project_id = ? ORDER BY b.entry_id`,
      )
      .all(projectId, projectId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.map(row));
  }

  private map(row: Record<string, unknown>): BibleEntry {
    return BibleEntrySchema.parse({
      schema_version: CONTRACT_SCHEMA_VERSION,
      project_id: row.project_id,
      entry_id: row.entry_id,
      revision: Number(row.revision),
      body: JSON.parse(String(row.body_json)),
      created_at: row.created_at,
    });
  }
}
