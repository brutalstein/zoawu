import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import http, { type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ToolsetSchema, type PlanIdea } from "@zoawu/contracts";
import {
  OrchestratorError,
  PolicyViolationError,
  redactSecrets,
  SafePathBroker,
  SecurityPathError,
  writeFileAtomicSync,
  type ZoawuEngine,
} from "@zoawu/core";
import { runSystemDoctor } from "@zoawu/engine-adapters";
import { loadForgeKits, parseForgeSpec } from "@zoawu/providers";
import { ZodError } from "zod";
import { drawPerson } from "../cast/person.js";
import { Easel } from "../runtime/easel.js";
import { Trash } from "../runtime/trash.js";
import { personAsk, placeAsk, readStory, saveStory, tellStory } from "../film/story.js";
import { Cast } from "../cast/cast.js";
import { Crowds } from "../cast/crowd.js";
import { Departments } from "../runtime/departments.js";
import { draftWithMind } from "../plan/draft.js";
import { drawWorld } from "../world/draw.js";
import { sweepAbandonedImports, type LocalRuntimeServices } from "../runtime/executor.js";
import { Films } from "../film/film.js";
import { Plays } from "../play/play.js";
import { speakLines } from "../play/voices.js";
import { composeMusic } from "../play/music.js";
import { makeSounds } from "../play/things.js";
import { notePapers } from "../play/papers.js";
import { openQuestions } from "../play/talk.js";
import { writePlan } from "../play/writer.js";
import { Line } from "../runtime/line.js";
import { freeFolder, pickFolder } from "../runtime/folders.js";
import { BodyTooLarge, briefOf, mindOf, readBytes, readJsonBody, sendFile, sendJson } from "./http.js";
import { Library } from "../library/library.js";
import { Live } from "./live.js";
import type { MindChoice } from "../runtime/minds.js";
import { readBrief } from "../plan/read.js";
import { Maker, MakeSchema, type RunProgram } from "../library/maker.js";
import { MAX_MODEL_BYTES, MAX_PICTURE_BYTES, Models } from "../library/models.js";
import { Recordings, type Recorder } from "../film/recordings.js";
import { openUnreal, Stage, type OpenEditor } from "../runtime/room.js";
import { hidePaths } from "../play/takes.js";
import { StockRoom } from "../runtime/stock.js";
import { earProgram, musicProgram, program, voiceProgram } from "../runtime/tools.js";
import { castRoute } from "../routes/cast.js";
import { arcadeRoute } from "../routes/arcade.js";
import { Arcade, type ArcadeHands } from "../arcade/arcade.js";
import { tryArcade } from "../arcade/tester.js";
import { changeArcade, LIGHT, writeArcade } from "../arcade/writer.js";
import { crowdRoute } from "../routes/crowd.js";
import { filmRoute } from "../routes/film.js";
import { playRoute } from "../routes/play.js";
import { drawingKey } from "../routes/rooms.js";
import { worldRoute } from "../routes/world.js";
import { writeScene } from "../film/scene.js";
import { World } from "../world/world.js";

export interface DaemonOptions {
  homeDir: string;
  engine: ZoawuEngine;
  services: LocalRuntimeServices;
  uiDistDir?: string;
  port?: number;
  bearerToken?: string;
  /** The programs of this computer that rooms run. Tests put their own in place. */
  programs?: { openEditor?: OpenEditor; record?: Recorder; library?: Library; bringPlayer?: () => void; arcade?: Partial<ArcadeHands>; make?: RunProgram };
}

export interface StartedDaemon {
  url: string;
  /** Opens the Studio in a browser and lets that browser in from then on. */
  studio: string;
  port: number;
  token: string;
  endpointFile: string;
  close(): Promise<void>;
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
};

function constantTimeTokenEquals(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function tryServeUiAsset(
  res: ServerResponse,
  uiDistDir: string | undefined,
  pathname: string,
  /** The page carries the token of the service, so it goes only to a browser that its owner let in. */
  token: string | undefined,
): boolean {
  if (!uiDistDir || !existsSync(uiDistDir)) return false;

  const root = new SafePathBroker(uiDistDir);
  const candidate = root.resolveRelative(pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1)));
  // A page asks for a part of itself: the whole page is no answer to that.
  if (!existsSync(candidate) && path.extname(candidate)) {
    res.writeHead(404).end();
    return true;
  }
  const targetFile = existsSync(candidate) && statSync(candidate).isFile() ? candidate : root.resolveRelative("index.html");
  if (!existsSync(targetFile) || !statSync(targetFile).isFile()) return false;

  const ext = path.extname(targetFile).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) return false;

  if (ext === ".html" && token === undefined) {
    res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }).end(CLOSED_DOOR);
    return true;
  }
  if (ext === ".html") {
    let html = readFileSync(targetFile, "utf8");
    // Loopback-only session bootstrap script (no CORS wildcard exposed)
    const bootstrap = `<script>window.__ZOAWU_BOOTSTRAP__=${JSON.stringify({ token }).replaceAll("<", "\\u003c")};</script>`;
    html = html.includes("</head>") ? html.replace("</head>", `${bootstrap}</head>`) : `${bootstrap}${html}`;
    res.writeHead(200, {
      "content-type": mime,
      "content-length": Buffer.byteLength(html),
      "cache-control": "no-store",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
    });
    res.end(html);
    return true;
  }

  const bytes = readFileSync(targetFile);
  res.writeHead(200, {
    "content-type": mime,
    "content-length": bytes.byteLength,
    "cache-control": "public, max-age=300",
    "x-content-type-options": "nosniff",
  });
  res.end(bytes);
  return true;
}

