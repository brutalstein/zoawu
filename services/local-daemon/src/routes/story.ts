import type { Story } from "@zoawu/contracts";
import type { ZoawuEngine } from "@zoawu/core";
import type { Cast } from "../cast/cast.js";
import { personAsk, placeAsk, readStory, saveStory, tellStory } from "../film/story.js";
import type { Easel } from "../runtime/easel.js";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import type { MindChoice } from "../runtime/minds.js";
import { briefOf, mindOf, readJsonBody, sendJson } from "../server/http.js";
import type { World } from "../world/world.js";
import { drawingKey, type Route } from "./rooms.js";

interface Around {
  engine: ZoawuEngine;
  services: LocalRuntimeServices;
  easel: Easel;
  world: World;
  cast: Cast;
  briefIn: (projectId: string) => string | undefined;
  sketch: (kind: "world" | "cast", projectId: string, id: string, ask: string, mind: MindChoice) => void;
}

/** Has the story of a game written, and its places and people drawn. */
export const storyteller = ({ engine, services, easel, world, cast, briefIn, sketch }: Around) => {
  const make = (projectId: string, story: Story, wanted: (id: string) => boolean, mind: MindChoice) => {
    const [places, people] = [world.list(projectId).places, cast.list(projectId).people];
    for (const { id } of story.people) {
      if (!wanted(`cast/${id}`)) continue;
      if (!people.some((p) => p.id === id)) cast.create(projectId, id);
      sketch("cast", projectId, id, personAsk(story, id), mind);
    }
    for (const { id, name } of story.places) {
      if (!wanted(`world/${id}`)) continue;
      if (!places.some((p) => p.id === id)) world.create(projectId, id, { name });
      sketch("world", projectId, id, placeAsk(story, id), mind);
    }
  };
  /** With `all`, what is in it is made right after. */
  const tell = (projectId: string, mind: MindChoice, { ask, all = false }: { ask?: string | undefined; all?: boolean } = {}) => {
    const root = engine.getProjectPathBroker(projectId);
    easel.begin(`${projectId}/story`, mind.tool, async (signal) => {
      const before = readStory(root);
      const story = await tellStory(services, mind, { project: engine.getProject(projectId), brief: briefIn(projectId) ?? "", story: before.story, ask, signal });
      if (!easel.works(`${projectId}/story`)) return;
      saveStory(root, before.revision, story);
      if (all) make(projectId, story, () => true, mind);
    });
  };
  return { make, tell };
};

/** `/v1/projects/<project>/story`: the story itself; `/tell` has it written, `/make` has its places and people drawn. */
export const storyRoute = ({ engine, easel, world, cast }: Omit<Around, "sketch">, teller: ReturnType<typeof storyteller>): Route => async (req, res, url) => {
  const method = req.method ?? "GET";
  const storyMatch = /^\/v1\/projects\/([^/]+)\/story(\/tell|\/make)?$/.exec(url.pathname);
  if (storyMatch?.[1]) {
    const [, projectId, action] = storyMatch;
    const root = engine.getProjectPathBroker(projectId);
    const told = readStory(root);
    /** What of the story is made, and what is being drawn at this moment. */
    const answer = (now: typeof told) => {
      const shown = <T extends { id: string }>(kind: "world" | "cast", list: T[]) =>
        Object.fromEntries(list.map((item) => [item.id, { ...item, drawing: easel.of(drawingKey(projectId, kind, item.id)) }]));
      return { ...now, telling: easel.of(`${projectId}/story`), places: shown("world", world.list(projectId).places), people: shown("cast", cast.list(projectId).people) };
    };
    if (method === "GET" && !action) {
      sendJson(res, 200, answer(told));
      return true;
    }
    if (method === "PUT" && !action) {
      const body = await readJsonBody(req);
      sendJson(res, 200, answer(saveStory(root, String(body.revision ?? ""), body.story)));
      return true;
    }
    if (method === "POST" && action === "/tell") {
      const body = await readJsonBody(req);
      const [mind, ask] = [mindOf(body), body.ask ? briefOf({ brief: body.ask }) : undefined];
      teller.tell(projectId, mind, { ask });
      sendJson(res, 202, answer(told));
      return true;
    }
    if (method === "DELETE" && action === "/tell") {
      easel.drop(`${projectId}/story`);
      sendJson(res, 200, answer(told));
      return true;
    }
    if (method === "POST" && action === "/make" && told.story) {
      const body = await readJsonBody(req);
      const wanted = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
      teller.make(projectId, told.story, (id) => wanted.has(id), mindOf(body));
      sendJson(res, 202, answer(told));
      return true;
    }
  }
  return false;
};
