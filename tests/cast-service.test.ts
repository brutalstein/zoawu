import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, type CastTools, type StartedDaemon } from "@zoawu/local-daemon";
import { testServices } from "./support/doubles.js";

/** Plays the editor: says that it is ready, copies the asked view into its state, and leaves with the desk. */
const EDITOR = `
const fs = require("fs"), path = require("path"), { ZOAWU_OUT: out, ZOAWU_DESK: desk } = process.env;
setInterval(() => {
  if (!fs.existsSync(desk)) process.exit(0);
  const asked = JSON.parse(fs.readFileSync(desk, "utf8"));
  const next = path.join(out, "state.new");
  fs.writeFileSync(next, JSON.stringify({ pid: process.pid, status: "ready", log: [], picture: asked.view && { view: asked.view }, ordered: asked.make }));
  try { fs.renameSync(next, path.join(out, "state.json")); } catch {}
}, 20);`;

const SAMPLE = path.resolve("samples/cast-unreal/cast/agent.json");
let home: string;
let root: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let base: string;
let recorded: string[];

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { authorization: `Bearer ${daemon.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as any };
}
async function until(check: (state: any) => boolean) {
  for (let i = 0; i < 200; i++) {
    const { json } = await call("GET", "/agent/state");
    if (check(json)) return json;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("The state never came.");
}

beforeEach(async () => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-cast-"));
  root = path.join(home, "game");
  mkdirSync(path.join(root, "cast", "voice"), { recursive: true });
  copyFileSync(SAMPLE, path.join(root, "cast", "agent.json"));
  writeFileSync(path.join(root, "Game.uproject"), "{}");
  mkdirSync(path.join(home, "tools", "voice"), { recursive: true });
  for (const f of ["cli.exe", "model.gguf"]) writeFileSync(path.join(home, "tools", "voice", f), "");
  writeFileSync(
    path.join(home, "tools", "voice", "voice.json"),
    JSON.stringify({ name: "Test voice", cli: "cli.exe", model: "model.gguf", license: "non_commercial" }),
  );
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: true });
  recorded = [];
  const castTools: CastTools = {
    openEditor: ({ env }) => spawn(process.execPath, ["-e", EDITOR], { env: { ...process.env, ...env }, stdio: "ignore" }),
    record: async ({ recipe }) => {
      recorded.push(JSON.parse(readFileSync(recipe, "utf8")).motions["line-01"].speech.says);
      writeFileSync(path.join(root, "cast", "voice", "line-01.wav"), "RIFF");
    },
  };
  daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine), castTools });
  const project = engine.adoptProject({
    name: "Cast test",
    root_path: root,
    engine: { id: "unreal", version: "5.9" },
    privacy: "local-only",
    budget: { currency: "USD", max_micros: 0 },
  });
  base = `${daemon.url}/v1/projects/${project.project_id}/cast`;
});
afterEach(async () => {
  await call("POST", "/agent/close");
  await until((s) => s.status === "closed");
  await daemon.close();
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("the cast, from the panel to the editor", () => {
  it("opens the editor, shows an asked view, orders a shot and takes it back, and closes", async () => {
    expect((await call("GET", "")).json).toMatchObject({ stage: true, people: [{ id: "agent", open: false }] });
    expect((await call("POST", "/agent/desk", { make: "night" })).status).toBe(409);

    expect((await call("POST", "/agent/open")).status).toBe(202);
    await until((s) => s.status === "ready");
    expect((await call("GET", "")).json.people).toEqual([{ id: "agent", open: true }]);

    const view = { look: "night", bearing: 30, distance: 90, lens: 85, size: [480, 600] };
    await call("POST", "/agent/desk", { view });
    expect((await until((s) => s.picture)).picture.view).toEqual(view);

    await call("POST", "/agent/desk", { make: "night" });
    const first = (await until((s) => s.ordered.night)).ordered.night;
    await call("POST", "/agent/desk", { make: "night" });
    await until((s) => s.ordered.night > first);
    await call("POST", "/agent/desk", { stop: "night" });
    await until((s) => !("night" in s.ordered));
    expect((await call("POST", "/agent/desk", { view: { ...view, distance: "near" } })).status).toBe(400);
  });

  it("saves a change, and never over the change of somebody else", async () => {
    const { recipe, revision } = (await call("GET", "/agent")).json;
    recipe.skin.skin.roughness = 0.9;
    const saved = await call("PUT", "/agent", { recipe, revision });
    expect(saved.status).toBe(200);
    expect(JSON.parse(readFileSync(path.join(root, "cast", "agent.json"), "utf8")).skin.skin.roughness).toBe(0.9);
    expect((await call("PUT", "/agent", { recipe, revision })).json.error.code).toBe("CAST_CHANGED");
  });

  it("refuses recipes and names that reach out of the project or into the command line", async () => {
    const { recipe, revision } = (await call("GET", "/agent")).json;
    const broken = [
      (r: any) => (r.motions["line-01"].speech.file = "../../away.wav"),
      (r: any) => (r.motions["line-01"].speech.voice.output = "C:/away.wav"),
      (r: any) => (r.shots[0].name = "../away"),
      (r: any) => (r.shots[0].look = "nowhere"),
      (r: any) => (r.face.sculpt[0].move = [900, 0, 0]),
    ];
    for (const harm of broken) {
      const bad = structuredClone(recipe);
      harm(bad);
      expect((await call("PUT", "/agent", { recipe: bad, revision })).status).toBe(400);
    }
    expect((await call("POST", "", { id: "../x" })).status).toBe(400);
    expect((await call("GET", `/agent/file/${encodeURIComponent("../../../../zoawu.png")}`)).status).toBe(403);
    expect((await call("GET", "/agent/file/desk.json")).status).toBe(404);
    expect((await fetch(`${base}/agent/state`)).status).toBe(401);
  });

  it("makes a new person from the starter or from somebody of the cast", async () => {
    expect((await call("POST", "", { id: "night-guard" })).status).toBe(201);
    expect((await call("POST", "", { id: "twin", from: "agent" })).status).toBe(201);
    expect((await call("GET", "/twin")).json.recipe).toMatchObject({ name: "Cast_twin", body: { height: 183 } });
    expect((await call("POST", "", { id: "twin" })).json.error.code).toBe("CAST_EXISTS");
    expect((await call("GET", "")).json.people.map((p: any) => p.id)).toEqual(["agent", "night-guard", "twin"]);
  });

  it("records a line on this computer and serves it", async () => {
    expect((await call("GET", "")).json.voice).toEqual({ name: "Test voice", license: "non_commercial" });
    await call("POST", "/agent/record");
    const { takes } = await until((s) => !s.recording && s.takes["voice/line-01.wav"]);
    expect(recorded).toHaveLength(1);
    expect(takes["voice/line-01.wav"]).toBeGreaterThan(0);
    const wav = await fetch(`${base}/agent/file/voice/line-01.wav`, { headers: { authorization: `Bearer ${daemon.token}` } });
    expect(wav.headers.get("content-type")).toBe("audio/wav");
  });

  it("says so when the editor falls over", async () => {
    await call("POST", "/agent/open");
    const { pid } = await until((s) => s.status === "ready");
    process.kill(pid);
    expect((await until((s) => s.status === "closed")).problem).toContain("closed by itself");
    expect(existsSync(path.join(root, "Saved", "Cast", "agent", "desk.json"))).toBe(false);
  });

  it("opens a new editor when somebody is called back while the old one still leaves", async () => {
    await call("POST", "/agent/open");
    const first = await until((s) => s.status === "ready");
    expect((await call("POST", "/agent/close")).json.status).toBe("closing");
    expect((await call("POST", "/agent/desk", { stop: "x" })).status).toBeGreaterThanOrEqual(400); // would call the old one back
    expect((await call("POST", "/agent/open")).json.status).toBe("opening");
    const second = await until((s) => s.status === "ready");
    expect(second.pid).not.toBe(first.pid);
    expect(second.problem).toBeNull();
  });
});
