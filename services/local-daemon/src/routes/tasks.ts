import type { ZoawuEngine } from "@zoawu/core";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { readJsonBody, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

/** The record of the work: tasks, their history, approvals, what they made (`/v1/artifacts`, `/v1/assets`), and which providers there are. */
export const tasksRoute = (engine: ZoawuEngine, services: LocalRuntimeServices): Route => async (req, res, url) => {
  const method = req.method ?? "GET";
  const artifactMatch = /^\/v1\/artifacts\/([a-f0-9]{64})$/.exec(url.pathname);
  if (method === "GET" && artifactMatch?.[1]) {
    if (!engine.artifacts.has(artifactMatch[1])) {
      sendJson(res, 404, { error: { code: "NOT_FOUND", message: "Artifact not found." } });
      return true;
    }
    const bytes = engine.artifacts.get(artifactMatch[1]);
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": bytes.byteLength,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
    res.end(bytes);
    return true;
  }

  if (method === "POST" && url.pathname === "/v1/tasks") {
    const body = await readJsonBody(req);
    const task = engine.createTask(body as never);
    sendJson(res, 201, { task });
    return true;
  }

  const taskMatch = /^\/v1\/tasks\/([^/]+)$/.exec(url.pathname);
  if (method === "GET" && taskMatch?.[1]) {
    sendJson(res, 200, { task: engine.getTask(taskMatch[1]) });
    return true;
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
    return true;
  }

  if (method === "POST" && url.pathname === "/v1/recover") {
    const recovered = engine.recoverExpiredLeases();
    sendJson(res, 200, { recovered });
    return true;
  }

  if (method === "GET" && url.pathname === "/v1/events") {
    const after = Number(url.searchParams.get("after") ?? 0);
    const projectId = url.searchParams.get("project_id") ?? undefined;
    const events = engine.listEvents(Number.isFinite(after) ? after : 0, projectId);
    sendJson(res, 200, { events });
    return true;
  }

  if (method === "GET" && url.pathname === "/v1/providers/capabilities") {
    sendJson(res, 200, { providers: services.providers.listManifests() });
    return true;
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
    return true;
  }

  const assetsMatch = /^\/v1\/assets\/([^/]+)\/revisions$/.exec(url.pathname);
  if (method === "GET" && assetsMatch?.[1]) {
    const assetId = url.searchParams.get("asset_id") ?? undefined;
    sendJson(res, 200, { assets: engine.listAssetRevisions(engine.getProject(assetsMatch[1]).project_id, assetId) });
    return true;
  }
  return false;
};
