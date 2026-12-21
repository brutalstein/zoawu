import { LANGUAGE_NAMES, type AssetRevision, type Language } from "@zoawu/contracts";
import { ArrowClockwise, CheckCircle, Play, Prohibit, ShieldCheck, WarningCircle, XCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import {
  formatMicros,
  studioApi,
  type BibleEntryItem,
  type DoctorData,
  type JobEventItem,
  type ProviderItem,
  type CameraItem, type SubtitleItem,
  type TaskItem,
} from "./api";
import { formatBytes, Frame, latestRevisions, Recording, Thumb } from "./parts";
import { timeline } from "./timeline";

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
  "engine.prepare_project": "Game code",
  "design.style_bible": "Style bible",
  "audio.synthesize": "Sounds",
  "text.subtitles": "Subtitles",
  "level.graybox_room": "Graybox room",
  "cinematic.stage_camera": "Camera",
  "cinematic.author_sequence": "Cinematics",
  "engine.compile_check": "Build and play",
  "release.export_bundle": "Release bundle",
};

const languageName = (language: unknown) => LANGUAGE_NAMES[language as Language] ?? String(language);

const stepName = (task: TaskItem) =>
  (task.payload.language ? `${STEP_NAMES[task.capability]}, ${languageName(task.payload.language)}` : STEP_NAMES[task.capability]) ?? String(task.payload.sync ?? task.payload.asset_id ?? task.capability);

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

const FRAME_NAMES: Record<string, string> = { "play.png": "Start of play", "ending.png": "Ending" };
/** `intro-3-goal-g1.png` is the third shot of the opening, of goal g1. */
const frameName = (file: string) => {
  const name = file.split("/").pop() ?? file;
  const [, shot, subject] = /^intro-(\d+)-(.+)\.png$/.exec(name) ?? [];
  const language = /\/frames\/([a-z]{2})\//.exec(file)?.[1];
  const label = FRAME_NAMES[name] ?? (shot ? `Opening, shot ${shot}, ${subject!.replace(/-/g, " ")}` : name);
  return language ? `${label}, ${languageName(language)}` : label;
};

const NODE = { w: 176, h: 124, gapX: 44, gapY: 20 };
/** Long columns, such as a room's worth of props, use low nodes so the whole graph stays in view. */
const LOW = { h: 58, gapY: 10 };

