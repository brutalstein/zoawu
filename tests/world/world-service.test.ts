import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { WorldRecipeSchema, type WorldPiece, type WorldRecipe } from "@zoawu/contracts";
import { PolicyBroker, SafePathBroker, ZoawuEngine } from "@zoawu/core";
import { EMPTY_WORLD, Library, Live, recipeOf, scanMeasures, startLocalDaemon, type StartedDaemon, type Tools } from "@zoawu/local-daemon";
import { PolyHaven, type ScanCard, type ScanSource } from "@zoawu/providers";
import * as minds from "../../services/local-daemon/src/runtime/minds.js";
import { checkPlace, drawSky, settlePlace } from "../../services/local-daemon/src/world/place.js";
import { studioReleaseBlockers } from "../../packages/core/src/orchestration/release-rights.js";
import type { RunProgram } from "../../services/local-daemon/src/library/maker.js";
import { fakeEditor, testServices } from "../support/doubles.js";
import { twoCubes } from "../support/glb.js";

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
let make: RunProgram;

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
  const library = new Library(engine, { allowed: () => allowed } as unknown as Tools, home, [shelf]);
  daemon = await startLocalDaemon({
    homeDir: home,
    engine,
    services: testServices(engine),
    programs: { openEditor: (input) => ((editorAddress = input.live), fakeEditor(input)), library, bringPlayer: () => undefined, make: (exe, args, signal) => make(exe, args, signal) },
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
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

  it("leaves no partial scan on fetch failure, re-fetches missing files, and records the source license", async () => {
    project("hybrid-consent");
    await call("POST", "", { id: "alley" });
    const { recipe, revision } = (await call("GET", "/alley")).json;

    // 1. If catalog lookup fails during fetch, no partial Scans/<id> files are left behind.
    const failCatalog = vi.spyOn(shelf, "catalog").mockRejectedValueOnce(new Error("catalog offline"));
    recipe.pieces.push(crate);
    const firstSave = (await call("PUT", "/alley", { recipe, revision })).json;
    expect((await until((s) => s.failed.crate)).failed.crate).toContain("catalog offline");
    expect(existsSync(path.join(root, "Scans", "crate"))).toBe(false);
    expect(existsSync(path.join(root, "Scans")) ? readdirSync(path.join(root, "Scans")) : []).toEqual([]);
    failCatalog.mockRestore();

    // 2. Retry succeeds, and deleting an asset file while source.json remains triggers a re-fetch.
    const secondSave = (await call("PUT", "/alley", { recipe, revision: firstSave.revision })).json;
    expect((await until((s) => s.coming.length === 0 && !s.failed.crate)).failed).toEqual({});
    expect(existsSync(path.join(root, "Scans", "crate", "crate.gltf"))).toBe(true);
    const fetchedBefore = shelf.fetched.length;
    rmSync(path.join(root, "Scans", "crate", "crate.gltf"));
    await call("PUT", "/alley", { recipe, revision: secondSave.revision });
    await expect.poll(() => existsSync(path.join(root, "Scans", "crate", "crate.gltf")), { timeout: 5_000 }).toBe(true);
    expect(shelf.fetched.length).toBeGreaterThan(fetchedBefore);

    // 3. Library.fetch records the source's output_license rather than hardcoding "cc0".
    const ccBySource: ScanSource = {
      tool: "ccby-lib",
      manifest: {
        ...shelf.manifest,
        id: "ccby.library",
        provider: "ccby-lib",
        rights: { ...shelf.manifest.rights, output_license: "cc_by", commercial_use: "allowed_with_attribution", attribution_required: true },
      },
      has: (id) => id === "statue",
      page: (id) => `https://example.invalid/${id}`,
      catalog: async () => [{ id: "statue", name: "Statue", about: "", tags: [], size: [50, 50, 120], whole: [50, 50, 120], picture: "", by: ["Sculptor"] }],
      scan: async (_kind, id) => [{ path: `${id}.gltf`, bytes: Buffer.from("{}") }],
    };
    const ccByLib = new Library(engine, { allowed: () => new Set(["ccby-lib"]) } as unknown as Tools, home, [ccBySource]);
    const projectId = base.split("/")[5]!;
    const statueWorld: WorldRecipe = { ...EMPTY_WORLD, pieces: [...EMPTY_WORLD.pieces, { id: "s1", what: "scan", scan: "statue", at: [0, 0, 0] }] };
    ccByLib.want(projectId, statueWorld);
    await expect.poll(() => existsSync(path.join(root, "Scans", "statue", "source.json")), { timeout: 5_000 }).toBe(true);
    expect(JSON.parse(readFileSync(path.join(root, "Scans", "statue", "source.json"), "utf8"))).toMatchObject({
      license: "cc_by",
      by: ["Sculptor"],
      files: ["statue.gltf"],
    });
  });
});

