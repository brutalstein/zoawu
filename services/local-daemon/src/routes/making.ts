import { SafeIdSchema } from "@zoawu/contracts";
import type { Makings } from "../plan/making.js";
import { toolOf, waitsFor } from "../plan/toolbox.js";
import { sendJson } from "../server/http.js";
import type { Route } from "./rooms.js";

const ADDRESS = /^\/v1\/projects\/([^/]+)\/making(?:\/([a-z]+))?$/;

/** `/v1/projects/<project>/making`: the plan that was agreed to and how far it is; `/again`, `/stop` and `/leave` below it. */
export const makingRoute = (makings: Makings): Route => async (req, res, url) => {
  const [, projectId, action = ""] = ADDRESS.exec(url.pathname) ?? [];
  if (!projectId) return false;
  SafeIdSchema.parse(projectId);
  const answer = (status: number) => {
    const state = makings.state(projectId);
    // The order for each tool is long, and nobody reads it here.
    sendJson(res, status, state && {
      now: state.now, problem: state.problem, title: state.title, said: state.said, mind: state.wish.mind.tool,
      steps: state.steps.map((whole) => {
        const { ask: _, takes: __, ...step } = whole, { name, room, usual, minds = false } = toolOf(step.tool)!;
        return { ...step, after: waitsFor(whole, state.steps), note: step.is === "works" ? makings.doing(projectId, step.id) : step.note, does: name, room, usual, minds };
      }),
    });
    return true;
  };
  switch (`${req.method ?? "GET"} ${action}`.trim()) {
    case "GET":
      return answer(200);
    case "POST again":
      makings.again(projectId);
      return answer(202);
    case "POST stop":
      await makings.stop(projectId);
      return answer(202);
    case "POST leave":
      await makings.leave(projectId);
      return answer(200);
    default:
      return false;
  }
};
