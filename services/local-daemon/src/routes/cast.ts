import { CastViewSchema } from "@zoawu/contracts";
import type { Cast } from "../cast/cast.js";
import { roomRoute, type RoomRoute } from "./rooms.js";

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

/** The people: next to what every room has, their clothes and their lines. */
export const castRoute = (cast: Cast, shared: Pick<RoomRoute, "easel" | "draw">, inBackground: (projectId: string, work: Promise<unknown>) => void) =>
  roomRoute({
    ...shared,
    kind: "cast",
    room: cast,
    create: (projectId, body) => cast.create(projectId, String(body.id ?? ""), text(body.from)),
    desk: (projectId, id, body) =>
      cast.ask(projectId, id, { view: body.view === undefined ? undefined : CastViewSchema.parse(body.view), make: text(body.make), stop: text(body.stop) }),
    more: {
      "GET clothes": (projectId, id) => ({ status: 200, json: cast.clothes(projectId, id) }),
      "POST clothes": (projectId, id, body) => {
        const words = text(body.look);
        return { status: 202, json: cast.shop(projectId, id, { look: words === undefined ? undefined : { words, more: body.more === true }, fetch: text(body.fetch), sign: body.sign === true }) };
      },
      "POST record": (projectId, id) => {
        inBackground(projectId, cast.record(projectId, id));
        return { status: 202, json: null };
      },
      "DELETE record": (projectId, id) => ({ status: 200, json: cast.stopRecording(projectId, id) ?? null }),
    },
  });
