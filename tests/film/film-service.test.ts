import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilmRecipeSchema, type FilmRecipe } from "@zoawu/contracts";
import { ZoawuEngine } from "@zoawu/core";
import { Recordings, sceneOf, startLocalDaemon, wavSeconds, type StartedDaemon } from "@zoawu/local-daemon";
import { fakeEditor, testServices } from "../support/doubles.js";
import { Line } from "../../services/local-daemon/src/runtime/line.js";
import * as minds from "../../services/local-daemon/src/runtime/minds.js";

/** A recording of so many seconds: 8000 samples of one byte each. */
function wav(seconds: number): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt32LE(8000, 28);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(8000 * seconds, 40);
  return Buffer.concat([head, Buffer.alloc(8000 * seconds)]);
}

const SCENE = {
  genres: { thriller: 1 },
  people: [
    { who: "ada", at: [0, 0, 0], turn: 0 },
    { who: "bo", at: [150, 0, 0], turn: 180 },
  ],
  beats: [
    { id: "look", who: "ada", feeling: "calm", meaning: "She waits.", tension: 0.2, rest: 1 },
    { id: "ask", who: "bo", to: "ada", says: "Were you followed?", feeling: "afraid", meaning: "He is afraid.", tension: 0.7, rest: 0.5 },
  ],
};

