import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, Tools, type StartedDaemon } from "@zoawu/local-daemon";
import { localTools } from "@zoawu/engine-adapters";
import { Kits } from "../../services/local-daemon/src/runtime/kits.js";
import { fakeEditor, testServices } from "../support/doubles.js";
import { design, FLAT } from "../support/arcade.js";
import { atoll } from "../support/atoll.js";
import * as writer from "../../services/local-daemon/src/play/writer.js";
import { Trash } from "../../services/local-daemon/src/runtime/trash.js";

/* Every door of the daemon, tried by somebody who has no business there, and by a program that writes nonsense. */

let home: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let game: string;

const ROOMS = ["world", "cast", "film", "play"];
const doors = (project: string, id: string): Array<[method: string, route: string]> => [
  ["GET", "/v1/doctor"], ["GET", "/v1/projects"], ["GET", "/v1/tools"], ["POST", "/v1/tools/voice/start"], ["POST", "/v1/tools/voice/stop"], ["POST", "/v1/tools/unreal/remove"], ["GET", "/v1/stock"], ["DELETE", "/v1/stock/pack.Weapons"], ["GET", "/v1/kits"], ["GET", "/v1/live"], ["GET", "/v1/events"], ["GET", "/v1/local-models"], ["GET", "/v1/providers/capabilities"],
  ["POST", "/v1/projects/create"], ["POST", "/v1/projects/adopt"], ["POST", "/v1/read"], ["POST", "/v1/tasks"], ["POST", "/v1/approvals"], ["GET", `/v1/tasks/${id}`], ["POST", `/v1/tasks/${id}/cancel`],
  ["GET", `/v1/projects/${project}`], ["PUT", `/v1/projects/${project}`], ["POST", `/v1/projects/${project}/back`],
  ...["tasks", "bible", "trash", "models", "story", "talk", "making", ...ROOMS].map((what): [string, string] => ["GET", `/v1/projects/${project}/${what}`]),
  ...["trash", "plan", "gdd", "forge", "export", "story/tell", "talk", "talk/say", "talk/again", "talk/yes", "talk/leave", "making/again", "making/stop", "making/leave", ...ROOMS].map((what): [string, string] => ["POST", `/v1/projects/${project}/${what}`]),
  ...ROOMS.flatMap((room): Array<[string, string]> => [["GET", `/v1/projects/${project}/${room}/${id}`], ["GET", `/v1/projects/${project}/${room}/${id}/state`], ["PUT", `/v1/projects/${project}/${room}/${id}`]]),
  ["POST", `/v1/projects/${project}/play/${id}/make`], ["POST", `/v1/projects/${project}/play/${id}/start`], ["GET", `/v1/projects/${project}/play/${id}/file/plain/001_play.png`],
  ["GET", `/v1/projects/${project}/models/${id}/picture`], ["POST", `/v1/projects/${project}/trash/${id}`], ["DELETE", `/v1/projects/${project}/trash/${id}`], ["DELETE", `/v1/projects/${project}`],
];

/** As it is written: `fetch` would tidy the address up first. */
const knock = (method: string, route: string, { token = "", body, host }: { token?: string; body?: string; host?: string } = {}) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const headers = { ...(token && { authorization: `Bearer ${token}` }), ...(host && { host }), ...(body !== undefined && { "content-length": Buffer.byteLength(body) }) };
    const req = http.request({ host: "127.0.0.1", port: daemon.port, method, path: route, headers, agent: false }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: res.statusCode!, text }));
    });
    req.on("error", reject).end(body);
  });

