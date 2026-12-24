import { z } from "zod";
import type { Films } from "../film/film.js";
import { roomRoute, type RoomRoute } from "./rooms.js";

const NewSchema = z.object({ id: z.string(), name: z.string().trim().min(1).max(60), place: z.string(), story: z.string().optional() });
const AskSchema = z.strictObject({
  show: z.number().min(0).optional(),
  play: z.number().min(0).nullable().optional(),
  free: z.boolean().optional(),
  make: z.boolean().optional(),
});

/** The scenes: next to what every room has, the director plans them again and the voices are recorded. */
export const filmRoute = (films: Films, shared: Pick<RoomRoute, "easel" | "draw">, inBackground: (projectId: string, work: Promise<unknown>) => void) =>
  roomRoute({
    ...shared,
    kind: "film",
    room: films,
    create: (projectId, body) => {
      const { id, ...start } = NewSchema.parse({ ...body, story: body.story ?? undefined });
      return films.create(projectId, id, start);
    },
    desk: (projectId, id, body) => films.ask(projectId, id, AskSchema.parse(body)),
    more: {
      "POST plan": (projectId, id) => ({ status: 200, json: films.plan(projectId, id) }),
      "POST record": (projectId, id) => {
        inBackground(projectId, films.record(projectId, id));
        return { status: 202, json: null };
      },
      "DELETE record": (projectId, id) => ({ status: 200, json: films.stopRecording(projectId, id) ?? null }),
    },
  });