let home: string;
let root: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let project: string;
let asked: any;
let waitForVoice: Promise<void> | undefined;
const leaving = () => path.join(home, "hold-editor");

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${project}${route}`, { method, headers: { authorization: `Bearer ${daemon.token}` }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as any };
}
async function until(check: (state: any) => boolean) {
  for (let i = 0; i < 200; i++) {
    const { json } = await call("GET", "/film/meeting/state");
    if (check(json)) return json;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("The state never came.");
}
const scene = async () => (await call("GET", "/film/meeting")).json as { recipe: FilmRecipe; revision: string };
const save = (revision: string, recipe: unknown) => call("PUT", "/film/meeting", { revision, recipe });

describe("the scenes of a game", () => {
  beforeEach(async () => {
    waitForVoice = undefined;
    home = mkdtempSync(path.join(os.tmpdir(), "zoawu-film-"));
    root = path.join(home, "game");
    mkdirSync(root);
    mkdirSync(path.join(home, "ui"));
    writeFileSync(path.join(home, "ui", "index.html"), "<head></head>");
    writeFileSync(path.join(root, "Game.uproject"), "{}");
    mkdirSync(path.join(home, "tools", "voice"), { recursive: true });
    for (const f of ["cli.exe", "model.gguf"]) writeFileSync(path.join(home, "tools", "voice", f), "");
    writeFileSync(path.join(home, "tools", "voice", "voice.json"), JSON.stringify({ name: "Test voice", cli: "cli.exe", model: "model.gguf", license: "non_commercial" }));
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    daemon = await startLocalDaemon({
      homeDir: home,
      uiDistDir: path.join(home, "ui"),
      engine,
      services: testServices(engine, home),
      programs: {
        openEditor: (input) => fakeEditor(input, leaving()),
        bringPlayer: () => undefined,
        record: async ({ recipe, voice, signal }: { recipe: string; voice: { license: string }; signal?: AbortSignal }) => {
          asked = JSON.parse(readFileSync(recipe, "utf8"));
          await waitForVoice;
          signal?.throwIfAborted();
          for (const { speech } of Object.values<any>(asked.motions)) {
            const file = path.join(path.dirname(recipe), speech.file);
            writeFileSync(file, wav(4));
            writeFileSync(file + ".json", JSON.stringify({ says: speech.says, voice: speech.voice, license: voice.license }));
          }
        },
      },
    });
    const { project_id } = engine.adoptProject({ name: "Film test", root_path: root, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
    project = `${daemon.url}/v1/projects/${project_id}`;
    await call("POST", "/world", { id: "alley", name: "Alley" });
    for (const id of ["ada", "bo"]) await call("POST", "/cast", { id, name: id });
  });
  afterEach(async () => {
    rmSync(leaving(), { force: true });
    if (existsSync(path.join(root, "film", "meeting.json"))) {
      await call("POST", "/film/meeting/close", {});
      await until((s) => s.status === "closed");
    }
    await daemon.close();
    engine.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("films what happens by itself, and leaves alone what a person locked", async () => {
    expect((await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" })).status).toBe(201);
    let { recipe, revision } = await scene();
    expect((await save(revision, { ...recipe, ...SCENE })).status).toBe(200);
    ({ recipe, revision } = await scene());
    expect(recipe.shots.length).toBeGreaterThan(1);
    expect(recipe.shots.every((s) => s.why)).toBe(true);

    const mine = { ...recipe.shots.at(-1)!, lens: 135, locked: true };
    await save(revision, { ...recipe, shots: [...recipe.shots.slice(0, -1), mine] });
    ({ recipe, revision } = await scene());
    await save(revision, { ...recipe, genres: { horror: 1 } });
    expect((await scene()).recipe.shots).toContainEqual(mine);
  });

  it("does not take a place or a person that is not there", async () => {
    expect((await call("POST", "/film", { id: "meeting", name: "Meeting", place: "moon" })).json.error.code).toBe("FILM_PLACE_MISSING");
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const { recipe, revision } = await scene();
    const { status, json } = await save(revision, { ...recipe, people: [{ who: "nobody", at: [0, 0, 0], turn: 0 }] });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(json.error.code).toBe("FILM_PEOPLE_MISSING");
  });

  it("reports scene rights at release without blocking the local scene", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const { recipe, revision } = await scene();
    expect((await save(revision, { ...recipe, ...SCENE })).status).toBe(200);
    expect((await call("POST", "/film/meeting/record", {})).status).toBe(202);
    expect((await until((state) => !state.recording && state.sheet.beats.some((beat: { voice?: string }) => beat.voice))).problem).toBeNull();
    const take = path.join(root, "film", "voice", "meeting_ask.wav");

    const place = (await call("GET", "/world/alley")).json;
    place.recipe.pieces.push({ id: "bench", what: "scan", scan: "bench#1", at: [0, 0, 0] }, { id: "lamp", what: "asset", asset: "/Game/Fab/Lamp", at: [0, 0, 0] });
    expect((await call("PUT", "/world/alley", place)).status).toBe(200);
    const person = (await call("GET", "/cast/ada")).json;
    person.recipe.clothes = [{ item: "/Game/Fab/Coat", from: "11111111-1111-1111-1111-111111111111" }];
    expect((await call("PUT", "/cast/ada", person)).status).toBe(200);

    const audit = (await call("POST", "/export")).json;
    expect(audit.release_rights_passed).toBe(false);
    expect(audit.rights_blockers).toEqual(expect.arrayContaining([
      expect.stringMatching(/Meeting.*ask.*non-commercial.*replace/i),
      expect.stringMatching(/ada.*Coat.*replace/i),
      expect.stringMatching(/Alley.*bench.*replace/i),
      expect.stringMatching(/Alley.*Lamp.*replace/i),
    ]));
    expect((await call("POST", "/film/meeting/open")).status).toBe(202);
    expect((await until((state) => state.status === "ready")).sheet.beats.some((beat: { voice?: string }) => beat.voice)).toBe(true);

    const projectId = project.split("/").at(-1)!;
    const release = engine.createTask({
      project_id: projectId, expected_project_revision: engine.getProject(projectId).revision,
      capability: "release.export_bundle", depends_on: [], inputs: [], payload: {},
      output_contract: "release-audit.v1", idempotency_key: "release-test",
      policy: { cloud_allowed: false, max_cost_micros: 0, max_attempts: 1, requires_editor_lock: false, requires_approval: false },
    });
    expect(release.state).toBe("APPROVAL_REQUIRED");
    engine.recordApproval({ projectId, taskId: release.task_id, scope: "publish", decision: "APPROVED", actor: "tester", reason: "Check release rights" });
    expect((await call("POST", "/run-once")).json.task).toMatchObject({ task_id: release.task_id, state: "FAILED" });
    expect(existsSync(path.join(root, "Release"))).toBe(false);

    const built = (await call("GET", "/world/alley")).json;
    built.recipe.pieces = built.recipe.pieces.filter((piece: { id: string }) => piece.id !== "lamp");
    expect((await call("PUT", "/world/alley", built)).status).toBe(200);
    delete person.recipe.clothes;
    expect((await call("PUT", "/cast/ada", { ...person, revision: (await call("GET", "/cast/ada")).json.revision })).status).toBe(200);
    mkdirSync(path.join(root, "Scans", "bench"), { recursive: true });
    writeFileSync(path.join(root, "Scans", "bench", "source.json"), JSON.stringify({ source: "https://polyhaven.com/a/bench", license: "cc0" }));
    writeFileSync(`${take}.json`, JSON.stringify({ license: "commercial", sha256: createHash("sha256").update(wav(4)).digest("hex") }));
    expect((await call("POST", "/export")).json).toMatchObject({ release_rights_passed: true, rights_blockers: [] });
    writeFileSync(take, wav(2));
    expect((await call("POST", "/export")).json.release_rights_passed).toBe(false);
    rmSync(take);
    // A line that nobody recorded has no rights to clear.
    expect((await call("POST", "/export")).json.release_rights_passed).toBe(true);
    writeFileSync(path.join(root, "Saved", "Film", "meeting", "film.mp4"), "local preview");
    expect((await call("POST", "/export")).json.rights_blockers).toEqual([expect.stringMatching(/Rendered scene Meeting.*replace or remove/i)]);
  });

  it("bounds JSON requests and checks the host and bearer before reaching a room", async () => {
    const rejectedHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(daemon.url, { headers: { host: "studio.example.invalid" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    expect(rejectedHost).toBe(403);
    expect((await fetch(`${project}/film`, { headers: { authorization: "Bearer incorrect" } })).status).toBe(401);
    expect((await call("POST", "/film", { name: "x".repeat(1_048_576) })).status).toBe(413);
    const chunked = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${project}/film`, { method: "POST", headers: { authorization: `Bearer ${daemon.token}` } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.write(Buffer.alloc(524_288));
      req.end(Buffer.alloc(524_289));
    });
    expect(chunked).toBe(413);
  });

  it("only serves media through a room and keeps the UI files in its own directory", async () => {
    mkdirSync(path.join(root, "Saved", "Film", "meeting"), { recursive: true });
    writeFileSync(path.join(root, "Saved", "Film", "meeting", "still.png"), "picture fixture");
    const headers = { authorization: `Bearer ${daemon.token}` };
    const still = await fetch(`${project}/film/meeting/file/still.png`, { headers });
    expect(still.headers.get("content-type")).toBe("image/png");
    expect(still.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await call("GET", "/film/meeting/file/desk.json")).status).toBe(404);
    expect((await call("GET", "/film/meeting/file/%2e%2e%2fstill.png")).status).toBe(403);
    symlinkSync(path.join(root, "Saved", "Film", "meeting"), path.join(home, "ui", "other"), "junction");
    expect((await fetch(`${daemon.url}/other/still.png`)).status).toBe(403);
    expect((await fetch(`${daemon.url}/assets/gone.js`)).status).toBe(404);
    mkdirSync(path.join(home, "ui", "assets"), { recursive: true });
    for (const file of ["icon.js", "assets/index-1a2b.js"]) writeFileSync(path.join(home, "ui", file), "1");
    expect((await fetch(`${daemon.url}/assets/index-1a2b.js`)).headers.get("cache-control")).toContain("immutable");
    expect((await fetch(`${daemon.url}/icon.js`)).headers.get("cache-control")).not.toContain("immutable");
    const reserved = path.join(root, ".zoawu-secrets");
    mkdirSync(reserved);
    writeFileSync(path.join(reserved, "example.png"), "fixture");
    symlinkSync(reserved, path.join(root, "Saved", "Film", "meeting", "linked"), "junction");
    expect((await fetch(`${project}/film/meeting/file/linked/example.png`, { headers })).status).toBe(403);
  });

  it("validates room IDs and recipe types before accepting worker data", async () => {
    expect((await call("GET", "/cast/Invalid/clothes")).status).toBe(400);
    const person = (await call("GET", "/cast/ada")).json;
    person.recipe.looks.test = [{ class: "Actor" }];
    expect((await call("PUT", "/cast/ada", person)).status).toBe(400);
    const place = (await call("GET", "/world/alley")).json;
    place.recipe.pieces.push({ id: "bench", what: "asset", asset: "/Game/../Bench", at: [0, 0, 0] });
    expect((await call("PUT", "/world/alley", place)).status).toBe(400);
    writeFileSync(path.join(root, "cast", "ada.json"), JSON.stringify(person.recipe));
    expect((await call("POST", "/cast/ada/open")).status).toBe(400);
  });

  it("checks where the recorder would write before starting it", async () => {
    asked = undefined;
    const person = (await call("GET", "/cast/ada")).json;
    person.recipe.motions.reply = { Face: "IdleFace", Body: "IdleBody", speech: { file: "voice/reply.wav", says: "Hello.", voice: { instruction: "Calm", seed: 1 } } };
    expect((await call("PUT", "/cast/ada", person)).status).toBe(200);
    const outside = path.join(home, "other");
    mkdirSync(outside);
    symlinkSync(outside, path.join(root, "cast", "voice"), "junction");
    expect((await call("POST", "/cast/ada/record")).status).toBe(403);
    expect(asked).toBeUndefined();
  });

  it("refuses an order for an empty scene and rejects malformed shot rows", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const { recipe, revision } = await scene();
    expect((await save(revision, { ...recipe, shots: [null] })).json.error.message).toContain("shots.0");
    await call("POST", "/film/meeting/open", {});
    expect((await call("POST", "/film/meeting/desk", { make: true })).json.error.code).toBe("FILM_EMPTY");
  });

  it("lists the other places, people and scenes when the file of one cannot be read", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    for (const folder of ["world", "cast", "film"]) writeFileSync(path.join(root, folder, "broken.json"), '{"name": 4}');
    const names = async (route: string, of: string) => ((await call("GET", route)).json[of] as Array<{ id: string }>).map((x) => x.id);
    expect(await names("/world", "places")).toEqual(["alley", "broken"]);
    expect(await names("/cast", "people")).toEqual(["ada", "bo", "broken"]);
    expect(await names("/film", "scenes")).toEqual(["broken", "meeting"]);
  });

  it("knows which lines still have to be recorded, and which pictures there are", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    let { recipe, revision } = await scene();
    await save(revision, { ...recipe, ...SCENE });
    expect((await call("GET", "/film/meeting/state")).json.unspoken).toEqual(["ask"]);
    await call("POST", "/film/meeting/record", {});
    const { takes } = await until((s) => !s.recording && s.unspoken.length === 0);
    expect(Object.keys(takes)).toEqual(["voice/meeting_ask.wav"]);

    ({ recipe, revision } = await scene());
    await save(revision, { ...recipe, beats: recipe.beats.map((b) => ({ ...b, ...(b.says && { says: "Did anybody see you?" }) })) });
    expect((await call("GET", "/film/meeting/state")).json.unspoken).toEqual(["ask"]);

    expect((await call("GET", "/film")).json.scenes[0].picture).toBeNull();
    const still = `shots/${recipe.shots[0]!.id}.png`;
    mkdirSync(path.join(root, "Saved", "Film", "meeting", "shots"), { recursive: true });
    writeFileSync(path.join(root, "Saved", "Film", "meeting", still), "");
    expect((await call("GET", "/film")).json.scenes[0].picture.file).toBe(still);
    expect((await call("GET", "/film/meeting/state")).json.takes[still]).toBeGreaterThan(0);
  });

  it("cuts to the real length of the voices, and tells the open editor", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const { recipe, revision } = await scene();
    await save(revision, { ...recipe, ...SCENE });
    const silent = (await call("GET", "/film/meeting/state")).json.sheet;
    await call("POST", "/film/meeting/open", {});
    await until((s) => s.status === "ready");
    expect((await call("POST", "/film/meeting/record", {})).status).toBe(202);
    const { sheet } = await until((s) => !s.recording && s.sheet.beats.some((b: any) => b.voice));
    expect(Object.values<any>(asked.motions)[0].speech.says).toBe("Were you followed?");
    expect(sheet.beats[1].length).toBeGreaterThanOrEqual(4);
    expect(sheet.length).toBeGreaterThan(silent.length);
    await until((s) => JSON.stringify(s.asked?.sheet) === JSON.stringify(sheet));
    await call("POST", "/film/meeting/desk", { make: true });
    await until((s) => s.ordered > 0);
    await call("POST", "/film/meeting/desk", { make: false });
    await until((s) => s.ordered === undefined);
  });

  it("does not use a completed background take for a line edited in the meantime", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const first = await scene();
    await save(first.revision, { ...first.recipe, ...SCENE });
    let release!: () => void;
    waitForVoice = new Promise((resolve) => { release = resolve; });
    try {
      expect((await call("POST", "/film/meeting/record", {})).status).toBe(202);
      const { recipe, revision } = await scene();
      recipe.beats[1]!.says = "Come with me.";
      expect((await save(revision, recipe)).status).toBe(200);
    } finally {
      release();
    }
    const { sheet } = await until((s) => !s.recording);
    expect(sheet.beats[1].voice).toBeUndefined();
  });

  it("lays the latest revision and cut sheet when a scene changes before a closing editor exits", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const initial = await scene();
    expect((await save(initial.revision, { ...initial.recipe, ...SCENE })).status).toBe(200);
    await call("POST", "/film/meeting/open", {});
    await until((s) => s.status === "ready");

    writeFileSync(leaving(), "");
    expect((await call("POST", "/film/meeting/close", {})).json.status).toBe("closing");
    expect((await call("POST", "/film/meeting/open", {})).json.status).toBe("opening");

    const { recipe, revision } = await scene();
    recipe.beats[1]!.says = "Wait here.";
    const saved = await save(revision, recipe);
    expect(saved.status).toBe(200);
    expect((await call("POST", "/film/meeting/record", {})).status).toBe(202);
    await until((s) => !s.recording && s.sheet.beats[1]?.voice === "voice/meeting_ask.wav");

    rmSync(leaving());
    const ready = await until((s) => s.status === "ready");
    expect(ready.asked.revision).toBe(saved.json.revision);
    expect(ready.asked.sheet).toEqual(ready.sheet);
  });

  it("keeps an edit made while the writer is still answering", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const answer = Promise.withResolvers<unknown>();
    const writer = vi.spyOn(minds, "askJson").mockImplementation(() => answer.promise as never);
    try {
      expect((await call("POST", "/film/meeting/draw", { ask: "Write a scene." })).status).toBe(202);
      const { recipe, revision } = await scene();
      expect((await save(revision, { ...recipe, ...SCENE })).status).toBe(200);
      answer.resolve({
        say: "Done.", genres: [], people: [{ who: "ada", x: 0, y: 0, floor: 0, turn: 0 }],
        beats: [{ id: "new", who: "ada", to: "", says: "", feeling: "calm", meaning: "She listens.", tension: 0, walks: false, x: 0, y: 0, rest: 0 }],
      });
      expect((await until((s) => s.drawing && (s.drawing.said !== undefined || s.drawing.problem))).drawing.problem).toContain("changed");
      expect((await scene()).recipe.beats).toEqual(SCENE.beats);
    } finally {
      answer.resolve(undefined);
      writer.mockRestore();
    }
  });
});

