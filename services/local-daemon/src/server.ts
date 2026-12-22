import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CastViewSchema, ToolsetSchema, WorldDeskSchema, type PlanIdea } from "@zoawu/contracts";
import {
  OrchestratorError,
  PolicyViolationError,
  redactSecrets,
  SecurityPathError,
  writeFileAtomicSync,
  type ZoawuEngine,
} from "@zoawu/core";
import { runSystemDoctor } from "@zoawu/engine-adapters";
import { loadForgeKits, parseForgeSpec } from "@zoawu/providers";
import { ZodError } from "zod";
import { drawPerson } from "./person.js";
import { Easel } from "./easel.js";
import { Trash } from "./trash.js";
import { personAsk, placeAsk, readStory, saveStory, tellStory } from "./story.js";
import { Cast, recordLines, type Recorder } from "./cast.js";
import { Departments } from "./departments.js";
import { draftWithMind } from "./draft.js";
import { drawWorld } from "./draw.js";
import type { LocalRuntimeServices } from "./executor.js";
import { freeFolder, pickFolder } from "./folders.js";
import { Library } from "./library.js";
import { Live } from "./live.js";
import type { MindChoice } from "./minds.js";
import { readBrief } from "./read.js";
import { MAX_MODEL_BYTES, MAX_PICTURE_BYTES, Models } from "./models.js";
import { openUnreal, Stage, type OpenEditor } from "./room.js";
import { World } from "./world.js";

export interface DaemonOptions {
  homeDir: string;
  engine: ZoawuEngine;
  services: LocalRuntimeServices;
  uiDistDir?: string;
  port?: number;
  bearerToken?: string;
  /** The programs of this computer that rooms run. Tests put their own in place. */
  programs?: { openEditor?: OpenEditor; record?: Recorder; library?: Library; bringPlayer?: () => void };
}

