import { randomBytes, timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import {
  OrchestratorError,
  PolicyViolationError,
  redactSecrets,
  SecurityPathError,
  writeFileAtomicSync,
  type ZoawuEngine,
} from "@zoawu/core";
import { runSystemDoctor } from "@zoawu/engine-adapters";
import {
  createDefaultLocalServices,
  executeLeasedTask,
  type LocalRuntimeServices,
} from "./executor.js";

export interface DaemonOptions {
  homeDir: string;
  engine: ZoawuEngine;
  services?: LocalRuntimeServices;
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

/**
 * Starts the authenticated 127.0.0.1 loopback daemon (zero public binding).
 */
export async function startLocalDaemon(options: DaemonOptions): Promise<StartedDaemon> {
  const token = options.bearerToken ?? randomBytes(32).toString("hex");
  const services = options.services ?? createDefaultLocalServices(options.engine);
  const engine = options.engine;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const method = req.method ?? "GET";

      if (method === "GET" && url.pathname === "/v1/health") {
        sendJson(res, 200, {
          ok: true,
          service: "zoawu-local-daemon",
          offline_mode: engine.offlineMode,
        });
        return;
      }

      // Require bearer auth for all non-health endpoints
      const authHeader = req.headers.authorization ?? "";
      const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
      if (!provided || !constantTimeTokenEquals(provided, token)) {
        sendJson(res, 401, { error: { code: "UNAUTHORIZED", message: "Missing or invalid bearer token." } });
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

      if (method === "POST" && (url.pathname === "/v1/projects/create" || url.pathname === "/v1/projects/adopt")) {
        const body = await readJsonBody(req);
        const project =
          url.pathname.endsWith("/adopt")
            ? engine.adoptProject(body as never)
            : engine.createProject(body as never);
        sendJson(res, 201, { project });
        return;
      }

      const projMatch = /^\/v1\/projects\/([^/]+)$/.exec(url.pathname);
      if (method === "GET" && projMatch?.[1]) {
        const project = engine.getProject(projMatch[1]);
        const budget = engine.ledger.getSummary(project.project_id);
        sendJson(res, 200, { project, budget });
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
        const workerId = `daemon-worker-${process.pid}`;
        const leased = engine.leaseNextReadyTask(projRunMatch[1], workerId);
        if (!leased) {
          sendJson(res, 200, { executed: false, task: null });
          return;
        }
        const out = await executeLeasedTask(services, leased, workerId);
        sendJson(res, 200, { executed: true, task: out.task, evidence_id: out.evidenceId });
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

      const taskActionMatch = /^\/v1\/tasks\/([^/]+)\/(cancel|pause|resume)$/.exec(url.pathname);
      if (method === "POST" && taskActionMatch?.[1] && taskActionMatch[2]) {
        const taskId = taskActionMatch[1];
        const action = taskActionMatch[2];
        const task =
          action === "cancel"
            ? engine.cancelTask(taskId)
            : action === "pause"
              ? engine.pauseTask(taskId)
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

      sendJson(res, 404, { error: { code: "NOT_FOUND", message: `Unknown route: ${method} ${url.pathname}` } });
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
