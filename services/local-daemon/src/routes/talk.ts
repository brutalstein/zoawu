import { SafeIdSchema } from "@zoawu/contracts";
import { SaySchema, type Talks, type TalkState } from "../plan/talk.js";
import { toolOf } from "../plan/toolbox.js";
import { MAX_PAPER_BYTES } from "../play/papers.js";
import { readBytes, readJsonBody, sendFile, sendJson } from "../server/http.js";
import { wishOf } from "./play.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/talk(?:\/([a-z]+)(?:\/(\d+))?)?$/;

/** The orders for the tools are long, and nobody reads them here. */
const shown = (state: TalkState | null) => state && { ...state, understood: state.understood && { ...state.understood, steps: (state.understood.steps ?? []).map(({ id, tool, name, why }) => ({ id, tool, does: toolOf(tool)!.name, name, why })) } };

/** `/v1/projects/<project>/talk`: the talk before the game, and a new one; `/papers`, `/say`, `/again`, `/yes`, `/leave`, `/stop` and `/pictures/<n>` below it. */
export const talkRoute = (talks: Talks): Route => async (req, res, url) => {
  const [, projectId, action = "", file = ""] = ADDRESS.exec(url.pathname) ?? [];
  if (!projectId) return false;
  SafeIdSchema.parse(projectId);
  const answer = (status: number, json: unknown = shown(talks.state(projectId))) => {
    sendJson(res, status, json);
    return true;
  };
  switch (`${req.method ?? "GET"} ${action}`.trim()) {
    case "GET":
      return answer(200);
    case "GET pictures":
      sendFile(res, talks.picture(projectId, file));
      return true;
    case "POST":
      talks.begin(projectId, wishOf(await readJsonBody(req)));
      return answer(202);
    case "POST papers":
      return answer(201, { name: talks.bring(projectId, url.searchParams.get("name") ?? "", await readBytes(req, MAX_PAPER_BYTES)) });
    case "POST say":
      talks.say(projectId, SaySchema.parse(await readJsonBody(req)));
      return answer(202);
    case "POST again":
      talks.again(projectId);
      return answer(202);
    case "POST yes":
      return answer(202, { goes: talks.agree(projectId) });
    case "POST leave":
      await talks.leave(projectId);
      return answer(200);
    case "POST stop":
      await talks.stop(projectId);
      return answer(202);
    default:
      return false;
  }
};
