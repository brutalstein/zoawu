import type { AssetRevision, ForgeKit, Toolset } from "@zoawu/contracts";
import { Cube, FilmSlate, GameController, Mountains, PencilSimple, Play as PlaySign, Plus, SquaresFour, Toolbox, Trash, TreeStructure, UserFocus } from "@phosphor-icons/react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  formatMicros,
  retryLoad,
  studioApi, talkApi,
  type BibleEntryItem,
  type BudgetSummary,
  type GddItem,
  type JobEventItem,
  type LocalModel,
  type ProjectSummary,
  type TaskItem,
  type TokenSum,
  UNREACHABLE,
} from "../shared/api";
import { Cast } from "../cast/Cast";
import { Create } from "../create/Create";
import { Film } from "../film/Film";
import { Game } from "../game/Game";
import { Library } from "../create/Library";
import { morph } from "../shared/morph";
import { askName, complain, menu, More, settled, tell, Voices } from "../shared/Menu";
import { Pipeline } from "./Pages";
import { Arcade } from "../arcade/Arcade";
import { Play } from "../play/Play";
import { latestRevisions, useThumb } from "../shared/parts";
import { SeasonPicker, useSeason, Weather } from "../season/Season";
import { Start } from "./Start";
import { Story } from "../game/Story";
import { Making, type MadeIn } from "../game/Making";
import { Talk } from "../game/Talk";
import { handOver, type Paper } from "../shared/papers";
import { artistsOf, mindsOf, ToolsRoom, useTools } from "./Tools";
import { World } from "../world/World";
import { Sign } from "../shared/Sign";
import { Loading } from "../shared/Wait";

/** The rooms where something is made, in the order it is made in, and the one that is about this computer. */
const VIEWS = [
  ["game", "Game", GameController],
  ["world", "World", Mountains],
  ["cast", "Cast", UserFocus],
  ["film", "Film", FilmSlate],
  ["play", "Play", PlaySign],
  ["create", "Create", Cube],
  ["library", "Library", SquaresFour],
  ["pipeline", "Pipeline", TreeStructure],
  ["tools", "Tools", Toolbox],
] as const;
const ROOMS = 8;
type ViewId = (typeof VIEWS)[number][0] | "new";
/** Rooms with a picture whose light and colours are judged: nothing falls over it. */
const PICTURES: readonly ViewId[] = ["world", "cast", "film", "play", "create"];

/** `#/create/crate_01` keeps the view and the open prop across reloads. */
function readHash(): { view: ViewId; assetId: string | undefined } {
  const [, view, assetId] = location.hash.split("/");
  return { view: view === "new" ? view : (VIEWS.find(([id]) => id === view)?.[0] ?? "game"), assetId: assetId || undefined };
}
function go(view: ViewId, assetId?: string) {
  location.hash = assetId ? `/${view}/${assetId}` : `/${view}`;
}

interface ProjectData {
  id: string;
  project: ProjectSummary;
  budget: BudgetSummary;
  tokens: TokenSum;
  brief: string | null;
  toolset: Toolset | null;
  gdd: GddItem | null;
  assets: AssetRevision[];
  /** The game is still talked about, and nothing is made. */
  talking: boolean;
  making: boolean;
  tasks: TaskItem[];
  events: JobEventItem[];
  bible: BibleEntryItem[];
}

