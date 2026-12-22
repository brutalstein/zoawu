import type { AssetRevision, ForgeKit } from "@zoawu/contracts";
import { Cube, GameController, Gauge, PlugsConnected, Plus, SquaresFour, TreeStructure, UserFocus, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import {
  formatMicros,
  studioApi,
  type BibleEntryItem,
  type BudgetSummary,
  type GddItem,
  type JobEventItem,
  type ProjectSummary,
  type TaskItem,
} from "./api";
import { Cast } from "./Cast";
import { Create } from "./Create";
import { Game } from "./Game";
import { Library, Pipeline, Providers, System } from "./Pages";

const VIEWS = [
  ["game", "Game", GameController],
  ["cast", "Cast", UserFocus],
  ["create", "Create", Cube],
  ["library", "Library", SquaresFour],
  ["pipeline", "Pipeline", TreeStructure],
  ["providers", "Providers", PlugsConnected],
  ["system", "System", Gauge],
] as const;
type ViewId = (typeof VIEWS)[number][0];

/** `#/create/crate_01` keeps the view and the open prop across reloads. */
function readHash(): { view: ViewId; assetId: string | undefined } {
  const [, view, assetId] = location.hash.split("/");
  return { view: VIEWS.find(([id]) => id === view)?.[0] ?? "create", assetId: assetId || undefined };
}
function go(view: ViewId, assetId?: string) {
  location.hash = assetId ? `/${view}/${assetId}` : `/${view}`;
}

interface ProjectData {
  id: string;
  budget: BudgetSummary;
  gdd: GddItem | null;
  assets: AssetRevision[];
  tasks: TaskItem[];
  events: JobEventItem[];
  bible: BibleEntryItem[];
}

export function App() {
  const [route, setRoute] = useState(readHash);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [activeId, setActiveId] = useState(() => localStorage.getItem("zoawu.project"));
  const [kits, setKits] = useState<ForgeKit[]>([]);
  const [live, setLive] = useState(true);
  const [data, setData] = useState<ProjectData>();
  const [notice, setNotice] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const projectId = (projects?.find((p) => p.project_id === activeId) ?? projects?.at(-1))?.project_id;

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    Promise.all([studioApi.listProjects(), studioApi.listKits(), studioApi.health()]).then(
      ([p, k, h]) => {
        setProjects(p.projects);
        setKits(k.kits);
        setLive(h.mode === "live");
      },
      (error: Error) => setNotice(`Cannot reach the local service. ${error.message}`),
    );
  }, []);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    try {
      const [project, assets, tasks, events, bible] = await Promise.all([
        studioApi.getProject(projectId),
        studioApi.listAssets(projectId),
        studioApi.listTasks(projectId),
        studioApi.listEvents(0, projectId),
        studioApi.listBible(projectId),
      ]);
      setData({
        id: projectId,
        budget: project.budget,
        gdd: project.gdd,
        assets: assets.assets,
        tasks: tasks.tasks,
        events: events.events,
        bible: bible.entries,
      });
    } catch (error) {
      setNotice(`Cannot reach the local service. ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [projectId]);

  const working = data?.tasks.some((t) => t.state === "RUNNING" || (t.state === "READY" && t.payload.forge)) ?? false;
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), working ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [refresh, working]);

  function openProject(id: string) {
    localStorage.setItem("zoawu.project", id);
    setActiveId(id);
    go(route.view);
  }

  const ready = data?.id === projectId ? data : undefined;

  return (
    <div className="app">
      <button type="button" className="btn skip" onClick={() => document.getElementById("main")?.focus()}>
        Skip to content
      </button>
      <header className="top">
        <span className="brand" translate="no">
          zoawu
        </span>
        {projects && projects.length > 0 && (
          <select name="project" aria-label="Project" value={projectId} onChange={(e) => openProject(e.target.value)}>
            {projects.map((p) => (
              <option key={p.project_id} value={p.project_id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn" aria-label="New project" onClick={() => dialog.current?.showModal()}>
          <Plus aria-hidden /> <span>New project</span>
        </button>
        {ready && (
          <span className="spend num">
            {ready.budget.max_micros === 0
              ? "Paid services off"
              : `Spent ${formatMicros(ready.budget.settled_micros)} of ${formatMicros(ready.budget.max_micros)}`}
          </span>
        )}
      </header>

      <nav className="rail" aria-label="Main">
        {VIEWS.map(([id, label, Icon]) => (
          <a key={id} href={`#/${id}`} aria-current={route.view === id ? "page" : undefined}>
            <Icon aria-hidden weight={route.view === id ? "fill" : "regular"} />
            {label}
          </a>
        ))}
      </nav>

      <main id="main" tabIndex={-1}>
        {route.view === "system" ? (
          <System />
        ) : route.view === "providers" ? (
          <Providers />
        ) : projects?.length === 0 ? (
          <div className="page">
            <div className="empty">
              <h1>Start with a project folder</h1>
              <p>Generated props are saved there as GLB files, ready for your engine.</p>
              <button type="button" className="btn primary" onClick={() => dialog.current?.showModal()}>
                New project
              </button>
            </div>
          </div>
        ) : !ready || kits.length === 0 ? (
          <div className="loading" role="status" aria-label="Loading" />
        ) : route.view === "game" ? (
          <Game
            key={ready.id}
            projectId={ready.id}
            projectName={projects?.find((p) => p.project_id === ready.id)?.name ?? "Untitled"}
            gdd={ready.gdd}
            kits={kits}
            onApproved={async () => {
              await refresh();
              go("pipeline");
            }}
          />
        ) : route.view === "cast" ? (
          <Cast key={ready.id} projectId={ready.id} notify={setNotice} />
        ) : route.view === "create" ? (
          <Create
            key={ready.id}
            projectId={ready.id}
            live={live}
            kits={kits}
            assets={ready.assets}
            tasks={ready.tasks}
            selectedId={route.assetId}
            onSelect={(id) => go("create", id)}
            refresh={refresh}
            notify={setNotice}
          />
        ) : route.view === "library" ? (
          <Library assets={ready.assets} onOpen={(id) => go("create", id)} onCreate={() => go("create")} />
        ) : (
          <Pipeline
            projectId={ready.id}
            tasks={ready.tasks}
            title={ready.gdd?.title}
            onPlan={() => go("game")}
            assets={ready.assets}
            events={ready.events}
            bible={ready.bible}
            refresh={refresh}
            notify={setNotice}
          />
        )}
      </main>

      <NewProject
        dialog={dialog}
        onCreated={(project) => {
          setProjects((list) => [...(list ?? []), project]);
          openProject(project.project_id);
        }}
      />

      <div className="notice" role="alert" hidden={!notice}>
        <span>{notice}</span>
        <button type="button" aria-label="Dismiss" onClick={() => setNotice(undefined)}>
          <X aria-hidden />
        </button>
      </div>
    </div>
  );
}

