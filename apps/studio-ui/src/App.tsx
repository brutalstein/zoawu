import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  formatMicros,
  studioApi,
  type AssetItem,
  type BudgetSummary,
  type DoctorData,
  type JobEventItem,
  type ProjectSummary,
  type ProviderItem,
  type TaskItem,
} from "./api";

type ViewId = "dag" | "assets" | "providers" | "doctor";

function stateTone(state: string): string {
  switch (state) {
    case "SUCCEEDED":
    case "ok":
    case "allowed":
    case "sandbox_pass":
      return "pill-ok";
    case "APPROVAL_REQUIRED":
    case "RECOVERING":
    case "warn":
    case "documented":
      return "pill-warn";
    case "FAILED":
    case "CANCELED":
    case "missing":
    case "blocked":
    case "disallowed":
      return "pill-danger";
    default:
      return "pill-neutral";
  }
}

export function App() {
  const [view, setView] = useState<ViewId>("dag");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [doctor, setDoctor] = useState<DoctorData | null>(null);
  const [events, setEvents] = useState<JobEventItem[]>([]);
  const [notice, setNotice] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // New project form state
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState("Signal Below");
  const [newRoot, setNewRoot] = useState("");
  const [newEngine, setNewEngine] = useState("unity");

  const activeProject = projects.find((p) => p.project_id === activeId) ?? null;

  const refreshAll = useCallback(
    async (selectedProjectId?: string) => {
      try {
        const [projRes, docRes, provRes] = await Promise.all([
          studioApi.listProjects(),
          studioApi.doctor(),
          studioApi.listProviders(),
        ]);
        setProjects(projRes.projects);
        setDoctor(docRes);
        setProviders(provRes.providers);

        const targetId =
          selectedProjectId ?? activeId ?? projRes.projects[0]?.project_id ?? "";
        if (targetId && projRes.projects.some((p) => p.project_id === targetId)) {
          setActiveId(targetId);
          const [detail, taskRes, assetRes, evRes] = await Promise.all([
            studioApi.getProject(targetId),
            studioApi.listTasks(targetId),
            studioApi.listAssets(targetId),
            studioApi.listEvents(0, targetId),
          ]);
          setBudget(detail.budget);
          setTasks(taskRes.tasks);
          setAssets(assetRes.assets);
          setEvents(evRes.events.slice(-60));
        }
      } catch (err) {
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [activeId],
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  async function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newRoot.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await studioApi.createProject({
        name: newName.trim(),
        root_path: newRoot.trim(),
        engine_id: newEngine,
        max_micros: 0,
      });
      setShowNewForm(false);
      setNotice({ kind: "success", text: `Created local project ${res.project.name}.` });
      await refreshAll(res.project.project_id);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function runAction(label: string, fn: () => Promise<string>) {
    setBusy(true);
    setNotice(null);
    try {
      const msg = await fn();
      setNotice({ kind: "success", text: msg });
      await refreshAll(activeId);
    } catch (err) {
      setNotice({
        kind: "error",
        text: `${label} failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  }

  const readyCount = tasks.filter((t) => t.state === "READY").length;
  const succeededCount = tasks.filter((t) => t.state === "SUCCEEDED").length;
  const approvalCount = tasks.filter((t) => t.state === "APPROVAL_REQUIRED").length;

  return (
    <div className="studio-shell">
      <aside className="studio-rail" aria-label="Workspace navigation">
        <div className="brand-lockup">
          <span className="brand-name">zoawu</span>
          <span className="brand-mode">local-only</span>
        </div>

        <nav className="rail-nav">
          <button
            className="nav-item"
            aria-current={view === "dag" ? "page" : undefined}
            onClick={() => setView("dag")}
          >
            <span>Production DAG</span>
            <span className="nav-count">{tasks.length}</span>
          </button>
          <button
            className="nav-item"
            aria-current={view === "assets" ? "page" : undefined}
            onClick={() => setView("assets")}
          >
            <span>Assets and rights</span>
            <span className="nav-count">{assets.length}</span>
          </button>
          <button
            className="nav-item"
            aria-current={view === "providers" ? "page" : undefined}
            onClick={() => setView("providers")}
          >
            <span>Providers and budget</span>
            <span className="nav-count">{providers.length}</span>
          </button>
          <button
            className="nav-item"
            aria-current={view === "doctor" ? "page" : undefined}
            onClick={() => setView("doctor")}
          >
            <span>System doctor</span>
            <span className="nav-count">{doctor?.checks.length ?? 0}</span>
          </button>
        </nav>

        <div className="rail-section">
          <h2 className="rail-heading">Local projects</h2>
          <div className="project-list">
            {projects.map((p) => (
              <button
                key={p.project_id}
                className={`project-btn ${p.project_id === activeId ? "active" : ""}`}
                onClick={() => void refreshAll(p.project_id)}
              >
                <span className="project-btn-name">{p.name}</span>
                <span className="project-btn-meta">
                  {p.engine.id} r{p.revision}
                </span>
              </button>
            ))}
          </div>
          <button className="btn" onClick={() => setShowNewForm((v) => !v)}>
            {showNewForm ? "Close form" : "New project"}
          </button>
        </div>
      </aside>

      <header className="studio-topbar">
        <div className="topbar-left">
          <h2 className="topbar-title">
            {activeProject ? activeProject.name : "No project selected"}
          </h2>
          {activeProject && (
            <>
              <span className="mono-chip">rev {activeProject.revision}</span>
              <span className="mono-chip">GDD r{activeProject.gdd_revision}</span>
              {budget && (
                <span className="mono-chip">
                  Spent {formatMicros(budget.settled_micros)} / {formatMicros(budget.max_micros)}
                </span>
              )}
            </>
          )}
        </div>

        <div className="topbar-actions">
          {activeProject && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  void runAction("Plan Signal Below", async () => {
                    const p = await studioApi.planSignalBelow(activeProject.project_id);
                    return `Planned ${p.tasks.length} Signal Below tasks (GDD r${p.gdd_revision}).`;
                  })
                }
              >
                Plan Signal Below
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  void runAction("Export audit", async () => {
                    const r = await studioApi.exportAudit(activeProject.project_id);
                    return `Audit exported: ${r.assets.length} assets, ${r.evidence.length} evidence records, rights=${r.release_rights_passed ? "PASS" : "BLOCKED"}.`;
                  })
                }
              >
                Verify release audit
              </button>
              <button
                className="btn btn-primary"
                disabled={busy || readyCount === 0}
                onClick={() =>
                  void runAction("Run ready tasks", async () => {
                    const out = await studioApi.runAll(activeProject.project_id);
                    return `Executed ${out.executed.length} ready task(s).`;
                  })
                }
              >
                Run ready tasks ({readyCount})
              </button>
            </>
          )}
        </div>
      </header>

      <main className="studio-viewport">
        {notice && (
          <div className={`banner ${notice.kind}`} role="status">
            <span>{notice.text}</span>
            <button className="btn" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {showNewForm && (
          <form className="form-grid" onSubmit={(e) => void handleCreateProject(e)}>
            <div className="field">
              <label htmlFor="proj-name">Project name</label>
              <input
                id="proj-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="proj-root">Local folder path</label>
              <input
                id="proj-root"
                placeholder="C:\Users\...\MyGame"
                value={newRoot}
                onChange={(e) => setNewRoot(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="proj-engine">Target engine</label>
              <select
                id="proj-engine"
                value={newEngine}
                onChange={(e) => setNewEngine(e.target.value)}
              >
                <option value="unity">Unity 6 (Primary — CoplayDev MCP)</option>
                <option value="unreal">Unreal Engine</option>
                <option value="godot">Godot (Phase 2)</option>
                <option value="mock">Mock engine (Phase 0)</option>
              </select>
            </div>
            <div className="field" style={{ justifyContent: "flex-end" }}>
              <button className="btn btn-primary" type="submit" disabled={busy}>
                Create local project
              </button>
            </div>
          </form>
        )}

        {view === "dag" && (
          <section>
            <div className="view-header">
              <div>
                <h1>Production DAG</h1>
                <p>
                  Deterministic studio pipeline backed by SQLite WAL leases, CAS revisions, and
                  explicit approval gates.
                </p>
              </div>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  void runAction("Recover leases", async () => {
                    const out = await studioApi.recoverLeases();
                    return `Recovered ${out.recovered.length} expired lease(s).`;
                  })
                }
              >
                Recover expired leases
              </button>
            </div>

            {!activeProject ? (
              <div className="empty-state">
                <h2>Create a local project to start</h2>
                <p>
                  Zoawu keeps every project file, asset revision, and audit record inside your
                  chosen local directory with zero cloud lock-in.
                </p>
              </div>
            ) : (
              <>
                <div className="metrics-strip">
                  <div className="metric-cell">
                    <div className="metric-label">Completed tasks</div>
                    <div className="metric-value">
                      {succeededCount} / {tasks.length}
                    </div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-label">Ready to execute</div>
                    <div className="metric-value">{readyCount}</div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-label">Waiting approval</div>
                    <div className="metric-value">{approvalCount}</div>
                  </div>
                  <div className="metric-cell">
                    <div className="metric-label">Imported assets</div>
                    <div className="metric-value">{assets.length}</div>
                  </div>
                </div>

                {tasks.length === 0 ? (
                  <div className="empty-state">
                    <h2>No tasks planned yet</h2>
                    <p>
                      Click <strong>Plan Signal Below</strong> in the top bar to generate the
                      8-step vertical slice DAG (style bible, props, graybox, intro sequence, QA,
                      and release approval gate).
                    </p>
                  </div>
                ) : (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Task ID</th>
                        <th>Department</th>
                        <th>Capability</th>
                        <th>State</th>
                        <th>Dependencies</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tasks.map((t) => (
                        <tr key={t.task_id}>
                          <td className="mono">
                            {t.task_id}
                            {t.stale && (
                              <span className="pill pill-warn" style={{ marginLeft: 6 }}>
                                stale
                              </span>
                            )}
                          </td>
                          <td>{String(t.payload.department ?? "Studio")}</td>
                          <td className="mono">{t.capability}</td>
                          <td>
                            <span className={`pill ${stateTone(t.state)}`}>{t.state}</span>
                          </td>
                          <td className="mono">{t.depends_on.join(", ") || "—"}</td>
                          <td>
                            {t.state === "APPROVAL_REQUIRED" && (
                              <button
                                className="btn btn-primary"
                                disabled={busy}
                                onClick={() =>
                                  void runAction("Approve task", async () => {
                                    await studioApi.approveTask(activeProject.project_id, t.task_id);
                                    return `Approved release gate ${t.task_id}.`;
                                  })
                                }
                              >
                                Approve gate
                              </button>
                            )}
                            {(t.state === "READY" || t.state === "PLANNED") && (
                              <button
                                className="btn"
                                disabled={busy}
                                onClick={() =>
                                  void runAction("Cancel task", async () => {
                                    await studioApi.cancelTask(t.task_id);
                                    return `Canceled ${t.task_id}.`;
                                  })
                                }
                              >
                                Cancel
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </section>
        )}

        {view === "assets" && (
          <section>
            <div className="view-header">
              <div>
                <h1>Assets and rights</h1>
                <p>
                  Every imported asset records SHA-256 hashes, triangle counts, and license
                  provenance. Unknown or non-commercial licenses automatically block release.
                </p>
              </div>
            </div>
            {assets.length === 0 ? (
              <div className="empty-state">
                <h2>No assets registered</h2>
                <p>Run an asset import task from the Production DAG to populate provenance here.</p>
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Role</th>
                    <th>Triangles</th>
                    <th>License</th>
                    <th>Commercial</th>
                    <th>SHA-256 (prefix)</th>
                  </tr>
                </thead>
                <tbody>
                  {assets.map((a) => (
                    <tr key={`${a.asset_id}-${a.revision}`}>
                      <td className="mono">
                        {a.asset_id}@{a.revision}
                      </td>
                      <td>{a.semantic_role}</td>
                      <td className="mono">{a.quality_metrics.triangle_count.toLocaleString()}</td>
                      <td className="mono">{a.provenance.license_classification}</td>
                      <td>
                        <span className={`pill ${stateTone(a.provenance.commercial_use)}`}>
                          {a.provenance.commercial_use}
                        </span>
                      </td>
                      <td className="mono">{a.processed_hash.slice(0, 16)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {view === "providers" && (
          <section>
            <div className="view-header">
              <div>
                <h1>Providers and budget</h1>
                <p>
                  Access modes are strictly separated. Zoawu never silently switches from local or
                  BYOK execution to paid managed credits.
                </p>
              </div>
            </div>
            {budget && (
              <div className="metrics-strip">
                <div className="metric-cell">
                  <div className="metric-label">Project budget cap</div>
                  <div className="metric-value">{formatMicros(budget.max_micros)}</div>
                </div>
                <div className="metric-cell">
                  <div className="metric-label">Reserved</div>
                  <div className="metric-value">{formatMicros(budget.reserved_micros)}</div>
                </div>
                <div className="metric-cell">
                  <div className="metric-label">Settled spend</div>
                  <div className="metric-value">{formatMicros(budget.settled_micros)}</div>
                </div>
                <div className="metric-cell">
                  <div className="metric-label">Available</div>
                  <div className="metric-value">{formatMicros(budget.available_micros)}</div>
                </div>
              </div>
            )}
            <table className="data-table">
              <thead>
                <tr>
                  <th>Provider ID</th>
                  <th>Status</th>
                  <th>Access modes</th>
                  <th>Capabilities</th>
                  <th>Commercial output</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.id}</td>
                    <td>
                      <span className={`pill ${stateTone(p.status)}`}>{p.status}</span>
                    </td>
                    <td className="mono">{p.access_modes.join(", ")}</td>
                    <td className="mono">{p.capabilities.join(", ")}</td>
                    <td>
                      <span className={`pill ${stateTone(p.rights.commercial_use)}`}>
                        {p.rights.commercial_use}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {view === "doctor" && (
          <section>
            <div className="view-header">
              <div>
                <h1>System doctor</h1>
                <p>
                  Read-only local hardware, engine, DCC, and vault diagnostics. Missing binaries are
                  reported honestly rather than hidden behind mock passes.
                </p>
              </div>
              <button className="btn" onClick={() => void refreshAll(activeId)}>
                Re-run probe
              </button>
            </div>
            {doctor && (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Status</th>
                    <th>Observed summary</th>
                  </tr>
                </thead>
                <tbody>
                  {doctor.checks.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{c.id}</td>
                      <td>
                        <span className={`pill ${stateTone(c.status)}`}>{c.status}</span>
                      </td>
                      <td>
                        <div>{c.summary}</div>
                        {c.detail && (
                          <div style={{ color: "var(--ink-muted)", fontSize: 12 }}>{c.detail}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </main>

      <footer className="studio-console" aria-label="Append-only event log">
        <div className="console-header">
          <span>Append-only daemon event log</span>
          <span className="mono">{events.length} events</span>
        </div>
        <div className="console-body">
          {events.length === 0 ? (
            <span style={{ color: "var(--ink-muted)" }}>
              Waiting for project events on 127.0.0.1...
            </span>
          ) : (
            events.map((ev) => (
              <div key={ev.cursor} className="event-line">
                <span className="event-cursor">#{ev.cursor}</span>
                <span className="event-type">{ev.event_type}</span>
                <span>{JSON.stringify(ev.payload)}</span>
              </div>
            ))
          )}
        </div>
      </footer>
    </div>
  );
}
