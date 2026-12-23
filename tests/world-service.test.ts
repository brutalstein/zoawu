import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { ZoawuEngine } from "@zoawu/core";
import { EMPTY_WORLD, Library, recipeOf, startLocalDaemon, type StartedDaemon, type Tools } from "@zoawu/local-daemon";
import { PolyHaven, type ScanCard } from "@zoawu/providers";
import { fakeEditor, testServices } from "./support/doubles.js";

const CRATE: ScanCard = { id: "crate", name: "Crate", about: "", tags: ["wood"], size: [60, 40, 35], whole: [60, 40, 35], picture: "", by: ["Ann"] };
const BRICK: ScanCard = { id: "brick", name: "Brick", about: "", tags: [], size: [250, 250], whole: [250, 250], picture: "", by: [] };
class Shelf extends PolyHaven {
  fetched: string[] = [];
  override async catalog(kind: string) {
    return kind === "models" ? [CRATE] : [BRICK];
  }
  override async scan(kind: string, id: string) {
    this.fetched.push(`${kind}/${id}`);
    if (id === "gone") throw new Error("not in the library");
    return [{ path: `${id}.gltf`, bytes: Buffer.from("{}") }, { path: "textures/a.jpg", bytes: Buffer.from("a") }];
  }
}

let home: string;
let root: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let base: string;
let shelf: Shelf;
let allowed: Set<string>;
let editorAddress: string;

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${route.startsWith("/v1") ? daemon.url : base}${route}`, {
    method,
    headers: { authorization: `Bearer ${daemon.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as any };
}
async function until(check: (state: any) => boolean, id = "alley") {
  for (let i = 0; i < 200; i++) {
    const { json } = await call("GET", `/${id}/state`);
    if (check(json)) return json;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("The state never came.");
}
function project(privacy: "local-only" | "hybrid-consent") {
  const { project_id } = engine.adoptProject({
    name: "World test",
    root_path: root,
    engine: { id: "unreal", version: "5.9" },
    privacy,
    budget: { currency: "USD", max_micros: 0 },
  });
  base = `${daemon.url}/v1/projects/${project_id}/world`;
}

beforeEach(async () => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-world-"));
  root = path.join(home, "game");
  mkdirSync(root);
  writeFileSync(path.join(root, "Game.uproject"), "{}");
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
  base = "";
  shelf = new Shelf();
  allowed = new Set(["polyhaven"]);
  const library = new Library(engine, { allowed: () => allowed } as unknown as Tools, home, shelf);
  daemon = await startLocalDaemon({
    homeDir: home,
    engine,
    services: testServices(engine),
    programs: { openEditor: (input) => ((editorAddress = input.live), fakeEditor(input)), library, bringPlayer: () => undefined },
  });
});
afterEach(async () => {
  if (base) {
    await call("POST", "/alley/close");
    await until((s) => s.status !== "closing");
  }
  await daemon.close();
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const crate = { id: "crate-1", what: "scan", scan: "crate#1", at: [0, 0, 0] };

describe("a place, from the panel to the editor", () => {
  it("is made, opened, changed, and gets the scans that it wants", async () => {
    project("hybrid-consent");
    expect((await call("POST", "", { id: "alley", name: "Back alley" })).status).toBe(201);
    expect((await call("POST", "", { id: "alley" })).json.error.code).toBe("WORLD_EXISTS");
    expect((await call("GET", "")).json).toEqual({ stage: true, places: [{ id: "alley", name: "Back alley", open: false }] });
    expect((await call("POST", "/alley/desk", { play: true })).status).toBe(409);

    await call("POST", "/alley/open");
    await until((s) => s.status === "ready");
    const { recipe, revision } = (await call("GET", "/alley")).json;
    recipe.pieces.push(crate, { id: "wall", what: "shape", shape: "box", size: [400, 20, 300], at: [0, 200, 0], surface: "brick" });
    expect((await call("PUT", "/alley", { recipe, revision })).status).toBe(200);
    expect((await call("PUT", "/alley", { recipe, revision })).json.error.code).toBe("WORLD_CHANGED");
    expect((await until((s) => s.coming.length === 0)).failed).toEqual({});
    expect(shelf.fetched.sort()).toEqual(["models/crate", "textures/brick"]);
    expect(JSON.parse(readFileSync(path.join(root, "Scans", "crate", "source.json"), "utf8"))).toMatchObject({ license: "cc0", by: ["Ann"] });

    await call("POST", "/alley/desk", { make: { front: 5 } });
    await call("POST", "/alley/desk", { play: true });
    expect((await until((s) => s.asked?.play)).asked).toMatchObject({ make: { front: 5 }, play: true });
  });

  it("fetches nothing for a game that stays on this computer, or with the library off, and says why", async () => {
    project("local-only");
    await call("POST", "", { id: "alley" });
    const { recipe, revision } = (await call("GET", "/alley")).json;
    recipe.pieces.push(crate);
    const saved = (await call("PUT", "/alley", { recipe, revision })).json;
    expect((await until((s) => s.failed.crate)).failed.crate).toContain("stay on this computer");
    allowed.clear();
    await call("PUT", "/alley", { recipe, revision: saved.revision });
    expect((await until((s) => s.failed.crate?.includes("Turn it on"))).coming).toEqual([]);
    expect(shelf.fetched).toEqual([]);
    expect(existsSync(path.join(root, "Scans"))).toBe(false);
  });

  it("refuses recipes that reach out of the project, and two pieces of one name", async () => {
    project("hybrid-consent");
    await call("POST", "", { id: "alley" });
    const { recipe, revision } = (await call("GET", "/alley")).json;
    for (const bad of [{ ...crate, scan: "../../x" }, { ...crate, what: "asset", asset: "/Engine/x" }, { ...crate, id: "ground" }, { ...crate, at: [0, 0, 9e9] }]) {
      expect((await call("PUT", "/alley", { recipe: { ...recipe, pieces: [...recipe.pieces, bad] }, revision })).status).toBe(400);
    }
    expect((await call("GET", `/alley/file/${encodeURIComponent("../../../../x.png")}`)).status).toBe(403);
  });
});

describe("a place from words", () => {
  const things = new Map([["crate", 3]]);
  const surfaces = new Map([["brick", BRICK]]);
  const none = { scan: "", surface: "", x: 0, y: 0, z: 0, yaw: 0, pitch: 0, width: 0, depth: 0, height: 0, lumens: 0, kelvin: 0, loose: false, times: 1, step_x: 0, step_y: 0, step_z: 0 };
  const answer = {
    say: "Done.",
    name: "Alley",
    sky: { ...EMPTY_WORLD.sky, wet: 1.4 },
    pieces: [
      { ...none, id: "Wall A", kind: "box" as const, surface: "brick", width: 300, depth: 20, height: 400, times: 3, step_x: 300 },
      { ...none, id: "crate", kind: "scan" as const, scan: "crate#2", x: 50, yaw: 12 },
      { ...none, id: "crate-b", kind: "scan" as const, scan: "crate#3" },
      { ...none, id: "dream", kind: "scan" as const, scan: "flying_car" },
      { ...none, id: "door", kind: "start" as const, z: 100 },
      { ...none, id: "lamp", kind: "bulb" as const, z: 400, lumens: 4000, kelvin: 2400 },
    ],
    remove: ["ground"],
    view: { x: 1, y: 2, z: 3, to_x: 4, to_y: 5, to_z: 6 },
  };

  it("becomes a recipe: rows are laid out, one start is left, and what no library has is named", () => {
    const { recipe, unknown } = recipeOf(EMPTY_WORLD, answer, things, surfaces);
    expect(recipe.pieces.map((p) => p.id)).toEqual(["wall-a-1", "wall-a-2", "wall-a-3", "crate", "door", "lamp"]);
    expect(recipe.pieces[2]).toMatchObject({ at: [600, 0, 0], surface: "brick", tile: 250 });
    expect(recipe.pieces[3]).toMatchObject({ scan: "crate#2", turn: [0, 12, 0] });
    expect(recipe.sky.wet).toBe(1);
    expect(unknown).toEqual(["crate#3", "flying_car"]);
  });
});

describe("the live picture", () => {
  const open = (url: string, origin?: string) =>
    new Promise<WebSocket | number>((resolve) => {
      const ws = new WebSocket(url, origin ? { origin } : {});
      ws.once("open", () => resolve(ws));
      ws.once("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
    });
  const heard = (ws: WebSocket, type: string) =>
    new Promise<any>((resolve) =>
      ws.on("message", (data) => {
        const message = JSON.parse(String(data));
        if (message.type === type) resolve(message);
      }),
    );

  it("brings editor and page together, and lets in no other page", async () => {
    project("hybrid-consent");
    const { address, on } = (await call("GET", "/v1/live")).json;
    expect(on).toBe(false);
    expect((await fetch(`${daemon.url}/v1/live`)).status).toBe(401);
    expect(await open(address, "https://evil.example")).toBe(403);
    expect(await open(address)).toBe(403);
    expect(await open(`${address}x`, daemon.url)).toBe(403);
    // An address that is none is turned away, and does not end the daemon.
    const odd = await new Promise((resolve) => {
      const { port } = new URL(daemon.url);
      const req = request({ host: "127.0.0.1", port, path: "//", headers: { connection: "Upgrade", upgrade: "websocket" } }, (res) => resolve(res.resume().statusCode));
      req.on("error", resolve).end();
    });
    expect(odd).toBe(403);

    await call("POST", "", { id: "alley" });
    await call("POST", "/alley/open");
    const editor = (await open(editorAddress)) as WebSocket;
    editor.send(JSON.stringify({ type: "endpointId", id: "Editor" }));
    await heard(editor, "endpointIdConfirm");
    // The editor draws at rest until a page looks at it.
    const watched = () => JSON.parse(readFileSync(path.join(root, "Saved", "zoawu-watched.json"), "utf8")) as boolean;
    expect(watched()).toBe(false);
    const page = (await open(address, daemon.url)) as WebSocket;
    expect(watched()).toBe(true);
    const list = heard(page, "streamerList");
    page.send(JSON.stringify({ type: "listStreamers" }));
    expect((await list).ids).toEqual(["Editor"]);
    const joined = heard(editor, "playerConnected");
    page.send(JSON.stringify({ type: "subscribe", streamerId: "Editor" }));
    const { playerId } = await joined;
    const offer = heard(page, "offer");
    editor.send(JSON.stringify({ type: "offer", playerId, sdp: "x" }));
    expect((await offer).sdp).toBe("x");
    const left = heard(editor, "playerDisconnected");
    page.close();
    expect((await left).playerId).toBe(playerId);
    expect(watched()).toBe(false);
    editor.close();
  });

  it("takes in a model of the person's own, once, and asks nobody outside for it", async () => {
    project("local-only");
    const models = base.replace(/world$/, "models");
    const bring = async (name: string, body: Uint8Array) => {
      const res = await fetch(`${models}?name=${encodeURIComponent(name)}`, { method: "POST", headers: { authorization: `Bearer ${daemon.token}` }, body });
      return { status: res.status, json: (await res.json()) as any };
    };
    const glb = twoCubes();
    const { model } = (await bring("My_Taxi.glb", glb)).json;
    // Two bodies that stand apart are one thing: it is one file of one person.
    expect(model).toEqual({ id: "own_my-taxi", name: "My Taxi", size: [400, 100, 100], picture: false });
    expect((await bring("other name", glb)).json.model.id).toBe("own_other-name");
    expect((await bring("My Taxi", glb)).json.model.id).toBe("own_my-taxi");
    expect(JSON.parse(readFileSync(path.join(root, "Scans/own_my-taxi/own_my-taxi.gltf"), "utf8")).buffers[0].uri).toBe("own_my-taxi.bin");
    expect(JSON.parse(readFileSync(path.join(root, "Scans/own_my-taxi/source.json"), "utf8")).license).toBe("unknown");

    expect((await bring("x", Buffer.from("PK not a model, not at all"))).json.error.message).toMatch(/not a \.glb/);
    expect((await bring("x", glb.subarray(0, glb.length - 40))).json.error.message).toMatch(/ends in the middle/);

    const picture = `${models}/own_my-taxi/picture`;
    const headers = { authorization: `Bearer ${daemon.token}` };
    expect((await fetch(picture, { method: "PUT", headers, body: "<svg/>" })).status).toBe(400);
    expect((await fetch(picture, { method: "PUT", headers, body: "RIFF1234WEBPVP8 " })).status).toBe(200);
    expect((await fetch(picture, { headers })).headers.get("content-type")).toBe("image/webp");
    expect((await fetch(`${models}/own_none/picture`, { headers })).status).toBeGreaterThanOrEqual(400);

    await call("POST", "", { id: "alley", name: "Alley" });
    const { recipe, revision } = (await call("GET", "/alley")).json;
    await call("PUT", "/alley", { revision, recipe: { ...recipe, pieces: [{ id: "taxi", what: "scan", scan: "own_my-taxi", at: [0, 0, 0], size: 2 }] } });
    const { json } = await call("GET", "/alley/state");
    expect([json.coming, json.failed, shelf.fetched]).toEqual([[], {}, []]);
  });
});

/** Two cubes of a metre, three metres apart, as one .glb. */
function twoCubes(): Buffer {
  const points = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((c) => [0, 1, 2].map((i) => ((c >> i) & 1 ? 0.5 : -0.5)));
  const bin = Buffer.alloc(96);
  points.forEach((n, i) => bin.writeFloatLE(n, i * 4));
  const text = JSON.stringify({
    asset: { version: "2.0" },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0, translation: [3, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }],
    bufferViews: [{ buffer: 0, byteLength: 96 }],
    buffers: [{ byteLength: 96 }],
  });
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([head(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, head(bin.length, 0x004e4942), bin]);
}
