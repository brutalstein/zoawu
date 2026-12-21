import type { AssetRevision } from "@zoawu/contracts";
import { CheckCircle, Play, Prohibit, ShieldCheck, WarningCircle, XCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import {
  formatMicros,
  studioApi,
  type DoctorData,
  type JobEventItem,
  type ProviderItem,
  type TaskItem,
} from "./api";
import { latestRevisions, Thumb } from "./parts";

export function Library(props: { assets: AssetRevision[]; onOpen: (id: string) => void; onCreate: () => void }) {
  const latest = latestRevisions(props.assets);
  return (
    <div className="page">
      <h1>Library</h1>
      {latest.length === 0 ? (
        <div className="empty">
          <p>No props in this project yet.</p>
          <button type="button" className="btn primary" onClick={props.onCreate}>
            Create a prop
          </button>
        </div>
      ) : (
        <div className="gallery">
          {latest.map((asset) => (
            <button type="button" key={asset.asset_id} onClick={() => props.onOpen(asset.asset_id)}>
              <Thumb asset={asset} size={320} />
              <strong>{asset.asset_id}</strong>
              <span>
                {asset.quality_metrics.triangle_count.toLocaleString("en-US")} triangles, revision {asset.revision}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const STEP_NAMES: Record<string, string> = {
  "design.style_bible": "Style bible",
  "level.graybox_room": "Graybox room",
  "cinematic.author_sequence": "Intro sequence",
  "engine.compile_check": "Compile check",
  "release.export_bundle": "Release bundle",
};

function stepState(task: TaskItem): { label: string; tone: string } {
  if (task.stale) return { label: "Out of date", tone: "warn" };
  switch (task.state) {
    case "SUCCEEDED":
      if (task.result?.mode === "recorded") return { label: "Recorded, no output", tone: "idle" };
      if ((task.result?.model_mode ?? task.result?.mode) === "mock") return { label: "Simulated", tone: "idle" };
      return { label: "Done", tone: "ok" };
    case "RUNNING":
      return { label: "Running", tone: "run" };
    case "FAILED":
      return { label: "Failed", tone: "bad" };
    case "APPROVAL_REQUIRED":
      return { label: "Needs approval", tone: "warn" };
    case "CANCELED":
      return { label: "Canceled", tone: "idle" };
    case "READY":
      return { label: "Ready", tone: "idle" };
    default:
      return { label: "Waiting", tone: "idle" };
  }
}

const NODE = { w: 176, h: 124, gapX: 44, gapY: 20 };

export function Pipeline(props: {
  projectId: string;
  tasks: TaskItem[];
  assets: AssetRevision[];
  events: JobEventItem[];
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const { projectId, assets, events, refresh, notify } = props;
  const [busy, setBusy] = useState(false);
  // Props made in Create are not part of a plan.
  const tasks = props.tasks.filter((t) => t.capability !== "asset.generate_and_import" || t.depends_on.length > 0);

  const depth = new Map<string, number>();
  const depthOf = (task: TaskItem): number => {
    const known = depth.get(task.task_id);
    if (known !== undefined) return known;
    const parents = tasks.filter((t) => task.depends_on.includes(t.task_id));
    const value = parents.length ? 1 + Math.max(...parents.map(depthOf)) : 0;
    depth.set(task.task_id, value);
    return value;
  };
  const columns: TaskItem[][] = [];
  for (const task of tasks) (columns[depthOf(task)] ??= []).push(task);
  const rows = Math.max(1, ...columns.map((c) => c.length));
  const spot = (task: TaskItem) => {
    const col = depth.get(task.task_id) ?? 0;
    const column = columns[col] ?? [];
    return {
      x: col * (NODE.w + NODE.gapX),
      y: (column.indexOf(task) + (rows - column.length) / 2) * (NODE.h + NODE.gapY),
    };
  };

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Pipeline</h1>
        {tasks.length > 0 && (
          <button
            type="button"
            className="btn primary"
            disabled={busy || !tasks.some((t) => t.state === "READY")}
            onClick={() => void act(() => studioApi.runAll(projectId))}
          >
            <Play weight="fill" aria-hidden /> {busy ? "Running…" : "Run ready steps"}
          </button>
        )}
      </div>

      {tasks.length === 0 ? (
        <div className="empty">
          <p>Signal Below is the sample game: three props, one room, an intro sequence, a compile check and a release bundle.</p>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void act(() => studioApi.planSignalBelow(projectId))}
          >
            Plan Signal Below
          </button>
        </div>
      ) : (
        <div className="graph" tabIndex={0} role="region" aria-label="Production steps">
          <div
            style={{
              width: columns.length * (NODE.w + NODE.gapX) - NODE.gapX,
              height: rows * (NODE.h + NODE.gapY) - NODE.gapY,
            }}
          >
            <svg className="wires" aria-hidden width="100%" height="100%">
              {tasks.flatMap((task) =>
                tasks
                  .filter((from) => task.depends_on.includes(from.task_id))
                  .map((from) => {
                    const a = spot(from);
                    const b = spot(task);
                    const x1 = a.x + NODE.w;
                    const y1 = a.y + NODE.h / 2;
                    const y2 = b.y + NODE.h / 2;
                    const mid = b.x - NODE.gapX / 2;
                    return (
                      <path
                        key={`${from.task_id}-${task.task_id}`}
                        className={from.state === "SUCCEEDED" ? "done" : undefined}
                        d={`M${x1} ${y1} H${mid - 10} C${mid} ${y1} ${mid} ${y2} ${b.x} ${y2}`}
                      />
                    );
                  }),
              )}
            </svg>
            {tasks.map((task) => {
              const { x, y } = spot(task);
              const state = stepState(task);
              const asset = latestRevisions(assets).find((a) => a.asset_id === task.payload.asset_id);
              return (
                <article
                  key={task.task_id}
                  className={`node is-${state.tone}`}
                  style={{ left: x, top: y, width: NODE.w, height: NODE.h }}
                >
                  {asset?.preview_hash && <Thumb asset={asset} size={72} />}
                  <h2>{STEP_NAMES[task.capability] ?? String(task.payload.asset_id ?? task.capability)}</h2>
                  {task.state === "APPROVAL_REQUIRED" ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void act(() => studioApi.approveTask(projectId, task.task_id))}
                    >
                      <ShieldCheck aria-hidden /> Approve
                    </button>
                  ) : (
                    <span className="state" title={task.error_message ?? undefined}>
                      {state.label}
                    </span>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {events.length > 0 && (
        <section className="log">
          <h2>Activity</h2>
          <ol>
            {events
              .slice(-40)
              .reverse()
              .map((event) => (
                <li key={event.cursor}>
                  <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleTimeString()}</time>
                  <span>{event.event_type.replaceAll(/[._]/g, " ").toLowerCase()}</span>
                  <span>{event.task_id ?? String(event.payload.asset_id ?? "")}</span>
                </li>
              ))}
          </ol>
        </section>
      )}
    </div>
  );
}

const ACCESS: Record<string, string> = {
  LOCAL: "On this computer",
  FREE_LIBRARY: "Free library, needs internet",
  BYOK: "Your own API key",
  MANAGED_CREDITS: "Zoawu credits",
};

export function Providers() {
  const [providers, setProviders] = useState<ProviderItem[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    studioApi.listProviders().then(
      (r) => setProviders(r.providers),
      (e: Error) => setError(e.message),
    );
  }, []);
  return (
    <div className="page">
      <h1>Providers</h1>
      <p className="lede">
        Create uses the local generator. The other adapters are written and tested but not connected to a screen yet.
      </p>
      {error && <p className="hint bad">{error}</p>}
      <div className="providers">
        {providers?.map((p) => {
          const inUse = p.id === "zoawu.forge";
          return (
            <article key={p.id} className={inUse ? "in-use" : undefined}>
              <h2>{p.provider}</h2>
              <p>{p.access_modes.map((m) => ACCESS[m] ?? m).join(", ")}</p>
              <dl>
                <div>
                  <dt>Can do</dt>
                  <dd>{p.capabilities.map((c) => c.replaceAll("_", " ")).join(", ")}</dd>
                </div>
                <div>
                  <dt>Commercial use</dt>
                  <dd>{p.rights.commercial_use}</dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>
                    {p.price.amount_micros === null
                      ? "Not verified"
                      : p.price.amount_micros === 0
                        ? "Free"
                        : `About ${formatMicros(p.price.amount_micros)} per ${p.price.unit}`}
                  </dd>
                </div>
              </dl>
            </article>
          );
        })}
      </div>
    </div>
  );
}

const CHECK_ICONS = {
  ok: <CheckCircle weight="fill" className="ok" aria-label="Ready" />,
  warn: <WarningCircle weight="fill" className="warn" aria-label="Warning" />,
  missing: <XCircle weight="fill" className="bad" aria-label="Missing" />,
  blocked: <Prohibit className="bad" aria-label="Blocked" />,
};

export function System() {
  const [report, setReport] = useState<DoctorData>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    studioApi.doctor().then(setReport, (e: Error) => setError(e.message));
  }, []);
  const categories = [...new Set(report?.checks.map((c) => c.category))];
  return (
    <div className="page">
      <h1>System</h1>
      {error && <p className="hint bad">{error}</p>}
      {!report && !error && <p className="lede">Checking this computer…</p>}
      <div className="system">
        {categories.map((category) => (
          <section key={category}>
            <h2>{category === "dcc" ? "3D tools" : category}</h2>
            <ul className="checks">
              {report?.checks
                .filter((c) => c.category === category)
                .map((c) => (
                  <li key={c.id}>
                    {CHECK_ICONS[c.status]}
                    <span>
                      {c.summary}
                      {c.detail && <small>{c.detail}</small>}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
