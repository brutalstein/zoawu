import type { StockRoom } from "../runtime/stock.js";
import type { Tools } from "../runtime/tools.js";
import { readJsonBody, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

/** `/v1/tools`: the programs of this computer and the subscriptions. `/v1/stock`: how much room they take. */
export const toolsRoute = (tools: Tools, stock: StockRoom): Route => async (req, res, url) => {
  const method = req.method ?? "GET";
  if (method === "GET" && url.pathname === "/v1/tools") {
    sendJson(res, 200, { tools: await tools.list(url.searchParams.get("again") === "1") });
    return true;
  }
  const toolMatch = /^\/v1\/tools\/([a-z-]+)\/(allow|start|stop|remove)$/.exec(url.pathname);
  const toolId = toolMatch?.[1];
  if (method === "POST" && toolId) {
    const action = toolMatch[2];
    const body = await readJsonBody(req);
    if (action === "allow") await tools.allow(toolId, body.on === true);
    else if (action === "stop") tools.stop(toolId);
    else if (action === "remove") {
      if (tools.hasKit(toolId)) await stock.remove(`program.${toolId}`);
      else tools.remove(toolId);
    } else await tools.start(toolId);
    sendJson(res, 200, { tools: await tools.list() });
    return true;
  }
  if (method === "GET" && url.pathname === "/v1/stock") {
    sendJson(res, 200, await stock.list());
    return true;
  }
  const stockMatch = /^\/v1\/stock\/([^/]+)$/.exec(url.pathname);
  if (method === "DELETE" && stockMatch?.[1]) {
    sendJson(res, 200, await stock.remove(decodeURIComponent(stockMatch[1])));
    return true;
  }
  return false;
};
