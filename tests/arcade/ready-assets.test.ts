import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { lightModel, lightSky, openHdr, packGlb, webGame, type Gltf } from "@zoawu/engine-adapters";
import type { ScanCard } from "@zoawu/providers";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { copied, GameModels, goodsOf, type Stock } from "../../services/local-daemon/src/arcade/models.js";
import { openAlone, takeControl } from "../../services/local-daemon/src/arcade/player.js";
import { openBrowser } from "../../services/local-daemon/src/arcade/tester.js";
import { stockProblems, stockText } from "../../services/local-daemon/src/arcade/writer.js";
import { design } from "../support/arcade.js";

const home = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "zoawu-ready-"))), root = new SafePathBroker(home);
afterAll(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
const there = await openBrowser().then((b) => b.close().then(() => true), () => false);
const card = (id: string, size: number[], tags: string[] = [], parts?: ScanCard["parts"]): ScanCard => ({ id, name: id, about: "", tags, size, whole: size, picture: "", by: [], ...(parts && { parts }) });
const stock: Stock = {
  things: [card("bush", [200, 200, 200]), card("boulder_01", [300, 300, 300]), card("wall_kit", [100, 20, 300], [], [{ name: "a", size: [100, 20, 300] }, { name: "b", size: [200, 20, 300] }]), ...["bench", "lamp", "fence"].map((id) => card(id, [100, 50, 90]))],
  surfaces: [card("gravel", [200, 200], ["terrain"]), card("bricks", [150, 150], ["wall"])], skies: [card("noon_puresky", [], ["pure skies", "clear"]), card("harbour", [], ["urban"])],
};

/** Many leaves of two triangles each on a ball, or one ball of stone, a little uneven. */
function shape(kind: "leaves" | "stone") {
  const points: number[] = [], normals: number[] = [], spots: number[] = [], index: number[] = [];
  if (kind === "leaves") for (let i = 0; i < 9000; i++) {
    const h = 1 - (2 * (i + 0.5)) / 9000, turn = i * 2.4, r = Math.sqrt(1 - h * h), [x, y, z] = [r * Math.cos(turn), 1 + h, r * Math.sin(turn)], first = points.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) { points.push(x + (u - 0.5) * 0.03, y + (v - 0.5) * 0.03, z); normals.push(0, 0, 1); spots.push(u, v); }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  } else {
    const n = 160;
    for (let a = 0; a <= n; a++) for (let b = 0; b <= n; b++) {
      const up = (Math.PI * a) / n, turn = (2 * Math.PI * b) / n, way = [Math.sin(up) * Math.cos(turn), Math.cos(up), Math.sin(up) * Math.sin(turn)], r = 1.5 + 0.04 * Math.sin(turn * 9) * Math.sin(up * 7);
      points.push(way[0]! * r, way[1]! * r + 1.5, way[2]! * r); normals.push(...way); spots.push(b / n, a / n);
      if (a < n && b < n) { const p = a * (n + 1) + b; index.push(p, p + 1, p + n + 1, p + 1, p + n + 2, p + n + 1); }
    }
  }
  return { points, normals, spots, index };
}
function scanOf(kind: "leaves" | "stone") {
  const { points, normals, spots, index } = shape(kind), lists = [new Float32Array(points), new Float32Array(normals), new Float32Array(spots), new Uint32Array(index)].map((l) => Buffer.from(l.buffer)), bin = Buffer.concat(lists);
  let at = 0;
  const gltf = {
    asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], buffers: [{ byteLength: bin.length }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ doubleSided: kind === "leaves", ...(kind === "leaves" && { alphaMode: "BLEND" }), pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ name: "look", uri: "textures/look.jpg", mimeType: "image/jpeg" }],
    accessors: [[3, 5126, "VEC3"], [3, 5126, "VEC3"], [2, 5126, "VEC2"], [1, 5125, "SCALAR"]].map(([wide, componentType, type], i) => ({ bufferView: i, componentType, type, count: lists[i]!.length / 4 / (wide as number) })),
    bufferViews: lists.map((l) => ({ buffer: 0, byteOffset: (at += l.length) - l.length, byteLength: l.length })),
  };
  return { gltf, bin };
}
/** A blue sky, dark below, with a small sun straight up. */
function hdr(): Buffer {
  const [w, h] = [64, 32], rows = Array.from({ length: h }, (_, y) => {
    const of = (x: number) => (y === 0 && x < 64 ? [255, 250, 240, 138] : y < h / 2 ? [60, 90, 160, 128] : [30, 25, 20, 128]);
    return Buffer.concat([Buffer.from([2, 2, 0, w]), ...[0, 1, 2, 3].map((k) => Buffer.from([w, ...Array.from({ length: w }, (_, x) => of(x)[k]!)]))]);
  });
  return Buffer.concat([Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`), ...rows]);
}
const triangles = ({ index }: { index: string }) => Buffer.from(index, "base64").length / 12;
const asked = design({ depth: "3d", shape: "landscape", assets: { things: ["bush", "boulder_01"], surfaces: ["gravel", "bricks"], sky: "noon_puresky" } });

describe("what a deep game is built of", () => {
  it("is told with its names and sizes, and has to be taken", () => {
    const text = stockText(stock), problems = (code: string, assets: typeof asked.assets, must = true) => stockProblems({ code, design: design({ depth: "3d", ...(assets && { assets }) }) }, stock, must);
    for (const word of ["This is a MUST", "bush 2x2x2", "wall_kit: #0 1x3x0.2, #1 2x3x0.2", "gravel", "noon_puresky(clear)", "harbour(urban)"]) expect(text).toContain(word);
    const things = stock.things.map(({ id }) => id), all = `Z.land("gravel"); ${things.map((id) => `Z.model("${id}")`).join("; ")}`, good = { things, surfaces: ["gravel"], sky: "harbour" };
    expect(problems(all, good)).toEqual([]);
    expect(problems("Z.toy('box')", undefined)).toEqual([expect.stringContaining("must be built of the READY ASSETS")]);
    expect(problems("Z.toy('box')", undefined, false)).toEqual([]); // one from before stays as it is
    expect(problems(`${all}; Z.toy("tree"); Z.toy("coin")`, good)).toEqual([expect.stringMatching(/shows tree:/)]);
    expect(problems(`Z.land("gravel"); Z.model("bush")`, { ...good, things: ["bush"] })).toEqual([expect.stringContaining("Only 1 ready things")]);
    expect(problems(`${all}; Z.scatter("grass", [])`, good)).toEqual([expect.stringContaining(`"grass", which is not in the "assets"`)]);
    expect(problems(`${all}; Z.model("boulder_09"); Z.model("wall_kit#7")`, { ...good, things: [...things, "boulder_09", "wall_kit#7"], sky: "nowhere" }).join("\n")).toMatch(/boulder_09[^\n]*boulder_01[\s\S]*wall_kit#7[\s\S]*nowhere/);
    expect(stockProblems({ code: "", design: design({ assets: good }) }, stock, true)).toEqual([expect.stringContaining("flat game")]);
  });

  it("is not asked for in a project that stays on this computer, or without a library", async () => {
    const catalog = vi.fn(async (kind: string) => (kind === "models" ? [...stock.things, card("pine_tree_01", [1, 1, 1])] : kind === "textures" ? stock.surfaces : stock.skies)), bring = vi.fn();
    const of = (privacy: string) => new GameModels({ getProjectPathBroker: () => root, getProject: () => ({ privacy }) } as unknown as ZoawuEngine, { catalog, bring } as never);
    expect(await of("local-only").stock("p")).toBeUndefined();
    expect(catalog).not.toHaveBeenCalled();
    expect((await of("hybrid-consent").stock("p"))!.things.map(({ id }) => id)).toEqual(stock.things.map(({ id }) => id));
    catalog.mockImplementation(async (kind) => (kind === "textures" ? stock.surfaces : []));
    await expect(of("hybrid-consent").stock("p")).rejects.toThrow("Poly Haven");
  });

  it("keeps a crown as full with fewer leaves, and a stone round, near and far", async () => {
    const make = async (kind: "leaves" | "stone") => { const { gltf, bin } = scanOf(kind); gltf.materials[0]!.pbrMetallicRoughness = {} as never; if (kind === "leaves") Object.assign(gltf.materials[0]!, { extras: { holes: 0 } }); return lightModel(packGlb(gltf as unknown as Gltf, bin), { name: kind, triangles: 4000, side: 64, fine: true, shrink: async () => "" }); };
    const leaf = (await make("leaves")).parts[0]!, stone = (await make("stone")).parts[0]!;
    for (const part of [leaf, stone]) { expect(triangles(part)).toBeLessThanOrEqual(4800); expect(triangles(part)).toBeGreaterThan(1500); expect(triangles(part.far!)).toBeLessThan(triangles(part) / 5); }
    const area = ({ points, index }: { points: string; index: string }) => {
      const p = new Float32Array(new Uint8Array(Buffer.from(points, "base64")).buffer), i = new Uint32Array(new Uint8Array(Buffer.from(index, "base64")).buffer), at = (v: number) => [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!] as const;
      let sum = 0; for (let t = 0; t < i.length; t += 3) { const [a, b, c] = [at(i[t]!), at(i[t + 1]!), at(i[t + 2]!)] as const, u = b.map((v, k) => v - a[k]!), w = c.map((v, k) => v - a[k]!); sum += Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!) / 2; } return sum;
    };
    const full = 9000 * 0.03 * 0.03;
    expect(area(leaf) / full).toBeCloseTo(1, 1); expect(area(leaf.far!) / full).toBeGreaterThan(0.7);
    expect(area(stone) / (4 * Math.PI * 1.5 ** 2)).toBeCloseTo(1, 1);
  });

  it("reads a photographed sky, and takes the sun out of its light", async () => {
    expect(openHdr(hdr())).toMatchObject({ width: 64, height: 32 });
    expect(() => openHdr(Buffer.from("no sky"))).toThrow("cannot be read");
    expect(() => openHdr(hdr().subarray(0, 900))).toThrow();
    const types: string[] = [], sky = await lightSky(hdr(), async (_picture, type) => (types.push(type), "data:,"));
    expect(types).toEqual(["image/bmp"]);
    expect(sky.sun.at[1]).toBeGreaterThan(0.99); expect(sky.sun.strength).toBeGreaterThan(0);
    expect(sky.haze).toMatch(/^#[0-9a-f]{6}$/);
    expect(Buffer.from(sky.light, "base64")).toHaveLength(sky.wide * (sky.wide / 2) * 4);
  });
});

const GAME = `
let bush, near, wall, ground;
Zoawu.game({ gravity: 10,
  create({ scene, camera }, Z) {
    camera.position.set(0, 3, 12); camera.lookAt(0, 1, 0);
    ground = Z.land("gravel", { size: [80, 80], height: (x, z) => Math.sin(x * 0.1), over: "bricks", mix: (x) => (Math.abs(x) < 2 ? 1 : 0) }); scene.add(ground); Z.solid(ground, { still: true });
    wall = Z.block("bricks", 4, 2, 0.5); wall.position.set(-4, 0, 0); scene.add(wall); Z.solid(wall, { still: true });
    near = Z.model("boulder_01", 1.5); near.position.set(4, 0.4, 2); scene.add(near);
    bush = Z.scatter("bush", Array.from({ length: 200 }, (_, i) => [(i % 20) * 3 - 30, 0, -Math.floor(i / 20) * 6 - 4, i, 1])); scene.add(bush);
  },
  update() {},
  observe(Z) {
    let drawn = 0, hidden = 0, dense = 0; bush.traverse((n) => { if (!n.isInstancedMesh) return; if (n.visible) { drawn += n.count; if (n.geometry.index.count / 3 > 1200) dense += n.count; } else hidden += n.count; });
    let air = 0, firm = 0; bush.traverse((n) => { if (n.isMesh) n.userData.air ? air++ : firm++; });
    return { drawn, hidden, dense, air, firm, high: near.children[0].scale.y, stands: Z.ray([-4, 5, 0], [0, -1, 0])?.at[1], missing: (() => { try { Z.model("nothing"); } catch (e) { return e.message; } })() };
  },
  bot() { return {}; },
});`;

describe.skipIf(!there)("a deep game of ready things", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await openBrowser();
    const page = await browser.newPage(), jpeg = async (paint: string) => Buffer.from(await page.evaluate(`(async () => { const c = new OffscreenCanvas(256, 256), g = c.getContext("2d"); ${paint}; const b = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg" })).arrayBuffer()); return [...b]; })()`) as number[]);
    const colour = await jpeg(`g.fillStyle = "#4a7a30"; g.fillRect(0, 0, 256, 256)`), holes = await jpeg(`g.fillRect(0, 0, 256, 256); g.fillStyle = "#fff"; g.beginPath(); g.arc(128, 128, 100, 0, 7); g.fill()`), bumps = await jpeg(`g.fillStyle = "#8080ff"; g.fillRect(0, 0, 256, 256)`);
    for (const [id, kind] of [["bush", "leaves"], ["boulder_01", "stone"]] as const) {
      const { gltf, bin } = scanOf(kind), folder = path.join(home, "Scans", id);
      for (const sub of ["textures", "alpha"]) mkdirSync(path.join(folder, sub), { recursive: true });
      writeFileSync(path.join(folder, `${id}.gltf`), JSON.stringify(gltf)); writeFileSync(path.join(folder, `${id}.bin`), bin); writeFileSync(path.join(folder, "textures/look.jpg"), colour);
      if (kind === "leaves") writeFileSync(path.join(folder, "alpha/look.jpg"), holes);
    }
    for (const id of asked.assets!.surfaces) { mkdirSync(path.join(home, "Scans", id), { recursive: true }); for (const [map, bytes] of [["diff", colour], ["nor_dx", bumps], ["arm", colour]] as const) writeFileSync(path.join(home, "Scans", id, `T_${id}_${map}.jpg`), bytes); }
    mkdirSync(path.join(home, "Scans/noon_puresky")); writeFileSync(path.join(home, "Scans/noon_puresky/noon_puresky.hdr"), hdr());
    await page.close();
  }, 60_000);
  afterAll(() => browser?.close());

  it("fetches them once, stands them in the light of its sky, and draws far ones with less", async () => {
    const bring = vi.fn(async () => undefined), engine = { getProjectPathBroker: () => root, getProject: () => ({ privacy: "hybrid-consent" }) } as unknown as ZoawuEngine;
    const game = new GameModels(engine, { catalog: async () => stock.surfaces, bring } as never), goods = await game.copies(root, "p", asked);
    expect(bring).toHaveBeenCalledWith("p", [{ id: "bush", kind: "models" }, { id: "boulder_01", kind: "models" }, { id: "gravel", kind: "textures" }, { id: "bricks", kind: "textures" }, { id: "noon_puresky", kind: "hdris" }], expect.any(Function));
    expect(Object.keys(copied(root)).sort()).toEqual([...goodsOf(asked)].sort());
    expect(goods.models.bush!.parts[0]).toMatchObject({ holes: true, both: true }); expect(goods.surfaces.gravel!.tile).toBe(2);
    await game.copies(root, "p", asked, { fresh: true });
    expect(bring).toHaveBeenCalledTimes(1);

    const page = await browser.newPage({ viewport: { width: 900, height: 600 } }), errors: string[] = [];
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && /THREE|WebGL|shader/i.test(m.text()) && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
    await openAlone(page, await webGame({ ...asked, engines: ["jolt"] }, GAME, path.join(home, "cache"), {}, goods));
    const control = await takeControl(page);
    type Seen = { drawn: number; hidden: number; dense: number; air: number; firm: number; high: number; stands: number; missing: string };
    const until = async (what: (s: Seen) => boolean) => { for (let i = 0; i < 200; i++) { const { seen, faults } = await control.evaluate((c) => c.see()); expect(faults).toEqual([]); const s = JSON.parse(seen ?? "null") as Seen | null; if (s && what(s)) return s; await page.waitForTimeout(60); } throw new Error(`Never came. ${errors.join()}`); };
    await control.evaluate((c) => c.begin());
    const seen = await until((s) => s.dense < 200);
    expect(seen.drawn).toBe(200); // each bush once, near or far
    expect(seen.dense).toBeGreaterThan(0); expect(seen.dense).toBeLessThan(200);
    expect([seen.firm, seen.air > 0]).toEqual([0, true]); // leaves are passed through
    expect(seen.high).toBeCloseTo(0.5, 1); expect(seen.stands).toBeCloseTo(2, 1);
    expect(seen.missing).toContain(`"nothing" is neither`);
    for (let i = 0; i < 3; i++) await control.evaluate((c) => c.begin());
    await until((s) => s.drawn === 200);
    expect(errors).toEqual([]);
  }, 90_000);
});
