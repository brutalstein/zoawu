import type { ZoawuEngine } from "@zoawu/core";
import { BODIES } from "@zoawu/engine-adapters";
import { z } from "zod";
import type { Library } from "../library/library.js";
import { type Maker, MakeSchema } from "../library/maker.js";
import { MAX_MODEL_BYTES, MAX_PICTURE_BYTES, type Models } from "../library/models.js";
import { readBytes, readJsonBody, sendFile, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

const SkeletonSchema = z.object({ body: z.enum(BODIES).nullable() });

/** `/v1/library`: the free scans. `/v1/projects/<project>/models`: the models that a game has of its own, and `/make`, which makes one at once. */
export const modelsRoute = (engine: ZoawuEngine, library: Library, models: Models, maker: Maker): Route => async (req, res, url) => {
  const method = req.method ?? "GET";
  if (method === "GET" && url.pathname === "/v1/library") {
    const kind = url.searchParams.get("kind") === "surfaces" ? "textures" : "models";
    sendJson(res, 200, { cards: await library.catalog(kind) });
    return true;
  }

  const makeMatch = /^\/v1\/projects\/([^/]+)\/models\/make(?:\/([0-9a-f-]{36}))?$/.exec(url.pathname);
  if (makeMatch?.[1]) {
    const { project_id } = engine.getProject(makeMatch[1]);
    if (!makeMatch[2] && method === "GET") {
      sendJson(res, 200, { can: maker.can(), making: maker.list(project_id) });
      return true;
    } else if (!makeMatch[2] && method === "POST") {
      sendJson(res, 202, { making: maker.begin(project_id, MakeSchema.parse(await readJsonBody(req))) });
      return true;
    } else if (makeMatch[2] && method === "DELETE") {
      maker.drop(project_id, makeMatch[2]);
      sendJson(res, 200, { can: maker.can(), making: maker.list(project_id) });
      return true;
    }
  }

  const modelMatch = /^\/v1\/projects\/([^/]+)\/models(?:\/([^/]+)\/(picture|glb|moving))?$/.exec(url.pathname);
  if (modelMatch?.[1]) {
    const [, projectId, id, file] = modelMatch;
    if (!id && method === "GET") {
      sendJson(res, 200, { models: models.list(projectId) });
      return true;
    } else if (!id && method === "POST") {
      sendJson(res, 201, { model: models.bring(projectId, url.searchParams.get("name") ?? "", await readBytes(req, MAX_MODEL_BYTES)) });
      return true;
    } else if (id && file === "glb" && method === "GET") {
      sendFile(res, { bytes: models.glb(projectId, id), type: "model/gltf-binary" });
      return true;
    } else if (id && file === "moving" && method === "GET") {
      const glb = models.moving(projectId, id);
      if (!glb) return false;
      sendFile(res, { bytes: glb, type: "model/gltf-binary" });
      return true;
    } else if (id && file === "moving" && method === "PUT") {
      await models.move(projectId, id, SkeletonSchema.parse(await readJsonBody(req)).body);
      sendJson(res, 200, { models: models.list(projectId) });
      return true;
    } else if (id && file === "picture" && method === "GET") {
      sendFile(res, models.picture(projectId, id));
      return true;
    } else if (id && file === "picture" && method === "PUT") {
      models.keepPicture(projectId, id, await readBytes(req, MAX_PICTURE_BYTES));
      sendJson(res, 200, {});
      return true;
    }
  }
  return false;
};
