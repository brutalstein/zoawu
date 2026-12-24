import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { startLocalDaemon, type StartedDaemon } from "@zoawu/local-daemon";
import { fakeEditor, testServices } from "../support/doubles.js";

const SAMPLE = path.resolve("samples/cast-unreal/cast/agent.json");
let home: string;
let root: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let base: string;
let recorded: string[];
let waitForVoice: Promise<void> | undefined;
const leaving = () => path.join(home, "hold-editor");

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { authorization: `Bearer ${daemon.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as any };
}
async function until(check: (state: any) => boolean, who = "agent") {
  for (let i = 0; i < 200; i++) {
    const { json } = await call("GET", `/${who}/state`);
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
  waitForVoice = undefined;
  const programs = {
    openEditor: (input: Parameters<typeof fakeEditor>[0]) => fakeEditor(input, leaving()),
    record: async ({ recipe, voice }: { recipe: string; voice: { license: string } }) => {
      const speech = JSON.parse(readFileSync(recipe, "utf8")).motions["line-01"].speech;
      recorded.push(speech.says);
      await waitForVoice;
      const file = path.join(root, "cast", "voice", "line-01.wav");
      writeFileSync(file, "RIFF");
      writeFileSync(`${file}.json`, JSON.stringify({ says: speech.says, voice: speech.voice, license: voice.license }));
    },
  };
  daemon = await startLocalDaemon({ homeDir: home, engine, services: testServices(engine, home), programs });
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
  rmSync(leaving(), { force: true });
  await call("POST", "/agent/close");
  await until((s) => s.status === "closed");
  await daemon.close();
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("the cast, from the panel to the editor", () => {
  it("keeps a crowd on the shared shelf and copies its recipes into two games", async () => {
    const shelf = path.join(home, "library", "cast");
    mkdirSync(shelf, { recursive: true });
    const item = "/Game/Fab/WI_Outfit";
    writeFileSync(path.join(shelf, "clothes.json"), JSON.stringify({
      "07dc895c-0000-4000-8000-000000000000": { name: "Outfit", pieces: [{ name: "Outfit", item }] },
    }));
    writeFileSync(path.join(shelf, "catalog.json"), JSON.stringify({ library: { cuts: ["WI_Hair_S_Crop"] } }));
    const { recipe } = (await call("GET", "/agent")).json;
    const crowd = { id: "visitors", bases: [{ recipe }], count: 2, seed: 2, profile: {} };
    async function stock(method: string, route: string, body?: unknown) {
      const res = await fetch(`${daemon.url}${route}`, {
        method, headers: { authorization: `Bearer ${daemon.token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, json: await res.json() };
    }
    const shelfRoute = "/v1/library/cast/crowds";
    expect(await stock("POST", shelfRoute, crowd)).toMatchObject({ status: 409, json: { error: { code: "CROWD_UNDRESSED" } } });
    expect(await stock("GET", shelfRoute)).toEqual({ status: 200, json: { crowds: [] } });
    const tagged = { ...crowd, garments: [{ item, slot: "outfit" }] };
    expect(await stock("POST", shelfRoute, tagged)).toMatchObject({ status: 201, json: { id: crowd.id, count: 2 } });
    expect(await stock("POST", shelfRoute, tagged)).toMatchObject({ status: 409, json: { error: { code: "CROWD_EXISTS" } } });
    expect(await stock("GET", shelfRoute)).toMatchObject({ status: 200, json: { crowds: [{ id: crowd.id, count: 2 }] } });

    const otherRoot = path.join(home, "other");
    mkdirSync(otherRoot);
    const other = engine.adoptProject({
      name: "Another game", root_path: otherRoot, engine: { id: "unreal", version: "5.9" },
      privacy: "local-only", budget: { currency: "USD", max_micros: 0 },
    });
    const here = new URL(base).pathname.replace(/\/cast$/, "");
    const there = `/v1/projects/${other.project_id}`;
    const add = (where: string) => stock("POST", `${where}/crowds/visitors`);
    const people = { people: ["crowd-visitors-1", "crowd-visitors-2"] };
    expect((await call("POST", "", { id: "crowd-visitors-2" })).status).toBe(201);
    expect(await add(here)).toMatchObject({ status: 409, json: { error: { code: "CAST_EXISTS" } } });
    expect(existsSync(path.join(root, "cast", "crowd-visitors-1.json"))).toBe(false);
    expect(await add(there)).toEqual({ status: 200, json: people });
    expect(await add(there)).toEqual({ status: 200, json: people });
    const added = await stock("GET", `${there}/cast/crowd-visitors-1`);
    expect(added.json.recipe).toMatchObject({ name: "Crowd_visitors_1", wear: { Hair: { item: "WI_Hair_S_Crop" } }, shots: [], clothes: [{ item }] });
    expect(added.json.recipe.motions).toBeUndefined();
    rmSync(path.join(root, "cast", "crowd-visitors-2.json"));
    expect(await add(here)).toEqual({ status: 200, json: people });
    expect((await call("GET", "/crowd-visitors-1")).json.recipe).toEqual(added.json.recipe);
  });

  it("opens the editor, shows an asked view, orders a shot and takes it back, and closes", async () => {
    expect((await call("GET", "")).json).toMatchObject({ stage: true, people: [{ id: "agent", open: false }] });
    expect((await call("POST", "/agent/desk", { make: "night" })).status).toBe(409);

    expect((await call("POST", "/agent/open")).status).toBe(202);
    await until((s) => s.status === "ready");
    expect((await call("GET", "")).json.people).toMatchObject([{ id: "agent", open: true }]);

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

  it("asks Fab for clothes only with the owner's word, and never for a game that stays on this computer", async () => {
    await call("POST", "/agent/open");
    expect((await call("GET", "/agent/clothes")).json).toEqual({ on: false, cards: [], found: null });
    expect((await call("POST", "/agent/clothes", { look: "jacket" })).json.error.code).toBe("TOOL_OFF");
    writeFileSync(path.join(home, "tools.json"), JSON.stringify({ allowed: ["fab"] }));
    expect((await call("POST", "/agent/clothes", { look: "jacket" })).json.error.code).toBe("PROJECT_LOCAL");

    const { recipe, revision } = (await call("GET", "/agent")).json;
    const from = "9e04c752-1979-4723-b78f-6d24afc532bc";
    const wearing = (clothes: unknown) => call("PUT", "/agent", { recipe: { ...recipe, clothes }, revision });
    expect((await wearing([{ item: "/Game/Fab/WI_Coat", from: "../away" }])).status).toBe(400);
    expect((await wearing([{ item: "/Game/Fab/WI_Coat", from, set: { ClothColor: [0, 0, 0, 1] } }])).status).toBe(200);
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
    // A portrait that was not taken yet is no error, and the page asks for many of them.
    const portrait = await fetch(`${base}/agent/file/library/Nobody.png`, { headers: { authorization: `Bearer ${daemon.token}` } });
    expect(portrait.status).toBe(204);
    expect((await fetch(`${base}/agent/state`)).status).toBe(401);
  });

  it("makes a new person from the starter or from somebody of the cast", async () => {
    expect((await call("POST", "", { id: "night-guard" })).status).toBe(201);
    expect((await call("POST", "", { id: "twin", from: "agent" })).status).toBe(201);
    expect((await call("GET", "/twin")).json.recipe).toMatchObject({ name: "Cast_twin", body: { height: 183 } });
    expect((await call("POST", "", { id: "twin" })).json.error.code).toBe("CAST_EXISTS");
    expect((await call("GET", "")).json.people.map((p: any) => p.id)).toEqual(["agent", "night-guard", "twin"]);
  });

  it("makes a person with the longest allowed id readable", async () => {
    const id = "a".repeat(41);
    expect((await call("POST", "", { id })).status).toBe(201);
    expect((await call("GET", `/${id}`)).status).toBe(200);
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

  it("does not report a completed background recording for a line edited in the meantime", async () => {
    const release = Promise.withResolvers<void>();
    waitForVoice = release.promise;
    try {
      expect((await call("POST", "/agent/record")).status).toBe(202);
      const { recipe, revision } = (await call("GET", "/agent")).json;
      recipe.motions["line-01"].speech.says = "Different words.";
      expect((await call("PUT", "/agent", { recipe, revision })).status).toBe(200);
    } finally {
      release.resolve();
    }
    const { takes } = await until((s) => !s.recording);
    expect(takes["voice/line-01.wav"]).toBeUndefined();

    waitForVoice = undefined;
    expect((await call("POST", "/agent/record")).status).toBe(202);
    expect((await until((s) => !s.recording && s.takes["voice/line-01.wav"])).takes["voice/line-01.wav"]).toBeGreaterThan(0);

    const next = (await call("GET", "/agent")).json;
    next.recipe.motions["line-01"].speech.voice.seed += 1;
    expect((await call("PUT", "/agent", next)).status).toBe(200);
    expect((await call("GET", "/agent/state")).json.takes["voice/line-01.wav"]).toBeUndefined();
  });

  it("skips stale cast speech receipts in score.py", () => {
    const py = ["python", "python3"].find((cmd) => !spawnSync(cmd, ["--version"]).error);
    if (!py) throw new Error("python is required for score.py verification");
    const check = `
import json, os, sys, tempfile, types
from pathlib import Path

sheet = types.SimpleNamespace(
    set_display_rate=lambda *a: None,
    get_bindings=lambda: [],
    set_playback_start=lambda *a: None,
    set_playback_end=lambda *a: None,
    add_possessable=lambda *a: types.SimpleNamespace(
        add_track=lambda *a: types.SimpleNamespace(
            add_section=lambda: types.SimpleNamespace(
                set_range=lambda *a: None,
                get_editor_property=lambda *a: types.SimpleNamespace(set_editor_property=lambda *a: None),
                set_editor_property=lambda *a: None,
            )
        )
    ),
)
sys.modules["unreal"] = types.SimpleNamespace(
    AssetToolsHelpers=types.SimpleNamespace(get_asset_tools=lambda: types.SimpleNamespace(create_asset=lambda *a: sheet)),
    EditorAssetLibrary=types.SimpleNamespace(does_asset_exist=lambda p: True),
    load_asset=lambda p: sheet,
    FrameRate=lambda *a: a,
    LevelSequence=object,
    LevelSequenceFactoryNew=object,
    LevelSequenceEditorBlueprintLibrary=types.SimpleNamespace(close_level_sequence=lambda: None, open_level_sequence=lambda *a: None),
    SkeletalMeshComponent=object,
    MovieSceneSkeletalAnimationTrack=object,
)
sys.path.insert(0, str(Path("workers/unreal").resolve()))
import score

with tempfile.TemporaryDirectory() as folder:
    os.makedirs(os.path.join(folder, "voice"))
    wav = os.path.join(folder, "voice", "line-01.wav")
    Path(wav).write_bytes(b"RIFF")
    Path(wav + ".json").write_text(json.dumps({"says": "Old words", "voice": {"instruction": "Calm", "seed": 1}, "license": "mit"}), encoding="utf-8")

    actor = types.SimpleNamespace(get_components_by_class=lambda *a: [types.SimpleNamespace(get_name=lambda: "Face"), types.SimpleNamespace(get_name=lambda: "Body")])
    s = score.Score(actor, folder)
    matching = {"Face": "F", "Body": "B", "speech": {"file": "voice/line-01.wav", "says": "Old words", "voice": {"instruction": "Calm", "seed": 1}}}
    edited_says = {"Face": "F", "Body": "B", "speech": {"file": "voice/line-01.wav", "says": "New words", "voice": {"instruction": "Calm", "seed": 1}}}
    edited_voice = {"Face": "F", "Body": "B", "speech": {"file": "voice/line-01.wav", "says": "Old words", "voice": {"instruction": "Calm", "seed": 2}}}

    assert s.recorded(matching) is not None
    assert s.recorded(edited_says) is None
    assert s.recorded(edited_voice) is None

    composed = []
    def fake_compose(motion):
        composed.append(motion)
        clip = types.SimpleNamespace(get_play_length=lambda: 1.0)
        if False:
            yield
        return {"Face": clip, "Body": clip}
    s.compose = fake_compose
    for _ in s.play(edited_says):
        pass
    assert "speech" not in composed[-1], composed[-1]
    for _ in s.play(matching):
        pass
    assert composed[-1].get("speech") == matching["speech"], composed[-1]

    os.remove(wav + ".json")
    assert s.recorded(matching) is None
`;
    const run = spawnSync(py, ["-B", "-c", check], { encoding: "utf8" });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("says so when the editor falls over", async () => {
    await call("POST", "/agent/open");
    const { pid } = await until((s) => s.status === "ready");
    process.kill(pid);
    expect((await until((s) => s.status === "closed")).problem).toContain("closed by itself");
    expect(existsSync(path.join(root, "Saved", "Cast", "agent", "desk.json"))).toBe(false);
  });

  it("goes on when somebody is called back while the editor still leaves, and from person to person", async () => {
    await call("POST", "/agent/open");
    await until((s) => s.status === "ready");
    writeFileSync(leaving(), "");
    expect((await call("POST", "/agent/close")).json.status).toBe("closing");
    expect((await call("POST", "/agent/desk", { stop: "x" })).status).toBeGreaterThanOrEqual(400); // would call the old one back
    expect((await call("POST", "/agent/open")).json.status).toBe("opening");
    rmSync(leaving());
    expect((await until((s) => s.status === "ready")).problem).toBeNull();

    await call("POST", "", { id: "twin", from: "agent" });
    await call("POST", "/twin/open");
    await until((s) => s.status === "ready", "twin");
    expect((await call("GET", "")).json.people).toMatchObject([
      { id: "agent", open: false },
      { id: "twin", open: true },
    ]);
    await call("POST", "/twin/close");
    await until((s) => s.status === "closed", "twin");
  });
});
