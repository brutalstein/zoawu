import type { Project } from "@zoawu/contracts";
import { SafeIdSchema } from "@zoawu/contracts";
import { ChangeSchema, NewDesignSchema, ShapeSchema, SizeSchema, type Designs, type Draws, type Phrase } from "../library/designs.js";
import type { MindChoice } from "../runtime/minds.js";
import { mindOf, readJsonBody, sendFile, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/designs(?:\/([a-z0-9-]{1,60})(?:\/([a-z]+)(?:\/(\d{1,6}))?)?)?$/;

/**
 * `/v1/projects/<project>/designs`: what is being designed, and a new one. Below one of them: `/draw` (another picture), `/change`
 * (one of its pictures), `/shape` (a model of a picture), `/size` (of a model), `/stop`, and `/pictures/<n>`.
 */
export const designRoute = (designs: Designs, projectOf: (id: string) => Project, phrase: (mind: MindChoice, project: Project) => Phrase, artistOf: (tool: string, project: Project) => Draws): Route => async (req, res, url) => {
  const [, projectId, id, action = "", n] = ADDRESS.exec(url.pathname) ?? [];
  if (!projectId) return false;
  SafeIdSchema.parse(projectId);
  const project = projectOf(projectId);
  const answer = (status: number, json: unknown) => {
    sendJson(res, status, json);
    return true;
  };
  const now = (more: object = {}) => ({ ...designs.list(projectId), ...more });
  const wish = `${req.method ?? "GET"} ${action}`.trim();
  if (wish === "GET" && !id) return answer(200, now());
  if (wish === "GET pictures" && id && n) {
    sendFile(res, designs.picture(projectId, id, Number(n)));
    return true;
  }
  if (req.method !== "POST") return false;
  const body = await readJsonBody(req);
  // Nobody has to have a mind for it: without one the words go as they are.
  const words = body.tool === undefined ? undefined : phrase(mindOf(body), project);
  // Without a name, this computer draws.
  const artist = typeof body.artist === "string" && body.picture === undefined ? artistOf(body.artist, project) : undefined;
  if (!id) {
    const made = designs.create(projectId, NewDesignSchema.parse(body), words, artist);
    return answer(201, now(made));
  }
  switch (action) {
    case "draw":
      designs.draw(projectId, id, words, artist);
      return answer(202, now());
    case "change":
      designs.change(projectId, id, ChangeSchema.parse(body), words);
      return answer(202, now());
    case "shape":
      designs.shape(projectId, id, ShapeSchema.parse(body));
      return answer(202, now());
    case "size":
      return answer(200, now(designs.resize(projectId, id, SizeSchema.parse(body))));
    case "stop":
      designs.stop(projectId, id);
      return answer(200, now());
    default:
      return false;
  }
};
