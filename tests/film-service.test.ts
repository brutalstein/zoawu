import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilmRecipeSchema, type FilmRecipe } from "@zoawu/contracts";
import { ZoawuEngine } from "@zoawu/core";
import { sceneOf, startLocalDaemon, wavSeconds, type StartedDaemon } from "@zoawu/local-daemon";
import { fakeEditor, testServices } from "./support/doubles.js";
import * as minds from "../services/local-daemon/src/minds.js";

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
    writeFileSync(path.join(root, "Game.uproject"), "{}");
    mkdirSync(path.join(home, "tools", "voice"), { recursive: true });
    for (const f of ["cli.exe", "model.gguf"]) writeFileSync(path.join(home, "tools", "voice", f), "");
    writeFileSync(path.join(home, "tools", "voice", "voice.json"), JSON.stringify({ name: "Test voice", cli: "cli.exe", model: "model.gguf", license: "non_commercial" }));
    engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    daemon = await startLocalDaemon({
      homeDir: home,
      engine,
      services: testServices(engine, home),
      programs: {
        openEditor: fakeEditor,
        bringPlayer: () => undefined,
        record: async ({ recipe }: { recipe: string }) => {
          asked = JSON.parse(readFileSync(recipe, "utf8"));
          await waitForVoice;
          for (const { speech } of Object.values<any>(asked.motions)) {
            const file = path.join(path.dirname(recipe), speech.file);
            writeFileSync(file, wav(4));
            writeFileSync(file + ".json", JSON.stringify({ says: speech.says, voice: speech.voice }));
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
    await call("POST", "/film/meeting/close", {}).catch(() => undefined);
    await until((s) => s.status === "closed").catch(() => undefined);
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

  it("refuses an order for an empty scene and rejects malformed shot rows", async () => {
    await call("POST", "/film", { id: "meeting", name: "Meeting", place: "alley" });
    const { recipe, revision } = await scene();
    expect((await save(revision, { ...recipe, shots: [null] })).json.error.message).toContain("shots.0");
    await call("POST", "/film/meeting/open", {});
    expect((await call("POST", "/film/meeting/desk", { make: true })).json.error.code).toBe("FILM_EMPTY");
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