beforeAll(async () => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-doors-"));
  mkdirSync(path.join(home, "game"));
  writeFileSync(path.join(home, "game", "Game.uproject"), "{}");
  writeFileSync(path.join(home, "secret.json"), '{"secret":"not for you"}');
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: true });
  const services = testServices(engine);
  const get = vi.fn<typeof fetch>()
    .mockImplementationOnce(async (_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    }))
    .mockResolvedValueOnce(new Response("new"));
  const kits = new Kits(home, [{
    id: "voice",
    files: [{ url: "https://example.invalid/voice", to: "voice.exe", bytes: 3, sha256: createHash("sha256").update("new").digest("hex") }],
    card: { name: "New voice", cli: "voice.exe", model: "voice.exe", license: "apache_2_0" },
  }], get, undefined, async () => 20e9);
  services.tools = new Tools(home, localTools(() => undefined).filter(({ id }) => id === "voice"), undefined, kits);
  daemon = await startLocalDaemon({ homeDir: home, engine, services, programs: { openEditor: fakeEditor, bringPlayer: () => undefined } });
  game = engine.adoptProject({ name: "Doors", root_path: path.join(home, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
});
afterAll(async () => {
  await daemon?.close();
  engine?.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("the doors of the daemon", () => {
  const post = (route: string, body: object) => knock("POST", route, { token: daemon.token, body: JSON.stringify(body) });

  it("shows a kit's size, replaces an old voice, stops and continues, and removes it", async () => {
    const at = "/v1/tools/voice";
    const get = async (again = false) => JSON.parse((await knock("GET", `/v1/tools${again ? "?again=1" : ""}`, { token: daemon.token })).text).tools[0];
    expect(await get()).toMatchObject({ state: "missing", action: "Install", kit: { bytes: 3 } });
    const folder = path.join(home, "tools", "voice");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "old.exe"), "old");
    writeFileSync(path.join(folder, "voice.json"), JSON.stringify({ name: "Breeze", cli: "old.exe", model: "old.exe", license: "non_commercial" }));
    expect(await get()).toMatchObject({ state: "ready", action: "Replace", note: expect.stringContaining("Recordings of this voice program may not be sold.") });
    const started = await post(`${at}/start`, {});
    expect(started.status).toBe(200);
    expect(JSON.parse(started.text).tools[0].kit.progress).toEqual({ done: 0 });
    expect((await post(`${at}/remove`, {})).status).toBe(409);
    expect((await post(`${at}/stop`, {})).status).toBe(200);
    await expect.poll(get).toMatchObject({ state: "ready", action: "Continue", kit: { progress: { problem: "Download stopped." } } });
    expect((await post(`${at}/start`, {})).status).toBe(200);
    await expect.poll(get).toMatchObject({ state: "ready", note: "New voice", removal: "Remove" });
    expect((await get()).action).toBeUndefined();
    expect((await post(`${at}/remove`, {})).status).toBe(200);
    expect(await get()).toMatchObject({ state: "missing", action: "Install" });
  });

  it("keeps the endpoint file private and removes it on shutdown", async () => {
    const otherHome = path.join(home, "endpoint-test");
    const other = await startLocalDaemon({ homeDir: otherHome, engine, services: testServices(engine), port: 0 });
    try {
      expect(existsSync(other.endpointFile)).toBe(true);
      if (process.platform === "win32") {
        const privateToOwner = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", [
          // Without Get-Acl: a newer PowerShell around this one can hide its modules.
          "$acl = [System.IO.File]::GetAccessControl($env:ZOAWU_TEST_ENDPOINT)",
          "$owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier])",
          "$rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])",
          "$acl.AreAccessRulesProtected -and $rules.Count -eq 1 -and $rules[0].IdentityReference -eq $owner",
        ].join("; ")], { env: { ...process.env, ZOAWU_TEST_ENDPOINT: other.endpointFile }, encoding: "utf8" });
        expect.soft(privateToOwner.trim()).toBe("True");
      } else expect(statSync(other.endpointFile).mode & 0o777).toBe(0o600);
    } finally {
      await other.close();
    }
    expect(existsSync(other.endpointFile)).toBe(false);
  });

  it("rejects a project update without applying its valid fields when the toolset is invalid", async () => {
    const before = engine.getProject(game);
    const reply = await knock("PUT", `/v1/projects/${game}`, {
      token: daemon.token, body: JSON.stringify({ name: "Changed", privacy: "hybrid-consent", toolset: {} }),
    });
    expect(reply.status).toBe(400);
    expect(engine.getProject(game)).toEqual(before);
  });

  it("makes a light game by its own route, and never runs it under the address of the Studio", async () => {
    const id = engine.createProject({ name: "Hop", root_path: path.join(home, "hop"), engine: { id: "web", version: "1" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
    const at = `/v1/projects/${id}/arcade`, get = (more = "") => knock("GET", `${at}${more}`, { token: daemon.token });
    expect((await knock("GET", at)).status).toBe(401);
    expect(JSON.parse((await get()).text)).toMatchObject({ now: null, went: [], version: 0, files: [], pictures: [] });
    for (const nothing of ["/page", "/out/apk", "/shots/phone-1-title.jpg", "/shots/..%2f..%2fstate.json", "/nonsense"]) expect((await get(nothing)).status, nothing).toBeGreaterThanOrEqual(400);
    expect((await post(`${at}/make`, {})).status).toBeGreaterThanOrEqual(400);
    mkdirSync(path.join(home, "hop", "arcade"), { recursive: true });
    writeFileSync(path.join(home, "hop", "arcade", "design.json"), JSON.stringify(design()));
    writeFileSync(path.join(home, "hop", "arcade", "game.js"), FLAT);
    const page = await fetch(`${daemon.url}${at}/page`, { headers: { authorization: `Bearer ${daemon.token}` } });
    expect(page.headers.get("content-type")).toContain("text/plain");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await page.text()).toContain("Zoawu.game");
    expect(JSON.parse((await get()).text)).toMatchObject({ design: { title: "Sky Hop" } });
  });

  it("rejects mission requests before accepting work that cannot start", async () => {
    const play = `/v1/projects/${game}/play`;
    const wish = { id: "in-progress", ask: "Set a mission on an island." };
    const check = async (route: string, body: object, code: string) => {
      const reply = await post(route, body);
      expect.soft(reply.status, route).toBeGreaterThanOrEqual(400);
      expect.soft(JSON.parse(reply.text), route).toMatchObject({ error: { code } });
    };
    await check("/v1/projects/missing/play", wish, "PROJECT_NOT_FOUND");

    const writing = vi.spyOn(writer, "writePlan").mockImplementationOnce(async (_services, _mind, { signal }) => {
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      return atoll();
    });
    try {
      expect((await post(play, wish)).status).toBe(201);
      expect(writing).toHaveBeenCalledOnce();
      await check(play, wish, "PLAY_BUSY");
      await check(`${play}/${wish.id}/make`, { from: "place" }, "PLAY_BUSY");
      await check(`${play}/${wish.id}/ask`, wish, "PLAY_BUSY");
      // Words are not lost: they come after what is being made, unless that is stopped.
      expect((await post(`${play}/${wish.id}/make`, wish)).status).toBe(202);
      expect(writing).toHaveBeenCalledOnce();
    } finally {
      await post(`${play}/${wish.id}/stop`, {});
      writing.mockRestore();
    }

    const id = "leaving";
    expect((await post(play, { id, plan: atoll() })).status).toBe(201);
    const moving = Promise.withResolvers<void>();
    const settled = vi.spyOn(Trash.prototype, "settled").mockReturnValueOnce(moving.promise);
    try {
      expect((await post(`/v1/projects/${game}/trash`, { what: "mission", of: id })).status).toBe(200);
      await check(play, { ...wish, id }, "PLAY_REMOVING");
      await check(`${play}/${id}/make`, wish, "PLAY_REMOVING");
    } finally {
      moving.resolve();
      settled.mockRestore();
    }
  });

  it.each([["world", "  "], ["cast", "no"], ["film", "x".repeat(4001)]])("rejects an invalid %s brief before creating its recipe", async (kind, ask) => {
    const root = `/v1/projects/${game}`;
    const recipe = { id: "alley", name: "Alley", place: "film-place" };
    if (kind === "film") expect((await post(`${root}/world`, { id: recipe.place, name: "Film place" })).status).toBe(201);
    const rejected = await post(`${root}/${kind}`, { ...recipe, ask });
    expect(rejected.status).toBe(400);
    expect(rejected.text).toContain("The brief must be 3 to 4000 characters.");
    expect.soft((await knock("GET", `${root}/${kind}/${recipe.id}`, { token: daemon.token })).status).toBe(404);
    expect((await post(`${root}/${kind}`, recipe)).status).toBe(201);
  });

  it("stay shut without the token of this Studio, and under another name than this computer's", async () => {
    for (const [method, route] of doors(game, "alley")) {
      expect((await knock(method, route)).status, `${method} ${route}`).toBe(401);
      expect((await knock(method, route, { token: "f".repeat(daemon.token.length) })).status, `${method} ${route}`).toBe(401);
      expect((await knock(method, route, { token: daemon.token, host: "studio.example.com" })).status, `${method} ${route}`).toBe(403);
    }
  });

  it("call a fault of their own by its name, and write it down without the token", async () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = vi.spyOn(engine, "listProjects").mockImplementation(() => {
      throw new TypeError(`Cannot read ${daemon.token}`);
    });
    try {
      const { status, text } = await knock("GET", "/v1/projects", { token: daemon.token });
      expect([status, JSON.parse(text).error.code]).toEqual([500, "INTERNAL"]);
      expect(written).toHaveBeenCalledWith(expect.stringMatching(/GET \/v1\/projects.*TypeError/s));
      expect(JSON.stringify(written.mock.calls) + text).not.toContain(daemon.token);
    } finally {
      broken.mockRestore();
      written.mockRestore();
    }
  });

  it("shut in seconds, also on somebody who began to say something and never ended", async () => {
    const at = path.join(home, "shut"), own = new ZoawuEngine({ dbPath: path.join(at, "zoawu.db"), artifactsDir: path.join(at, "artifacts"), offlineMode: true });
    const other = await startLocalDaemon({ homeDir: at, engine: own, services: testServices(own), programs: { openEditor: fakeEditor, bringPlayer: () => undefined } });
    const req = http.request({ host: "127.0.0.1", port: other.port, method: "POST", path: "/v1/read", headers: { authorization: `Bearer ${other.token}`, "content-length": 100 }, agent: false });
    const cut = new Promise((resolve) => req.once("error", resolve));
    req.write("{");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const began = Date.now();
    await other.close();
    own.close();
    await cut;
    expect(Date.now() - began).toBeLessThan(10_000);
    rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("answer nonsense with a reason, give nothing away, and stay open for the next one", async () => {
    const before = readdirSync(home).sort();
    const names = ["..%2F..%2Fsecret", "%2e%2e", "a%00b", "%", "x".repeat(300), "CON"];
    const bodies = ["", "{", "[]", "null", '{"id":"../../secret","what":"place","of":"../../secret"}', '{"__proto__":{"admin":true},"id":{}}'];
    for (const name of names) {
      for (const [i, [method, route]] of doors(name, name).entries()) {
        const { status, text } = await knock(method, route, { token: daemon.token, ...(method === "POST" || method === "PUT" ? { body: bodies[i % bodies.length]! } : {}) });
        const where = `${method} ${route}: ${status} ${text.slice(0, 200)}`;
        expect(status, where).toBeLessThan(500);
        if (route.includes(name)) expect(status, where).toBeGreaterThanOrEqual(400);
        expect(text, where).not.toContain("not for you");
        if (status >= 400) expect(JSON.parse(text), where).toMatchObject({ error: { code: expect.any(String), message: expect.stringMatching(/\S/) } });
      }
    }
    for (const body of bodies) for (const [method, route] of doors(game, "alley").filter(([m, r]) => (m === "POST" || m === "PUT") && r.includes(game) && !r.endsWith("/export") && !r.endsWith("/back"))) {
      const { status, text } = await knock(method, route, { token: daemon.token, body });
      expect(status, `${method} ${route} ${body}: ${text.slice(0, 200)}`).toBeLessThan(500);
    }
    expect((await knock("POST", `/v1/projects/${game}/play/alley/make`, { token: daemon.token, body: "{}" })).status).toBe(404);
    expect(readdirSync(home).sort()).toEqual(before);
    expect((await knock("GET", "/v1/health")).status).toBe(200);
  });
});