describe("a scene that a mind wrote", () => {
  const film = FilmRecipeSchema.parse({ name: "Meeting", place: "alley", ...SCENE, shots: [] });
  const beat = { id: "Look Up!", who: "ada", to: "ada", says: "", feeling: "calm" as const, meaning: "She waits.", tension: 7, walks: true, x: 50, y: 60, rest: 99 };
  const answer = { say: "Done.", genres: [{ genre: "horror" as const, share: 3 }], people: [{ who: "ada", x: 0, y: 0, floor: 12, turn: 270 }, { who: "ghost", x: 0, y: 0, floor: 0, turn: 0 }], beats: [beat, beat, { ...beat, who: "ghost" }] };

  it("keeps only who exists, and brings everything into its bounds", () => {
    const { recipe, unknown } = sceneOf(film, answer, new Set(["ada", "bo"]), {} as never);
    expect(unknown).toEqual(["ghost"]);
    expect(recipe.people).toEqual([{ who: "ada", at: [0, 0, 12], turn: -90 }]);
    expect(recipe.genres).toEqual({ horror: 1 });
    expect(recipe.beats.map((b) => b.id)).toEqual(["look-up", "look-up-2"]);
    expect(recipe.beats[0]).toMatchObject({ tension: 1, rest: 20, walk: [50, 60, 12] });
    expect(recipe.beats[0]!.to).toBeUndefined();
  });
});