const DOOR = "zoawu_studio";
/** Who may open the Studio in a browser. It stays the same over restarts, so that a browser is let in once; only the owner of this home can read it. */
function doorKey(home: SafePathBroker): string {
  const file = home.resolveRelative("run/studio.key");
  const kept = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (/^[0-9a-f]{64}$/.test(kept)) return kept;
  const key = randomBytes(32).toString("hex");
  writeFileAtomicSync(file, key, { ownerOnly: true });
  return key;
}
const cookieOf = (header: string | undefined): string =>
  (header ?? "").split(";").map((each) => each.trim()).find((each) => each.startsWith(`${DOOR}=`))?.slice(DOOR.length + 1) ?? "";
const CLOSED_DOOR = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Zoawu</title><style>body{font:16px/1.6 system-ui;max-width:34rem;margin:18vh auto;padding:0 1.5rem;background:#0b1118;color:#e8edf2}code{background:#1b2530;padding:.15em .4em;border-radius:.3em}</style><h1>This browser does not know the Studio yet</h1><p>Open the link once that Zoawu wrote when it started, or have it shown again:</p><p><code>pnpm zoawu studio</code></p><p>After that this address works too.</p></html>`;

const lives = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/**
 * Starts the authenticated 127.0.0.1 loopback daemon (zero public binding).
 */
/** The address of a Studio of another process that works in this home already. Two would take the editor and the files from each other. */
async function alreadyOpen(endpointFile: string): Promise<string | undefined> {
  let url: string, pid: number;
  try {
    ({ url, pid } = JSON.parse(readFileSync(endpointFile, "utf8")) as { url: string; pid: number });
    if (pid === process.pid || new URL(url).hostname !== "127.0.0.1") return undefined;
    const answer = await fetch(`${url}/v1/health`, { signal: AbortSignal.timeout(1500) });
    return ((await answer.json()) as { service?: string }).service === "zoawu-local-daemon" ? url : undefined;
  } catch (error) {
    // It listens and does not answer: it is in the middle of something long, not closed.
    if (error instanceof Error && error.name === "TimeoutError" && lives(pid!)) return url!;
    return undefined; // no file, or nobody there: it was closed without a goodbye
  }
}

/** How a removed prop is called in the list: its files stay in the store, so it is only hidden. */
const PROP = "prop-";

export async function startLocalDaemon(options: DaemonOptions): Promise<StartedDaemon> {
  const home = new SafePathBroker(options.homeDir), endpointFile = home.resolveRelative("run/endpoint.json");
  const open = await alreadyOpen(endpointFile);
  if (open) throw new OrchestratorError("ALREADY_OPEN", `The Studio is open already: ${open}`);
  const token = options.bearerToken ?? randomBytes(32).toString("hex");
  const key = doorKey(home);
  const { services } = options;
  const engine = options.engine;
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateUiDirs = [
    path.resolve(moduleDir, "..", "..", "..", "..", "apps", "studio-ui", "dist"),
    path.resolve(process.cwd(), "apps", "studio-ui", "dist"),
  ];
  const detectedUiDir = candidateUiDirs.find((dir) => existsSync(path.join(dir, "index.html")));
  const uiDistDir = options.uiDistDir ?? detectedUiDir;

  const shutdown = new AbortController();
  /** Missions, light games, models, voices and the programs of the departments share the graphics card, so they share one line. */
  const line = new Line();
  const departments = new Departments(services, `daemon-worker-${process.pid}`, undefined, line);
  /** Work that Studio follows in the task list instead of waiting for the answer. */
  const inBackground = (projectId: string, work: Promise<unknown>) =>
    void work.catch((err: unknown) => {
      console.error(redactSecrets(`Work on ${projectId} stopped: ${String(err)}`, [token]));
    });

  const easel = new Easel();
  const briefIn = (projectId: string) => {
    const body = engine.bible.get(projectId, "brief.main")?.body;
    return body?.kind === "brief" ? body.text : undefined;
  };
  const withUnknown = (say: string, unknown: string[]) => (unknown.length ? `${say} The library has no ${unknown.join(", ")}.` : say);
  /** Draws a place, a person or a scene onto the recipe on disk, while the person at the panel does something else. */
  const sketch = (kind: "world" | "cast" | "film", projectId: string, id: string, ask: string, mind: MindChoice) => {
    const key = drawingKey(projectId, kind, id);
    const [project, brief] = [engine.getProject(projectId), briefIn(projectId)];
    const room = kind === "world" ? world : kind === "film" ? films : cast;
    let { revision } = room.read(projectId, id);
    easel.begin(key, mind.tool, async (signal, goes) => {
      const lay = (recipe: unknown) => {
        signal.throwIfAborted();
        ({ revision } = room.save(projectId, id, revision, recipe));
      };
      if (kind === "world") {
        // Every step is laid onto the place as it was just read, so what somebody did meanwhile stays.
        const now = () => {
          const read = world.read(projectId, id);
          revision = read.revision;
          return read.recipe;
        };
        const { say, unknown } = await drawWorld(services, library, mind, { project, world: now, ask, brief, own: models.list(projectId), grown: lay, goes, signal });
        return withUnknown(say, unknown);
      }
      if (kind === "film") {
        const film = () => films.read(projectId, id).recipe;
        const { story } = readStory(engine.getProjectPathBroker(projectId));
        const people = cast.list(projectId).people.map((p) => p.id);
        const { say, recipe, unknown } = await writeScene(services, mind, { project, film, place: world.read(projectId, film().place).recipe, cast: people, story, ask, brief, signal });
        lay(recipe);
        return unknown.length ? `${say} These people could not be placed in the scene: ${unknown.join(", ")}.` : say;
      }
      const { say, recipe, unknown } = await drawPerson(services, mind, { project, person: () => cast.read(projectId, id).recipe, wardrobe: cast.wardrobe(), ask, brief, signal });
      lay(recipe);
      return withUnknown(say, unknown);
    });
  };
  const drawing = (kind: "world" | "cast" | "film", projectId: string, id: string) => ({ drawing: easel.of(drawingKey(projectId, kind, id)) });

  const trash = new Trash();
  /** Takes something out of a game. Only that it can be brought back makes this a small step. */
  const remove = (projectId: string, what: string, of: string) => {
    switch (what) {
      case "place":
      case "person":
      case "scene": {
        if (what === "place" && plays.busy(projectId, of)) throw new OrchestratorError("PLAY_BUSY", "A mission is being made in this place. Stop it first.");
        const [kind, room] = what === "place" ? (["world", world] as const) : what === "person" ? (["cast", cast] as const) : (["film", films] as const);
        if (kind !== "world" && (kind === "cast" ? cast : films).isRecording(projectId, of)) {
          throw new OrchestratorError("VOICE_BUSY", "Wait for the recording to finish before removing this.");
        }
        const uses = kind === "film" ? [] : films.uses(projectId, kind, of);
        if (kind === "world") uses.push(...plays.list(projectId).filter((m) => m.id === of).map((m) => `The mission ${m.title}`));
        const removed = room.remove(projectId, of, trash);
        easel.drop(drawingKey(projectId, kind, of));
        return { removed, ...(uses.length > 0 && { note: `${uses.join(", ")} needs it, and cannot be played without it.` }) };
      }
      case "mission":
        return { removed: plays.remove(projectId, of, trash) };
      case "model": {
        const uses = world.uses(projectId, of);
        const pieces = uses.reduce((sum, [, n]) => sum + n, 0);
        const removed = models.remove(projectId, of, trash);
        return { removed, ...(pieces > 0 && { note: `It stood ${pieces === 1 ? "once" : `${pieces} times`} in ${uses.map(([place]) => place).join(", ")}, and is missing there now.` }) };
      }
      case "prop":
        engine.setAssetRemoved(projectId, of, true);
        return { removed: { id: PROP + of, what, of, name: of, at: new Date().toISOString() } };
      default:
        throw new Error("Only a mission, a place, a person, a scene, a model or a prop can be removed.");
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      // A page on another host name that resolves to 127.0.0.1 must not read the bootstrap token.
      const hostName = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (hostName !== "127.0.0.1" && hostName !== "localhost") {
        sendJson(res, 403, { error: { code: "HOST_REJECTED", message: "Loopback host required." } });
        return;
      }

      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const method = req.method ?? "GET";

      if (method === "GET" && url.pathname === "/v1/health") {
        sendJson(res, 200, {
          ok: true,
          service: "zoawu-local-daemon",
          offline_mode: engine.offlineMode,
          ui_enabled: Boolean(uiDistDir && existsSync(uiDistDir)),
        });
        return;
      }

      // Serve local Studio UI static files on non-API GET routes
      if (method === "GET" && !url.pathname.startsWith("/v1/")) {
        const by = /^\/open\/([0-9a-f]{64})$/.exec(url.pathname)?.[1];
        if (by && constantTimeTokenEquals(by, key)) {
          res.writeHead(303, { location: "/", "set-cookie": `${DOOR}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`, "cache-control": "no-store", "referrer-policy": "no-referrer" }).end();
          return;
        }
        if (tryServeUiAsset(res, uiDistDir, url.pathname, constantTimeTokenEquals(cookieOf(req.headers.cookie), key) ? token : undefined)) {
          return;
        }
      }

      // Require bearer auth for all non-health API endpoints
      const authHeader = req.headers.authorization ?? "";
      const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
      if (!provided || !constantTimeTokenEquals(provided, token)) {
        sendJson(res, 401, {
          error: { code: "UNAUTHORIZED", message: "Missing or invalid bearer token." },
        });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/doctor") {
        sendJson(res, 200, runSystemDoctor());
        return;
      }

      if (method === "GET" && url.pathname === "/v1/projects") {
        const removed = url.searchParams.has("removed");
        const projects = engine.listProjects(removed);
        sendJson(res, 200, { projects: removed ? projects.map((p) => ({ ...p, folder: engine.getProjectRootPath(p.project_id) })) : projects });
        return;
      }

      const backMatch = /^\/v1\/projects\/([^/]+)\/back$/.exec(url.pathname);
      if (method === "POST" && backMatch?.[1]) {
        engine.setProjectRemoved(backMatch[1], false);
        sendJson(res, 200, { project: engine.getProject(backMatch[1]) });
        return;
      }

      const trashMatch = /^\/v1\/projects\/([^/]+)\/trash(?:\/([^/]+))?$/.exec(url.pathname);
      if (trashMatch?.[1]) {
        const [, projectId, id] = trashMatch;
        const root = engine.getProjectPathBroker(projectId);
        const prop = id?.startsWith(PROP) ? id.slice(PROP.length) : undefined;
        if (method === "GET" && !id) {
          const props = engine.listRemovedAssets(projectId).map((a) => ({ id: PROP + a.asset_id, what: "prop", of: a.asset_id, name: a.asset_id, at: a.removed_at }));
          sendJson(res, 200, { removed: [...trash.list(root), ...props].sort((a, b) => b.at.localeCompare(a.at)) });
          return;
        }
        if (method === "POST" && !id) {
          const body = await readJsonBody(req);
          sendJson(res, 200, remove(projectId, String(body.what ?? ""), String(body.of ?? "")));
          return;
        }
        if (method === "POST" && id) {
          if (prop) engine.setAssetRemoved(projectId, prop, false);
          else await trash.bringBack(root, id);
          sendJson(res, 200, {});
          return;
        }
        if (method === "DELETE" && id && !prop) {
          await trash.forget(root, id);
          sendJson(res, 200, {});
          return;
        }
      }

      if (
        method === "POST" &&
        (url.pathname === "/v1/projects/create" || url.pathname === "/v1/projects/adopt")
      ) {
        const body = await readJsonBody(req);
        if (!body.root_path) body.root_path = freeFolder(String(body.name ?? ""), undefined, engine.listProjectRoots());
        const toolset = body.toolset === undefined ? undefined : ToolsetSchema.parse(body.toolset);
        const brief = body.brief === undefined ? undefined : briefOf(body);
        const project = url.pathname.endsWith("/adopt")
          ? engine.adoptProject(body as never)
          : engine.createProject(body as never);
        if (url.pathname.endsWith("/create")) await services.prepareProject(project);
        else sweepAbandonedImports(engine, project.project_id, departments.activeTaskIds());
        engine.bible.write(project.project_id, [
          ...(brief ? [{ entry_id: "brief.main", body: { kind: "brief" as const, text: brief } }] : []),
          ...(toolset ? [{ entry_id: "tools.main", body: { kind: "tools" as const, ...toolset } }] : []),
        ]);
        sendJson(res, 201, { project });
        return;
      }

      const projMatch = /^\/v1\/projects\/([^/]+)$/.exec(url.pathname);
      if (method === "DELETE" && projMatch?.[1]) {
        const projectId = projMatch[1];
        const folder = engine.getProjectRootPath(projectId);
        stage.closeProject(folder);
        easel.dropProject(projectId);
        library.stop(projectId);
        await Promise.all([
          departments.stopAll(projectId),
          plays.stopAll(projectId),
          arcade.stop(projectId),
          maker.stopAll(projectId),
          recordings.stopAll(folder),
        ]);
        engine.setProjectRemoved(projectId, true);
        sendJson(res, 200, { folder });
        return;
      }
      if (method === "GET" && projMatch?.[1]) {
        const project = engine.getProject(projMatch[1]);
        sweepAbandonedImports(engine, project.project_id, departments.activeTaskIds());
        const budget = engine.ledger.getSummary(project.project_id);
        const gdd = services.planner.getLatestGdd(project.project_id) ?? null;
        const tools = engine.bible.get(project.project_id, "tools.main")?.body;
        const words = engine.bible.get(project.project_id, "brief.main")?.body;
        sendJson(res, 200, {
          project,
          budget,
          tokens: engine.tokensOf(project.project_id),
          gdd,
          brief: words?.kind === "brief" ? words.text : null,
          toolset: tools?.kind === "tools" ? { reading: tools.reading, picks: tools.picks } : null,
        });
        return;
      }
      if (method === "PUT" && projMatch?.[1]) {
        const body = await readJsonBody(req);
        const toolset = body.toolset === undefined ? undefined : ToolsetSchema.parse(body.toolset);
        const project = engine.zdb.transaction(() => {
          const { project_id } = engine.getProject(projMatch[1]!);
          if (body.name !== undefined) engine.rename(project_id, String(body.name).trim());
          if (body.privacy !== undefined) engine.setPrivacy(project_id, body.privacy as never);
          if (toolset !== undefined) engine.bible.write(project_id, [{ entry_id: "tools.main", body: { kind: "tools", ...toolset } }]);
          return engine.getProject(project_id);
        });
        sendJson(res, 200, { project });
        return;
      }

      const projTasksMatch = /^\/v1\/projects\/([^/]+)\/tasks$/.exec(url.pathname);
      if (method === "GET" && projTasksMatch?.[1]) {
        sendJson(res, 200, { tasks: engine.listTasks(engine.getProject(projTasksMatch[1]).project_id) });
        return;
      }

      const bibleMatch = /^\/v1\/projects\/([^/]+)\/bible$/.exec(url.pathname);
      if (method === "GET" && bibleMatch?.[1]) {
        engine.getProject(bibleMatch[1]);
        sendJson(res, 200, { entries: engine.bible.list(bibleMatch[1]) });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/tools") {
        sendJson(res, 200, { tools: await services.tools.list(url.searchParams.get("again") === "1") });
        return;
      }
      const toolMatch = /^\/v1\/tools\/([a-z-]+)\/(allow|start|stop|remove)$/.exec(url.pathname);
      const toolId = toolMatch?.[1];
      if (method === "POST" && toolId) {
        const action = toolMatch[2];
        const body = await readJsonBody(req);
        if (action === "allow") await services.tools.allow(toolId, body.on === true);
        else if (action === "stop") services.tools.stop(toolId);
        else if (action === "remove") {
          if (services.tools.hasKit(toolId)) await stock.remove(`program.${toolId}`);
          else services.tools.remove(toolId);
        } else await services.tools.start(toolId);
        sendJson(res, 200, { tools: await services.tools.list() });
        return;
      }
      if (method === "GET" && url.pathname === "/v1/stock") {
        sendJson(res, 200, await stock.list());
        return;
      }
      const stockMatch = /^\/v1\/stock\/([^/]+)$/.exec(url.pathname);
      if (method === "DELETE" && stockMatch?.[1]) {
        sendJson(res, 200, await stock.remove(decodeURIComponent(stockMatch[1])));
        return;
      }

      // A game before it has a project: how the Studio understands it, and where its folder would go.
      if (method === "POST" && url.pathname === "/v1/read") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await readBrief(services, briefOf(body), body.tool ? mindOf(body) : undefined));
        return;
      }
      if (method === "POST" && url.pathname === "/v1/pick-folder") {
        const pickEnd = new AbortController();
        const abort = () => pickEnd.abort();
        const onClose = () => {
          if (!res.writableEnded) abort();
        };
        if (shutdown.signal.aborted) abort();
        else shutdown.signal.addEventListener("abort", abort, { once: true });
        res.once("close", onClose);
        try {
          const folder = await pickFolder(pickEnd.signal);
          if (!res.writableEnded && !res.destroyed) sendJson(res, 200, { folder });
        } finally {
          shutdown.signal.removeEventListener("abort", abort);
          res.off("close", onClose);
        }
        return;
      }

      if (method === "GET" && url.pathname === "/v1/local-models") {
        sendJson(res, 200, { models: await services.localLlm.listModels() });
        return;
      }

      const projPlanMatch = /^\/v1\/projects\/([^/]+)\/plan(\/draft)?$/.exec(url.pathname);
      if (method === "POST" && projPlanMatch?.[1]) {
        const project = engine.getProject(projPlanMatch[1]);
        const body = await readJsonBody(req);
        const brief = briefOf(body);
        if (projPlanMatch[2]) {
          sendJson(res, 200, await draftWithMind(services, project, brief, mindOf(body)));
          return;
        }
        const plan = services.planner.planGame(project.project_id, { brief, idea: body.idea as PlanIdea });
        sendJson(res, 201, plan);
        return;
      }

      const projGddMatch = /^\/v1\/projects\/([^/]+)\/gdd$/.exec(url.pathname);
      if (method === "POST" && projGddMatch?.[1]) {
        const body = await readJsonBody(req);
        const out = services.planner.saveGddRevision(projGddMatch[1], body as never);
        sendJson(res, 201, out);
        return;
      }

      const projExportMatch = /^\/v1\/projects\/([^/]+)\/export$/.exec(url.pathname);
      if (method === "POST" && projExportMatch?.[1]) {
        const report = engine.exportAuditReport(projExportMatch[1]);
        sendJson(res, 200, report);
        return;
      }

      const projRunMatch = /^\/v1\/projects\/([^/]+)\/run-once$/.exec(url.pathname);
      if (method === "POST" && projRunMatch?.[1]) {
        const [step] = await departments.run(projRunMatch[1], { max: 1 });
        if (!step) {
          sendJson(res, 200, { executed: false, task: null });
          return;
        }
        sendJson(res, 200, { executed: true, task: engine.getTask(step.task_id), evidence_id: step.evidence_id });
        return;
      }

      const projRunAllMatch = /^\/v1\/projects\/([^/]+)\/run-all$/.exec(url.pathname);
      if (method === "POST" && projRunAllMatch?.[1]) {
        const projectId = projRunAllMatch[1];
        const run = departments.run(projectId);
        // A full slice takes minutes. Studio polls the task list instead of holding the request open.
        if (url.searchParams.get("wait") === "0") {
          inBackground(projectId, run);
          sendJson(res, 202, { executed: [] });
          return;
        }
        sendJson(res, 200, { executed: await run });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/kits") {
        sendJson(res, 200, { kits: loadForgeKits() });
        return;
      }

      const forgeMatch = /^\/v1\/projects\/([^/]+)\/forge$/.exec(url.pathname);
      if (method === "POST" && forgeMatch?.[1]) {
        const project = engine.getProject(forgeMatch[1]);
        const body = await readJsonBody(req);
        const { spec, kit } = parseForgeSpec(body.spec);
        const assetId = String(body.asset_id ?? "");
        if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(assetId)) {
          throw new Error("Asset name must be 2-64 characters: a-z, 0-9, _ or -.");
        }
        const task = engine.createTask({
          project_id: project.project_id,
          expected_project_revision: project.revision,
          capability: "asset.generate_and_import",
          depends_on: [],
          inputs: [],
          payload: {
            department: "3D/Environment Artist",
            asset_id: assetId,
            semantic_role: kit.role,
            max_triangles: kit.max_triangles,
            forge: spec,
          },
          output_contract: "engine-import-report.v1",
          policy: {
            cloud_allowed: false,
            max_cost_micros: 0,
            max_attempts: 2,
            requires_editor_lock: false,
            requires_approval: false,
          },
          idempotency_key: `forge:${randomUUID()}`,
        });
        inBackground(project.project_id, departments.run(project.project_id, { taskId: task.task_id }));
        sendJson(res, 202, { task });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/live") {
        sendJson(res, 200, { on: live.on, address: live.address("watch") });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/library") {
        const kind = url.searchParams.get("kind") === "surfaces" ? "textures" : "models";
        sendJson(res, 200, { cards: await library.catalog(kind) });
        return;
      }

      const makeMatch = /^\/v1\/projects\/([^/]+)\/models\/make(?:\/([0-9a-f-]{36}))?$/.exec(url.pathname);
      if (makeMatch?.[1]) {
        const { project_id } = engine.getProject(makeMatch[1]);
        if (!makeMatch[2] && method === "GET") {
          sendJson(res, 200, { can: maker.can(), making: maker.list(project_id) });
          return;
        } else if (!makeMatch[2] && method === "POST") {
          sendJson(res, 202, { making: maker.begin(project_id, MakeSchema.parse(await readJsonBody(req))) });
          return;
        } else if (makeMatch[2] && method === "DELETE") {
          maker.drop(project_id, makeMatch[2]);
          sendJson(res, 200, { can: maker.can(), making: maker.list(project_id) });
          return;
        }
      }

      const modelMatch = /^\/v1\/projects\/([^/]+)\/models(?:\/([^/]+)\/picture)?$/.exec(url.pathname);
      if (modelMatch?.[1]) {
        const [, projectId, id] = modelMatch;
        if (!id && method === "GET") {
          sendJson(res, 200, { models: models.list(projectId) });
          return;
        } else if (!id && method === "POST") {
          sendJson(res, 201, { model: models.bring(projectId, url.searchParams.get("name") ?? "", await readBytes(req, MAX_MODEL_BYTES)) });
          return;
        } else if (id && method === "GET") {
          sendFile(res, models.picture(projectId, id));
          return;
        } else if (id && method === "PUT") {
          models.keepPicture(projectId, id, await readBytes(req, MAX_PICTURE_BYTES));
          sendJson(res, 200, {});
          return;
        }
      }

      const storyMatch = /^\/v1\/projects\/([^/]+)\/story(\/tell|\/make)?$/.exec(url.pathname);
      if (storyMatch?.[1]) {
        const [, projectId, action] = storyMatch;
        const root = engine.getProjectPathBroker(projectId);
        const told = readStory(root);
        /** What of the story is made, and what is being drawn at this moment. */
        const answer = (now: typeof told) => {
          const shown = <T extends { id: string }>(kind: "world" | "cast", list: T[]) =>
            Object.fromEntries(list.map((item) => [item.id, { ...item, ...drawing(kind, projectId, item.id) }]));
          return { ...now, telling: easel.of(`${projectId}/story`), places: shown("world", world.list(projectId).places), people: shown("cast", cast.list(projectId).people) };
        };
        if (method === "GET" && !action) {
          sendJson(res, 200, answer(told));
          return;
        }
        if (method === "PUT" && !action) {
          const body = await readJsonBody(req);
          sendJson(res, 200, answer(saveStory(root, String(body.revision ?? ""), body.story)));
          return;
        }
        if (method === "POST" && action === "/tell") {
          const body = await readJsonBody(req);
          const [mind, ask] = [mindOf(body), body.ask ? briefOf({ brief: body.ask }) : undefined];
          easel.begin(`${projectId}/story`, mind.tool, async (signal) => {
            const before = readStory(root);
            const story = await tellStory(services, mind, { project: engine.getProject(projectId), brief: briefIn(projectId) ?? "", story: before.story, ask, signal });
            if (!easel.works(`${projectId}/story`)) return;
            saveStory(root, before.revision, story);
          });
          sendJson(res, 202, answer(told));
          return;
        }
        if (method === "DELETE" && action === "/tell") {
          easel.drop(`${projectId}/story`);
          sendJson(res, 200, answer(told));
          return;
        }
        if (method === "POST" && action === "/make" && told.story) {
          const body = await readJsonBody(req);
          const { story } = told;
          const wanted = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
          const [places, people] = [world.list(projectId).places, cast.list(projectId).people];
          for (const { id } of story.people) {
            if (!wanted.has(`cast/${id}`)) continue;
            if (!people.some((p) => p.id === id)) cast.create(projectId, id);
            sketch("cast", projectId, id, personAsk(story, id), mindOf(body));
          }
          for (const { id, name } of story.places) {
            if (!wanted.has(`world/${id}`)) continue;
            if (!places.some((p) => p.id === id)) world.create(projectId, id, { name });
            sketch("world", projectId, id, placeAsk(story, id), mindOf(body));
          }
          sendJson(res, 202, answer(told));
          return;
        }
      }

      for (const route of rooms) if (await route(req, res, url)) return;

      const artifactMatch = /^\/v1\/artifacts\/([a-f0-9]{64})$/.exec(url.pathname);
      if (method === "GET" && artifactMatch?.[1]) {
        if (!engine.artifacts.has(artifactMatch[1])) {
          sendJson(res, 404, { error: { code: "NOT_FOUND", message: "Artifact not found." } });
          return;
        }
        const bytes = engine.artifacts.get(artifactMatch[1]);
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": bytes.byteLength,
          "cache-control": "private, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        });
        res.end(bytes);
        return;
      }

      if (method === "POST" && url.pathname === "/v1/tasks") {
        const body = await readJsonBody(req);
        const task = engine.createTask(body as never);
        sendJson(res, 201, { task });
        return;
      }

      const taskMatch = /^\/v1\/tasks\/([^/]+)$/.exec(url.pathname);
      if (method === "GET" && taskMatch?.[1]) {
        sendJson(res, 200, { task: engine.getTask(taskMatch[1]) });
        return;
      }

      const taskActionMatch = /^\/v1\/tasks\/([^/]+)\/(cancel|pause|resume|rerun)$/.exec(url.pathname);
      if (method === "POST" && taskActionMatch?.[1] && taskActionMatch[2]) {
        const taskId = taskActionMatch[1];
        const action = taskActionMatch[2];
        const task =
          action === "cancel"
            ? engine.cancelTask(taskId)
            : action === "pause"
              ? engine.pauseTask(taskId)
              : action === "rerun"
                ? engine.rerunTask(taskId)
                : engine.resumeTask(taskId);
        sendJson(res, 200, { task });
        return;
      }

      if (method === "POST" && url.pathname === "/v1/recover") {
        const recovered = engine.recoverExpiredLeases();
        sendJson(res, 200, { recovered });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/events") {
        const after = Number(url.searchParams.get("after") ?? 0);
        const projectId = url.searchParams.get("project_id") ?? undefined;
        const events = engine.listEvents(Number.isFinite(after) ? after : 0, projectId);
        sendJson(res, 200, { events });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/providers/capabilities") {
        sendJson(res, 200, { providers: services.providers.listManifests() });
        return;
      }

      if (method === "POST" && url.pathname === "/v1/approvals") {
        const body = await readJsonBody(req);
        const approval = engine.recordApproval({
          projectId: String(body.project_id ?? ""),
          taskId: typeof body.task_id === "string" ? body.task_id : null,
          scope: body.scope as never,
          maxCostMicros: typeof body.max_cost_micros === "number" ? body.max_cost_micros : 0,
          decision: body.decision as never,
          actor: String(body.actor ?? "local-user"),
          reason: String(body.reason ?? "User approval"),
        });
        sendJson(res, 201, { approval });
        return;
      }

      const assetsMatch = /^\/v1\/assets\/([^/]+)\/revisions$/.exec(url.pathname);
      if (method === "GET" && assetsMatch?.[1]) {
        const assetId = url.searchParams.get("asset_id") ?? undefined;
        sendJson(res, 200, { assets: engine.listAssetRevisions(engine.getProject(assetsMatch[1]).project_id, assetId) });
        return;
      }

      sendJson(res, 404, {
        error: { code: "NOT_FOUND", message: `Unknown route: ${method} ${url.pathname}` },
      });
    } catch (err) {
      if (res.writableEnded || res.destroyed) return;
      const safeMessage = redactSecrets(err instanceof Error ? err.message : String(err), [token]);
      if (err instanceof BodyTooLarge) {
        sendJson(res, 413, { error: { code: "BODY_TOO_LARGE", message: safeMessage } });
        return;
      }
      if (err instanceof PolicyViolationError || err instanceof SecurityPathError) {
        sendJson(res, 403, { error: { code: err.code, message: safeMessage } });
        return;
      }
      if (err instanceof OrchestratorError) {
        const status = /(^|_)NOT_FOUND$/.test(err.code) ? 404 : 409;
        sendJson(res, status, { error: { code: err.code, message: safeMessage } });
        return;
      }
      const message = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" ") : hidePaths(safeMessage);
      sendJson(res, 400, { error: { code: "BAD_REQUEST", message } });
    }
  });

  const { programs = {} } = options;
  const stock = new StockRoom(options.homeDir, services.tools);
  const live = new Live(server);
  const stage = new Stage(programs.openEditor ?? openUnreal, () => live.address("editor"), () => live.watched);
  live.onWatched = () => stage.watched();
  const recordings = new Recordings(programs.record, line);
  const cast = new Cast(engine, stage, options.homeDir, recordings, services.tools);
  const library = programs.library ?? new Library(engine, services.tools, options.homeDir);
  const world = new World(engine, stage, library, programs.bringPlayer);
  const models = new Models(engine);
  const films = new Films(engine, stage, options.homeDir, recordings, cast, world);
  const drawn = (kind: "world" | "cast" | "film") => ({ easel, draw: (projectId: string, id: string, ask: string, mind: MindChoice) => sketch(kind, projectId, id, ask, mind) });
  engine.endCutRuns();
  const plays = new Plays(engine, world, path.join(options.homeDir, "warehouse"), (projectId, { ask, mind }, plan, signal, tell) => writePlan(services, mind, { project: engine.getProject(projectId), ask, plan, signal, tell }), {
    program: () => {
      const voice = voiceProgram(options.homeDir);
      return voice && { voice, ear: earProgram(options.homeDir) };
    },
    speak: speakLines,
  }, { program: () => musicProgram(options.homeDir), compose: composeMusic, effects: () => program(options.homeDir, "effects"), make: makeSounds }, undefined, undefined, undefined, (projectId, { ask, mind }, signal) => openQuestions(services, mind, { project: engine.getProject(projectId), ask, signal }),
    (projectId, { ask, mind }, papers, signal) => notePapers(services, mind, { project: engine.getProject(projectId), ask, papers, signal }), line);
  const maker = new Maker(models, (kind) => program(options.homeDir, kind), line, programs.make);
  const arcade = new Arcade(engine, options.homeDir, {
    ask: (project, { ask, mind }, signal) => openQuestions(services, mind, { project, ask, signal }, LIGHT),
    read: (project, { ask, mind }, papers, signal) => notePapers(services, mind, { project, ask, papers, signal, of: LIGHT.of }),
    write: ({ ask, mind }, input) => writeArcade(services, mind, ask, input),
    change: ({ mind }, game, why, input, pictures) => changeArcade(services, mind, game, why, input, pictures),
    play: tryArcade,
    makeSounds,
    ...programs.arcade,
  }, line);
  const rooms = [worldRoute(world, drawn("world")), castRoute(cast, drawn("cast"), inBackground), filmRoute(films, drawn("film"), inBackground), crowdRoute(new Crowds(options.homeDir, cast)), playRoute(plays, inBackground), arcadeRoute(arcade, inBackground)];

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Strict loopback binding: NEVER expose 0.0.0.0
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const boundUrl = `http://127.0.0.1:${addr.port}`;
  const endpoint = JSON.stringify({ url: boundUrl, studio: `${boundUrl}/open/${key}`, pid: process.pid, token, started_at: new Date().toISOString() }, null, 2);
  try {
    writeFileAtomicSync(endpointFile, endpoint, { ownerOnly: true });
  } catch (error) {
    server.close();
    live.close();
    throw error;
  }

  for (const { project_id } of engine.listProjects()) {
    inBackground(project_id, Promise.resolve().then(() => {
      trash.list(engine.getProjectPathBroker(project_id));
      sweepAbandonedImports(engine, project_id, departments.activeTaskIds());
    }));
    inBackground(project_id, departments.resume(project_id));
  }

  return {
    url: boundUrl,
    studio: `${boundUrl}/open/${key}`,
    port: addr.port,
    token,
    endpointFile,
    close: async () => {
      try {
        shutdown.abort();
        live.close();
        easel.close();
        library.stop();
        await Promise.all([departments.stopAll(), services.tools.stopAll(), plays.stopAll(), arcade.stop(), maker.stopAll(), recordings.stopAll()]);
        await Promise.all([stage.closeAll(), new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        })]);
        await trash.settled();
      } finally {
        if (existsSync(endpointFile) && readFileSync(endpointFile, "utf8") === endpoint) rmSync(endpointFile, { force: true });
      }
    },
  };
}