function NewProject(props: { dialog: RefObject<HTMLDialogElement | null>; onCreated: (project: ProjectSummary) => void }) {
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      const { project } = await studioApi.createProject({
        name: String(values.get("name")),
        root_path: String(values.get("root")),
        engine_id: String(values.get("engine")),
        max_micros: 0,
      });
      form.reset();
      setError(undefined);
      props.dialog.current?.close();
      props.onCreated(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <dialog ref={props.dialog} aria-labelledby="new-project">
      <form onSubmit={(e) => void submit(e)}>
        <h2 id="new-project">New project</h2>
        <label className="field">
          <span>Name</span>
          <input name="name" required maxLength={80} autoComplete="off" />
        </label>
        <label className="field">
          <span>Folder</span>
          <input name="root" required spellCheck={false} autoComplete="off" placeholder="C:\Games\MyGame…" />
          <small>An empty folder becomes a new Unity project. An existing Unity project is used as it is.</small>
        </label>
        <label className="field">
          <span>Engine</span>
          <select name="engine" defaultValue="unity">
            <option value="unity">Unity</option>
            <option value="unreal">Unreal</option>
            <option value="godot">Godot</option>
          </select>
        </label>
        {error && (
          <p className="hint bad" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={() => props.dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Create project
          </button>
        </div>
      </form>
    </dialog>
  );
}