it("records only when nothing else has the computer, says that it waits, and names no folder when it fails", async () => {
  const line = new Line(), free = Promise.withResolvers<void>();
  const recorder = vi.fn(async () => Promise.reject(new Error("Cannot open C:\\Users\\somebody\\voice.exe")));
  const recordings = new Recordings(recorder, line);
  const heavy = line.take(new AbortController().signal, () => undefined, () => free.promise);
  const work = recordings.begin("scene", { name: "Test", cli: "v", model: "m", license: "mit" }, () => "list.json", () => undefined);
  await new Promise((r) => setTimeout(r, 20));
  expect(recorder).not.toHaveBeenCalled();
  expect(recordings.of("scene")).toEqual({ running: true, waits: true, problem: null });
  free.resolve();
  await Promise.all([heavy, work]);
  expect(recordings.of("scene")).toEqual({ running: false, waits: false, problem: "The line was not recorded: Cannot open voice.exe" });
});

it("lets go of a recording that waits, and that is no fault", async () => {
  const line = new Line(), free = Promise.withResolvers<void>(), recorder = vi.fn(async () => undefined);
  const recordings = new Recordings(recorder, line);
  const heavy = line.take(new AbortController().signal, () => undefined, () => free.promise);
  const work = recordings.begin("scene", { name: "Test", cli: "v", model: "m", license: "mit" }, () => "list.json", () => undefined);
  recordings.stop("scene");
  await work;
  expect(recorder).not.toHaveBeenCalled();
  expect(recordings.of("scene")).toEqual({ running: false, waits: false, problem: null });
  recordings.stop("nobody");
  free.resolve();
  await heavy;
});