it("asks again when the line is gone for a moment, and says so when it stays gone", async () => {
  let tries = 0, back = 3;
  const shaky: ScanSource = {
    tool: "polyhaven", manifest: shelf.manifest, has: () => true, page: (id) => `https://example.invalid/${id}`, catalog: async () => [],
    scan: async (_kind, id) => {
      if (++tries < back) throw new TypeError("fetch failed");
      return [{ path: `${id}.gltf`, bytes: Buffer.from("{}") }];
    },
  };
  project("hybrid-consent");
  const projectId = base.split("/")[5]!, root_ = engine.getProjectPathBroker(projectId), library = new Library(engine, { allowed: () => allowed } as unknown as Tools, home, [shaky], 1);
  const world = (scan: string): WorldRecipe => ({ ...EMPTY_WORLD, pieces: [{ id: "one", what: "scan", scan, at: [0, 0, 0] }] });
  library.want(projectId, world("lamp"));
  await expect.poll(() => existsSync(path.join(root, "Scans", "lamp", "source.json"))).toBe(true);
  expect(tries).toBe(3);
  [tries, back] = [0, Infinity];
  library.want(projectId, world("chair"));
  await expect.poll(() => library.arriving(root_, world("chair")).failed.chair).toMatch(/cannot be reached. Look at your internet connection/);
  expect([tries, existsSync(path.join(root, "Scans", "chair"))]).toEqual([3, false]);
});

it("asks for the list again when the copy of it cannot be read", async () => {
  const asked = vi.fn(async () => []);
  const source: ScanSource = { ...shelf, tool: "polyhaven", manifest: shelf.manifest, has: () => true, page: (id) => `https://example.invalid/${id}`, catalog: asked, files: async () => [] } as unknown as ScanSource;
  const library = new Library(engine, { allowed: () => new Set(["polyhaven"]) } as unknown as Tools, home, [source]);
  mkdirSync(path.join(home, "library"), { recursive: true });
  writeFileSync(path.join(home, "library", "polyhaven-models-2.json"), "[{");
  expect(await library.catalog("models")).toEqual([]);
  expect(asked).toHaveBeenCalledOnce();
});

it("fetches nothing more into a project that was removed, and begins again when it is back", async () => {
  const held: Array<() => void> = [], asked: string[] = [];
  const slow: ScanSource = {
    ...shelf, tool: "polyhaven", manifest: shelf.manifest, has: () => true, page: (id) => `https://example.invalid/${id}`, catalog: async () => [],
    scan: async (_kind, id) => {
      asked.push(id);
      await new Promise<void>((resolve) => held.push(resolve));
      return [{ path: `${id}.gltf`, bytes: Buffer.from("{}") }];
    },
  };
  project("hybrid-consent");
  const projectId = base.split("/")[5]!, library = new Library(engine, { allowed: () => allowed } as unknown as Tools, home, [slow]);
  const world: WorldRecipe = { ...EMPTY_WORLD, pieces: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, what: "scan" as const, scan: `thing_${i}`, at: [0, 0, 0] as [number, number, number] })) };
  library.want(projectId, world);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  const begun = asked.length;
  expect(begun).toBeLessThan(12);
  library.stop(projectId);
  expect(library.arriving(engine.getProjectPathBroker(projectId), world).coming).toEqual([]);
  held.splice(0).forEach((go) => go());
  await new Promise((r) => setTimeout(r, 50));
  expect([asked.length, existsSync(path.join(root, "Scans"))]).toEqual([begun, false]);
  library.want(projectId, world);
  await expect.poll(() => (held.splice(0).forEach((go) => go()), existsSync(path.join(root, "Scans", "thing_11", "source.json"))), { timeout: 5_000 }).toBe(true);
});