export function App() {
  const [route, setRoute] = useState(readHash);
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [activeId, setActiveId] = useState(() => localStorage.getItem("zoawu.project"));
  const [kits, setKits] = useState<ForgeKit[]>([]);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [data, setData] = useState<ProjectData>();
  const setNotice = useCallback((text: string) => tell({ text, bad: true }), []);
  const desk = useTools(setNotice);
  const look = useSeason();
  const projectId = (projects?.find((p) => p.project_id === activeId) ?? projects?.[0])?.project_id;

  useEffect(() => {
    const onHash = () => setRoute(readHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  // The service was started again with a newer Studio. What is typed on this page stays until the person says so.
  useEffect(() => {
    const updated = () => tell({ text: "The Studio was updated.", yes: "Load it again", undo: () => location.reload() });
    addEventListener("zoawu-updated", updated);
    return () => removeEventListener("zoawu-updated", updated);
  }, []);

  useEffect(() =>
    retryLoad(
      () => Promise.all([studioApi.listProjects(), studioApi.listKits()]),
      ([p, k]) => {
        setProjects(p.projects);
        setKits(k.kits);
        settled(UNREACHABLE);
      },
      3000,
      complain,
    ), []);

  const ollama = desk.tools?.find((t) => t.id === "ollama")?.state;
  useEffect(() => {
    if (ollama === "ready") void studioApi.localModels().then((r) => setModels(r.models), () => undefined);
  }, [ollama]);

  const heard = useRef<{ id: string; events: JobEventItem[] }>({ id: "", events: [] });
  const asked = useRef({ id: "", last: 0, shown: 0 });
  const refresh = useCallback(async () => {
    if (!projectId) return;
    asked.current.id = projectId;
    const mine = ++asked.current.last;
    // The history only grows, so only what is new is asked for.
    const before = heard.current.id === projectId ? heard.current.events : [];
    try {
      const [project, assets, tasks, events, bible] = await Promise.all([
        studioApi.getProject(projectId),
        studioApi.listAssets(projectId),
        studioApi.listTasks(projectId),
        studioApi.listEvents(before.at(-1)?.cursor ?? 0, projectId),
        studioApi.listBible(projectId),
      ]);
      // A slow answer must not take the place of a newer one, or of the game that was opened since.
      if (asked.current.id !== projectId || mine < asked.current.shown) return;
      asked.current.shown = mine;
      const all = [...before, ...events.events];
      heard.current = { id: projectId, events: all };
      setData({
        id: projectId,
        project: project.project,
        budget: project.budget,
        tokens: project.tokens,
        brief: project.brief,
        talking: project.talking,
        making: project.making,
        toolset: project.toolset,
        gdd: project.gdd,
        assets: assets.assets,
        tasks: tasks.tasks,
        events: all,
        bible: bible.entries,
      });
      settled(UNREACHABLE);
    } catch (error) {
      complain(error);
    }
  }, [projectId]);

  const activeEngine = projects?.find((p) => p.project_id === projectId)?.engine.id;
  const working = data?.tasks.some((t) => t.state === "RUNNING" || (t.state === "READY" && t.payload.forge)) ?? false;
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), working ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [refresh, working]);

  function openProject(id: string, room: "game" | "play" = "game") {
    localStorage.setItem("zoawu.project", id);
    setActiveId(id);
    if (route.view === "new") go(room);
  }

  /** Goes to something that was made. */
  function openIn(room: MadeIn, id?: string) {
    if (room !== "world" && room !== "cast" && room !== "film") return go(room, id);
    if (id) localStorage.setItem(`zoawu.${room}.${projectId}`, id);
    go(room);
  }

  /** What is new is talked about first, in whichever room it is asked for. */
  const talkFirst = async (ask: string, mind: { tool: string; model?: string | undefined }, papers: readonly Paper[]) => {
    if (!projectId) return;
    const names = await handOver((name, data) => talkApi.bring(projectId, name, data), papers);
    await talkApi.begin(projectId, { ask, ...mind, ...(names.length > 0 && { papers: names }) });
    await refresh();
  };

  const loadProjects = () => studioApi.listProjects().then((p) => setProjects(p.projects), (error: Error) => setNotice(error.message));
  const active = projects?.find((p) => p.project_id === projectId);
  const ofGame = () =>
    active
      ? [
          {
            label: "Rename",
            icon: PencilSimple,
            do: () => askName(`Rename ${active.name}`, active.name, async (name) => void (await studioApi.changeProject(active.project_id, { name }), await Promise.all([loadProjects(), refresh()]))),
          },
          {
            label: "Take it out of the Studio",
            icon: Trash,
            removes: true,
            do: async () => {
              try {
                const { folder } = await studioApi.removeProject(active.project_id);
                await loadProjects();
                tell({ text: `${active.name} left the Studio. Its files stay in ${folder}.`, undo: async () => void (await studioApi.restoreProject(active.project_id), await loadProjects()) });
              } catch (error) {
                setNotice(error instanceof Error ? error.message : String(error));
              }
            },
          },
        ]
      : [];

  // A light game is made in one room, whichever was open before.
  const light = activeEngine === "web";
  const view: ViewId = light && route.view !== "new" && route.view !== "tools" ? "play" : route.view;

  // The name of the window is the first thing that a screen reader says of a room.
  const room = VIEWS.find(([id]) => id === view)?.[1] ?? "New game";
  useEffect(() => void (document.title = [room, active?.name, "Zoawu"].filter(Boolean).join(" · ")), [room, active?.name]);

  const ready = data?.id === projectId ? data : undefined;
  const minds = useMemo(() => mindsOf(desk.tools, models), [desk.tools, models]);

  const link = ([id, label, Icon]: (typeof VIEWS)[number]) => (
    <a key={id} href={`#/${id}`} aria-label={label} title={label} aria-current={view === id ? "page" : undefined} data-on={view === id || undefined}>
      <Icon aria-hidden weight={view === id ? "fill" : "regular"} />
      <span>{label}</span>
    </a>
  );
  const place = VIEWS.findIndex(([id]) => id === view);
  const trail = useRef({ place, way: 0 });
  if (trail.current.place !== place) trail.current = { place, way: Math.sign(place - trail.current.place) };
  const { host: rooms } = useThumb<HTMLElement>(view);

  return (
    <div className="app" data-room={view}>
      <Weather season={look.season} still={PICTURES.includes(view)} />
      <button type="button" className="btn skip" onClick={() => document.getElementById("main")?.focus()}>
        Skip to content
      </button>
      <header className="top">
        <div className="capsule glass" {...menu(active?.name ?? "Game", ofGame)}>
          <span className="brand" translate="no">
            zoawu
          </span>
          {activeEngine && <Sign of={activeEngine} />}
          {projects && projects.length > 0 && (
            <select name="project" aria-label="Game" value={projectId} onChange={(e) => openProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  <Sign of={p.engine.id} /> {p.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn icon" aria-label="New game" title="New game" onClick={() => go("new")}>
            <Plus aria-hidden />
          </button>
          {active && <More title={active.name} acts={ofGame} />}
        </div>
        <nav ref={rooms} className="capsule glass rooms" aria-label="Main">
          {VIEWS.slice(0, ROOMS).filter(([id]) => !light || id === "play").map(link)}
        </nav>
        <div className="capsule glass about">
          {ready && ready.budget.max_micros > 0 && (
            <span className="spend num">
              Spent {formatMicros(ready.budget.settled_micros)} of {formatMicros(ready.budget.max_micros)}
            </span>
          )}
          <nav aria-label="This computer">{VIEWS.slice(ROOMS).map(link)}</nav>
          <SeasonPicker {...look} />
        </div>
      </header>

      <main key={view} id="main" tabIndex={-1} style={{ ["--way" as string]: trail.current.way }}>
        <Fuse>
          {view === "tools" ? (
            <ToolsRoom
              desk={desk}
              project={ready && { id: ready.id, name: ready.project.name, engine: ready.project.engine.id, privacy: ready.project.privacy, toolset: ready.toolset }}
              onProjectChange={refresh}
              notify={setNotice}
            />
          ) : view === "new" || projects?.length === 0 ? (
            <Start
              desk={desk}
              models={models}
              first={projects?.length === 0}
              onBack={() => history.back()}
              onRestored={loadProjects}
              onCreated={(project, room) => {
                const open = () => {
                  setProjects((list) => [project, ...(list ?? [])]);
                  openProject(project.project_id, room);
                  setRoute({ view: room, assetId: undefined });
                };
                if (room === "play") morph(open, ".chat");
                else open();
              }}
            />
          ) : ready?.talking && (view === "play" || view === "game") ? (
            <Talk
              key={ready.id}
              projectId={ready.id}
              minds={minds}
              notify={setNotice}
              agreed={async (goes) => {
                await refresh();
                if (goes) go(goes.room, goes.of);
              }}
              left={refresh}
            />
          ) : ready?.making && (view === "play" || view === "game") ? (
            <Making key={ready.id} projectId={ready.id} minds={minds} notify={setNotice} left={refresh} open={openIn} />
          ) : ready && light ? (
            <Arcade key={ready.id} talkFirst={talkFirst} tokens={ready.tokens} projectId={ready.id} name={ready.project.name} brief={ready.brief} minds={minds} picked={ready.toolset?.picks.writing} notify={setNotice} />
          ) : !ready || kits.length === 0 ? (
            <Loading what="Opens your game" />
          ) : view === "game" && ready.project.engine.id === "unreal" && !ready.gdd ? (
            <Story key={ready.id} talkFirst={talkFirst} projectId={ready.id} name={ready.project.name} brief={ready.brief} minds={minds} picked={ready.toolset?.picks.writing} notify={setNotice} open={openIn} />
          ) : view === "game" ? (
            <Game
              key={ready.id}
              projectId={ready.id}
              projectName={ready.project.name}
              startBrief={ready.brief}
              minds={minds}
              picked={ready.toolset?.picks.writing}
              gdd={ready.gdd}
              kits={kits}
              onApproved={async () => {
                await refresh();
                go("pipeline");
              }}
            />
          ) : view === "world" ? (
            <World key={ready.id} projectId={ready.id} minds={minds} picked={ready.toolset?.picks.writing} brief={ready.brief} made={latestRevisions(ready.assets)} notify={setNotice} />
          ) : view === "cast" ? (
            <Cast key={ready.id} projectId={ready.id} minds={minds} picked={ready.toolset?.picks.writing} notify={setNotice} />
          ) : view === "film" ? (
            <Film key={ready.id} projectId={ready.id} minds={minds} picked={ready.toolset?.picks.writing} notify={setNotice} />
          ) : view === "play" ? (
            <Play key={ready.id} talkFirst={talkFirst} tokens={ready.tokens} open={route.assetId} projectId={ready.id} name={ready.project.name} brief={ready.brief} minds={minds} picked={ready.toolset?.picks.writing} notify={setNotice} />
          ) : view === "create" ? (
            <Create
              key={ready.id}
              projectId={ready.id}
              kits={kits}
              assets={ready.assets}
              tasks={ready.tasks}
              selectedId={route.assetId}
              onSelect={(id) => go("create", id)}
              refresh={refresh}
              notify={setNotice}
              minds={minds}
              artists={artistsOf(desk.tools, ready.project.privacy)}
              picked={ready.toolset?.picks.writing}
              open={openIn}
            />
          ) : view === "library" ? (
            <Library key={ready.id} projectId={ready.id} assets={ready.assets} open={openIn} refresh={refresh} />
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
        </Fuse>
      </main>

      <Voices />
    </div>
  );
}

/** A room that breaks takes only itself down. What was made is on disk already. */
class Fuse extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="empty" role="alert">
          <h1>This room stopped working</h1>
          <p>Your work is saved. {this.state.error.message}</p>
          <button type="button" className="btn primary" onClick={() => location.reload()}>
            Load it again
          </button>
        </div>
      </div>
    );
  }
}