it("reads the length of a recording, and is not fooled by a file that is none", () => {
  expect(wavSeconds(wav(3))).toBe(3);
  expect(wavSeconds(wav(3).subarray(0, 44 + 8000))).toBe(1);
  expect(wavSeconds(Buffer.from("RIFF"))).toBe(0);
});

it("handles a truncated format chunk after another chunk", () => {
  const bytes = Buffer.alloc(44);
  bytes.write("RIFF");
  bytes.write("WAVEJUNK", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.write("fmt ", 36);
  bytes.writeUInt32LE(16, 40);
  expect(wavSeconds(bytes)).toBe(0);
});

it("reports unrigged film players as missing when no rig will be ordered, and updates people on timeout", ({ skip }) => {
  const script = `
import json, os, sys, tempfile, time, types
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
unreal = types.ModuleType("unreal")
unreal.MovieSceneKeyInterpolation = SimpleNamespace(LINEAR=1, AUTO=2)
unreal.UnrealEditorSubsystem = object()
unreal.LevelEditorSubsystem = object()
unreal.get_editor_subsystem = lambda cls: SimpleNamespace(eject_pilot_level_actor=lambda: None)
sys.modules["unreal"] = unreal

import film
from making import Making

with tempfile.TemporaryDirectory() as tmp:
    out = os.path.join(tmp, "Saved", "Film", "scene")
    shelf = os.path.join(tmp, "shelf")
    pout = os.path.join(tmp, "Saved", "Cast", "ada")
    os.makedirs(pout, exist_ok=True)
    os.makedirs(shelf, exist_ok=True)
    recipe_path = os.path.join(tmp, "film", "scene.json")
    desk_path = os.path.join(out, "desk.json")
    d = film.Desk({"ZOAWU_RECIPE": recipe_path, "ZOAWU_OUT": out, "ZOAWU_DESK": desk_path, "ZOAWU_SHELF": shelf})
    person = SimpleNamespace(known=False, rigged=False, has=lambda part: False, asset=SimpleNamespace(get_editor_property=lambda k: False))
    making = Making(person, pout, shelf, [])
    player = SimpleNamespace(who="ada", recipe={"rig": {"type": "JOINTS_ONLY"}}, person=person, making=making, moves=lambda: False)
    d.players = {"ada": player}
    d.stands = {"ada": [0.0, 0.0, 0.0]}

    # Without signed-in, faces() will not order a rig, so known() must report missing and never block shoot() or draw().
    assert d.known()["ada"]["face"] == "missing", d.known()
    shot = []
    def fake_shoot(number):
        shot.append(number)
        if False:
            yield
    d.reel = SimpleNamespace(through_the_camera=lambda _: None, pause=lambda: None, at=lambda t: iter(()))
    d.shoot = fake_shoot
    list(d.answer({"make": 7}))
    assert shot == [7] and not d.card.get("waits", False), (shot, d.card)

    photographed = []
    def fake_photo(*args):
        photographed.append(True)
        return False
        yield
    d.laid = ({"beats": [{"id": "b1"}], "shots": [{"id": "s1", "beat": "b1"}], "genres": {}, "place": "p"}, {"shots": [{"id": "s1", "at": 0.0, "length": 1.0}]}, [])
    d.cameras = {"s1": object()}
    d.card["cameras"] = {"s1": {"problems": []}}
    d.card["people"] = d.known()
    d.facts = lambda *args: {}
    d.photograph = fake_photo
    list(d.draw())
    assert photographed == [True], photographed

    # With signed-in present, omitting rig still reports missing; with rig present, reports coming.
    with open(making.signed, "w", encoding="utf-8"):
        pass
    player.recipe = {}
    assert d.known()["ada"]["face"] == "missing", d.known()
    player.recipe = {"rig": {"type": "JOINTS_ONLY"}}
    assert d.known()["ada"]["face"] == "coming", d.known()

    # When arrived() times out, state.json publishes updated people with face="missing".
    making.coming["rig"] = {"data": player.recipe["rig"], "of": {"body": None, "face": None, "skin": None}, "since": time.time() - Making.SERVICE - 10}
    d.card["people"] = d.known()
    assert d.arrived(player) == []
    assert d.card["people"]["ada"]["face"] == "missing", d.card["people"]
    with open(os.path.join(out, "state.json"), encoding="utf-8") as f:
        state = json.load(f)
    assert state["people"]["ada"]["face"] == "missing", state
    assert state["wrong"] and state["wrong"][0]["who"] == "ada", state["wrong"]
print("ok")
`;
  const run = spawnSync("python", ["-B", "-c", script, path.resolve("workers/unreal")], { encoding: "utf8", timeout: 12_000 });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
  expect(run.error).toBeUndefined();
  expect(run.status, run.stderr).toBe(0);
  expect(run.stderr).toBe("");
  expect(run.stdout.trim()).toBe("ok");
});

it("aborts an active recording when the daemon closes", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zoawu-film-close-"));
  const game = path.join(dir, "game");
  mkdirSync(game);
  writeFileSync(path.join(game, "Game.uproject"), "{}");
  mkdirSync(path.join(dir, "tools", "voice"), { recursive: true });
  for (const f of ["cli.exe", "model.gguf"]) writeFileSync(path.join(dir, "tools", "voice", f), "");
  writeFileSync(path.join(dir, "tools", "voice", "voice.json"), JSON.stringify({ name: "Test voice", cli: "cli.exe", model: "model.gguf", license: "non_commercial" }));
  const localEngine = new ZoawuEngine({ dbPath: path.join(dir, "zoawu.db"), artifactsDir: path.join(dir, "artifacts"), offlineMode: true });
  const started = Promise.withResolvers<void>();
  let seenSignal: AbortSignal | undefined;
  let closed = false;
  const localDaemon = await startLocalDaemon({
    homeDir: dir,
    engine: localEngine,
    services: testServices(localEngine, dir),
    programs: {
      openEditor: fakeEditor,
      bringPlayer: () => undefined,
      record: ({ signal }) => {
        seenSignal = signal;
        started.resolve();
        return new Promise<void>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
      },
    },
  });
  try {
    const { project_id } = localEngine.adoptProject({ name: "Close test", root_path: game, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
    const base = `${localDaemon.url}/v1/projects/${project_id}`;
    const headers = { authorization: `Bearer ${localDaemon.token}` };
    await fetch(`${base}/world`, { method: "POST", headers, body: JSON.stringify({ id: "alley", name: "Alley" }) });
    for (const id of ["ada", "bo"]) await fetch(`${base}/cast`, { method: "POST", headers, body: JSON.stringify({ id, name: id }) });
    await fetch(`${base}/film`, { method: "POST", headers, body: JSON.stringify({ id: "meeting", name: "Meeting", place: "alley" }) });
    const { recipe, revision } = (await (await fetch(`${base}/film/meeting`, { headers })).json()) as { recipe: FilmRecipe; revision: string };
    await fetch(`${base}/film/meeting`, { method: "PUT", headers, body: JSON.stringify({ revision, recipe: { ...recipe, ...SCENE } }) });
    expect((await fetch(`${base}/film/meeting/record`, { method: "POST", headers, body: "{}" })).status).toBe(202);
    await started.promise;
    expect(seenSignal?.aborted).toBe(false);
    await localDaemon.close();
    closed = true;
    expect(seenSignal?.aborted).toBe(true);
  } finally {
    if (!closed) await localDaemon.close();
    localEngine.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
