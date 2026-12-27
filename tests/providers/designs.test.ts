import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PolicyBroker, SafePathBroker, ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { MINDS } from "@zoawu/engine-adapters";
import { MindProvider } from "@zoawu/providers";
import { studioReleaseBlockers } from "../../packages/core/src/orchestration/release-rights.js";
import { cardIn, type RunProgram } from "../../services/local-daemon/src/library/maker.js";
import { fakeEditor, testServices } from "../support/doubles.js";
import { cubeGlb } from "../support/glb.js";

const png = (mark: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16, mark)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]).toString("base64");

let home: string, root: string, engine: ZoawuEngine, daemon: StartedDaemon, project: string, make: RunProgram, ran: string[][], thinks: (prompt: string) => string, artist: (prompt: string) => Promise<Buffer>;

const ask = async (method: string, at: string, body?: object) => {
  const res = await fetch(`${daemon.url}/v1/projects/${project}${at}`, { method, headers: { authorization: `Bearer ${daemon.token}` }, ...(body && { body: JSON.stringify(body) }) });
  return { status: res.status, json: (res.headers.get("content-type")?.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer())) as any };
};
const kit = (id: "pictures" | "shapes", license: string, more: string[] = []) => {
  const dir = path.join(home, "tools", id);
  mkdirSync(path.join(dir, "models"), { recursive: true });
  for (const file of ["app.exe", "model.gguf", ...more]) writeFileSync(path.join(dir, file), "x");
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ name: id, cli: "app.exe", model: id === "shapes" ? "models" : "model.gguf", license }));
};
const design = async () => (await ask("GET", "/designs")).json.designs[0];
const rests = () => expect.poll(async () => (await design()).work, { timeout: 5_000 }).toBeUndefined();
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]!;

