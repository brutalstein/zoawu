import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PlanIdea } from "@zoawu/contracts";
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
import { draftWithLocalModel } from "./draft.js";
import {
  createDefaultLocalServices,
  executeLeasedTask,
  type LocalRuntimeServices,
} from "./executor.js";

export interface DaemonOptions {
  homeDir: string;
  engine: ZoawuEngine;
  services?: LocalRuntimeServices;
  uiDistDir?: string;
  port?: number;
  bearerToken?: string;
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
export async function startLocalDaemon(options: DaemonOptions): Promise<StartedDaemon> {
  const token = options.bearerToken ?? randomBytes(32).toString("hex");
  const services = options.services ?? createDefaultLocalServices(options.engine);
  const engine = options.engine;
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateUiDirs = [
    path.resolve(moduleDir, "..", "..", "..", "apps", "studio-ui", "dist"),
    path.resolve(process.cwd(), "apps", "studio-ui", "dist"),
  ];
  const detectedUiDir = candidateUiDirs.find((dir) => existsSync(path.join(dir, "index.html")));
  const uiDistDir = options.uiDistDir ?? detectedUiDir;

  // One heavy job at a time: Blender and Unity share the GPU and the project folder.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = queue.then(job);
    queue = run.catch(() => undefined);
    return run;
  }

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
          mode: services.mode,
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
        sendJson(res, 200, { projects: engine.listProjects() });
        return;
      }

      if (
        method === "POST" &&
        (url.pathname === "/v1/projects/create" || url.pathname === "/v1/projects/adopt")
      ) {
        const body = await readJsonBody(req);
        const project = url.pathname.endsWith("/adopt")
          ? engine.adoptProject(body as never)
          : engine.createProject(body as never);
        if (url.pathname.endsWith("/create")) services.prepareProject(project);
        sendJson(res, 201, { project });
        return;
      }

      const projMatch = /^\/v1\/projects\/([^/]+)$/.exec(url.pathname);
      if (method === "GET" && projMatch?.[1]) {
        const project = engine.getProject(projMatch[1]);
        const budget = engine.ledger.getSummary(project.project_id);
        const gdd = services.planner.getLatestGdd(project.project_id) ?? null;
        sendJson(res, 200, { project, budget, gdd });
        return;
      }

      const projTasksMatch = /^\/v1\/projects\/([^/]+)\/tasks$/.exec(url.pathname);
      if (method === "GET" && projTasksMatch?.[1]) {
        sendJson(res, 200, { tasks: engine.listTasks(projTasksMatch[1]) });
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
        const brief = String(body.brief ?? "").trim();
        if (brief.length < 3 || brief.length > 4000) throw new Error("The brief must be 3 to 4000 characters.");
        if (projPlanMatch[2]) {
          sendJson(res, 200, await draftWithLocalModel(services, project, brief, String(body.model ?? "")));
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
        const projectId = projRunMatch[1];
        const workerId = `daemon-worker-${process.pid}`;
        const out = await enqueue(async () => {
          const leased = engine.leaseNextReadyTask(projectId, workerId);
          return leased ? executeLeasedTask(services, leased, workerId) : undefined;
        });
        if (!out) {
          sendJson(res, 200, { executed: false, task: null });
          return;
        }
        sendJson(res, 200, { executed: true, task: out.task, evidence_id: out.evidenceId });
        return;
      }

      const projRunAllMatch = /^\/v1\/projects\/([^/]+)\/run-all$/.exec(url.pathname);
      if (method === "POST" && projRunAllMatch?.[1]) {
        const workerId = `daemon-worker-${process.pid}`;
        const executed: Array<{ task_id: string; state: string; evidence_id: string }> = [];
        const projectId = projRunAllMatch[1];
        const run = enqueue(async () => {
          for (;;) {
            const leased = engine.leaseNextReadyTask(projectId, workerId);
            if (!leased) break;
            const out = await executeLeasedTask(services, leased, workerId);
            executed.push({
              task_id: out.task.task_id,
              state: out.task.state,
              evidence_id: out.evidenceId,
            });
          }
        });
        // A full slice takes minutes. Studio polls the task list instead of holding the request open.
        if (url.searchParams.get("wait") === "0") {
          run.catch((err: unknown) => {
            console.error(redactSecrets(`Pipeline run for ${projectId}: ${String(err)}`, [token]));
          });
          sendJson(res, 202, { executed: [] });
          return;
        }
        await run;
        sendJson(res, 200, { executed });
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
            requires_editor_lock: true,
            requires_approval: false,
          },
          idempotency_key: `forge:${randomUUID()}`,
        });
        const workerId = `daemon-worker-${process.pid}`;
        enqueue(async () => {
          const leased = engine.leaseNextReadyTask(
            project.project_id,
            workerId,
            undefined,
            task.task_id,
          );
          if (leased) await executeLeasedTask(services, leased, workerId);
        }).catch((err: unknown) => {
          console.error(redactSecrets(`Forge job ${task.task_id}: ${String(err)}`, [token]));
        });
        sendJson(res, 202, { task });
        return;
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
        const status = err.code.endsWith("_NOT_FOUND") ? 404 : 409;
        sendJson(res, status, { error: { code: err.code, message: safeMessage } });
        return;
      }
      sendJson(res, 400, { error: { code: "BAD_REQUEST", message: safeMessage } });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Strict loopback binding: NEVER expose 0.0.0.0
    server.listen(options.port ?? 0, "127.0.0.1", () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const boundUrl = `http://127.0.0.1:${addr.port}`;
  const endpointFile = path.join(options.homeDir, "run", "endpoint.json");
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
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
