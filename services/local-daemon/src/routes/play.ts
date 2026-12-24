import { CastIdSchema, SafeIdSchema, SitePlanSchema } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import { z } from "zod";
import { AnswersSchema } from "../play/talk.js";
import { PLAY_STEPS, type Plays, type PlayStep, type Wish } from "../play/play.js";
import { MAX_PAPER_BYTES, PapersSchema } from "../play/papers.js";
import { briefOf, mindOf, readBytes, readJsonBody, sendFile, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/play(?:\/([^/]+)(?:\/([a-z]+)(?:\/(.+))?)?)?$/;

export const wishOf = (body: Record<string, unknown>): Wish => ({ ask: briefOf({ brief: body.ask }), mind: mindOf(body), ...(body.papers !== undefined && { papers: PapersSchema.parse(body.papers) }) });

/**
 * `/v1/projects/<project>/play`: the missions, and a new one from a plan, or from a brief (`ask`) that is then made to the end.
 * `/v1/projects/<project>/play/<id>`: its plan and mission; `/state`, `/file/<way>/<picture>`, `/papers` (a file for the next wish), `/ask`, `/make`, `/back` (to the plan before), `/stop` and `/start` below it.
 */
export const playRoute = (plays: Plays, inBackground: (projectId: string, work: Promise<unknown>) => void): Route => async (req, res, url) => {
  const [, projectId, id, action = "", file] = ADDRESS.exec(url.pathname) ?? [];
  if (!projectId) return false;
  SafeIdSchema.parse(projectId);
  const answer = (status: number, json: unknown) => {
    sendJson(res, status, json);
    return true;
  };
  const wish = `${req.method ?? "GET"} ${action}`.trim();
  const make = (id: string, body: Record<string, unknown>, from?: PlayStep) => {
    plays.notLeaving(projectId, id);
    if (body.ask !== undefined) {
      const wish = wishOf(body);
      plays.hear(projectId, id, wish.ask, wish.papers);
      if (plays.busy(projectId, id)) return plays.later(projectId, id, wish);
      return inBackground(projectId, plays.make(projectId, id, "plan", wish));
    }
    if (plays.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    if (body.answers !== undefined) {
      inBackground(projectId, plays.make(projectId, id, "plan", plays.answered(projectId, id, AnswersSchema.parse(body.answers))));
    } else {
      if (from !== "plan") plays.read(projectId, id);
      inBackground(projectId, plays.make(projectId, id, from));
    }
  };
  if (!id) {
    if (wish === "GET") return answer(200, plays.list(projectId));
    if (wish !== "POST") return false;
    const body = await readJsonBody(req), id = CastIdSchema.parse(body.id);
    if (plays.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
    if (body.ask) make(id, body);
    else plays.lay(projectId, id, SitePlanSchema.parse(body.plan));
    return answer(201, { id });
  }
  CastIdSchema.parse(id);
  switch (wish) {
    case "GET":
      return answer(200, { ...plays.read(projectId, id), earlier: plays.hasEarlier(projectId, id) });
    case "GET state":
      return answer(200, { ...plays.state(projectId, id), pictures: plays.pictures(projectId, id) });
    case "GET file":
      sendFile(res, plays.picture(projectId, id, decodeURIComponent(file ?? "")));
      return true;
    case "POST make": {
      const body = await readJsonBody(req);
      const { from } = z.object({ from: z.enum(PLAY_STEPS).optional() }).parse(body);
      make(id, body, from);
      return answer(202, plays.state(projectId, id));
    }
    case "POST ask": {
      const body = await readJsonBody(req);
      if (plays.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
      plays.notLeaving(projectId, id);
      // Without words it goes on with the wish that stands already.
      const wish = body.ask === undefined ? plays.state(projectId, id).wish : wishOf(body);
      if (!wish) throw new OrchestratorError("PLAY_NO_WISH", "Nothing was asked for yet.");
      if (body.ask !== undefined) plays.hear(projectId, id, wish.ask, wish.papers);
      inBackground(projectId, plays.ask(projectId, id, wish));
      return answer(202, plays.state(projectId, id));
    }
    case "POST papers":
      return answer(201, { name: plays.bring(projectId, id, url.searchParams.get("name") ?? "", await readBytes(req, MAX_PAPER_BYTES)) });
    case "POST back":
      plays.back(projectId, id);
      inBackground(projectId, plays.make(projectId, id, "place"));
      return answer(202, plays.state(projectId, id));
    case "POST start":
      await plays.start(projectId, id);
      return answer(202, plays.state(projectId, id));
    case "POST stop":
      plays.stop(projectId, id);
      return answer(202, plays.state(projectId, id));
    default:
      return false;
  }
};
