import { CastIdSchema, SafeIdSchema, SitePlanSchema } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import { z } from "zod";
import { AnswersSchema } from "../play/talk.js";
import { PLAY_STEPS, type Plays, type PlayStep } from "../play/play.js";
import { briefOf, mindOf, readJsonBody, sendFile, sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/play(?:\/([^/]+)(?:\/([a-z]+)(?:\/(.+))?)?)?$/;

/**
 * `/v1/projects/<project>/play`: the missions, and a new one from a plan, or from a brief (`ask`) that is then made to the end.
 * `/v1/projects/<project>/play/<id>`: its plan and mission; `/state`, `/file/<way>/<picture>`, `/ask`, `/make`, `/stop` and `/start` below it.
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
      const wish = { ask: briefOf({ brief: body.ask }), mind: mindOf(body) };
      plays.hear(projectId, id, wish.ask);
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
      return answer(200, plays.read(projectId, id));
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
      const body = await readJsonBody(req), wish = { ask: briefOf({ brief: body.ask }), mind: mindOf(body) };
      if (plays.busy(projectId, id)) throw new OrchestratorError("PLAY_BUSY", `${id} is being made already.`);
      plays.notLeaving(projectId, id);
      const before = plays.state(projectId, id), last = before.talk?.at(-1);
      if (!(before.problem && before.wish?.ask === wish.ask && last?.who === "tool" && last.step === "ask" && last.ok !== true)) plays.hear(projectId, id, wish.ask);
      inBackground(projectId, plays.ask(projectId, id, wish));
      return answer(202, plays.state(projectId, id));
    }
    case "POST start":
      plays.start(projectId, id);
      return answer(202, plays.state(projectId, id));
    case "POST stop":
      plays.stop(projectId, id);
      return answer(202, plays.state(projectId, id));
    default:
      return false;
  }
};
