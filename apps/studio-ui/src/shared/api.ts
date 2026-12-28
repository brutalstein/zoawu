import type { ArcadeDesign, AssetRevision, CastRecipe, CastView, CreateCrowd, CutSheet, FilmRecipe, ForgeKit, ForgeSpec, GameReading, GddRevision, PlanIdea, SitePlan, Stock, Story, Toolset, ToolStatus, WorldDesk, WorldRecipe } from "@zoawu/contracts";
import type { Draft } from "@zoawu/core/studio";
import type { Picture, Vector } from "./eyeline";

declare global {
  interface Window {
    __ZOAWU_BOOTSTRAP__?: { token?: string };
  }
}

export interface ProjectSummary {
  project_id: string;
  name: string;
  revision: number;
  engine: { id: string; version: string };
  privacy: string;
  budget: { currency: string; max_micros: number };
  gdd_revision: number;
}

export interface BudgetSummary {
  currency: string;
  max_micros: number;
  reserved_micros: number;
  settled_micros: number;
  available_micros: number;
}

export interface TokenSum {
  asked: number;
  untold: number;
  input: number;
  cached: number;
  output: number;
}

export type GddItem = GddRevision;

export interface LocalModel {
  name: string;
  license: string;
}

export interface TaskItem {
  task_id: string;
  capability: string;
  state: string;
  attempt: number;
  stale: boolean;
  depends_on: string[];
  /** Production bible entries the step builds from, and the revision of each it used. */
  reads: string[];
  read_revisions: Record<string, number>;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** What the packaged game showed in one language. */
export interface SubtitleItem {
  language: string;
  size: string;
  shown: number;
  planned: number;
  worst_delay_ms: number;
}

/** What the packaged game measured of its own camera. */
export interface CameraItem {
  unbroken_s: number;
  worst_step_cm: number;
  worst_turn_deg: number;
  same_world: string[];
}

export interface DoctorCheck {
  id: string;
  category: string;
  status: "ok" | "warn" | "missing" | "blocked";
  summary: string;
  detail?: string;
}

export interface DoctorData {
  platform: string;
  arch: string;
  node_version: string;
  offline_ready: boolean;
  checks: DoctorCheck[];
}

export interface BibleEntryItem {
  entry_id: string;
  revision: number;
  body: { kind: string } & Record<string, unknown>;
  created_at: string;
}

export interface JobEventItem {
  cursor: number;
  project_id: string;
  task_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

/** Something that is being drawn from words. With a problem, it stopped there. */
export interface Sketch {
  by: string;
  waits: boolean;
  since?: number;
  /** Which go of how many. */
  go?: [number, number];
  problem?: string;
  /** It is done, and this is what they say about it. */
  said?: string;
}
export const atWork = (sketch: Sketch | null | undefined) => Boolean(sketch && sketch.problem === undefined && sketch.said === undefined);

export interface CastList {
  /** The project folder holds an Unreal project. */
  stage: boolean;
  /** With the last picture of each, and the face that leads in theirs. */
  people: Array<{ id: string; open: boolean; picture: { file: string; made: number } | null; face: string | null }>;
  voice: { name: string; license: string } | null;
}

export interface CastCatalog {
  library: Record<string, string[]>;
  body: Array<{ name: string; min: number; max: number; now: number }>;
  iris: string[];
  lashes: string[];
}

/** A piece of clothing of the wardrobe or of Fab. */
export interface Garment {
  id: string;
  name: string;
  by: string;
  page?: string | null;
  picture?: string | null;
  license?: string[];
  /** What came with it, once it is here. */
  pieces?: Array<{ item: string; name: string; picture: string | null }>;
}
export interface Wardrobe {
  /** Fab may be asked. */
  on: boolean;
  cards: Garment[];
  found: { words: string; cards: Garment[]; more: boolean } | null;
}

export interface CastState {
  status: "closed" | "opening" | "closing" | "working" | "ready" | "failed";
  part?: string | null;
  log?: string[];
  picture?: Picture;
  landmarks?: Vector[];
  eyes?: Vector;
  /** Slow parts that wait until a motion or a shot needs them. */
  owed?: string[];
  /** What Epic's service works on while everything else goes on. */
  coming?: string[];
  portraits?: [number, number];
  /** The knobs of every piece that was on, as they came. */
  clothes?: Record<string, Record<string, boolean | number | number[]>>;
  /** Pieces that this game does not have. */
  lacking?: string[];
  /** `coming`: listing to the MB that are here. `owed`: what waits for `need`. */
  fab?: { n: number; looking: boolean; signing: boolean; coming: Record<string, number>; came: Record<string, string[]>; owed: string[]; need: "sign-in" | "terms" | null; problem: string | null };
  /** Every measure of the body as it is, also of what the recipe leaves open. */
  measures?: Record<string, number>;
  revision: string;
  recording: boolean;
  /** The recording has not begun: something else has the computer. */
  recording_waits?: boolean;
  problem: string | null;
  drawing: Sketch | null;
  /** File name of each picture, film and recording to the time it was made. */
  takes: Record<string, number>;
}

export interface WorldList {
  /** The project folder holds an Unreal project. */
  stage: boolean;
  places: Array<{ id: string; name: string; open: boolean }>;
}

export interface WorldState {
  status: "closed" | "opening" | "closing" | "working" | "ready" | "failed";
  part?: string | null;
  log?: string[];
  /** How many of the pieces stand. */
  built?: [number, number];
  /** Pieces whose scan is not there yet. */
  owed?: string[];
  /** Pairs that stand in each other, with how many cm deep. */
  clashes?: Array<[string, string, number]>;
  picked?: string[];
  playing?: boolean;
  /** Where the camera is. */
  view?: NonNullable<WorldRecipe["view"]>;
  /** What the person moved or took away in the picture itself. */
  /** Number of the last ask for what is under the pointer. */
  asked?: number | null;
  hands?: { number: number; moved: Record<string, { at: Vector; turn: Vector; size?: number | Vector }>; gone: string[] };
  /** Scans on their way from the library, and those that did not come, with why. */
  coming: string[];
  failed: Record<string, string>;
  revision: string;
  problem: string | null;
  drawing: Sketch | null;
  takes: Record<string, number>;
}

export interface FilmList {
  /** The project folder holds an Unreal project. */
  stage: boolean;
  scenes: Array<{
    id: string;
    name: string;
    place: string;
    /** The part of the story that it tells. */
    story?: string;
    people: string[];
    open: boolean;
    /** When it was made as a film. */
    film: number | null;
    /** The first of its shots that has a picture. */
    picture: { file: string; made: number } | null;
  }>;
  voice: { name: string; license: string } | null;
}

export interface FilmState {
  status: "closed" | "opening" | "closing" | "working" | "ready" | "failed";
  part?: string | null;
  log?: string[];
  /** How many of the pieces of the place stand. */
  built?: [number, number];
  /** What the cameras found that does not fit, by shot. */
  cameras?: Record<string, { problems: string[] }>;
  /** What does not fit about people. */
  wrong?: Array<{ who: string; beat?: string; says: string }>;
  people?: Record<string, { face: "there" | "missing" | "coming" }>;
  /** The film waits for faces that cannot move yet. */
  waits?: boolean;
  /** Pictures of the film that are made, and how many it has. */
  film?: [number, number] | null;
  playing?: boolean;
  /** The second that the editor shows. */
  time?: number;
  /** Where somebody stands who looks around by hand. */
  view?: { at: Vector; to: Vector };
  sheet: CutSheet;
  notes: Array<{ shot: string; says: string }>;
  revision: string;
  recording: boolean;
  /** The recording has not begun: something else has the computer. */
  recording_waits?: boolean;
  problem: string | null;
  drawing: Sketch | null;
  /** When the film was made, and when the scene was last changed. */
  filmed: number | null;
  changed: number;
  /** File name of each picture and recording to the time it was made. */
  takes: Record<string, number>;
  /** Moments whose words are not recorded as they are now. */
  unspoken: string[];
}

export interface LibraryCard {
  id: string;
  name: string;
  about: string;
  tags: string[];
  /** cm */
  size: number[];
  /** The things in it, when it holds several. `id#1` is the second of them. */
  parts?: Array<{ name: string; size: number[] }>;
  picture: string;
  by: string[];
}

function getToken(): string {
  return window.__ZOAWU_BOOTSTRAP__?.token ?? "";
}

let renewing: Promise<void> | undefined;
/** The service has a new token each time it starts, and gives it to its own page. A page that was open before asks for it again. */
function renew(): Promise<void> {
  renewing ??= fetch("/", { cache: "no-store" })
    .then((res) => res.text())
    .then((page) => {
      const token = /__ZOAWU_BOOTSTRAP__=\{"token":"([^"]+)"\}/.exec(page)?.[1];
      if (token) window.__ZOAWU_BOOTSTRAP__ = { token };
      const [now, mine] = [page, document.documentElement.outerHTML].map((html) => /\/assets\/index-[^"]+\.js/.exec(html)?.[0]);
      if (now && mine && now !== mine) dispatchEvent(new Event("zoawu-updated"));
    })
    .finally(() => (renewing = undefined));
  return renewing;
}

/** What the person reads while the service is away. The notice goes by itself when it is back. */
export const UNREACHABLE = "Cannot reach the local service.";

/** Retries a load until it succeeds or the view stops waiting for it. */
export function retryLoad<T>(read: () => Promise<T>, show: (data: T) => void, delay: number, report?: (error: unknown) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const load = () => void read().then(
    (data) => { if (!stopped) show(data); },
    (error: unknown) => {
      if (stopped) return;
      report?.(error);
      timer = setTimeout(load, delay);
    },
  );
  load();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

async function ask(path: string, init?: RequestInit): Promise<Response> {
  const once = (token: string) =>
    fetch(path, { ...init, headers: { ...(init?.headers ?? {}), authorization: `Bearer ${token}` } }).catch((error: Error) => {
      throw error.name === "AbortError" ? error : new Error(UNREACHABLE);
    });
  const before = getToken();
  const res = await once(before);
  if (res.status !== 401) return res;
  if (getToken() === before) await renew();
  return getToken() === before ? res : once(getToken());
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await ask(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(data.error?.message ?? `Request failed (${res.status})`);
  }
  return data;
}

/** Artifacts are content-addressed, so one download per hash is enough. */
const artifactCache = new Map<string, Promise<ArrayBuffer>>();
export function loadArtifact(hash: string): Promise<ArrayBuffer> {
  let pending = artifactCache.get(hash);
  if (!pending) {
    pending = ask(`/v1/artifacts/${hash}`).then(
      (res) => {
        if (!res.ok) throw new Error(`Artifact request failed (${res.status})`);
        return res.arrayBuffer();
      },
    );
    pending.catch(() => artifactCache.delete(hash));
    artifactCache.set(hash, pending);
  }
  return pending;
}

export const studioApi = {
  listKits: () => request<{ kits: ForgeKit[] }>("/v1/kits"),
  forge: (projectId: string, assetId: string, spec: ForgeSpec) =>
    request<{ task: TaskItem }>(`/v1/projects/${encodeURIComponent(projectId)}/forge`, {
      method: "POST",
      body: JSON.stringify({ asset_id: assetId, spec }),
    }),
  doctor: () => request<DoctorData>("/v1/doctor"),
  listProjects: () => request<{ projects: ProjectSummary[] }>("/v1/projects"),
  getProject: (id: string) =>
    request<{ project: ProjectSummary; budget: BudgetSummary; tokens: TokenSum; gdd: GddItem | null; brief: string | null; talking: boolean; making: boolean; toolset: Toolset | null }>(
      `/v1/projects/${encodeURIComponent(id)}`,
    ),
  removedProjects: () => request<{ projects: Array<ProjectSummary & { folder: string }> }>("/v1/projects?removed=1"),
  removeProject: (id: string) => request<{ folder: string }>(`/v1/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  restoreProject: (id: string) => request<{ project: ProjectSummary }>(`/v1/projects/${encodeURIComponent(id)}/back`, { method: "POST" }),
  changeProject: (id: string, body: { name?: string; privacy?: string; toolset?: Toolset }) =>
    request<{ project: ProjectSummary }>(`/v1/projects/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  tools: (again: boolean) => request<{ tools: ToolStatus[] }>(`/v1/tools${again ? "?again=1" : ""}`),
  allowTool: (id: string, on: boolean) => request<{ tools: ToolStatus[] }>(`/v1/tools/${id}/allow`, { method: "POST", body: JSON.stringify({ on }) }),
  startTool: (id: string) => request<{ tools: ToolStatus[] }>(`/v1/tools/${id}/start`, { method: "POST" }),
  stopTool: (id: string) => request<{ tools: ToolStatus[] }>(`/v1/tools/${id}/stop`, { method: "POST" }),
  removeTool: (id: string) => request<{ tools: ToolStatus[] }>(`/v1/tools/${id}/remove`, { method: "POST" }),
  stock: () => request<Stock>("/v1/stock"),
  removeStock: (id: string) => request<Stock>(`/v1/stock/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** `engines`: those to choose from. Whoever reads says which one fits the game. */
  readBrief: (brief: string, mind?: { tool: string; model?: string | undefined }, engines?: readonly string[]) =>
    request<{ title: string; reading: GameReading; folder: string; engine?: string }>("/v1/read", { method: "POST", body: JSON.stringify({ brief, ...mind, engines }) }),
  pickFolder: () => request<{ folder: string | null }>("/v1/pick-folder", { method: "POST" }),
  createProject: (input: { name: string; root_path?: string | undefined; engine: string; brief: string; toolset: Toolset }) =>
    request<{ project: ProjectSummary }>("/v1/projects/create", {
      method: "POST",
      body: JSON.stringify({
        name: input.name,
        root_path: input.root_path,
        engine: { id: input.engine, version: "probe-required" },
        // Online tools need the person's switch in Tools as well.
        privacy: "hybrid-consent",
        budget: { currency: "USD", max_micros: 0 },
        brief: input.brief,
        toolset: input.toolset,
      }),
    }),
  listTasks: (projectId: string) =>
    request<{ tasks: TaskItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks`),
  listBible: (projectId: string) =>
    request<{ entries: BibleEntryItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/bible`),
  localModels: () => request<{ models: LocalModel[] }>("/v1/local-models"),
  draftPlan: (projectId: string, brief: string, mind: { tool: string; model?: string | undefined }) =>
    request<Draft>(`/v1/projects/${encodeURIComponent(projectId)}/plan/draft`, {
      method: "POST",
      body: JSON.stringify({ brief, ...mind }),
    }),
  approvePlan: (projectId: string, brief: string, idea: PlanIdea) =>
    request<{ gdd_revision: number; tasks: TaskItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/plan`, {
      method: "POST",
      body: JSON.stringify({ brief, idea }),
    }),
  runAll: (projectId: string) =>
    request<{ executed: Array<{ task_id: string; state: string }> }>(
      `/v1/projects/${encodeURIComponent(projectId)}/run-all?wait=0`,
      { method: "POST" },
    ),
  rerunTask: (taskId: string) =>
    request<{ task: TaskItem }>(`/v1/tasks/${encodeURIComponent(taskId)}/rerun`, { method: "POST" }),
  approveTask: (projectId: string, taskId: string) =>
    request<{ approval: Record<string, unknown> }>("/v1/approvals", {
      method: "POST",
      body: JSON.stringify({
        project_id: projectId,
        task_id: taskId,
        scope: "publish",
        max_cost_micros: 0,
        decision: "APPROVED",
        actor: "local-operator",
        reason: "Approved via Zoawu Studio UI",
      }),
    }),
  cancelTask: (taskId: string) =>
    request<{ task: TaskItem }>(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
    }),
  listAssets: (projectId: string) =>
    request<{ assets: AssetRevision[] }>(`/v1/assets/${encodeURIComponent(projectId)}/revisions`),
  listEvents: (after: number, projectId?: string) =>
    request<{ events: JobEventItem[] }>(
      `/v1/events?after=${after}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ""}`,
    ),
};

const roomRoute = (room: "cast" | "world" | "film" | "play") => (projectId: string, id = "", action = "") =>
  `/v1/projects/${encodeURIComponent(projectId)}/${room}${id ? `/${encodeURIComponent(id)}` : ""}${action ? `/${action}` : ""}`;
const castRoute = roomRoute("cast");

interface Drawer {
  tool: string;
  model?: string | undefined;
}
type Made<T> = Record<string, T & { drawing: Sketch | null }>;
export interface StoryAnswer {
  story: Story | null;
  revision: string;
  telling: Sketch | null;
  /** What of the story is made, by id. */
  places: Made<WorldList["places"][number]>;
  people: Made<CastList["people"][number]>;
}
const storyRoute = (projectId: string, action = "") => `/v1/projects/${encodeURIComponent(projectId)}/story${action}`;

export const storyApi = {
  read: (projectId: string) => request<StoryAnswer>(storyRoute(projectId)),
  save: (projectId: string, revision: string, story: Story) => request<StoryAnswer>(storyRoute(projectId), { method: "PUT", body: JSON.stringify({ revision, story }) }),
  /** Writes the story from the brief, or changes the one there is. The answer comes with a later `read`. */
  tell: (projectId: string, mind: Drawer, ask?: string) => request<StoryAnswer>(storyRoute(projectId, "/tell"), { method: "POST", body: JSON.stringify({ ...mind, ask }) }),
  hush: (projectId: string) => request<StoryAnswer>(storyRoute(projectId, "/tell"), { method: "DELETE" }),
  /** `ids` as `world/alley` and `cast/guard`. */
  make: (projectId: string, mind: Drawer, ids: readonly string[]) => request<StoryAnswer>(storyRoute(projectId, "/make"), { method: "POST", body: JSON.stringify({ ...mind, ids }) }),
};

/** The way from words to a mission that was won. */
export type PlayStep = "plan" | "place" | "voices" | "music" | "packs" | "plugin" | "world" | "test" | "pack";
/** The way from words to a light game. */
export type ArcadeStep = "write" | "try" | "look" | "export";
/** One line of the chat about a game. */
export type Said =
  | { at: number; who: "you" | "zoawu"; text: string; papers?: string[] }
  | { at: number; who: "tool"; step: PlayStep | ArcadeStep | "ask" | "papers" | "sounds"; tool: string; command: string; lines: string[]; seconds?: number; ok?: boolean };
/** Words, who works from them, and the files that came along. */
export type Wish = Drawer & { ask: string; papers?: string[] };
export interface PlayState {
  now: PlayStep | "ask" | null;
  went: Array<{ step: PlayStep; seconds: number; said: string }>;
  problem: string | null;
  /** How far the step is that is being done. */
  doing?: string;
  wish?: { ask: string; mind: Drawer; papers?: string[] };
  /** What the person is asked before it begins. */
  asks?: Array<{ ask: string; options: string[] }>;
  talk?: Said[];
  /** What the self-player saw, the newest last. */
  pictures: string[];
}
/** A picture that shows what is meant. It has a number as soon as it is drawn. */
export type TalkExample = { n?: number; failed?: true };
/** The talk before a game: questions, how it was understood, and the yes of the person. */
export interface TalkState {
  now: "reads" | "thinks" | null;
  since: number;
  problem: string | null;
  wish: { ask: string; mind: Drawer };
  said: Array<{ at: number; who: "you" | "zoawu"; text: string; papers?: string[] }>;
  asks: Array<{ ask: string; options: Array<{ text: string; example?: TalkExample }> }>;
  understood: { title: string; summary: string; points: string[]; mine: string[]; example?: TalkExample; /** The plan: which tool is taken for what, and why. */ steps: Array<{ id: string; tool: string; does: string; name: string; why: string }> } | null;
}
/** The plan that was agreed to, while it is carried out and after. */
export interface MakingState {
  now: "works" | "looks" | null;
  problem: string | null;
  title: string;
  mind: string;
  said: string[];
  steps: Array<{
    id: string; tool: string; of: string; name: string; why: string; does: string;
    room: "game" | "world" | "cast" | "film" | "play" | "create" | "pipeline";
    is: "waits" | "works" | "done" | "failed" | "left";
    /** Its room shows it while it is made as well. */
    minds: boolean;
    usual: number; since?: number; seconds?: number; note?: string; made?: string;
  }>;
}
const makingRoute = (projectId: string, action = "") => `/v1/projects/${encodeURIComponent(projectId)}/making${action}`;
export const makingApi = {
  state: (projectId: string) => request<MakingState | null>(makingRoute(projectId)),
  again: (projectId: string) => request<MakingState>(makingRoute(projectId, "/again"), { method: "POST" }),
  stop: (projectId: string) => request<MakingState>(makingRoute(projectId, "/stop"), { method: "POST" }),
  leave: (projectId: string) => request<MakingState>(makingRoute(projectId, "/leave"), { method: "POST" }),
};
const talkRoute = (projectId: string, action = "") => `/v1/projects/${encodeURIComponent(projectId)}/talk${action}`;
export const talkApi = {
  state: (projectId: string) => request<TalkState | null>(talkRoute(projectId)),
  begin: (projectId: string, wish: Wish) => request<TalkState>(talkRoute(projectId), { method: "POST", body: JSON.stringify(wish) }),
  say: (projectId: string, what: { text?: string; answers?: Array<{ ask: string; answer: string }>; enough?: boolean }) => request<TalkState>(talkRoute(projectId, "/say"), { method: "POST", body: JSON.stringify(what) }),
  again: (projectId: string) => request<TalkState>(talkRoute(projectId, "/again"), { method: "POST" }),
  stop: (projectId: string) => request<TalkState>(talkRoute(projectId, "/stop"), { method: "POST" }),
  yes: (projectId: string) => request<{ goes: { room: MakingState["steps"][number]["room"]; of: string } | null }>(talkRoute(projectId, "/yes"), { method: "POST" }),
  leave: (projectId: string) => request<TalkState>(talkRoute(projectId, "/leave"), { method: "POST" }),
  picture: (projectId: string, n: string) => fileOf(talkRoute(projectId, `/pictures/${n}`), n),
  bring: (projectId: string, name: string, data: Blob) =>
    request<{ name: string }>(`${talkRoute(projectId, "/papers")}?name=${encodeURIComponent(name)}`, { method: "POST", body: data, headers: { "content-type": data.type } }),
};

const playRoute = roomRoute("play");
/** A mission as the other rooms show it. */
export interface PlayCard {
  id: string;
  title: string;
  people: number;
  stories: number;
  picture?: string;
  now: PlayStep | "ask" | null;
  problem: string | null;
}
export const playApi = {
  list: (projectId: string) => request<PlayCard[]>(playRoute(projectId)),
  read: (projectId: string, id: string) => request<{ plan: SitePlan; earlier?: boolean }>(playRoute(projectId, id)),
  state: (projectId: string, id: string) => request<PlayState>(playRoute(projectId, id, "state")),
  picture: (projectId: string, id: string, name: string) => fileOf(playRoute(projectId, id, `file/${name}`), name),
  /** From words to the end, or on from a step. */
  make: (projectId: string, id: string, how: Wish | { from: PlayStep } | { answers: Array<{ ask: string; answer: string }> }) => request<PlayState>(playRoute(projectId, id, "make"), { method: "POST", body: JSON.stringify(how) }),
  /** Before a new mission: what the wish leaves open comes back as `asks`. */
  ask: (projectId: string, id: string, wish: Wish) => request<PlayState>(playRoute(projectId, id, "ask"), { method: "POST", body: JSON.stringify(wish) }),
  /** The same once more, with the wish that stands. */
  askAgain: (projectId: string, id: string) => request<PlayState>(playRoute(projectId, id, "ask"), { method: "POST", body: "{}" }),
  /** A file for the next wish. The answer is its name there. */
  bring: (projectId: string, id: string, name: string, data: Blob) =>
    request<{ name: string }>(`${playRoute(projectId, id, "papers")}?name=${encodeURIComponent(name)}`, { method: "POST", body: data, headers: { "content-type": data.type } }),
  stop: (projectId: string, id: string) => request<PlayState>(playRoute(projectId, id, "stop"), { method: "POST" }),
  start: (projectId: string, id: string) => request<PlayState>(playRoute(projectId, id, "start"), { method: "POST" }),
  back: (projectId: string, id: string) => request<PlayState>(playRoute(projectId, id, "back"), { method: "POST" }),
};

/** A light game: how its making stands, and what there is of it. */
export type ArcadeFileKind = "html" | "apk" | "aab" | "exe";
export interface ArcadeState extends Omit<PlayState, "now" | "went" | "doing"> {
  now: ArcadeStep | "ask" | "sounds" | null;
  went: Array<{ step: ArcadeStep; seconds: number; said: string }>;
  design?: ArcadeDesign;
  /** Grows with every change of the game. */
  version: number;
  files: Array<{ kind: ArcadeFileKind; name: string; bytes: number }>;
  /** Files from an earlier version, which are not given out. */
  outdated: ArcadeFileKind[];
  /** Whether this very game held in a trial. */
  tested: boolean;
  sounds?: { kit: boolean; made: string[] };
  /** The skills that were told to whoever wrote it. */
  skills?: string[];
}
const arcadeRoute = (projectId: string, action = "") => `/v1/projects/${encodeURIComponent(projectId)}/arcade${action}`;
export const arcadeApi = {
  state: (projectId: string) => request<ArcadeState>(arcadeRoute(projectId)),
  /** The whole game as one page. It is shown in a closed frame, never opened under this address. */
  page: async (projectId: string) => (await fileOf(arcadeRoute(projectId, "/page"), "page")).text(),
  picture: (projectId: string, name: string) => fileOf(arcadeRoute(projectId, `/shots/${name}`), name),
  file: (projectId: string, kind: ArcadeFileKind, name: string) => fileOf(arcadeRoute(projectId, `/out/${kind}`), name),
  sound: (projectId: string, id: string) => fileOf(arcadeRoute(projectId, `/sounds/${encodeURIComponent(id)}`), id),
  soundsAgain: (projectId: string) => request<ArcadeState>(arcadeRoute(projectId, "/sounds"), { method: "POST" }),
  wish: (projectId: string, wish: Wish) => request<ArcadeState>(arcadeRoute(projectId, "/wish"), { method: "POST", body: JSON.stringify(wish) }),
  make: (projectId: string, how: { from?: ArcadeStep } | { answers: Array<{ ask: string; answer: string }> }) => request<ArcadeState>(arcadeRoute(projectId, "/make"), { method: "POST", body: JSON.stringify(how) }),
  /** Seen at once, and it costs nothing. */
  tune: (projectId: string, change: { colors?: Partial<ArcadeDesign["colors"]>; music?: Partial<ArcadeDesign["music"]>; title?: string }) => request<ArcadeState>(arcadeRoute(projectId, "/design"), { method: "PUT", body: JSON.stringify(change) }),
  bring: (projectId: string, name: string, data: Blob) =>
    request<{ name: string }>(`${arcadeRoute(projectId, "/papers")}?name=${encodeURIComponent(name)}`, { method: "POST", body: data, headers: { "content-type": data.type } }),
  stop: (projectId: string) => request<ArcadeState>(arcadeRoute(projectId, "/stop"), { method: "POST" }),
};

export interface Thing {
  what: "mission" | "place" | "person" | "scene" | "model" | "design" | "prop";
  of: string;
}
export interface Removed extends Thing {
  id: string;
  name: string;
  at: string;
}
const trashRoute = (projectId: string, id = "") => `/v1/projects/${encodeURIComponent(projectId)}/trash${id && `/${encodeURIComponent(id)}`}`;

/** What was taken out of a game. It can be brought back until it is thrown away for good. */
export const trashApi = {
  list: (projectId: string) => request<{ removed: Removed[] }>(trashRoute(projectId)),
  put: (projectId: string, thing: Thing) => request<{ removed: Removed; note?: string }>(trashRoute(projectId), { method: "POST", body: JSON.stringify(thing) }),
  back: (projectId: string, id: string) => request<unknown>(trashRoute(projectId, id), { method: "POST" }),
  forget: (projectId: string, id: string) => request<unknown>(trashRoute(projectId, id), { method: "DELETE" }),
};

export const castApi = {
  list: (projectId: string) => request<CastList>(castRoute(projectId)),
  create: (projectId: string, id: string, from?: string, wish?: Drawer & { ask: string }) =>
    request<{ id: string }>(castRoute(projectId), { method: "POST", body: JSON.stringify({ id, from, ...wish }) }),
  draw: (projectId: string, id: string, ask: string, mind: Drawer) =>
    request<CastState>(castRoute(projectId, id, "draw"), { method: "POST", body: JSON.stringify({ ask, ...mind }) }),
  /** Stops who draws, or puts away what they said. */
  hush: (projectId: string, id: string) => request<CastState>(castRoute(projectId, id, "draw"), { method: "DELETE" }),
  read: (projectId: string, id: string) =>
    request<{ recipe: CastRecipe; revision: string; catalog: CastCatalog | null }>(castRoute(projectId, id)),
  save: (projectId: string, id: string, revision: string, recipe: CastRecipe) =>
    request<{ revision: string }>(castRoute(projectId, id), { method: "PUT", body: JSON.stringify({ revision, recipe }) }),
  state: (projectId: string, id: string) => request<CastState>(castRoute(projectId, id, "state")),
  run: (projectId: string, id: string, action: "open" | "close" | "record" | "hush") =>
    request<CastState>(castRoute(projectId, id, action === "hush" ? "record" : action), { method: action === "hush" ? "DELETE" : "POST" }),
  ask: (projectId: string, id: string, ask: { view?: CastView; make?: string; stop?: string }) =>
    request<unknown>(castRoute(projectId, id, "desk"), { method: "POST", body: JSON.stringify(ask) }),
  clothes: (projectId: string, id: string) => request<Wardrobe>(castRoute(projectId, id, "clothes")),
  /** `look`: words to look for on Fab. `fetch`: a listing. */
  shop: (projectId: string, id: string, ask: { look?: string; more?: boolean; fetch?: string; sign?: boolean }) =>
    request<unknown>(castRoute(projectId, id, "clothes"), { method: "POST", body: JSON.stringify(ask) }),
  file: (projectId: string, id: string, name: string) => fileOf(castRoute(projectId, id, `file/${name}`), name),
};

/** People that this computer has ready, for every game. */
export interface CrowdStock {
  id: string;
  count: number;
  /** How many of them look like nobody else in it. */
  distinct: number;
}
export const crowdApi = {
  list: () => request<{ crowds: CrowdStock[] }>("/v1/library/cast/crowds"),
  create: (crowd: CreateCrowd) => request<CrowdStock>("/v1/library/cast/crowds", { method: "POST", body: JSON.stringify(crowd) }),
  add: (projectId: string, id: string) => request<{ people: string[] }>(`/v1/projects/${encodeURIComponent(projectId)}/crowds/${encodeURIComponent(id)}`, { method: "POST" }),
};

async function fileOf(route: string, name: string): Promise<Blob> {
  const res = await ask(route);
  if (!res.ok || res.status === 204) throw new Error(`There is no ${name}.`);
  return res.blob();
}

/** The bodies that a skeleton comes from, as the engine calls them and as somebody says it. */
export const BODIES = { human: "Person", horse: "Horse", fox: "Dog, cat or fox", bird: "Bird", dragon: "Dragon", kaiju: "Dinosaur", spider: "Spider", snake: "Snake", fish: "Fish" };
export type Body = keyof typeof BODIES;

/** A model that somebody brought into the game. A piece of a place names it like a scan. */
export interface OwnModel {
  id: string;
  name: string;
  size: number[];
  picture: boolean;
  /** Whose skeleton it has, and what it can do with it. */
  body: Body | null;
  moves: string[];
}

/** A model that is being made from words or a picture. */
export interface Making {
  id: string;
  name: string;
  now: "waits" | "picture" | "shape";
  problem?: string;
}
export interface Makings {
  can: { words: boolean; picture: boolean };
  making: Making[];
}

/** A thing on its way from words to a model, with every picture of it. */
export interface DesignStep {
  n: number;
  /** The picture it was changed from. */
  from?: number;
  words: string;
  /** What was made of it, the newest last. */
  models: string[];
  /** It goes back to a picture of the person's own. */
  own: boolean;
  /** A model of it may be released. */
  free: boolean;
  /** Every program that had a part in it. */
  by: string[];
}
export interface Design {
  id: string;
  name: string;
  words: string;
  /** The longest side in cm. */
  size: number;
  steps: DesignStep[];
  work?: DesignWork;
}
export interface DesignWork {
  now: "waits" | "words" | "picture" | "shape";
  problem?: string;
  /** What the program does, how far it is from 0 to 1, and the seconds that are left. */
  part?: "loads" | "draws" | "saves" | "cuts" | "rough" | "fine" | "solid" | "paints" | "joins";
  done?: number;
  left?: number;
  /** Which of how many things that are made one after another. */
  turn?: [number, number];
}
export type Detail = "high" | "best";
export interface Designs {
  can: { draw: boolean; change: boolean; shape: boolean };
  designs: Design[];
}
/** Who puts the words so that the program that draws understands them best. Nobody has to. */
type Helper = { tool?: string; model?: string | undefined };
/** The subscription that draws. Without one, this computer does. */
type Artist = { artist?: string | undefined };
const designRoute = (projectId: string, at = "") => `/v1/projects/${projectId}/designs${at}`;
const designAsk = <T = Designs>(projectId: string, at: string, body: object) => request<T>(designRoute(projectId, at), { method: "POST", body: JSON.stringify(body) });
export const designApi = {
  list: (projectId: string) => request<Designs>(designRoute(projectId)),
  create: (projectId: string, wish: Helper & Artist & { words: string; size: number; picture?: string; /** The model follows right after the picture. */ make: boolean; detail: Detail }) => designAsk<Designs & { id: string }>(projectId, "", wish),
  draw: (projectId: string, id: string, by: Helper & Artist) => designAsk(projectId, `/${id}/draw`, by),
  /** `mask`: a PNG in base64, white where it may change. */
  change: (projectId: string, id: string, ask: Helper & { from: number; words: string; mask?: string }) => designAsk(projectId, `/${id}/change`, ask),
  shape: (projectId: string, id: string, ask: { from: number; size: number; detail: Detail; clear: boolean }) => designAsk(projectId, `/${id}/shape`, ask),
  resize: (projectId: string, id: string, ask: { model: string; size: number[] }) => designAsk<Designs & { model: string }>(projectId, `/${id}/size`, ask),
  stop: (projectId: string, id: string) => designAsk(projectId, `/${id}/stop`, {}),
  picture: (projectId: string, id: string, n: number) => fileOf(designRoute(projectId, `/${id}/pictures/${n}`), id),
};

const worldRoute = roomRoute("world");

export const worldApi = {
  list: (projectId: string) => request<WorldList>(worldRoute(projectId)),
  create: (projectId: string, id: string, name: string, wish?: Drawer & { ask: string }) =>
    request<{ id: string }>(worldRoute(projectId), { method: "POST", body: JSON.stringify({ id, name, ...wish }) }),
  read: (projectId: string, id: string) => request<{ recipe: WorldRecipe; revision: string }>(worldRoute(projectId, id)),
  save: (projectId: string, id: string, revision: string, recipe: WorldRecipe) =>
    request<{ revision: string }>(worldRoute(projectId, id), { method: "PUT", body: JSON.stringify({ revision, recipe }) }),
  state: (projectId: string, id: string) => request<WorldState>(worldRoute(projectId, id, "state")),
  run: (projectId: string, id: string, action: "open" | "close") => request<WorldState>(worldRoute(projectId, id, action), { method: "POST" }),
  ask: (projectId: string, id: string, ask: WorldDesk) => request<unknown>(worldRoute(projectId, id, "desk"), { method: "POST", body: JSON.stringify(ask) }),
  draw: (projectId: string, id: string, ask: string, mind: Drawer) =>
    request<WorldState>(worldRoute(projectId, id, "draw"), { method: "POST", body: JSON.stringify({ ask, ...mind }) }),
  /** Stops who draws, or puts away what they said. */
  hush: (projectId: string, id: string) => request<WorldState>(worldRoute(projectId, id, "draw"), { method: "DELETE" }),
  file: (projectId: string, id: string, name: string) => fileOf(worldRoute(projectId, id, `file/${name}`), name),
  live: () => request<{ on: boolean; address: string }>("/v1/live"),
  models: (projectId: string) => request<{ models: OwnModel[] }>(`/v1/projects/${projectId}/models`),
  bringModel: (projectId: string, name: string, glb: ArrayBuffer) =>
    request<{ model: OwnModel }>(`/v1/projects/${projectId}/models?name=${encodeURIComponent(name)}`, { method: "POST", body: glb, headers: { "content-type": "model/gltf-binary" } }),
  makings: (projectId: string) => request<Makings>(`/v1/projects/${projectId}/models/make`),
  /** `size` is the longest side in cm, `picture` a PNG or JPEG in base64. */
  makeModel: (projectId: string, wish: { words: string; size: number; picture?: string }) =>
    request<{ making: Making }>(`/v1/projects/${projectId}/models/make`, { method: "POST", body: JSON.stringify(wish) }),
  moveModel: (projectId: string, id: string, body: Body | null) =>
    request<{ models: OwnModel[] }>(`/v1/projects/${projectId}/models/${id}/moving`, { method: "PUT", body: JSON.stringify({ body }) }),
  movingFile: async (projectId: string, id: string) => (await fileOf(`/v1/projects/${projectId}/models/${id}/moving`, id)).arrayBuffer(),
  dropMaking: (projectId: string, id: string) => request<Makings>(`/v1/projects/${projectId}/models/make/${id}`, { method: "DELETE" }),
  modelPicture: (projectId: string, id: string) => fileOf(`/v1/projects/${projectId}/models/${id}/picture`, id),
  modelFile: async (projectId: string, id: string) => (await fileOf(`/v1/projects/${projectId}/models/${id}/glb`, id)).arrayBuffer(),
  keepModelPicture: (projectId: string, id: string, picture: Blob) =>
    request<unknown>(`/v1/projects/${projectId}/models/${id}/picture`, { method: "PUT", body: picture, headers: { "content-type": "image/webp" } }),
  library: (kind: "things" | "surfaces") => request<{ cards: LibraryCard[] }>(`/v1/library?kind=${kind}`),
};

const filmRoute = roomRoute("film");

/** What is asked of the open scene. `play: null` stops it, and `make: false` takes the order back. */
export interface FilmAsk {
  show?: number;
  play?: number | null;
  free?: boolean;
  make?: boolean;
}

export const filmApi = {
  list: (projectId: string) => request<FilmList>(filmRoute(projectId)),
  create: (projectId: string, scene: { id: string; name: string; place: string; story?: string | undefined }, wish?: Drawer & { ask: string }) =>
    request<{ id: string }>(filmRoute(projectId), { method: "POST", body: JSON.stringify({ ...scene, ...wish }) }),
  read: (projectId: string, id: string) => request<{ recipe: FilmRecipe; revision: string }>(filmRoute(projectId, id)),
  save: (projectId: string, id: string, revision: string, recipe: FilmRecipe) =>
    request<{ revision: string; recipe: FilmRecipe }>(filmRoute(projectId, id), { method: "PUT", body: JSON.stringify({ revision, recipe }) }),
  state: (projectId: string, id: string) => request<FilmState>(filmRoute(projectId, id, "state")),
  run: (projectId: string, id: string, action: "open" | "close" | "record" | "hush") => request<FilmState>(filmRoute(projectId, id, action === "hush" ? "record" : action), { method: action === "hush" ? "DELETE" : "POST" }),
  /** The director chooses the shots again, around what is locked. */
  plan: (projectId: string, id: string) => request<unknown>(filmRoute(projectId, id, "plan"), { method: "POST" }),
  ask: (projectId: string, id: string, ask: FilmAsk) => request<unknown>(filmRoute(projectId, id, "desk"), { method: "POST", body: JSON.stringify(ask) }),
  draw: (projectId: string, id: string, ask: string, mind: Drawer) => request<FilmState>(filmRoute(projectId, id, "draw"), { method: "POST", body: JSON.stringify({ ask, ...mind }) }),
  /** Stops who writes, or puts away what they said. */
  hush: (projectId: string, id: string) => request<FilmState>(filmRoute(projectId, id, "draw"), { method: "DELETE" }),
  file: (projectId: string, id: string, name: string) => fileOf(filmRoute(projectId, id, `file/${name}`), name),
};

export function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}
