import { WorldDeskSchema } from "@zoawu/contracts";
import type { World } from "../world/world.js";
import { roomRoute, type RoomRoute } from "./rooms.js";

/** The places. */
export const worldRoute = (world: World, shared: Pick<RoomRoute, "easel" | "draw">) =>
  roomRoute({
    ...shared,
    kind: "world",
    room: world,
    create: (projectId, body) => {
      const name = String(body.name ?? "").trim();
      return world.create(projectId, String(body.id ?? ""), name ? { name } : {});
    },
    desk: (projectId, id, body) => world.ask(projectId, id, WorldDeskSchema.parse(body)),
  });
