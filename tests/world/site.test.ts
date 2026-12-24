import { readFileSync, writeFileSync } from "node:fs";
import { SitePlanSchema, type SitePlan } from "@zoawu/contracts";
import { buildSite, checkMission, checkSite, Land, type Goods, type SiteLook } from "@zoawu/core";
import { describe, expect, it } from "vitest";
import { layGround } from "../../packages/core/src/world/site/ground.js";
import { footprint, turned } from "../../packages/core/src/world/site/goods.js";
import { layHouse } from "../../packages/core/src/world/site/house.js";
import { furnish, leavesWay } from "../../packages/core/src/world/site/room.js";
import { atoll } from "../support/atoll.js";

const read = (name: string) => JSON.parse(readFileSync(`packages/engine-adapters/templates/unreal-play/${name}`, "utf8")) as unknown;
const goods = read("goods.json") as Goods, look = (read("looks.json") as Record<string, SiteLook>).tropical!;
const build = (plan: SitePlan) => buildSite(SitePlanSchema.parse(plan), "atoll", look, goods);
const built = build(atoll());
if (process.env.SITE_OUT) writeFileSync(process.env.SITE_OUT, JSON.stringify(built));

describe("a site", () => {
  it("has things lying on its shelves and boards, none in another and none in the air", () => {
    const room = { x0: 0, x1: 900, y0: 0, y1: 700 }, door = { side: "s", from: 100, to: 200, way: true } as const;
    for (const use of ["storage", "kitchen", "library", "office", "living", "laundry"] as const) {
      const { puts, wares: all } = furnish(use, room, [door], goods, `wares ${use}`), wares = all.filter(({ good }) => !("at" in good));
      expect(wares.length, use).toBeGreaterThan(3);
      const box = (good: Goods[string][number], x: number, y: number, yaw: number) => footprint(good, x, y, Math.round(yaw / 90) * 90);
      wares.forEach((w, i) => {
        const under = puts.find(({ good, x, y, z, yaw }) => {
          const b = box(good, x, y, yaw);
          return w.x > b.x0 && w.x < b.x1 && w.y > b.y0 && w.y < b.y1 && [good.size[2], ...(good.boards ?? []).map((b) => (typeof b === "number" ? b : b[0]))].some((h) => Math.abs(z + h - w.z) < 0.1);
        });
        expect(under, `${use} ${w.good.scan ?? w.good.asset}`).toBeDefined();
        const a = box(w.good, w.x, w.y, w.yaw);
        for (const other of wares.slice(i + 1)) if (other.z === w.z) {
          const b = box(other.good, other.x, other.y, other.yaw);
          expect(a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1, `${use}: two in one place`).toBe(false);
        }
      });
    }
    expect(built.recipe.pieces.filter((p) => p.what === "wares").length).toBeGreaterThan(8);
  });

  it("closes its furniture: drawers and doors that a pack keeps apart are in their places", () => {
    const { puts, wares } = furnish("bedroom", { x0: 0, x1: 900, y0: 0, y1: 700 }, [{ side: "s", from: 100, to: 200, way: true }], { ...goods, wardrobe: goods.wardrobe!.slice(0, 1) }, "closed");
    const wardrobe = puts.find((p) => p.role === "wardrobe")!, own = wares.filter(({ good }) => wardrobe.good.parts!.some((part) => part === good));
    expect(own).toHaveLength(4);
    const body = footprint(wardrobe.good, wardrobe.x, wardrobe.y, wardrobe.yaw);
    for (const { x, y, yaw } of own) {
      expect(yaw).toBe(wardrobe.yaw);
      expect(x > body.x0 && x < body.x1 && y > body.y0 && y < body.y1).toBe(true);
    }
  });

  it.each(SitePlanSchema.shape.land.shape.look.options)("can stand in every land there is: %s", (name) => {
    const plan = atoll();
    plan.land.look = name;
    const { recipe, mission } = buildSite(SitePlanSchema.parse(plan), "atoll", (read("looks.json") as Record<string, SiteLook>)[name]!, goods);
    expect(checkMission(mission)).toEqual([]);
    const grown = recipe.pieces.flatMap((p) => (p.what === "grow" ? p.kinds : []));
    expect(grown.length).toBeGreaterThan(10);
    for (const p of recipe.pieces) if (p.what === "grow" && p.on === "land") expect(p.clear?.filter((c) => c.wall).length, "crowns keep out of each house").toBeGreaterThanOrEqual(plan.buildings.length);
    if (name !== "tropical") {
      expect(grown.filter((k) => /palm|coconut|banana|pandanus|tropicalplant/i.test(k.asset ?? ""))).toEqual([]);
      expect(grown.some((k) => k.scan)).toBe(true);
      expect(recipe.pieces.some((p) => p.what === "house" && (p.drawing.roof as { courses?: number } | undefined)?.courses)).toBe(true);
    }
  });

  it("is measured out from a plan into a mission that hangs together", () => {
    expect(checkSite(atoll())).toEqual([]);
    expect(checkMission(built.mission)).toEqual([]);
  });

  it("lets the player in where a story sends them in other clothes", () => {
    const plan = atoll(), trap = plan.things.find((t) => t.kind === "trap")!, room = plan.buildings.flatMap((b) => b.rooms).find((r) => r.id === trap.in)!;
    const outfit = plan.outfits.find((o) => !room.allows.includes(o.id))!.id, step = { say: "Go on.", who: "", in: "", act: "" as const };
    plan.stories = [{ id: "st-new", name: "New", steps: [{ ...step, when: `used:${trap.id}` }, { ...step, when: `wears:${outfit}` }] }];
    const allowed = () => build(plan).mission.zones.find((z) => z.id === trap.in)!.allows;
    expect(allowed()).not.toContain(outfit);
    plan.stories[0]!.steps.reverse();
    expect(allowed()).toContain(outfit);
  });

  it("gives the player what the plan only lays at their feet", () => {
    const plan = atoll(), had = plan.hero.start_with;
    plan.hero.start_with = [];
    expect(build(plan).mission.start_with).toEqual(had);
    const { mission } = build(plan);
    expect(Math.min(...mission.spots.map((spot) => Math.hypot(spot.at[0] - mission.start.at[0], spot.at[1] - mission.start.at[1])))).toBeGreaterThan(250);
  });

  it("keeps the clothes that a story hands out worth wearing", () => {
    const plan = atoll(), outfit = plan.outfits.find((o) => o.id !== plan.hero.outfit)!.id;
    for (const p of plan.people) p.knows = [outfit];
    const knowing = () => build(plan).mission.people.filter((p) => p.knows.includes(outfit));
    plan.stories = [];
    expect(knowing()).toHaveLength(plan.people.length);
    plan.stories = [{ id: "st-new", name: "New", steps: [{ say: "Go on.", who: "", in: "", act: "", when: `wears:${outfit}` }] }];
    expect(knowing()).toHaveLength(Math.ceil((plan.people.length - plan.people.filter((p) => p.role === "target").length) / 3));
    expect(knowing().map((p) => p.role)).not.toContain("target");
    // Whoever walks beside the target still looks closely.
    expect(knowing().map((p) => p.id)).toContain(plan.people.find((p) => p.guards)!.id);
  });

  it("lets nobody see through the clothes in which a story sends the player to them", () => {
    const plan = atoll(), carrier = plan.people.find((p) => p.carries.length && p.role !== "target")!;
    const [story] = plan.stories, worn = story!.steps.find((s) => s.when.startsWith("wears:"))!, outfit = worn.when.slice(6);
    carrier.knows = [...new Set([...carrier.knows, outfit])];
    carrier.guards = plan.people.find((p) => p.role === "target")!.id; // who guards the target looks closest, and keeps the eye otherwise
    const knows = () => build(plan).mission.people.find((p) => p.id === carrier.id)!.knows;
    expect(knows()).toContain(outfit);
    story!.steps.splice(story!.steps.indexOf(worn) + 1, 0, { ...worn, when: `has:${carrier.carries[0]!}` });
    expect(knows()).not.toContain(outfit);
  });

  it("has room for every hiding place before the rest of the furniture", () => {
    const plan = atoll(), house = plan.buildings.find((b) => b.rooms.some((r) => r.use === "staff"))!, room = house.rooms.find((r) => r.use === "staff")!;
    const chest = { name: "Chest", kind: "container" as const, in: room.id, by: "" as const, needs: "", does: "", illegal: false, silenced: false, count: 1, says: "" };
    plan.things.push({ ...chest, id: "chest-a" }, { ...chest, id: "chest-b" });
    const { mission } = build(plan);
    // What is part of the furniture needs no picture of its own.
    for (const id of ["chest-a", "chest-b"]) expect(mission.things.find((t) => t.id === id)!.mesh, id).toBeFalsy();
  });

  it("leaves what belongs in a room out of the open", () => {
    for (const use of ["beach", "pool", "bar", "garden", "dock", "dining", "yard"] as const)
      for (const { role } of layGround(use, goods, "words").puts) expect(["wardrobe", "floor-lamp", "sideboard", "tv", "table", "chair"], use).not.toContain(role);
  });

  it("comes out the same each time", () => expect(build(atoll())).toEqual(built));

  it("keeps people out of each other's place", () => {
    const { spots } = built.mission, near = spots.flatMap((a, i) => spots.slice(i + 1).filter((b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]) < 40).map((b) => `${a.id} ${b.id}`));
    expect(near).toEqual([]);
  });

  it("knows which places are before a seat", () => {
    const { spots } = built.mission;
    // Nobody eats, sits or types on their feet, and nobody sits down where there is no chair.
    for (const s of spots) if (s.act === "eat" || s.act === "sit" || s.act === "type") expect(s, s.id).toMatchObject({ seat: true });
    for (const s of spots) if (s.act === "stand" || s.act === "talk") expect(s, s.id).toMatchObject({ seat: false });
    expect(spots.filter((s) => s.seat).length).toBeGreaterThan(3);
  });

  it("keeps everybody in the room where they are said to be", () => {
    for (const p of atoll().people) for (const [i, stop] of p.round.entries()) {
      const at = built.mission.spots.find((s) => s.id === built.mission.people.find((q) => q.id === p.id)!.route[i]!.spot)!.at, zone = built.mission.zones.find((z) => z.id === stop.in)!;
      const t = (-zone.yaw * Math.PI) / 180, x = at[0] - zone.at[0], y = at[1] - zone.at[1];
      expect([p.id, stop.in, Math.abs(x * Math.cos(t) - y * Math.sin(t)) < zone.size[0] / 2 + 30 && Math.abs(x * Math.sin(t) + y * Math.cos(t)) < zone.size[1] / 2 + 30]).toEqual([p.id, stop.in, true]);
    }
  });

  it("leaves a way past everything in a hall", () => {
    const halls = built.recipe.pieces.flatMap((p) => (p.what === "asset" && p.bounds && / ?hall/.test(p.id) && p.bounds[2] > 20 ? [p.bounds[1]] : []));
    expect(halls.length).toBeGreaterThan(10);
    expect(Math.max(...halls)).toBeLessThan(110);
    // Pieces that stand across from each other leave 110 between them, or 80 along the hall.
    const stood = built.recipe.pieces.flatMap((p) => (p.what === "asset" && p.bounds && /hall-(up|down)/.test(p.id) && !/picture|lamp|vase/.test(p.id) && p.bounds[2] > 20 ? [{ id: p.id, at: p.at, turn: p.turn[1], size: p.bounds }] : []));
    const tight = stood.flatMap((a) => stood.filter((b) => a.id < b.id && Math.abs(a.at[2] - b.at[2]) < 50 && Math.round(Math.abs(a.turn - b.turn)) === 180).filter((b) => {
      const t = (a.turn * Math.PI) / 180, dx = b.at[0] - a.at[0], dy = b.at[1] - a.at[1], along = Math.abs(dx * Math.cos(t) + dy * Math.sin(t)) - (a.size[0] + b.size[0]) / 2, across = Math.abs(dy * Math.cos(t) - dx * Math.sin(t)) - (a.size[1] + b.size[1]) / 2;
      return across < 110 && along < 70;
    }).map((b) => `${a.id} ${b.id}`));
    expect(tight).toEqual([]);
  });

  it("puts nothing where it shuts a door off from the rest of a room", () => {
    const room = { x0: 0, x1: 600, y0: 0, y1: 400 }, doors = [{ x: 60, y: 200 }, { x: 540, y: 200 }], seat = [{ act: "sit" as const, x: 300, y: 90 }], stand = [{ act: "stand" as const, x: 300, y: 90 }];
    expect(leavesWay(room, [], doors, seat)).toBe(true);
    expect(leavesWay(room, [{ x0: 250, x1: 350, y0: 0, y1: 260 }], doors, seat)).toBe(true);
    expect(leavesWay(room, [{ x0: 250, x1: 350, y0: 0, y1: 340 }], doors, [])).toBe(false);
    expect(leavesWay(room, [{ x0: 100, x1: 560, y0: 0, y1: 240 }], doors, seat)).toBe(false);
    // Beside a seat will do, but whoever stands somewhere has to get there.
    expect(leavesWay(room, [], doors, stand)).toBe(true);
    expect(leavesWay(room, [{ x0: 250, x1: 350, y0: 0, y1: 260 }], doors, stand)).toBe(false);
  });

  it("preserves the baseline inventory and reaches every final spot and thing", () => {
    // Furniture IDs and visible story meshes from origin/main (66abceb).
    const baseline = JSON.parse(readFileSync("tests/world/site-inventory.json", "utf8")) as {
      furniture: string[]; variants: Array<{ plans: string[]; furniture: string[] }>; things: Record<string, string>; barLocker: string;
    };
    const blocked: string[] = [], lost: string[] = [];
    for (const [index, variant] of ["stock", "bar-locker", "Still Water", "Spring Tide", "Blue Hour", "No Wind", "Low Sun", "Far Shore", "Glass Sea", "Last Light", "Wild Rain", "White Reef", "Fire Sky", "Deep Blue"].entries()) {
      const plan = atoll();
      const i = index - 2;
      if (i >= 0) {
        plan.title = variant;
        plan.land.size = 420 + i * 65;
        for (const [j, room] of plan.buildings.flatMap((b) => b.rooms).entries()) room.area = Math.round(room.area * (0.7 + (i + j) % 7 * 0.15));
      }
      if (variant === "bar-locker") plan.things.push({ ...plan.things.find((t) => t.kind === "container")!, id: "beach-bar-locker", in: "beach-bar" });
      const title = plan.title, { mission, recipe } = build(plan);
      const furniture = recipe.pieces.filter((p) => p.what === "asset" || p.what === "scan");
      const ids = new Set(furniture.map((p) => p.id));
      const expected = [...baseline.furniture, ...baseline.variants.flatMap((v) => v.plans.includes(variant) ? v.furniture : [])];
      for (const id of expected) {
        if (!ids.has(id)) lost.push(`${variant}: ${id}`);
      }
      for (const thing of plan.things) {
        const placed = mission.things.find((t) => t.id === thing.id);
        const mesh = thing.id === "beach-bar-locker" ? baseline.barLocker : baseline.things[thing.id];
        const roles = plan.grounds.some((g) => g.id === thing.in) ? ["wardrobe", "rack"] : ["wardrobe", "rack", "shelf"];
        const holder = placed && thing.kind === "container" && furniture.some((p) =>
          p.what === "asset" && roles.some((role) => goods[role]?.some((g) => g.asset === p.asset)) &&
          p.at.every((v, i) => Math.abs(v - placed.at[i]!) <= 1));
        const visible = mesh ? placed?.mesh?.split("/").at(-1) === mesh :
          thing.kind !== "container" || placed?.mesh || holder;
        if (!placed || !visible) lost.push(`${variant}: ${thing.id}`);
      }
      const roomSpots = (id: string) => plan.people.flatMap((person) => person.round.flatMap((stop, j) => {
        if (stop.in !== id) return [];
        const route = mission.people.find((p) => p.id === person.id)!.route[j]!;
        return [mission.spots.find((s) => s.id === route.spot)!];
      }));
      const pool = mission.zones.find((z) => z.id === "pool")!;
      const loungers = furniture.filter((p) => p.id.startsWith("pool-lounger"));
      for (const rest of roomSpots("pool").filter((s) => s.id.startsWith("pool-rest"))) {
        const [, y] = turned(rest.at[0] - pool.at[0], rest.at[1] - pool.at[1], -pool.yaw);
        if (rest.act !== "rest" || y <= 400 || !loungers.some((p) => Math.hypot(p.at[0] - rest.at[0], p.at[1] - rest.at[1]) < 160 && Math.abs(p.at[2] - rest.at[2]) < 2)) {
          lost.push(`${variant}: ${rest.id} beside a lounger`);
        }
      }
      const thingsIn = (id: string) => plan.things.filter((t) => t.in === id && !mission.start_with.includes(t.id) && !plan.people.some((p) => p.carries.includes(t.id))).map((t) => mission.things.find((m) => m.id === t.id)!);
      for (const building of plan.buildings) for (const { id, rect, holes, use } of layHouse(building).rooms) {
        if (use === "hall") continue;
        const zone = mission.zones.find((z) => z.id === id)!;
        const local = (at: number[]) => {
          const [x, y] = turned(at[0]! - zone.at[0], at[1]! - zone.at[1], -zone.yaw);
          return { x: x + (rect.x0 + rect.x1) / 2, y: y + (rect.y0 + rect.y1) / 2 };
        };
        const ways = holes.filter((h) => h.way).map(({ side, from, to }) => {
          const mid = (from + to) / 2;
          return { x: side === "w" ? rect.x0 + 55 : side === "e" ? rect.x1 - 55 : mid,
            y: side === "s" ? rect.y0 + 55 : side === "n" ? rect.y1 - 55 : mid };
        });
        const taken = recipe.pieces.flatMap((p) => {
          const scanned = p.what === "scan" ? Object.values(goods).flat().find((g) => g.scan === p.scan) : undefined;
          const bounds = p.what === "asset" ? p.bounds : scanned && (scanned.yaw && scanned.yaw % 180 ? [scanned.size[1], scanned.size[0], scanned.size[2]] : scanned.size);
          if ((p.what !== "asset" && p.what !== "scan") || !bounds || !p.id.startsWith(`${id}-`) || Math.abs(p.at[2] - zone.at[2]) > 1 || bounds[2]! < 20) return [];
          const { x, y } = local(p.at), [w, d] = bounds as [number, number];
          if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) return [];
          const [ax, ay] = turned(w / 2, d / 2, p.turn[1] - zone.yaw), [bx, by] = turned(w / 2, -d / 2, p.turn[1] - zone.yaw);
          const hw = Math.max(Math.abs(ax), Math.abs(bx)), hd = Math.max(Math.abs(ay), Math.abs(by));
          return [{ x0: x - hw, x1: x + hw, y0: y - hd, y1: y + hd }];
        });
        const things = thingsIn(id);
        for (const thing of things) {
          if (!thing.mesh || !["outfit", "container", "trap", "switch"].includes(thing.kind) || Math.abs(thing.at[2] - zone.at[2]) > 1) continue;
          const good = Object.values(goods).flat().find((g) => g.asset === thing.mesh)!;
          const { x, y } = local(thing.at), [w, d] = good.yaw && good.yaw % 180 ? [good.size[1], good.size[0]] : good.size;
          const [ax, ay] = turned(w / 2, d / 2, thing.yaw - zone.yaw), [bx, by] = turned(w / 2, -d / 2, thing.yaw - zone.yaw);
          const hw = thing.scale * Math.max(Math.abs(ax), Math.abs(bx)), hd = thing.scale * Math.max(Math.abs(ay), Math.abs(by));
          taken.push({ x0: x - hw, x1: x + hw, y0: y - hd, y1: y + hd });
        }
        const spots = roomSpots(id).map((s) => ({ ...local(s.at), id: s.id, act: s.seat ? "sit" as const : "stand" as const }));
        if (!leavesWay(rect, taken, ways, spots)) blocked.push(`${title}: ${id} (${spots.filter((s) => !leavesWay(rect, taken, ways, [s])).map((s) => s.id).join(", ")})`);
        for (const thing of things) if (!leavesWay(rect, taken, ways, [{ ...local(thing.at), act: "sit" }])) blocked.push(`${title}: ${thing.id}`);
      }
      for (const { id, use } of plan.grounds) {
        const { room, ways, taken } = layGround(use, goods, `${title} ${id}`), zone = mission.zones.find((z) => z.id === id)!;
        const local = ([x, y]: number[]) => turned(x! - zone.at[0], y! - zone.at[1], -zone.yaw);
        const things = thingsIn(id);
        for (const thing of things) {
          if (!thing.mesh || !["outfit", "container", "trap", "switch"].includes(thing.kind)) continue;
          const good = Object.values(goods).flat().find((g) => g.asset === thing.mesh)!;
          taken.push(footprint(good, ...local(thing.at), thing.yaw - zone.yaw, thing.scale));
        }
        const points = [...roomSpots(id).map((s) => ({ ...s, near: s.seat })), ...things.map((t) => ({ ...t, near: true }))].map((p) => {
          const [x, y] = local(p.at);
          return { x, y, id: p.id, act: p.near ? "sit" as const : "stand" as const };
        });
        if (!leavesWay(room, taken, ways, points)) blocked.push(`${title}: ${id} (${points.filter((p) => !leavesWay(room, taken, ways, [p])).map((p) => p.id).join(", ")})`);
      }
    }
    expect({ lost: lost.slice(0, 30), blocked }).toEqual({ lost: [], blocked: [] });
  });

  it("keeps later stops and a story pickup on the pool deck", () => {
    const plan = atoll(), guest = plan.people.find((p) => p.id === "mei")!;
    guest.round = [...guest.round, ...(["talk", "phone", "stand", "search", "use", "drink", "sit", "eat"] as const).map((act) => ({ in: "pool", act, seconds: 20, says: "" }))];
    plan.things.find((t) => t.id === "wrench")!.in = "pool";
    const { mission } = build(plan), zone = mission.zones.find((z) => z.id === "pool")!;
    const points = [mission.things.find((t) => t.id === "wrench")!.at, ...guest.round.flatMap((stop, i) => stop.in === "pool" ? [mission.spots.find((s) => s.id === mission.people.find((p) => p.id === guest.id)!.route[i]!.spot)!.at] : [])];
    for (const at of points) {
      const [x, y] = turned(at[0] - zone.at[0], at[1] - zone.at[1], -zone.yaw);
      expect(Math.abs(x) > 560 || Math.abs(y - 100) > 300).toBe(true);
      expect(at[2]).toBeGreaterThanOrEqual(zone.at[2] + 149);
    }
  });

  it("keeps a poison trap within reach of the target's activity and drops the mesh if none fits there", () => {
    const plan = atoll();
    const target = plan.people.find((p) => p.role === "target")!;
    target.round.push({ in: "works-yard", act: "valve", seconds: 30, says: "" });
    plan.things.push({
      id: "yard-poison",
      name: "Yard Glass",
      kind: "trap",
      in: "works-yard",
      by: "valve",
      needs: "rat-poison",
      does: "poison",
      illegal: true,
      silenced: false,
      count: 1,
      says: "",
    });
    const runWithGlass = (size: [number, number, number]) => {
      const customGoods: Goods = {
        ...goods,
        "yard-table": [],
        "yard-chair": [],
        glass: [{ ...goods.glass![0]!, size }],
      };
      const { mission } = buildSite(SitePlanSchema.parse(plan), "atoll", look, customGoods);
      const trap = mission.things.find((t) => t.id === "yard-poison")!;
      const spot = mission.spots.find((s) => s.id === trap.spot)!;
      const dist = Math.hypot(trap.at[0] - spot.at[0], trap.at[1] - spot.at[1]);
      return { trap, spot, dist };
    };

    const blocked = runWithGlass([460, 460, 18]);
    expect(blocked.trap.mesh).toBeUndefined();
    expect(blocked.dist).toBeLessThan(80);

    const nearby = runWithGlass([260, 260, 18]);
    expect(nearby.dist).toBeLessThan(220);
  });

  it("has room to turn onto the stairs at both ends", () => {
    for (const p of built.recipe.pieces) if (p.what === "house" && p.drawing.floors.some((f) => f.top === 360)) {
      const left = Math.min(...p.drawing.walls.map((w) => w.a[0])), [flight] = p.drawing.steps, bay = p.drawing.walls.find((w) => w.low === 0 && w.a[0] === w.b[0] && w.a[0] > left && w.a[1] < 0)!.a[0];
      expect(flight!.at[0] - (Math.ceil(flight!.drop / 17) * flight!.run!) - left).toBeGreaterThan(95);
      expect(bay - flight!.at[0]).toBeGreaterThan(130);
    }
  });

  it("hangs no roof where a head would meet it", () => {
    const low = built.recipe.pieces.flatMap((p) => (p.what === "house" ? [...(p.drawing.roof ? [p.drawing.roof] : []), ...(p.drawing.roofs ?? [])] : [])).map((r) => r.base - (r.over ?? 0) * Math.tan(((r.pitch ?? 0) * Math.PI) / 180));
    expect(low.length).toBeGreaterThan(3);
    expect(Math.min(...low)).toBeGreaterThan(200);
  });

  it("lets nobody stand in what stands there", () => {
    const stood = built.recipe.pieces.flatMap((p) => (p.what === "asset" && p.bounds ? [p] : []));
    const inside = built.mission.spots.filter((s) => s.act === "stand" || s.act === "talk" || s.act === "phone").flatMap((s) => stood.filter((p) => {
      const t = (-(p.turn?.[1] ?? 0) * Math.PI) / 180, x = s.at[0] - p.at[0], y = s.at[1] - p.at[1], [w, d, h] = p.bounds!;
      return Math.abs(x * Math.cos(t) - y * Math.sin(t)) < w / 2 && Math.abs(x * Math.sin(t) + y * Math.cos(t)) < d / 2 && p.at[2] < s.at[2] + 170 && p.at[2] + h > s.at[2] + 20;
    }).map((p) => `${s.id} in ${p.id}`));
    expect(inside).toEqual([]);
  });

  it("lets hands work only on something that stands before them", () => {
    const plan = atoll(), acts = Object.keys((read("moves.json") as { acts: object }).acts);
    // One more person for every kind of handwork in every room: more than there are things to work on.
    const round = (act: "valve" | "search") => plan.buildings.flatMap((b) => b.rooms).slice(0, 12).map((r) => ({ in: r.id, act, seconds: 30, says: "" }));
    for (const act of ["valve", "search"] as const) plan.people.push({ ...plan.people.find((p) => p.role === "staff")!, id: `worker-${act}`, name: act, carries: [], round: round(act) });
    const { mission } = build(plan), own = new Set(mission.people.filter((p) => p.id.startsWith("worker-")).flatMap((p) => p.route.map((r) => r.spot)));
    const done = mission.spots.filter((s) => own.has(s.id)).map((s) => s.act);
    expect(done.filter((act) => act !== "stand" && !acts.includes(act))).toEqual([]);
    expect(done).toEqual(expect.arrayContaining(["shelve", "tend", "stand"]));
    expect(done.filter((act) => act === "valve" || act === "search")).toEqual([]);
  });

  it("puts houses on dry land and boats in the water", () => {
    const land = new Land(built.recipe.pieces.find((p) => p.what === "land")!);
    for (const id of ["pavilion", "residence", "spa", "works"]) {
      const [x, y, z] = built.recipe.pieces.find((p) => p.id === id)!.at;
      expect(land.height(x, y)).toBeGreaterThan(80);
      expect(z - land.height(x, y)).toBeCloseTo(46, 0);
    }
    for (const p of built.recipe.pieces.filter((p) => / ?boat$/.test(p.id))) expect(land.height(p.at[0], p.at[1])).toBeLessThan(-100);
  });

  it("is reached: every way ends on the path round the land", () => {
    const land = built.recipe.pieces.find((p) => p.what === "land")!;
    expect(land.what === "land" && land.paths!.length).toBeGreaterThan(48);
  });

  it("says in words what is wrong with a plan", () => {
    const plan = atoll();
    plan.people[0]!.round = plan.people[0]!.round.filter((s) => s.act !== "drink");
    plan.hero.start = "lobby";
    expect(checkSite(plan)).toEqual([
      "The player starts at lobby, which is no ground.", 'vale-glass: no target ever does "drink" in private-bar.', 'last-order: "drink" in private-bar is no stop on the round of idris.',
    ]);
    expect(() => build(plan)).toThrow(/no ground/);
  });

  it("finds a key that lies behind its own door", () => {
    const plan = atoll(), room = plan.buildings.flatMap((b) => b.rooms)[0]!, key = plan.things.find((t) => t.kind === "tool" || t.kind === "poison")!;
    for (const p of plan.people) p.carries = [];
    Object.assign(key, { in: room.id, needs: "" });
    room.key = key.id;
    expect(checkSite(plan).join()).toContain(`nobody can ever get to ${key.id}`);
    key.in = plan.hero.start;
    expect(checkSite(plan).join()).not.toContain(`nobody can ever get to ${key.id}`);
  });

  it("finds a key carried by someone locked in the room it opens", () => {
    const plan = atoll(), room = plan.buildings[0]!.rooms[0]!;
    const key = plan.things.find((t) => t.kind === "tool")!;
    const guard = plan.people.find((p) => p.role === "guard")!;
    key.in = plan.hero.start;
    room.key = key.id;
    guard.carries = [key.id];
    guard.round = [{ in: room.id, act: "stand", seconds: 10, says: "" }];
    expect(checkSite(plan).join()).toContain(`nobody can ever get to ${key.id}`);
    guard.round[0]!.in = plan.hero.start;
    expect(checkSite(plan).join()).not.toContain(`nobody can ever get to ${key.id}`);
  });

  it("finds a key carried by a bodyguard whose charge never leaves locked rooms", () => {
    const plan = atoll();
    const target = plan.people.find((p) => p.id === "idris")!;
    const bodyguard = plan.people.find((p) => p.id === "omar")!;
    const keller = plan.people.find((p) => p.id === "keller")!;
    keller.carries = [];
    bodyguard.carries = ["study-key"];
    target.round = [{ in: "study", act: "type", seconds: 60, says: "" }];
    plan.things = plan.things.filter((t) => t.kind !== "trap");
    plan.stories = [];
    expect(checkSite(plan).join()).toContain("nobody can ever get to study-key");
    target.round.push({ in: "salon", act: "sit", seconds: 40, says: "" });
    expect(checkSite(plan)).toEqual([]);
  });

  it("rejects duplicate story or goal ids and guard loops in a site plan", () => {
    const plan = atoll();
    plan.stories.push({ ...plan.stories[0]! });
    plan.goals.push({ ...plan.goals[0]! });
    plan.people.push(
      { ...plan.people[2]!, id: "loop-a", name: "Loop A", round: [], carries: [], guards: "loop-b" },
      { ...plan.people[2]!, id: "loop-b", name: "Loop B", round: [], carries: [], guards: "loop-a" },
    );
    expect(checkSite(plan)).toEqual(expect.arrayContaining([
      "Two stories are called last-order.",
      "Two goals are called kill-vale.",
      "loop-a is in a guard loop.",
      "loop-b is in a guard loop.",
    ]));
  });

  it("gives single-room guard posts and keyed public rooms proper locked doors", () => {
    const post = layHouse({
      stands: "inland",
      roof: "flat",
      rooms: [{ id: "gatehouse", name: "Gatehouse", use: "security", area: 24, storey: 0, rule: "hostile", allows: ["guard"], key: "works-key" }],
    });
    expect(post.doors).toHaveLength(1);
    expect(post.rooms[0]!.holes.some((h) => h.way)).toBe(true);

    const openKeyed = layHouse({
      stands: "inland",
      roof: "thatch",
      rooms: [
        { id: "vip-bar", name: "VIP Bar", use: "bar", area: 36, storey: 0, rule: "public", allows: [], key: "works-key" },
        { id: "store", name: "Store", use: "storage", area: 16, storey: 0, rule: "private", allows: ["guard"], key: "" },
      ],
    });
    expect(openKeyed.doors.filter((d) => d.room === "vip-bar")).toHaveLength(1);
    const barOpenings = openKeyed.drawing.walls.flatMap((w) => w.open ?? []);
    expect(barOpenings.filter((o) => o.kind === "gap" && o.wide > 150)).toEqual([]);
  });

  it("avoids zone and door id collisions, orders charges before guards, binds multi-target traps and turns long-room talkers", () => {
    const plan = atoll();
    // 1. Room named <building>-hall and thing named <room>-door must not collide with generated hall/door ids.
    const residence = plan.buildings.find((b) => b.id === "residence")!;
    residence.rooms.push({ id: "residence-hall", name: "Inner Hall", use: "storage", area: 16, storey: 0, rule: "hostile", allows: ["bodyguard"], key: "" });
    plan.things.push({ id: "study-door", name: "Study Door Note", kind: "clue", in: "lobby", by: "", needs: "", does: "", illegal: false, silenced: false, count: 1, says: "Locked." });
    // 2. Bodyguard listed before non-target charge must be emitted after the charge.
    const escort = { ...plan.people.find((p) => p.id === "omar")!, id: "escort", name: "Escort", round: [], carries: [], guards: "clara" };
    plan.people.unshift(escort);
    // 3. Second target sharing drink in private-bar with a story sending them to a second trap.
    const secondTarget = { ...plan.people.find((p) => p.id === "idris")!, id: "nadia", name: "Nadia Vale", round: [{ in: "private-bar", act: "drink" as const, seconds: 40, says: "" }] };
    plan.people.push(secondTarget);
    plan.goals.push({ id: "kill-nadia", say: "Eliminate Nadia Vale", when: "dead:nadia", optional: false });
    plan.things.push({ id: "nadia-glass", name: "Nadia's Glass", kind: "trap", in: "private-bar", by: "drink", needs: "rat-poison", does: "poison", illegal: true, silenced: false, count: 1, says: "" });
    plan.stories.push({ id: "second-toast", name: "Second Toast", steps: [
      { say: "Poison Nadia's glass", when: "used:nadia-glass", who: "nadia", in: "private-bar", act: "drink" },
      { say: "Let her drink", when: "dead:nadia", who: "", in: "", act: "" },
    ] });
    // 4. Two talkers in a room id longer than 29 chars still face each other.
    const longId = "grand-ballroom-north-terrace-veranda";
    plan.buildings.find((b) => b.id === "pavilion")!.rooms.push({ id: longId, name: "Veranda", use: "living", area: 50, storey: 0, rule: "public", allows: [], key: "" });
    plan.people.find((p) => p.id === "clara")!.round.push({ in: longId, act: "talk", seconds: 30, says: "" });
    plan.people.find((p) => p.id === "edwin")!.round.push({ in: longId, act: "talk", seconds: 30, says: "" });

    const { mission } = build(plan);
    expect(checkMission(mission)).toEqual([]);
    expect(mission.people.findIndex((p) => p.id === "clara")).toBeLessThan(mission.people.findIndex((p) => p.id === "escort"));
    const nadiaSpot = mission.people.find((p) => p.id === "nadia")!.route[0]!.spot;
    expect(mission.things.find((t) => t.id === "nadia-glass")!.spot).toBe(nadiaSpot);
    const claraSpot = mission.spots.find((s) => s.id === mission.people.find((p) => p.id === "clara")!.route.at(-1)!.spot)!;
    const edwinSpot = mission.spots.find((s) => s.id === mission.people.find((p) => p.id === "edwin")!.route.at(-1)!.spot)!;
    expect(Math.abs(((claraSpot.yaw - edwinSpot.yaw + 540) % 360) - 180)).toBeGreaterThan(179);
  });

  it("makes the land as large as what stands on it needs, whatever the plan says", () => {
    const sized = (size: number, plan = atoll()) => { plan.land.size = size; return (build(plan).recipe.pieces.find((p) => p.what === "land") as { size: number[] }).size[0]!; };
    expect(sized(200)).toBeGreaterThan(20_000);
    expect(sized(1200)).toBeLessThan(60_000);
  });
  it("leads a path to every place, through none", () => {
    const land = built.recipe.pieces.find((p) => p.what === "land") as { flat: Array<{ at: number[]; size: number[]; yaw: number }>; paths: Array<{ a: number[]; b: number[] }> };
    for (const { a, b } of land.paths) for (const f of land.flat) {
      const t = (-f.yaw * Math.PI) / 180, x = (a[0]! + b[0]!) / 2 - f.at[0]!, y = (a[1]! + b[1]!) / 2 - f.at[1]!;
      expect(Math.abs(x * Math.cos(t) - y * Math.sin(t)) < f.size[0]! / 2 - 300 && Math.abs(x * Math.sin(t) + y * Math.cos(t)) < f.size[1]! / 2 - 300).toBe(false);
    }
  });
});
