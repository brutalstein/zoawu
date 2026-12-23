import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { fakeEditor, testServices } from "../support/doubles.js";

/* Every door of the daemon, tried by somebody who has no business there, and by a program that writes nonsense. */

let home: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let game: string;

const ROOMS = ["world", "cast", "film", "play"];
const doors = (project: string, id: string): Array<[method: string, route: string]> => [
  ["GET", "/v1/doctor"], ["GET", "/v1/projects"], ["GET", "/v1/tools"], ["GET", "/v1/kits"], ["GET", "/v1/live"], ["GET", "/v1/events"], ["GET", "/v1/local-models"], ["GET", "/v1/providers/capabilities"],
  ["POST", "/v1/projects/create"], ["POST", "/v1/projects/adopt"], ["POST", "/v1/read"], ["POST", "/v1/tasks"], ["POST", "/v1/approvals"], ["GET", `/v1/tasks/${id}`], ["POST", `/v1/tasks/${id}/cancel`],
  ["GET", `/v1/projects/${project}`], ["PUT", `/v1/projects/${project}`], ["POST", `/v1/projects/${project}/back`],
  ...["tasks", "bible", "trash", "models", "story", ...ROOMS].map((what): [string, string] => ["GET", `/v1/projects/${project}/${what}`]),
  ...["trash", "plan", "gdd", "forge", "export", "story/tell", ...ROOMS].map((what): [string, string] => ["POST", `/v1/projects/${project}/${what}`]),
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
  daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine), programs: { openEditor: fakeEditor, bringPlayer: () => undefined } });
  game = engine.adoptProject({ name: "Doors", root_path: path.join(home, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
});
afterAll(async () => {
  await daemon?.close();
  engine?.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("the doors of the daemon", () => {
  it("stay shut without the token of this Studio, and under another name than this computer's", async () => {
    for (const [method, route] of doors(game, "alley")) {
      expect((await knock(method, route)).status, `${method} ${route}`).toBe(401);
      expect((await knock(method, route, { token: "f".repeat(daemon.token.length) })).status, `${method} ${route}`).toBe(401);
      expect((await knock(method, route, { token: daemon.token, host: "studio.example.com" })).status, `${method} ${route}`).toBe(403);
    }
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