export interface StartedDaemon {
  url: string;
  port: number;
  token: string;
  endpointFile: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1_048_576; // 1 MiB

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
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

function readBytes(req: IncomingMessage, most: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > most) {
        reject(new Error(`The file is larger than ${most / 1_048_576} MB.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body exceeds 1 MiB limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("Request body must be a JSON object."));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendFile(res: ServerResponse, { bytes, type }: { bytes: Buffer; type: string }): void {
  res.writeHead(200, {
    "content-type": type,
    "content-length": bytes.byteLength,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(bytes);
}

function briefOf(body: Record<string, unknown>): string {
  const brief = String(body.brief ?? "").trim();
  if (brief.length < 3 || brief.length > 4000) throw new Error("The brief must be 3 to 4000 characters.");
  return brief;
}
const mindOf = (body: Record<string, unknown>): MindChoice => ({
  tool: String(body.tool ?? "ollama"),
  model: typeof body.model === "string" ? body.model : undefined,
});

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
  token: string,
): boolean {
  if (!uiDistDir || !existsSync(uiDistDir)) return false;

  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  if (cleanPath.includes("..") || cleanPath.includes("\0")) return false;

  const candidate = path.resolve(uiDistDir, `.${cleanPath}`);
  const rootResolved = path.resolve(uiDistDir);
  if (!candidate.toLowerCase().startsWith(rootResolved.toLowerCase())) return false;

  const targetFile = existsSync(candidate) ? candidate : path.join(rootResolved, "index.html");
  if (!existsSync(targetFile)) return false;

  const ext = path.extname(targetFile).toLowerCase();
  const mime = MIME_BY_EXT[ext] ?? "application/octet-stream";

  if (ext === ".html") {
    let html = readFileSync(targetFile, "utf8");
    // Loopback-only session bootstrap script (no CORS wildcard exposed)
    const bootstrap = `<script>window.__ZOAWU_BOOTSTRAP__=${JSON.stringify({ token })};</script>`;
    html = html.includes("</head>") ? html.replace("</head>", `${bootstrap}</head>`) : `${bootstrap}${html}`;
    res.writeHead(200, {
      "content-type": mime,
      "content-length": Buffer.byteLength(html),
      "cache-control": "no-store",
      "x-frame-options": "DENY",
    });
    res.end(html);
    return true;
  }

  const bytes = readFileSync(targetFile);
  res.writeHead(200, {
    "content-type": mime,
    "content-length": bytes.byteLength,
    "cache-control": "public, max-age=300",
  });
  res.end(bytes);
  return true;
}

/**
 * Starts the authenticated 127.0.0.1 loopback daemon (zero public binding).
 */
/** The address of a Studio of another process that works in this home already. Two would take the editor and the files from each other. */
async function alreadyOpen(endpointFile: string): Promise<string | undefined> {
  try {
    const { url, pid } = JSON.parse(readFileSync(endpointFile, "utf8")) as { url: string; pid: number };
    if (pid === process.pid || new URL(url).hostname !== "127.0.0.1") return undefined;
    const answer = await fetch(`${url}/v1/health`, { signal: AbortSignal.timeout(1500) });
    return ((await answer.json()) as { service?: string }).service === "zoawu-local-daemon" ? url : undefined;
  } catch {
    return undefined; // no file, or nobody there: it was closed without a goodbye
  }
}

/** How a removed prop is called in the list: its files stay in the store, so it is only hidden. */
const PROP = "prop-";

export async function startLocalDaemon(options: DaemonOptions): Promise<StartedDaemon> {
  const endpointFile = path.join(options.homeDir, "run", "endpoint.json");
  const open = await alreadyOpen(endpointFile);
  if (open) throw new OrchestratorError("ALREADY_OPEN", `The Studio is open already: ${open}`);
  const token = options.bearerToken ?? randomBytes(32).toString("hex");
  const { services } = options;
  const engine = options.engine;
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateUiDirs = [
    path.resolve(moduleDir, "..", "..", "..", "apps", "studio-ui", "dist"),
    path.resolve(process.cwd(), "apps", "studio-ui", "dist"),
  ];
  const detectedUiDir = candidateUiDirs.find((dir) => existsSync(path.join(dir, "index.html")));
  const uiDistDir = options.uiDistDir ?? detectedUiDir;

  const departments = new Departments(services, `daemon-worker-${process.pid}`);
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
  /** Draws a place or a person onto the recipe on disk, while the person at the panel does something else. */
  const sketch = (kind: "world" | "cast", projectId: string, id: string, ask: string, mind: MindChoice) => {
    const key = `${projectId}/${kind}/${id}`;
    const [project, brief] = [engine.getProject(projectId), briefIn(projectId)];
    easel.begin(key, mind.tool, async (signal, goes) => {
      const lay = (room: Pick<World, "save" | "read"> | Pick<Cast, "save" | "read">) => (recipe: unknown) => {
        if (easel.works(key)) room.save(projectId, id, room.read(projectId, id).revision, recipe);
      };
      if (kind === "world") {
        const { say, unknown } = await drawWorld(services, library, mind, { project, world: () => world.read(projectId, id).recipe, ask, brief, own: models.list(projectId), grown: lay(world), goes, signal });
        return withUnknown(say, unknown);
      }
      const { say, recipe, unknown } = await drawPerson(services, mind, { project, person: () => cast.read(projectId, id).recipe, ask, brief, signal });
      lay(cast)(recipe);
      return withUnknown(say, unknown);
    });
  };
  const drawing = (kind: "world" | "cast", projectId: string, id: string) => ({ drawing: easel.of(`${projectId}/${kind}/${id}`) });

  const trash = new Trash();
  /** Takes something out of a game. Only that it can be brought back makes this a small step. */
  const remove = (projectId: string, what: string, of: string) => {
    switch (what) {
      case "place":
      case "person": {
        const [kind, room] = what === "place" ? (["world", world] as const) : (["cast", cast] as const);
        const removed = room.remove(projectId, of, trash);
        easel.drop(`${projectId}/${kind}/${of}`);
        return { removed };
      }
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
        throw new Error("Only a place, a person, a model or a prop can be removed.");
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
        if (tryServeUiAsset(res, uiDistDir, url.pathname, token)) {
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
        sendJson(res, 200, { projects: removed ? projects.map((p) => ({ ...p, folder: engine.getProjectPathBroker(p.project_id).canonicalRoot })) : projects });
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
        if (!body.root_path) body.root_path = freeFolder(String(body.name ?? ""));
        const toolset = body.toolset === undefined ? undefined : ToolsetSchema.parse(body.toolset);
        const brief = body.brief === undefined ? undefined : briefOf(body);
        const project = url.pathname.endsWith("/adopt")
          ? engine.adoptProject(body as never)
          : engine.createProject(body as never);
        if (url.pathname.endsWith("/create")) await services.prepareProject(project);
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
        for (const { id, open } of world.list(projectId).places) if (open) world.close(projectId, id);
        for (const { id, open } of cast.list(projectId).people) if (open) cast.close(projectId, id);
        engine.setProjectRemoved(projectId, true);
        sendJson(res, 200, { folder: engine.getProjectPathBroker(projectId).canonicalRoot });
        return;
      }
      if (method === "GET" && projMatch?.[1]) {
        const project = engine.getProject(projMatch[1]);
        const budget = engine.ledger.getSummary(project.project_id);
        const gdd = services.planner.getLatestGdd(project.project_id) ?? null;
        const tools = engine.bible.get(project.project_id, "tools.main")?.body;
        const words = engine.bible.get(project.project_id, "brief.main")?.body;
        sendJson(res, 200, {
          project,
          budget,
          gdd,
          brief: words?.kind === "brief" ? words.text : null,
          toolset: tools?.kind === "tools" ? { reading: tools.reading, picks: tools.picks } : null,
        });
        return;
      }
      if (method === "PUT" && projMatch?.[1]) {
        const body = await readJsonBody(req);
        const { project_id } = engine.getProject(projMatch[1]);
        if (body.name !== undefined) engine.rename(project_id, String(body.name).trim());
        if (body.privacy !== undefined) engine.setPrivacy(project_id, body.privacy as never);
        if (body.toolset !== undefined) {
          engine.bible.write(project_id, [{ entry_id: "tools.main", body: { kind: "tools", ...ToolsetSchema.parse(body.toolset) } }]);
        }
        sendJson(res, 200, { project: engine.getProject(project_id) });
        return;
      }

      const projTasksMatch = /^\/v1\/projects\/([^/]+)\/tasks$/.exec(url.pathname);
      if (method === "GET" && projTasksMatch?.[1]) {
        sendJson(res, 200, { tasks: engine.listTasks(projTasksMatch[1]) });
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
      const toolMatch = /^\/v1\/tools\/([a-z]+)\/(allow|start)$/.exec(url.pathname);
      if (method === "POST" && toolMatch?.[1]) {
        const body = await readJsonBody(req);
        if (toolMatch[2] === "allow") await services.tools.allow(toolMatch[1], body.on === true);
        else services.tools.start(toolMatch[1]);
        sendJson(res, 200, { tools: await services.tools.list(true) });
        return;
      }

      // A game before it has a project: how the Studio understands it, and where its folder would go.
      if (method === "POST" && url.pathname === "/v1/read") {
        const body = await readJsonBody(req);
        sendJson(res, 200, await readBrief(services, briefOf(body), body.tool ? mindOf(body) : undefined));
        return;
      }
      if (method === "POST" && url.pathname === "/v1/pick-folder") {
        sendJson(res, 200, { folder: await pickFolder() });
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

      const worldMatch = /^\/v1\/projects\/([^/]+)\/world(?:\/([^/]+)(?:\/([a-z]+)(?:\/(.+))?)?)?$/.exec(url.pathname);
      if (worldMatch?.[1]) {
        const [, projectId, id, action, file] = worldMatch;
        if (!id) {
          if (method === "GET") {
            sendJson(res, 200, world.list(projectId));
            return;
          }
          if (method === "POST") {
            const body = await readJsonBody(req);
            const name = String(body.name ?? "").trim();
            const made = world.create(projectId, String(body.id ?? ""), name ? { name } : {});
            if (body.ask) sketch("world", projectId, made.id, briefOf({ brief: body.ask }), mindOf(body));
            sendJson(res, 201, made);
            return;
          }
        } else if (method === "GET" && action === "file" && file) {
          sendFile(res, world.file(projectId, id, decodeURIComponent(file)));
          return;
        } else if (method === "GET" && !action) {
          sendJson(res, 200, world.read(projectId, id));
          return;
        } else if (method === "GET" && action === "state") {
          sendJson(res, 200, { ...world.status(projectId, id), ...drawing("world", projectId, id) });
          return;
        } else if (method === "PUT" && !action) {
          const body = await readJsonBody(req);
          sendJson(res, 200, world.save(projectId, id, String(body.revision ?? ""), body.recipe));
          return;
        } else if (method === "POST" && action === "desk") {
          sendJson(res, 200, world.ask(projectId, id, WorldDeskSchema.parse(await readJsonBody(req))));
          return;
        } else if (method === "POST" && action === "draw") {
          const body = await readJsonBody(req);
          sketch("world", projectId, id, briefOf({ brief: body.ask }), mindOf(body));
          sendJson(res, 202, { ...world.status(projectId, id), ...drawing("world", projectId, id) });
          return;
        } else if (method === "DELETE" && action === "draw") {
          easel.drop(`${projectId}/world/${id}`);
          sendJson(res, 200, { ...world.status(projectId, id), ...drawing("world", projectId, id) });
          return;
        } else if (method === "POST" && (action === "open" || action === "close")) {
          world[action](projectId, id);
          sendJson(res, 202, { ...world.status(projectId, id), ...drawing("world", projectId, id) });
          return;
        }
      }

      const castMatch = /^\/v1\/projects\/([^/]+)\/cast(?:\/([^/]+)(?:\/([a-z]+)(?:\/(.+))?)?)?$/.exec(url.pathname);
      if (castMatch?.[1]) {
        const [, projectId, id, action, file] = castMatch;
        if (!id) {
          if (method === "GET") {
            sendJson(res, 200, cast.list(projectId));
            return;
          }
          if (method === "POST") {
            const body = await readJsonBody(req);
            const from = typeof body.from === "string" ? body.from : undefined;
            const made = cast.create(projectId, String(body.id ?? ""), from);
            if (body.ask) sketch("cast", projectId, made.id, briefOf({ brief: body.ask }), mindOf(body));
            sendJson(res, 201, made);
            return;
          }
        } else if (method === "GET" && action === "file" && file) {
          sendFile(res, cast.file(projectId, id, decodeURIComponent(file)));
          return;
        } else if (method === "GET" && !action) {
          sendJson(res, 200, cast.read(projectId, id));
          return;
        } else if (method === "GET" && action === "state") {
          sendJson(res, 200, { ...cast.status(projectId, id), ...drawing("cast", projectId, id) });
          return;
        } else if (method === "PUT" && !action) {
          const body = await readJsonBody(req);
          sendJson(res, 200, cast.save(projectId, id, String(body.revision ?? ""), body.recipe));
          return;
        } else if (method === "POST" && action === "desk") {
          const body = await readJsonBody(req);
          const name = (value: unknown) => (typeof value === "string" ? value : undefined);
          const view = body.view === undefined ? undefined : CastViewSchema.parse(body.view);
          sendJson(res, 200, cast.ask(projectId, id, { view, make: name(body.make), stop: name(body.stop) }));
          return;
        } else if (method === "GET" && action === "clothes") {
          sendJson(res, 200, cast.clothes(projectId, id));
          return;
        } else if (method === "POST" && action === "clothes") {
          const body = await readJsonBody(req);
          const look = typeof body.look === "string" ? { words: body.look, more: body.more === true } : undefined;
          sendJson(res, 202, cast.shop(projectId, id, { look, fetch: typeof body.fetch === "string" ? body.fetch : undefined, sign: body.sign === true }));
          return;
        } else if (method === "POST" && action === "draw") {
          const body = await readJsonBody(req);
          sketch("cast", projectId, id, briefOf({ brief: body.ask }), mindOf(body));
          sendJson(res, 202, { ...cast.status(projectId, id), ...drawing("cast", projectId, id) });
          return;
        } else if (method === "DELETE" && action === "draw") {
          easel.drop(`${projectId}/cast/${id}`);
          sendJson(res, 200, { ...cast.status(projectId, id), ...drawing("cast", projectId, id) });
          return;
        } else if (method === "POST" && (action === "open" || action === "close" || action === "record")) {
          if (action === "record") inBackground(projectId, cast.record(projectId, id));
          else cast[action](projectId, id);
          sendJson(res, 202, { ...cast.status(projectId, id), ...drawing("cast", projectId, id) });
          return;
        }
      }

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
        sendJson(res, 200, { assets: engine.listAssetRevisions(assetsMatch[1], assetId) });
        return;
      }

      sendJson(res, 404, {
        error: { code: "NOT_FOUND", message: `Unknown route: ${method} ${url.pathname}` },
      });
    } catch (err) {
      const safeMessage = redactSecrets(err instanceof Error ? err.message : String(err), [token]);
      if (err instanceof PolicyViolationError || err instanceof SecurityPathError) {
        sendJson(res, 403, { error: { code: err.code, message: safeMessage } });
        return;
      }
      if (err instanceof OrchestratorError) {
        const status = /(^|_)NOT_FOUND$/.test(err.code) ? 404 : 409;
        sendJson(res, status, { error: { code: err.code, message: safeMessage } });
        return;
      }
      const message = err instanceof ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" ") : safeMessage;
      sendJson(res, 400, { error: { code: "BAD_REQUEST", message } });
    }
  });

  const { programs = {} } = options;
  const live = new Live(server);
  const stage = new Stage(programs.openEditor ?? openUnreal, () => live.address("editor"), () => live.watched);
  live.onWatched = () => stage.watched();
  const cast = new Cast(engine, stage, options.homeDir, programs.record ?? recordLines, services.tools);
  const library = programs.library ?? new Library(engine, services.tools, options.homeDir);
  const world = new World(engine, stage, library, programs.bringPlayer);
  const models = new Models(engine);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Strict loopback binding: NEVER expose 0.0.0.0
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });

  for (const { project_id } of engine.listProjects()) inBackground(project_id, departments.resume(project_id));

  const addr = server.address() as AddressInfo;
  const boundUrl = `http://127.0.0.1:${addr.port}`;
  writeFileAtomicSync(
    endpointFile,
    JSON.stringify(
      {
        url: boundUrl,
        pid: process.pid,
        token,
        started_at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  return {
    url: boundUrl,
    port: addr.port,
    token,
    endpointFile,
    close: () =>
      new Promise<void>((resolve, reject) => {
        stage.closeAll();
        live.close();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
