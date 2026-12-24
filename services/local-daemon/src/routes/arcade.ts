import { SafeIdSchema } from "@zoawu/contracts";
import { OrchestratorError } from "@zoawu/core";
import { z } from "zod";
import { ARCADE_STEPS, type Arcade } from "../arcade/arcade.js";
import { MAX_PAPER_BYTES } from "../play/papers.js";
import { AnswersSchema } from "../play/talk.js";
import { readBytes, readJsonBody, sendFile, sendJson } from "../server/http.js";
import { wishOf } from "./play.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/arcade(?:\/([a-z]+)(?:\/([\w.-]+))?)?$/;

/**
 * `/v1/projects/<project>/arcade`: how the light game stands; `/page` (the game itself), `/shots/<picture>`, `/out/<html|apk|aab|exe>`,
 * `/sounds/<id>` (a take), `/sounds` (make them again), `/papers`, `/wish`, `/make`, `/design` and `/stop` below it.
 */
export const arcadeRoute = (arcade: Arcade, inBackground: (projectId: string, work: Promise<unknown>) => void): Route => async (req, res, url) => {
  const [, projectId, action = "", file = ""] = ADDRESS.exec(url.pathname) ?? [];
  if (!projectId) return false;
  SafeIdSchema.parse(projectId);
  const answer = (status: number, json: unknown) => {
    sendJson(res, status, json);
    return true;
  };
  const now = () => ({ ...arcade.state(projectId), pictures: arcade.pictures(projectId) });
  switch (`${req.method ?? "GET"} ${action}`.trim()) {
    case "GET":
      return answer(200, now());
    case "GET page":
      // As plain text: it is code of a mind, and never runs under the address of the Studio.
      sendFile(res, { bytes: await arcade.page(projectId), type: "text/plain; charset=utf-8" });
      return true;
    case "GET shots":
      sendFile(res, arcade.picture(projectId, file));
      return true;
    case "GET sounds":
      sendFile(res, arcade.sound(projectId, file));
      return true;
    case "GET out":
      sendFile(res, arcade.file(projectId, file));
      return true;
    case "POST papers":
      return answer(201, { name: arcade.bring(projectId, url.searchParams.get("name") ?? "", await readBytes(req, MAX_PAPER_BYTES)) });
    case "POST wish": {
      const wish = wishOf(await readJsonBody(req));
      arcade.hear(projectId, wish);
      inBackground(projectId, arcade.wish(projectId, wish));
      return answer(202, now());
    }
    case "POST make": {
      const { from, answers } = z.object({ from: z.enum(ARCADE_STEPS).optional(), answers: AnswersSchema.optional() }).parse(await readJsonBody(req));
      if (arcade.busy(projectId)) throw new OrchestratorError("PLAY_BUSY", "The game is being made already.");
      const { asks, wish } = arcade.state(projectId);
      if (answers ? !asks : !wish) throw new OrchestratorError("PLAY_NO_WISH", answers ? "Nothing is asked at the moment." : "Nothing was asked for yet.");
      inBackground(projectId, answers ? arcade.answered(projectId, answers) : arcade.again(projectId, from));
      return answer(202, now());
    }
    case "PUT design":
      await arcade.tune(projectId, await readJsonBody(req));
      return answer(200, now());
    case "POST sounds":
      if (arcade.busy(projectId)) throw new OrchestratorError("PLAY_BUSY", "The game is being changed already.");
      inBackground(projectId, arcade.soundsAgain(projectId));
      return answer(202, now());
    case "POST stop":
      void arcade.stop(projectId);
      return answer(202, now());
    default:
      return false;
  }
};
