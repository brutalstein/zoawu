import type { IncomingMessage, ServerResponse } from "node:http";
import { CastIdSchema, SafeIdSchema } from "@zoawu/contracts";
import type { Easel } from "../runtime/easel.js";
import { briefOf, mindOf, readJsonBody, sendFile, sendJson } from "../server/http.js";
import type { MindChoice } from "../runtime/minds.js";

/** Says whether the request was for it, and has answered then. */
export type Route = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;

/** What a room of the Unreal project gives to its page: places, people and scenes alike. */
export interface RoomLike {
  list(projectId: string): unknown;
  read(projectId: string, id: string): unknown;
  status(projectId: string, id: string): object;
  save(projectId: string, id: string, revision: string, recipe: unknown): unknown;
  file(projectId: string, id: string, name: string): { bytes: Buffer; type: string };
  open(projectId: string, id: string): void;
  close(projectId: string, id: string): void;
}
export interface RoomRoute {
  /** The name in the address, and of the folder with the recipes. */
  kind: string;
  room: RoomLike;
  easel: Easel;
  /** A new one, from what the page says of it. */
  create(projectId: string, body: Record<string, unknown>): { id: string };
  /** What the page asks of the open editor. */
  desk(projectId: string, id: string, body: Record<string, unknown>): unknown;
  /** Words become a recipe, or a change of one, while the person does something else. */
  draw(projectId: string, id: string, ask: string, mind: MindChoice): void;
  /** What only this room has: "GET clothes" -> its answer. */
  more?: Record<string, (projectId: string, id: string, body: Record<string, unknown>) => { status: number; json: unknown }>;
}

export const drawingKey = (projectId: string, kind: string, id: string) => `${projectId}/${kind}/${id}`;

/**
 * `/v1/projects/<project>/<kind>`: the list, and a new one.
 * `/v1/projects/<project>/<kind>/<id>`: the recipe; `/state`, `/file/…`, `/desk`, `/draw`, `/open` and `/close` below it.
 */
export function roomRoute({ kind, room, easel, create, desk, draw, more = {} }: RoomRoute): Route {
  const address = new RegExp(`^/v1/projects/([^/]+)/${kind}(?:/([^/]+)(?:/([a-z]+)(?:/(.+))?)?)?$`);
  return async (req, res, url) => {
    const [, projectId, id, action = "", file] = address.exec(url.pathname) ?? [];
    if (!projectId) return false;
    SafeIdSchema.parse(projectId);
    if (id) CastIdSchema.parse(id);
    const answer = (status: number, json: unknown) => {
      sendJson(res, status, json);
      return true;
    };
    const wish = `${req.method ?? "GET"} ${action}`.trim();
    if (!id) {
      if (wish === "GET") return answer(200, room.list(projectId));
      if (wish !== "POST") return false;
      const body = await readJsonBody(req);
      const wanted = body.ask ? { ask: briefOf({ brief: body.ask }), mind: mindOf(body) } : undefined;
      const made = create(projectId, body);
      if (wanted) draw(projectId, made.id, wanted.ask, wanted.mind);
      return answer(201, made);
    }
    const now = () => ({ ...room.status(projectId, id), drawing: easel.of(drawingKey(projectId, kind, id)) });
    const own = more[wish];
    if (own) {
      const { status, json } = own(projectId, id, req.method === "GET" ? {} : await readJsonBody(req));
      return answer(status, json ?? now());
    }
    switch (wish) {
      case "GET":
        return answer(200, room.read(projectId, id));
      case "GET file":
        if (!file) return false;
        sendFile(res, room.file(projectId, id, decodeURIComponent(file)));
        return true;
      case "GET state":
        return answer(200, now());
      case "PUT": {
        const body = await readJsonBody(req);
        return answer(200, room.save(projectId, id, String(body.revision ?? ""), body.recipe));
      }
      case "POST desk":
        return answer(200, desk(projectId, id, await readJsonBody(req)));
      case "POST draw": {
        const body = await readJsonBody(req);
        draw(projectId, id, briefOf({ brief: body.ask }), mindOf(body));
        return answer(202, now());
      }
      case "DELETE draw":
        easel.drop(drawingKey(projectId, kind, id));
        return answer(200, now());
      case "POST open":
        room.open(projectId, id);
        return answer(202, now());
      case "POST close":
        room.close(projectId, id);
        return answer(202, now());
      default:
        return false;
    }
  };
}
