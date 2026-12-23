import type { Crowds } from "../cast/crowd.js";
import { readJsonBody, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

export const crowdRoute = (crowds: Crowds): Route => async (req, res, url) => {
  if (url.pathname === "/v1/library/cast/crowds") {
    if (req.method === "GET") sendJson(res, 200, { crowds: crowds.list() });
    else if (req.method === "POST") sendJson(res, 201, crowds.create(await readJsonBody(req)));
    else return false;
    return true;
  }
  const [, projectId, id] = /^\/v1\/projects\/([^/]+)\/crowds\/([^/]+)$/.exec(url.pathname) ?? [];
  if (req.method !== "POST" || !projectId || !id) return false;
  sendJson(res, 200, crowds.add(projectId, id));
  return true;
};