beforeEach(async () => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-designs-"));
  root = path.join(home, "game");
  mkdirSync(root);
  writeFileSync(path.join(root, "Game.uproject"), "{}");
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
  const services = testServices(engine, home, [{ id: "claude", name: "Claude", group: "mind", does: "Works.", get: "https://example.com", sends: "Your words.", probe: async () => ({ state: "ready" }) }, { id: "agy", name: "Antigravity", group: "make", does: "Draws.", get: "https://example.com", sends: "Your words.", probe: async () => ({ state: "ready" }) }]);
  thinks = () => "{}";
  services.providers.register(new MindProvider(MINDS.find((m) => m.tool === "claude")!, async (_mind, prompt) => thinks(prompt)));
  ran = [];
  let pictures = 0;
  make = async (exe, args) => {
    ran.push(args);
    if (exe.includes("pictures")) writeFileSync(after(args, "--output"), png(++pictures));
    else writeFileSync(args[1]!, cubeGlb());
  };
  daemon = await startLocalDaemon({ homeDir: home, engine, services, programs: { openEditor: fakeEditor, bringPlayer: () => undefined, make: (...all) => make(...all), artist: (_artist, prompt) => artist(prompt) } });
  project = engine.adoptProject({ name: "Designs", root_path: root, engine: { id: "unreal", version: "5.9" }, privacy: "hybrid-consent", budget: { currency: "USD", max_micros: 0 } }).project_id;
});
afterEach(async () => {
  await daemon.close();
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("a thing that is designed in Create", () => {
  it("is drawn, changed where the person painted, made into a model, and may be sold", async () => {
    expect((await ask("POST", "/designs", { words: "A brass lamp", size: 40 })).json.error.message).toMatch(/Install Pictures/);
    kit("pictures", "apache_2_0", ["changes.gguf"]);
    kit("shapes", "mit");
    const made = await ask("POST", "/designs", { words: "A brass lamp, old", size: 40 });
    expect([made.status, made.json.id]).toEqual([201, "a-brass-lamp"]);
    await rests();
    expect(after(ran[0]!, "--prompt")).toMatch(/^A brass lamp, old\. A single object/);

    // Only the painted part may change, and the program sees the whole of it.
    await ask("POST", "/designs/a-brass-lamp/change", { from: 1, words: "a green glass shade", mask: png(9).toString("base64") });
    await rests();
    expect(after(ran[1]!, "--diffusion-model")).toMatch(/changes\.gguf$/);
    expect(after(ran[1]!, "--ref-image")).toBe(after(ran[1]!, "--init-img"));
    expect(ran[1]).toContain("--mask");
    // Without room kept free, a card of 8 GB overflows here.
    expect(after(ran[1]!, "--max-vram")).toBe("-3");
    expect(after(ran[1]!, "--prompt")).toMatch(/^a green glass shade\. Keep everything else/);
    // Without paint the whole picture is there to be changed.
    await ask("POST", "/designs/a-brass-lamp/change", { from: 1, words: "in iron" });
    await rests();
    expect(ran[2]).not.toContain("--mask");
    expect((await design()).steps.map((s: any) => [s.n, s.from, s.words])).toEqual([[1, undefined, "A brass lamp, old"], [2, 1, "a green glass shade"], [3, 1, "in iron"]]);
    expect((await ask("GET", "/designs/a-brass-lamp/pictures/2")).json).toEqual(png(2));

    for (const _ of [1, 2]) {
      await ask("POST", "/designs/a-brass-lamp/shape", { from: 2, size: 40 });
      await rests();
    }
    // Another try is another roll of the dice, and never the same model again.
    expect(after(ran[3]!, "--seed")).not.toBe(after(ran[4]!, "--seed"));
    const [first] = (await design()).steps[1].models;
    expect(first).toBe("own_a-brass-lamp");
    expect(JSON.parse(readFileSync(path.join(root, `Scans/${first}/source.json`), "utf8"))).toMatchObject({ source: "made here", license: "apache_2_0", by: ["pictures", "shapes"] });

    const { json: wide } = await ask("POST", "/designs/a-brass-lamp/size", { model: first, size: [80, 40, 20] });
    expect(wide.model).not.toBe(first);
    const { json: taller } = await ask("POST", "/designs/a-brass-lamp/size", { model: first, size: [40, 40, 90] });
    const sizes = Object.fromEntries((await ask("GET", "/models")).json.models.map((m: any) => [m.id, m.size]));
    expect([sizes[first], sizes[wide.model], sizes[taller.model]]).toEqual([[40, 40, 40], [80, 40, 20], [40, 40, 90]]);

    // As one file it is a model that can be brought anywhere, here too.
    const glb = (await ask("GET", `/models/${wide.model}/glb`)).json as Buffer;
    expect(glb.readUInt32LE(8)).toBe(glb.length);

    const { recipe, revision } = await place([{ id: "lamp", what: "scan", scan: wide.model, at: [0, 0, 0] }]);
    expect(revision).toBeTruthy();
    expect(recipe.pieces).toHaveLength(1);
    expect(studioReleaseBlockers(new SafePathBroker(root), new PolicyBroker())).toEqual([]);
  });

  it("does not call its own what began with a picture of the person", async () => {
    kit("pictures", "apache_2_0", ["changes.gguf"]);
    kit("shapes", "mit");
    await ask("POST", "/designs", { words: "Vase", size: 30, picture: JPEG });
    await ask("POST", "/designs/vase/change", { from: 1, words: "in blue" });
    await rests();
    await ask("POST", "/designs/vase/shape", { from: 2, size: 30 });
    await rests();
    const { json } = await ask("POST", "/designs/vase/size", { model: "own_vase", size: [10, 10, 10] });
    for (const id of ["own_vase", json.model]) expect(JSON.parse(readFileSync(path.join(root, `Scans/${id}/source.json`), "utf8"))).toMatchObject({ source: "own file", license: "unknown" });

    // Its name is free after it is removed. The next one of that name belongs only to the picture it is made of.
    for (const id of ["own_vase", json.model]) expect((await ask("POST", "/trash", { what: "model", of: id })).status).toBeLessThan(300);
    await ask("POST", "/designs/vase/shape", { from: 1, size: 30 });
    await rests();
    expect((await design()).steps.map((s: any) => s.models)).toEqual([["own_vase"], [json.model]]);
  });

  it("asks a mind for the best words, and takes the person's own when it has none", async () => {
    kit("pictures", "apache_2_0", ["changes.gguf"]);
    // It is off: nothing is sent, and the picture is drawn all the same.
    await ask("POST", "/designs", { words: "Eski bir fener", size: 40, tool: "claude" });
    await rests();
    expect(after(ran[0]!, "--prompt")).toMatch(/^Eski bir fener\./);
    await fetch(`${daemon.url}/v1/tools/claude/allow`, { method: "POST", headers: { authorization: `Bearer ${daemon.token}` }, body: JSON.stringify({ on: true }) });
    thinks = (prompt) => JSON.stringify({ words: prompt.includes("Eski bir fener") ? "An old iron lantern with four panes" : "?" });
    await ask("POST", "/designs/eski-bir-fener/draw", { tool: "claude" });
    await rests();
    expect(after(ran[1]!, "--prompt")).toMatch(/^An old iron lantern with four panes\./);
    expect((await design()).steps.at(-1).words).toBe("Eski bir fener");
  });

  const allow = (tool: string) => fetch(`${daemon.url}/v1/tools/${tool}/allow`, { method: "POST", headers: { authorization: `Bearer ${daemon.token}` }, body: JSON.stringify({ on: true }) });
  const origin = (id: string) => JSON.parse(readFileSync(path.join(root, `Scans/${id}/source.json`), "utf8"));

  it("becomes a model from words alone, in one go", async () => {
    kit("pictures", "apache_2_0");
    expect((await ask("POST", "/designs", { words: "A chest", size: 60, make: true })).json.error.message).toMatch(/Install Shapes/);
    expect((await ask("GET", "/designs")).json.designs).toEqual([]);
    kit("shapes", "mit");
    const turns: unknown[] = [], plain = make;
    make = async (...all) => {
      turns.push((await design()).work.turn);
      await plain(...all);
    };
    await ask("POST", "/designs", { words: "A chest", size: 60, make: true });
    await rests();
    expect(turns).toEqual([[1, 2], [2, 2]]);
    expect((await design()).steps).toMatchObject([{ n: 1, free: true, by: ["pictures"], models: ["own_a-chest"] }]);
    expect(after(ran[1]!, "--res")).toBe("1024");
  });

  it("lets a subscription draw only when it is on, and claims nothing for a release", async () => {
    kit("shapes", "mit");
    const asked: string[] = [];
    artist = async (prompt) => (asked.push(prompt), png(7));
    const wish = { words: "A chest", size: 60, make: true, artist: "agy" };
    expect((await ask("POST", "/designs", wish)).json.error.code).toBe("TOOL_OFF");
    expect((await ask("POST", "/designs", { ...wish, artist: "nobody" })).json.error.code).toBe("ARTIST_UNKNOWN");
    expect(asked).toEqual([]);
    await allow("agy");
    await ask("POST", "/designs", wish);
    await rests();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/run no commands[^]*A chest\. A single object/);
    expect((await design()).steps).toMatchObject([{ own: false, free: false, by: ["Antigravity"], models: ["own_a-chest"] }]);
    expect(origin("own_a-chest")).toMatchObject({ source: "own file", license: "unknown" });

    // It has nothing left: this computer draws instead, when it can, and the picture says so.
    artist = async () => { throw new Error("Antigravity did not draw it: its plan has no pictures left for now."); };
    await ask("POST", "/designs/a-chest/draw", { artist: "agy" });
    await expect.poll(async () => (await design()).work?.problem).toMatch(/no pictures left/);
    kit("pictures", "apache_2_0");
    await ask("POST", "/designs/a-chest/draw", { artist: "agy" });
    await rests();
    expect((await design()).steps.at(-1)).toMatchObject({ free: true, by: ["pictures"] });
  });

  it("never sends words away from a game that stays on this computer", async () => {
    kit("shapes", "mit");
    await allow("agy");
    artist = async () => expect.unreachable();
    const quiet = path.join(home, "quiet");
    mkdirSync(quiet);
    writeFileSync(path.join(quiet, "Quiet.uproject"), "{}");
    project = engine.adoptProject({ name: "Quiet", root_path: quiet, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
    expect((await ask("POST", "/designs", { words: "A chest", size: 60, artist: "agy" })).json.error.code).toBe("PROJECT_LOCAL");
  });

  it("takes a photo out of its background before the model, and keeps the photo", async () => {
    kit("pictures", "apache_2_0", ["changes.gguf"]);
    kit("shapes", "mit");
    await ask("POST", "/designs", { words: "Car", size: 400, picture: JPEG, make: true });
    await rests();
    expect(after(ran[0]!, "--prompt")).toMatch(/^Show only the main object/);
    expect((await design()).steps).toMatchObject([{ n: 1, own: true, models: [] }, { n: 2, from: 1, own: true, free: false, models: ["own_car"] }]);
    // Whoever likes the photo as it is may say so.
    await ask("POST", "/designs/car/shape", { from: 1, size: 400 });
    await rests();
    expect(ran).toHaveLength(3);
  });

  it("takes less detail when the card cannot hold the highest", async () => {
    kit("shapes", "mit");
    const plain = make;
    make = async (exe, args, ...rest) => {
      if (after(args, "--atlas") === "4096") {
        ran.push(args);
        throw new Error("out of memory");
      }
      await plain(exe, args, ...rest);
    };
    await ask("POST", "/designs", { words: "Vase", size: 30, picture: JPEG, make: true, detail: "best" });
    await rests();
    expect(ran.map((args) => after(args, "--atlas"))).toEqual(["4096", "2048"]);
    expect((await design()).steps[0].models).toEqual(["own_vase"]);
  });

  it("says what stopped it, stops when asked, and does one thing at a time", async () => {
    kit("pictures", "apache_2_0");
    make = async () => { throw new Error("Cannot open C:\\Users\\somebody\\model.gguf"); };
    await ask("POST", "/designs", { words: "Bowl", size: 30 });
    await expect.poll(async () => (await design()).work?.problem).toBe("Cannot open model.gguf");
    make = (_exe, _args, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    await ask("POST", "/designs/bowl/draw", {});
    expect((await ask("POST", "/designs/bowl/draw", {})).json.error.code).toBe("DESIGN_BUSY");
    await ask("POST", "/designs/bowl/stop", {});
    expect((await design()).work).toBeUndefined();
    // An older kit cannot change pictures, and says what helps.
    await ask("POST", "/designs", { words: "Cup", size: 10, picture: JPEG });
    expect((await ask("GET", "/designs")).json.can).toEqual({ draw: true, change: false, shape: false });
    expect((await ask("POST", "/designs/cup/change", { from: 1, words: "in red" })).json.error.message).toMatch(/install it again/);
    expect((await ask("POST", "/designs/cup/shape", { from: 1, size: 10 })).json.error.message).toMatch(/Install Shapes/);
    expect((await ask("POST", "/designs/nobody/draw", {})).status).toBe(404);
  });

  it("is taken out and brought back, and one that is broken hides no other", async () => {
    await ask("POST", "/designs", { words: "Cup", size: 10, picture: JPEG });
    await ask("POST", "/designs", { words: "Jug", size: 10, picture: JPEG });
    writeFileSync(path.join(root, "designs/jug/design.json"), "{");
    expect((await ask("GET", "/designs")).json.designs.map((d: any) => d.id)).toEqual(["cup"]);
    const { json } = await ask("POST", "/trash", { what: "design", of: "cup" });
    expect(json.removed.name).toBe("Cup");
    expect(existsSync(path.join(root, "designs/cup"))).toBe(false);
    await ask("POST", `/trash/${json.removed.id}`);
    expect((await design()).id).toBe("cup");
  });
});

async function place(pieces: object[]) {
  await ask("POST", "/world", { id: "room", name: "Room" });
  const { recipe, revision } = (await ask("GET", "/world/room")).json;
  await ask("PUT", "/world/room", { revision, recipe: { ...recipe, pieces } });
  return (await ask("GET", "/world/room")).json;
}

describe("the graphics card for shapes", () => {
  const card = (n: number, name: string, uma: number) => `ggml_vulkan: ${n} = ${name} | uma: ${uma} | fp16: 1 | bf16: 0`;
  it("is the one with memory of its own, wherever it stands in the list", () => {
    expect(cardIn(["ggml_vulkan: Found 2 Vulkan devices:", card(0, "NVIDIA GeForce (NVIDIA)", 0), card(1, "AMD Radeon 610M", 1)].join("\r\n"))).toBe("0");
    expect(cardIn([card(0, "Intel UHD", 1), card(1, "AMD RX", 0)].join("\n"))).toBe("1");
    expect(cardIn(card(0, "Intel UHD", 1))).toBeUndefined();
  });
});