describe("a place from words", () => {
  const things = new Map([["crate", 3]]);
  const surfaces = new Map([["brick", BRICK]]);
  const none = { scan: "", surface: "", x: 0, y: 0, z: 0, yaw: 0, pitch: 0, width: 0, depth: 0, height: 0, lumens: 0, kelvin: 0, reach: 0, source: "", no_shadows: false, loose: false, times: 1, step_x: 0, step_y: 0, step_z: 0 };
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

  it.each(["answer", "failure", "edit"])("checks a drawing and makes one repair request (%s)", async (outcome) => {
    project("local-only");
    await call("POST", "", { id: "alley" });
    const initial = (await call("GET", "/alley")).json;
    initial.recipe.pieces.push({ ...crate, id: "existing", scan: "crate", at: [300, 300, 0] });
    await call("PUT", "/alley", initial);
    const drafted = {
      ...answer,
      name: "Workshop",
      sky: { ...EMPTY_WORLD.sky, sun_height: -25 },
      pieces: [{ ...none, id: "new-crate", kind: "scan", scan: "crate", x: 280, y: -180, z: 9 }],
      remove: [],
    };
    const ask = vi.spyOn(minds, "askJson").mockResolvedValueOnce(drafted);
    const repair = { ...drafted, pieces: [{ ...drafted.pieces[0]!, id: "extra-crate", x: 200, y: 200, z: 0 }], say: "I checked the drawing." };
    if (outcome === "failure") ask.mockRejectedValueOnce(new Error("The mind stopped."));
    else if (outcome === "edit") ask.mockImplementationOnce(async () => {
      const current = (await call("GET", "/alley")).json;
      current.recipe.pieces.find((p: WorldPiece) => p.id === "new-crate").at = [420, -180, 12];
      expect((await call("PUT", "/alley", current)).status).toBe(200);
      return repair;
    });
    else ask.mockResolvedValueOnce(repair);
    expect((await call("POST", "/alley/draw", { ask: "Set the workshop at night." })).status).toBe(202);
    const state = await until((s) => s.drawing?.said !== undefined || s.drawing?.problem);
    expect(state.drawing.problem).toBeUndefined();
    expect(state.drawing.said).toContain("finding");
    expect(state.drawing.said).toContain({
      answer: "I checked the drawing.",
      failure: "repair answer could not be used",
      edit: "place was edited during the repair pass",
    }[outcome]);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1]?.[2].prompt).toContain('"code":"dark"');
    expect(ask.mock.calls[1]?.[2].prompt).not.toContain('"code":"floating"');
    const saved = (await call("GET", "/alley")).json;
    expect(saved.recipe.pieces.find((p: WorldPiece) => p.id === "new-crate").at)
      .toEqual(outcome === "edit" ? [420, -180, 12] : [280, -180, 0]);
    expect(saved.recipe.pieces.some((p: WorldPiece) => p.id === "extra-crate")).toBe(outcome === "answer");
    expect(saved.recipe.review.repaired).toEqual([expect.objectContaining({ code: "floating", repair: { action: "move", at: [280, -180, 0] } })]);
    expect(saved.recipe.review.findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "dark" })]));
    expect(saved.recipe.review.film.marks.length).toBeGreaterThan(0);
    saved.recipe.pieces = saved.recipe.pieces.filter((p: WorldPiece) => p.id !== "new-crate");
    expect((await call("PUT", "/alley", saved)).status).toBe(200);
    expect((await call("GET", "/alley")).json.recipe.review).toBeUndefined();
  });

  it("does not go back to the mind for what was wrong before a change", async () => {
    project("local-only");
    await call("POST", "", { id: "alley" });
    const initial = (await call("GET", "/alley")).json;
    initial.recipe.pieces.push({ ...crate, id: "existing", scan: "crate", at: [300, 300, 60] });
    await call("PUT", "/alley", initial);
    const ask = vi.spyOn(minds, "askJson").mockResolvedValue({ ...answer, pieces: [], remove: [] });
    expect((await call("POST", "/alley/draw", { ask: "Call it Alley." })).status).toBe(202);
    const state = await until((s) => s.drawing?.said !== undefined || s.drawing?.problem);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(state.drawing.said).toContain("existing floats above ground");
  });

  it("lets the light follow the sky, and keeps the numbers somebody set", async () => {
    project();
    await call("POST", "", { id: "alley" });
    const saved = (await call("GET", "/alley")).json;
    saved.recipe.sky = { ...drawSky(EMPTY_WORLD.sky), rain: 1, clouds: 0.2 };
    expect((await call("PUT", "/alley", saved)).status).toBe(200);
    const { sky } = (await call("GET", "/alley")).json.recipe;
    expect(sky).toMatchObject({ rain: 1, clouds: 0.2, wet: 0 });
    expect(sky.lighting.sun_lux).toBeGreaterThan(saved.recipe.sky.lighting.sun_lux);
  });

  it("can reuse an existing engine mesh and its measured bounds", () => {
    const mesh: WorldPiece = { id: "rack", what: "asset", asset: "/Game/Set/SM_Rack", at: [0, 0, 0], bounds: [140, 40, 220] };
    const { recipe, unknown } = recipeOf(place([mesh]), {
      ...answer, remove: [], pieces: [
        { ...none, id: "rack-copy", kind: "asset", scan: "rack", y: 230 },
        { ...none, id: "fake-rack", kind: "asset", scan: "/Game/Elsewhere" },
      ],
    }, things, surfaces);
    expect(recipe.pieces.find((p) => p.id === "rack-copy")).toMatchObject({ asset: mesh.asset, bounds: mesh.bounds, at: [0, 230, 0] });
    expect(unknown).toEqual(["/Game/Elsewhere"]);
  });

  it("ignores malformed or out-of-range streaming partials without losing the final pieces", async () => {
    project("local-only");
    await call("POST", "", { id: "alley" });
    const initial = (await call("GET", "/alley")).json;
    initial.recipe.pieces.push({ ...crate, id: "existing", scan: "crate", at: [300, 300, 0] });
    await call("PUT", "/alley", initial);
    const finalPiece = { ...none, id: "good-crate", kind: "scan" as const, scan: "crate", x: 100, y: 100, z: 0 };
    const finalAnswer = { ...answer, name: "Safe Alley", pieces: [finalPiece], remove: [] };
    const ask = vi.spyOn(minds, "askJson").mockImplementationOnce(async (_s, _m, opts) => {
      opts.heard?.(null);
      opts.heard?.({ pieces: "not-an-array", name: 42 });
      opts.heard?.({
        name: 123,
        sky: { ...EMPTY_WORLD.sky, sun_height: 120 },
        pieces: [{ ...none, id: "bad-box", kind: "box", x: 3e6, width: 100, depth: 100, height: 100 }],
      });
      return finalAnswer;
    }).mockResolvedValueOnce({ ...finalAnswer, pieces: [] });
    expect((await call("POST", "/alley/draw", { ask: "Add a crate." })).status).toBe(202);
    const state = await until((s) => s.drawing?.said !== undefined || s.drawing?.problem);
    expect(state.drawing.problem).toBeUndefined();
    expect(ask).toHaveBeenCalled();
    const saved = (await call("GET", "/alley")).json;
    expect(saved.recipe.pieces.some((p: WorldPiece) => p.id === "good-crate")).toBe(true);
  });
});