const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return ms < 9950 ? `${(ms / 1000).toFixed(1)} s` : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** Who worked when. The parent refreshes every second while something runs, which moves the open bars. */
function Departments({ tasks, events }: { tasks: TaskItem[]; events: JobEventItem[] }) {
  const { rows, length, most } = timeline(tasks, events, Date.now());
  if (length === 0) return null;
  return (
    <section className="departments">
      <h2>Departments</h2>
      <p className="lede">
        {duration(length)} in all, with up to {most} {most === 1 ? "step" : "steps"} at once. Each bar is the last run of
        a step. Time when nothing ran is left out.
      </p>
      <dl>
        {rows.map(({ department, lanes, bars }) => (
          <div key={department}>
            <dt>{department}</dt>
            <dd>
              <ul style={{ height: lanes * 26 - 4 }}>
                {bars.map(({ task, from, to, lane }) => {
                  const label = `${stepName(task)}, ${duration(to - from)}`;
                  return (
                    <li
                      key={task.task_id}
                      className={`is-${stepState(task).tone}`}
                      title={label}
                      style={{
                        left: `${(from / length) * 100}%`,
                        width: `${((to - from) / length) * 100}%`,
                        top: lane * 26,
                      }}
                    >
                      <span>{label}</span>
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What the steps build from, and which steps would be redone if an entry changed. */
function Bible({ entries, tasks }: { entries: BibleEntryItem[]; tasks: TaskItem[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="bible">
      <h2>Production bible</h2>
      <p className="lede">
        Every step builds from these entries. A new revision of one puts only the steps that read it out of date, and the
        steps after them.
      </p>
      <div className="table">
        <table>
          <thead>
            <tr>
              <th scope="col">Entry</th>
              <th scope="col">Revision</th>
              <th scope="col">Read by</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const readers = tasks.filter((t) => t.reads.includes(entry.entry_id));
              return (
                <tr key={entry.entry_id}>
                  <th scope="row">
                    <code>{entry.entry_id}</code>
                  </th>
                  <td className="num">{entry.revision}</td>
                  <td>
                    {readers.length === 0
                      ? "No step yet"
                      : readers.map((t, i) => {
                          const used = t.read_revisions[entry.entry_id];
                          return (
                            <span key={t.task_id}>
                              {i > 0 && ", "}
                              {stepName(t)}
                              {used !== undefined && used < entry.revision && (
                                <span className="old"> (used revision {used})</span>
                              )}
                            </span>
                          );
                        })}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Pipeline(props: {
  projectId: string;
  tasks: TaskItem[];
  title: string | undefined;
  onPlan: () => void;
  assets: AssetRevision[];
  events: JobEventItem[];
  bible: BibleEntryItem[];
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const { projectId, assets, events, refresh, notify } = props;
  const [busy, setBusy] = useState(false);
  // Props made in Create are not part of a plan, and an older plan has been replaced.
  const revision = Math.max(0, ...props.tasks.map((t) => Number(t.payload.gdd_revision ?? 0)));
  const tasks = props.tasks.filter((t) => revision > 0 && t.payload.gdd_revision === revision);

  const running = tasks.some((t) => t.state === "RUNNING");
  const failed = tasks.filter((t) => t.state === "FAILED");
  const frames = tasks.flatMap((t) => (t.result?.frames ?? []) as Array<{ file: string; hash: string }>);
  const recording = tasks.map((t) => t.result?.recording as { hash: string } | undefined).find(Boolean);
  const subtitles = tasks.flatMap((t) => (t.result?.subtitles ?? []) as SubtitleItem[]);
  const camera = tasks.map((t) => t.result?.camera as CameraItem | undefined).find(Boolean);
  const released = tasks.flatMap((t) => (t.result?.files ?? []) as Array<{ file: string; bytes: number }>);
  /** Out-of-date steps are rebuilt from the first one, so only that one offers it. */
  const canRerun = (task: TaskItem) =>
    task.state === "FAILED" ||
    task.state === "CANCELED" ||
    (task.stale && !tasks.some((t) => t.stale && task.depends_on.includes(t.task_id)));

  /** Steps that do not build on this one may keep running while it is made again. */
  const laterRuns = (task: TaskItem): boolean =>
    tasks.some((t) => t.depends_on.includes(task.task_id) && (t.state === "RUNNING" || laterRuns(t)));

  /** Nothing to approve until the steps before it have produced something current. */
  const approvable = (task: TaskItem) =>
    task.depends_on.every((id) => tasks.some((t) => t.task_id === id && t.state === "SUCCEEDED" && !t.stale));

  const depth = new Map<string, number>();
  const depthOf = (task: TaskItem): number => {
    const known = depth.get(task.task_id);
    if (known !== undefined) return known;
    const parents = tasks.filter((t) => task.depends_on.includes(t.task_id));
    const value = parents.length ? 1 + Math.max(...parents.map(depthOf)) : 0;
    depth.set(task.task_id, value);
    return value;
  };
  /** A step stands right before the first one that needs it, so its wire does not run behind other steps. */
  const place = new Map<string, number>();
  const columnOf = (task: TaskItem): number => {
    const known = place.get(task.task_id);
    if (known !== undefined) return known;
    const readers = tasks.filter((t) => t.depends_on.includes(task.task_id));
    const value = readers.length ? Math.min(...readers.map(columnOf)) - 1 : depthOf(task);
    place.set(task.task_id, value);
    return value;
  };
  const columns: TaskItem[][] = [];
  for (const task of tasks) (columns[columnOf(task)] ??= []).push(task);
  const sizeOf = (column: TaskItem[]) => (column.length > 4 ? LOW : NODE);
  const heightOf = (column: TaskItem[]) => {
    const { h, gapY } = sizeOf(column);
    return column.length * (h + gapY) - gapY;
  };
  const graphHeight = Math.max(NODE.h, ...columns.map(heightOf));
  const spot = (task: TaskItem) => {
    const col = columnOf(task);
    const column = columns[col] ?? [];
    const { h, gapY } = sizeOf(column);
    return {
      x: col * (NODE.w + NODE.gapX),
      y: (graphHeight - heightOf(column)) / 2 + column.indexOf(task) * (h + gapY),
      h,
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
        <h1>{tasks.length > 0 && props.title ? props.title : "Pipeline"}</h1>
        {tasks.length > 0 && (
          <button
            type="button"
            className="btn primary"
            disabled={busy || running || !tasks.some((t) => t.state === "READY")}
            onClick={() => void act(() => studioApi.runAll(projectId))}
          >
            <Play weight="fill" aria-hidden /> {busy || running ? "Running…" : "Run ready steps"}
          </button>
        )}
      </div>

      {tasks.length === 0 ? (
        <div className="empty">
          <p>Nothing is planned yet. Describe a game and approve its plan, and the steps that build it appear here.</p>
          <button type="button" className="btn primary" onClick={props.onPlan}>
            Plan a game
          </button>
        </div>
      ) : (
        <div className="graph" tabIndex={0} role="region" aria-label="Production steps">
          <div
            style={{
              width: columns.length * (NODE.w + NODE.gapX) - NODE.gapX,
              height: graphHeight,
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
                    const y1 = a.y + a.h / 2;
                    const y2 = b.y + b.h / 2;
                    const mid = b.x - NODE.gapX / 2;
                    return (
                      <path
                        key={`${from.task_id}-${task.task_id}`}
                        className={from.state === "SUCCEEDED" && !from.stale ? "done" : undefined}
                        d={`M${x1} ${y1} H${mid - 10} C${mid} ${y1} ${mid} ${y2} ${b.x} ${y2}`}
                      />
                    );
                  }),
              )}
            </svg>
            {tasks.map((task) => {
              const { x, y, h } = spot(task);
              const low = h === LOW.h;
              const waiting = task.state === "APPROVAL_REQUIRED" && !approvable(task);
              const state = waiting ? { label: "Waiting", tone: "idle" } : stepState(task);
              const asset = latestRevisions(assets).find((a) => a.asset_id === task.payload.asset_id);
              return (
                <article
                  key={task.task_id}
                  className={`node is-${state.tone}${low ? " low" : ""}`}
                  style={{ left: x, top: y, width: NODE.w, height: h }}
                >
                  {asset?.preview_hash && <Thumb asset={asset} size={low ? 40 : 72} />}
                  <h2>{stepName(task)}</h2>
                  {low && canRerun(task) ? null : task.state === "APPROVAL_REQUIRED" && !waiting ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void act(() => studioApi.approveTask(projectId, task.task_id))}
                    >
                      <ShieldCheck aria-hidden /> Approve
                    </button>
                  ) : (
                    <span className="state">{state.label}</span>
                  )}
                  {canRerun(task) && (
                    <button
                      type="button"
                      className="btn again"
                      disabled={busy || laterRuns(task)}
                      aria-label={`Run ${stepName(task)} again`}
                      onClick={() =>
                        void act(async () => {
                          await studioApi.rerunTask(task.task_id);
                          await studioApi.runAll(projectId);
                        })
                      }
                    >
                      <ArrowClockwise aria-hidden /> Run again
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {failed.map((task) => (
        <p key={task.task_id} className="hint bad" role="alert">
          {stepName(task)}: {task.error_message}
        </p>
      ))}

      <Departments tasks={tasks} events={events} />

      <Bible entries={props.bible} tasks={tasks} />

      {frames.length > 0 && (
        <section className="frames">
          <h2>Last playthrough</h2>
          <p className="lede">
            The packaged game played itself to the ending. Play it from <code>Builds/Win64/Game.exe</code> in the
            project folder.
          </p>
          {subtitles.map((s) => (
            <p key={s.language}>
              {languageName(s.language)}: {s.shown} of {s.planned} subtitles seen at the size {s.size}, at most{" "}
              {s.worst_delay_ms} ms off the timing sheet.
            </p>
          ))}
          {camera && (
            <p>
              Camera: {camera.unbroken_s.toFixed(1)} s without a cut. From one frame to the next its movement changes by
              at most {camera.worst_step_cm.toFixed(1)} cm and {camera.worst_turn_deg.toFixed(2)}°.{" "}
              {camera.same_world.length > 1 && `The world is the same when ${camera.same_world.join(", ").toLowerCase()}.`}
            </p>
          )}
          <div>
            {frames.map(({ file, hash }) => {
              const label = frameName(file);
              return (
                <figure key={file}>
                  <Frame hash={hash} alt="" />
                  <figcaption>{label}</figcaption>
                </figure>
              );
            })}
          </div>
          {recording && <Recording hash={recording.hash} />}
        </section>
      )}

      {released.length > 0 && (
        <section className="files">
          <h2>Release</h2>
          <p className="lede">
            In the project folder. The source package was unpacked in an empty folder, built there without Zoawu, and
            that build played itself to the ending. It is the game in the second file.
          </p>
          <ul>
            {released.map(({ file, bytes }) => (
              <li key={file}>
                <code>{file}</code> {formatBytes(bytes)}
              </li>
            ))}
          </ul>
        </section>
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
        Create uses the local generator, and Game can read a brief with a local Ollama model. The other adapters are written and tested but not connected to a screen yet.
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
