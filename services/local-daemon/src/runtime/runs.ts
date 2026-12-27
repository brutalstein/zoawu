import type { RunEnd, ZoawuEngine } from "@zoawu/core";

/**
 * Writes the steps of whoever makes a game into the same record as the steps of the departments: begun, ended, with evidence.
 * The state that Play shows stays with the project, so that a game can go to another computer without this record.
 */
export class Runs {
  constructor(private readonly engine: ZoawuEngine, private readonly kind: "play" | "arcade") {}

  /** Answers how to close it. `after` is the step before it. */
  begin(projectId: string, id: string, step: string, after?: string): (end: RunEnd) => void {
    const key = (of: string) => `${this.kind}:${id}:${of}`;
    const { task_id } = this.engine.beginRun({ project_id: projectId, key: key(step), capability: `${this.kind}.${step}`, after: after && key(after), payload: { game: id, step } });
    return (end) => {
      // A daemon that is closing does not wait for ever. What it leaves open is closed when the next one starts.
      if (this.engine.zdb.db.isOpen) this.engine.endRun(task_id, end);
    };
  }
}