const box = (id: string, at: WorldPiece["at"], size: WorldPiece["at"], yaw = 0): WorldPiece =>
  ({ id, what: "shape", shape: "box", at, size, turn: [0, yaw, 0] });
const lit = (id: string, at: WorldPiece["at"], reach = 1500): WorldPiece =>
  ({ id, what: "light", light: "bulb", at, lumens: 1600, reach });
const shelfMeasures = scanMeasures([{ ...CRATE, parts: [{ name: "Crate", size: [60, 40, 35] }, { name: "Tall crate", size: [40, 60, 75] }] }]);
const place = (pieces: WorldPiece[], sun_height = 24): WorldRecipe =>
  ({ ...EMPTY_WORLD, sky: { ...EMPTY_WORLD.sky, sun_height }, pieces: [...EMPTY_WORLD.pieces, ...pieces] });

describe("checking places without an editor", () => {
  it("uses upright turned bounds and scan parts, and snaps only certain support gaps", () => {
    const world = place([
      box("worktable", [250, 50, 0], [120, 100, 80]),
      { id: "lifted-crate", what: "scan", scan: "crate#1", at: [250, 50, 89] },
      { id: "floating-crate", what: "scan", scan: "crate", at: [280, -220, 38] },
      box("bar-a", [400, 0, 0], [220, 14, 50], 45),
      box("bar-b", [378, 22, 0], [220, 14, 50], 45),
      box("bar-c", [420, 20, 0], [220, 14, 50], 45),
    ]);
    const result = settlePlace(world, shelfMeasures, new Set(["lifted-crate", "floating-crate"]));
    expect(result.repaired).toEqual([expect.objectContaining({ pieces: ["lifted-crate", "worktable"], repair: { action: "move", at: [250, 50, 80] } })]);
    expect(settlePlace(result.recipe, shelfMeasures, new Set(["lifted-crate"])).repaired).toEqual([]);
    expect(world.pieces.find((p) => p.id === "lifted-crate")?.at[2]).toBe(89);
    const findings = checkPlace(result.recipe, shelfMeasures).findings;
    expect(findings.filter((p) => p.code === "overlap").map((p) => p.pieces)).toEqual([["bar-a", "bar-c"]]);
    expect(findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "floating", pieces: ["floating-crate", "ground"] })]));
  });

  it("finds a sealed room, a blocked doorway and bad door scale, then finds the opening", () => {
    const walls = [
      box("west-wall", [-240, 0, 0], [20, 480, 300]),
      box("east-wall", [240, 0, 0], [20, 480, 300]),
      box("south-wall", [0, -240, 0], [480, 20, 300]),
    ];
    const sealed = place([...walls, box("north-wall", [0, 240, 0], [480, 20, 300])]);
    expect(checkPlace(sealed, shelfMeasures).findings.map((p) => p.code)).toContain("sealed_room");
    const opening = [...walls, box("north-left", [-160, 240, 0], [160, 20, 300]), box("north-right", [160, 240, 0], [160, 20, 300])];
    const blocked = place([...opening, box("small-door", [0, 240, 0], [55, 12, 145])]);
    expect(checkPlace(blocked, shelfMeasures).findings.map((p) => p.code)).toEqual(expect.arrayContaining(["blocked_way", "scale"]));
    const open = checkPlace(place(opening), shelfMeasures);
    expect(open.findings.map((p) => p.code)).not.toContain("sealed_room");
    expect(open.film.open_floor).toBeGreaterThan(0);
    expect(open.film.floor_rows.some((row) => row.from[1] === 0 && row.from[0] <= 0 && row.to[0] >= 0)).toBe(true);
  });

  it("leaves alone what is built that way: corners, a clock and a door on a wall, a chair under a table", () => {
    const world = place([
      box("back-wall", [0, 300, 0], [600, 20, 300]),
      box("side-wall", [300, 0, 0], [20, 620, 300]),
      box("clock", [0, 286, 200], [30, 6, 30]),
      box("shop-door", [-150, 287, 0], [90, 6, 210]),
      box("table", [100, -200, 0], [160, 90, 75]),
      { id: "chair", what: "asset", asset: "/Game/Set/SM_Chair", at: [100, -170, 0], bounds: [50, 50, 90] },
      { id: "leaning-plank", what: "asset", asset: "/Game/Set/SM_Plank", at: [200, 200, 0], bounds: [20, 4, 200], turn: [15, 0, 0] },
    ]);
    expect(checkPlace(world, shelfMeasures).findings.map((p) => p.code)).toEqual(["sparse"]);
  });

  it("finds supported film marks, clear eye lines and nearby practicals, and checks night light and cost", () => {
    const fixture = box("ceiling-lamp", [90, 0, 245], [44, 44, 20]);
    const light = lit("ceiling-glow", [90, 0, 230], 500);
    const well = checkPlace(place([fixture, light], -25), shelfMeasures);
    expect(well.findings.map((p) => p.code)).not.toContain("dark");
    expect(well.film.marks.slice(0, 2).map((m) => m.lamps)).toEqual([["ceiling-glow"], ["ceiling-glow"]]);
    expect(well.film.sight_lines).toContainEqual({ at: [0, 0, 160], to: [180, 0, 160] });
    const wall = box("divider-wall", [90, 0, 0], [16, 1000, 230]);
    const behind = checkPlace(place([fixture, light, wall], -25), shelfMeasures);
    expect(behind.film.sight_lines).not.toContainEqual({ at: [0, 0, 160], to: [180, 0, 160] });
    const over = checkPlace(place([lit("big-unseen", [2000, 0, 300], 9000)], -25), shelfMeasures);
    expect(over.findings.map((p) => p.code)).toEqual(expect.arrayContaining(["no_source", "dark", "light_budget", "sparse"]));
  });

  it("keeps old skies valid and resolves day, dusk, night and a storm together", () => {
    expect(WorldRecipeSchema.parse(EMPTY_WORLD).sky.lighting).toBeUndefined();
    const sky = { ...EMPTY_WORLD.sky, clouds: 0, fog: 0 };
    const day = drawSky({ ...sky, sun_height: 60 });
    const dusk = drawSky({ ...sky, sun_height: -4 });
    const night = drawSky({ ...sky, sun_height: -25 });
    const storm = drawSky({ ...sky, sun_height: 60, rain: 0.8 });
    expect(day.lighting!.sun_lux).toBeGreaterThan(dusk.lighting!.sun_lux);
    expect(dusk.lighting!.sun_lux).toBeGreaterThan(night.lighting!.sun_lux);
    expect(dusk.lighting!.sun_kelvin).toBeLessThan(day.lighting!.sun_kelvin);
    expect(night.lighting!.moon_lux).toBeGreaterThan(dusk.lighting!.moon_lux);
    expect(night.lighting!.exposure_bias).toBeLessThan(dusk.lighting!.exposure_bias);
    expect(storm).toMatchObject({ wet: 0.8, rain: 0.8 });
    expect(storm.clouds).toBeGreaterThan(0.7);
    expect(storm.fog).toBeGreaterThan(0.25);
    expect(storm.lighting!.sun_lux).toBeLessThan(day.lighting!.sun_lux);
    expect(drawSky(storm)).toEqual(storm);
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

  it("turns away an upgrade after the server closes without crashing", async () => {
    const server = createServer();
    const live = new Live(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    let written = "";
    const fakeSocket = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      end: vi.fn((chunk?: string) => {
        written += chunk ?? "";
      }),
    });
    expect(() =>
      server.emit("upgrade", { headers: { host: "127.0.0.1:0" }, url: "/v1/live/watch/x" }, fakeSocket, Buffer.alloc(0)),
    ).not.toThrow();
    expect(written).toContain("403 Forbidden");
    live.close();
    expect(server.listenerCount("upgrade")).toBe(0);
    await closed;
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
    expect(model).toEqual({ id: "own_my-taxi", name: "My Taxi", size: [400, 100, 100], picture: false, body: null, moves: [] });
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

describe("a model from words or a picture", () => {
  const kit = (id: string, license: string) => {
    const dir = path.join(home, "tools", id);
    mkdirSync(path.join(dir, "models"), { recursive: true });
    for (const file of ["app.exe", "model.gguf"]) writeFileSync(path.join(dir, file), "x");
    writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ name: id, cli: "app.exe", model: id === "shapes" ? "models" : "model.gguf", license }));
  };
  const knock = async (method: string, at = "", body?: object) => {
    const res = await fetch(`${base.replace(/world$/, "models")}${at}`, { method, headers: { authorization: `Bearer ${daemon.token}` }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, json: (await res.json()) as any };
  };
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16)]);
  const none = () => expect.poll(async () => (await knock("GET", "/make")).json.making).toEqual([]);

  it("draws it, shapes it to size, and may be sold", async () => {
    project("local-only");
    expect((await knock("GET", "/make")).json).toEqual({ can: { words: false, picture: false }, making: [] });
    expect((await knock("POST", "/make", { words: "A hydrant", size: 80 })).json.error.message).toMatch(/Install Shapes/);
    kit("shapes", "mit");
    expect((await knock("POST", "/make", { words: "A hydrant", size: 80 })).json.error.message).toMatch(/Install Pictures/);
    kit("pictures", "apache_2_0");
    const ran: string[][] = [];
    make = async (exe, args) => {
      ran.push([path.basename(path.dirname(exe)), ...args]);
      if (exe.includes("pictures")) writeFileSync(args.at(-1)!, PNG);
      else writeFileSync(args[1]!, twoCubes());
    };
    expect((await knock("POST", "/make", { words: "A red hydrant, rusty", size: 80 })).status).toBe(202);
    await none();
    expect(ran.map((r) => [r[0], r[r.indexOf("--res") + 1]])).toEqual([["pictures", "pictures"], ["shapes", "1024"]]);
    expect(ran[0]![ran[0]!.indexOf("--prompt") + 1]).toMatch(/^A red hydrant, rusty\. A single object/);
    expect((await knock("GET")).json.models).toEqual([{ id: "own_a-red-hydrant", name: "A red hydrant", size: [80, 20, 20], picture: true, body: null, moves: [] }]);

    await call("POST", "", { id: "alley", name: "Alley" });
    const { recipe, revision } = (await call("GET", "/alley")).json;
    await call("PUT", "/alley", { revision, recipe: { ...recipe, pieces: [{ id: "hydrant", what: "scan", scan: "own_a-red-hydrant", at: [0, 0, 0] }] } });
    const blockers = () => studioReleaseBlockers(new SafePathBroker(root), new PolicyBroker());
    expect(blockers()).toEqual([]);
    writeFileSync(path.join(root, "Scans/own_a-red-hydrant/own_a-red-hydrant.bin"), "somebody else's");
    expect(blockers()).toEqual([expect.stringContaining("own_a-red-hydrant")]);
  });

  it("takes a picture of the person's own, whose rights it does not know, and stops when asked", async () => {
    project("local-only");
    kit("shapes", "mit");
    make = async (_, args) => writeFileSync(args[1]!, twoCubes());
    expect((await knock("POST", "/make", { words: "Vase", size: 30, picture: Buffer.from("GIF89a not a picture").toString("base64") })).json.error.message).toMatch(/PNG or a JPEG/);
    await knock("POST", "/make", { words: "Vase", size: 30, picture: PNG.toString("base64") });
    await none();
    expect(JSON.parse(readFileSync(path.join(root, "Scans/own_vase/source.json"), "utf8"))).toMatchObject({ source: "own file", license: "unknown" });

    make = async () => { throw new Error("Cannot open C:\\Users\\somebody\\model.gguf"); };
    await knock("POST", "/make", { words: "Bowl", size: 30, picture: PNG.toString("base64") });
    await expect.poll(async () => (await knock("GET", "/make")).json.making[0]?.problem).toBe("Cannot open model.gguf");
    await knock("DELETE", `/make/${(await knock("GET", "/make")).json.making[0].id}`);

    make = (_exe, _args, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    const { making } = (await knock("POST", "/make", { words: "Lamp", size: 30, picture: PNG.toString("base64") })).json;
    await knock("POST", "/make", { words: "Chair", size: 90, picture: PNG.toString("base64") });
    expect((await knock("GET", "/make")).json.making.map((m: any) => [m.name, m.now])).toEqual([["Lamp", "shape"], ["Chair", "waits"]]);
    await knock("DELETE", `/make/${making.id}`);
    await expect.poll(async () => (await knock("GET", "/make")).json.making.map((m: any) => m.now)).toEqual(["shape"]);
  });
});
