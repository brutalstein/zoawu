import { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZoawuEngine } from "@zoawu/core";
import { Library, startLocalDaemon, type StartedDaemon, type Tools } from "@zoawu/local-daemon";
import { PolyHaven } from "@zoawu/providers";
import { atoll } from "../support/atoll.js";
import { fakeEditor, testServices } from "../support/doubles.js";
import { Trash } from "../../services/local-daemon/src/runtime/trash.js";

let home: string;
let root: string;
let engine: ZoawuEngine;
let daemon: StartedDaemon;
let id: string;
let heldEditor: ChildProcess | undefined;

const at = (file: string) => path.join(root, file);
function lay(file: string, text = "x") {
  mkdirSync(path.dirname(at(file)), { recursive: true });
  writeFileSync(at(file), text);
}
async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${daemon.url}/v1/projects${route}`, {
    method,
    headers: { authorization: `Bearer ${daemon.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json()) as any };
}
const trash = (what: string, of: string) => call("POST", `/${id}/trash`, { what, of });
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("It never came to that.");
}

beforeEach(async () => {
  heldEditor = undefined;
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-removal-"));
  root = path.join(home, "game");
  mkdirSync(root);
  writeFileSync(at("Game.uproject"), "{}");
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: true });
  daemon = await startLocalDaemon({
    homeDir: home,
    engine,
    services: testServices(engine),
    programs: { openEditor: (input) => heldEditor ?? fakeEditor(input), library: new Library(engine, { allowed: () => new Set() } as unknown as Tools, home, [new PolyHaven()]), bringPlayer: () => undefined },
  });
  id = engine.adoptProject({ name: "Trial", root_path: root, engine: { id: "unreal", version: "5.9" }, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } }).project_id;
});
afterEach(async () => {
  await daemon.close();
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("what is removed", () => {
  it("finishes an interrupted trash move before permanently forgetting it", async () => {
    const broker = engine.getProjectPathBroker(id);
    lay("world/alley.json");
    lay("Saved/World/alley/take.png");
    const removed = new Trash().put(broker, { what: "place", of: "alley", name: "Alley" }, ["world/alley.json", "Saved/World/alley"], new Promise(() => {}));
    const restarted = new Trash();
    expect(restarted.list(broker)).toEqual([removed]);
    await restarted.forget(broker, removed.id);
    expect(existsSync(at("Saved/World/alley"))).toBe(false);
    expect(restarted.list(broker)).toEqual([]);
  });

  it("does not move or delete a replacement file when a pending trash move retries", async () => {
    const broker = engine.getProjectPathBroker(id);
    lay("world/alley.json", "old-recipe");
    lay("Content/Zoawu/Worlds/alley.umap", "old-map");
    const removed = new Trash().put(
      broker,
      { what: "place", of: "alley", name: "Alley" },
      ["world/alley.json", "Content/Zoawu/Worlds/alley.umap"],
      new Promise(() => {}),
    );
    lay("Content/Zoawu/Worlds/alley.umap.next", "replacement-map");
    rmSync(at("Content/Zoawu/Worlds/alley.umap"));
    renameSync(at("Content/Zoawu/Worlds/alley.umap.next"), at("Content/Zoawu/Worlds/alley.umap"));

    const restarted = new Trash();
    expect(restarted.list(broker)).toEqual([removed]);
    await restarted.settled();
    expect(readFileSync(at("Content/Zoawu/Worlds/alley.umap"), "utf8")).toBe("replacement-map");
    await restarted.forget(broker, removed.id);
    expect(readFileSync(at("Content/Zoawu/Worlds/alley.umap"), "utf8")).toBe("replacement-map");

    lay("world/plaza.json", "old-plaza");
    lay("Saved/World/plaza/old.png", "old");
    const plaza = new Trash().put(
      broker,
      { what: "place", of: "plaza", name: "Plaza" },
      ["world/plaza.json", "Saved/World/plaza"],
      new Promise(() => {}),
    );
    lay("world/plaza.json", "new-plaza");
    lay("Saved/World/plaza/new.png", "keep");
    const afterRecreate = new Trash();
    expect(afterRecreate.list(broker)).toEqual([plaza]);
    await afterRecreate.settled();
    await afterRecreate.forget(broker, plaza.id);
    expect(readFileSync(at("Saved/World/plaza/new.png"), "utf8")).toBe("keep");
  });
  it("leaves the game with all that was made of it, and comes back as it was", async () => {
    await call("POST", `/${id}/world`, { id: "alley", name: "Back alley" });
    lay("Content/Zoawu/Worlds/alley.umap", "level");
    await call("POST", `/${id}/world/alley/open`);
    await until(async () => (await call("GET", `/${id}/world/alley/state`)).json.status === "ready");
    lay("Saved/World/alley/shot.png", "picture");
    const recipe = readFileSync(at("world/alley.json"), "utf8");

    // It is off the list at once, also while the editor is still leaving it.
    const { removed } = (await trash("place", "alley")).json;
    expect(removed).toMatchObject({ what: "place", of: "alley", name: "Back alley" });
    expect((await call("GET", `/${id}/world`)).json.places).toEqual([]);
    expect((await call("GET", `/${id}/world/alley/state`)).status).toBe(404);
    await until(() => !existsSync(at("Content/Zoawu/Worlds/alley.umap")) && !existsSync(at("Saved/World/alley")));
    expect(readFileSync(at(".zoawu-trash/.gitignore"), "utf8")).toBe("*\n");
    expect((await call("GET", `/${id}/trash`)).json.removed).toEqual([removed]);

    expect((await call("POST", `/${id}/trash/${removed.id}`)).status).toBe(200);
    expect(readFileSync(at("world/alley.json"), "utf8")).toBe(recipe);
    expect(readFileSync(at("Content/Zoawu/Worlds/alley.umap"), "utf8")).toBe("level");
    expect(readFileSync(at("Saved/World/alley/shot.png"), "utf8")).toBe("picture");
    expect((await call("GET", `/${id}/trash`)).json.removed).toEqual([]);
  });

  it("does not come back over something new of the same name, and can be thrown away for good", async () => {
    await call("POST", `/${id}/cast`, { id: "marta" });
    const { removed } = (await trash("person", "marta")).json;
    await call("POST", `/${id}/cast`, { id: "marta" });
    const now = readFileSync(at("cast/marta.json"), "utf8");
    expect((await call("POST", `/${id}/trash/${removed.id}`)).json.error.code).toBe("NAME_TAKEN");
    expect(readFileSync(at("cast/marta.json"), "utf8")).toBe(now);
    expect((await call("DELETE", `/${id}/trash/${removed.id}`)).status).toBe(200);
    expect(existsSync(at(`.zoawu-trash/${removed.id}`))).toBe(false);
    expect((await call("DELETE", `/${id}/trash/${removed.id}`)).status).toBe(404);
    expect((await call("DELETE", `/${id}/trash/${encodeURIComponent("../world")}`)).status).toBe(404);
    expect((await trash("person", "../marta")).status).toBe(400);
  });

  it("reserves the old name while an editor still has files that belong in trash", async () => {
    heldEditor = new ChildProcess();
    await call("POST", `/${id}/world`, { id: "alley" });
    await call("POST", `/${id}/world/alley/open`);
    try {
      lay("Saved/World/alley/take.png", "old");
      expect((await trash("place", "alley")).status).toBe(200);
      expect((await call("POST", `/${id}/world`, { id: "alley" })).json.error?.code).toBe("ROOM_REMOVING");
    } finally {
      heldEditor.emit("exit");
      await until(() => !existsSync(at("Saved/World/alley")));
    }
    expect((await call("POST", `/${id}/world`, { id: "alley" })).status).toBe(201);
  });

  it("takes a mission out with its voices and pictures, and leaves the place it is played in", async () => {
    expect((await call("POST", `/${id}/play`, { id: "gala", plan: atoll() })).status).toBe(201);
    const mine = ["play/gala.json", "Content/Zoawu/Play/gala.json", "Content/Zoawu/Play/gala/one.wav", "Saved/Play/gala-plain/001_play.png"];
    for (const file of mine.slice(1)) lay(file);
    const { removed } = (await trash("mission", "gala")).json;
    expect(removed).toMatchObject({ what: "mission", of: "gala", name: atoll().title });
    await until(() => !mine.some((file) => existsSync(at(file))));
    expect((await call("GET", `/${id}/play`)).json).toEqual([]);
    expect((await call("GET", `/${id}/world`)).json.places).toHaveLength(1);
    expect((await call("POST", `/${id}/trash/${removed.id}`)).status).toBe(200);
    expect(mine.every((file) => existsSync(at(file)))).toBe(true);
    expect((await trash("place", "gala")).json.note).toContain(`The mission ${atoll().title} needs it`);
    expect((await trash("mission", "nowhere")).status).toBe(404);
    expect((await trash("mission", "../gala")).status).toBe(400);
  });

  it("takes only the recordings along that nobody else uses", async () => {
    await call("POST", `/${id}/cast`, { id: "ann" });
    const recipe = JSON.parse(readFileSync(at("cast/ann.json"), "utf8"));
    const say = (file: string) => ({ ...(Object.values(recipe.motions ?? {})[0] ?? { Face: "a", Body: "b" }) as object, speech: { file, says: "Hello.", voice: { instruction: "calm", seed: 1 } } });
    writeFileSync(at("cast/ann.json"), JSON.stringify({ ...recipe, motions: { one: say("voice/own.wav"), two: say("voice/shared.wav") } }));
    writeFileSync(at("cast/bob.json"), JSON.stringify({ ...recipe, name: "Cast_bob", motions: { one: say("voice/shared.wav") } }));
    for (const file of ["own.wav", "own.wav.json", "shared.wav"]) lay(`cast/voice/${file}`);
    expect((await trash("person", "ann")).status).toBe(200);
    await until(() => !existsSync(at("cast/voice/own.wav.json")));
    expect(existsSync(at("cast/voice/own.wav"))).toBe(false);
    expect(existsSync(at("cast/voice/shared.wav"))).toBe(true);
  });

  it("removes a place, a person and a scene whose file cannot be read, and lists the rest of the trash next to a broken entry", async () => {
    for (const [folder, what] of [["world", "place"], ["cast", "person"], ["film", "scene"]] as const) {
      lay(`${folder}/broken.json`, '{"name": 4}');
      expect((await trash(what, "broken")).status).toBe(200);
      expect(existsSync(at(`${folder}/broken.json`))).toBe(false);
    }
    lay("Scans/own_broken/source.json", "{");
    expect((await call("GET", `/${id}/models`)).json.models).toMatchObject([{ id: "own_broken", name: "broken" }]);
    lay(".zoawu-trash/zz-abcdef/thing.json", "{");
    expect(new Trash().list(engine.getProjectPathBroker(id)).map((r) => r.what).sort()).toEqual(["person", "place", "scene"]);
  });

  it("says where a model stood", async () => {
    lay("Scans/own_door/source.json", JSON.stringify({ name: "Door", size: [90, 10, 200], sha256: "x", brought_at: "2026-12-22" }));
    await call("POST", `/${id}/world`, { id: "alley", name: "Back alley" });
    const { recipe, revision } = (await call("GET", `/${id}/world/alley`)).json;
    recipe.pieces.push({ id: "door-1", what: "scan", scan: "own_door", at: [0, 0, 0] });
    await call("PUT", `/${id}/world/alley`, { recipe, revision });
    const { note, removed } = (await trash("model", "own_door")).json;
    expect(note).toContain("once in Back alley");
    expect((await call("GET", `/${id}/models`)).json.models).toEqual([]);
    await call("POST", `/${id}/trash/${removed.id}`);
    expect((await call("GET", `/${id}/models`)).json.models).toHaveLength(1);
  });

  it("is a whole game too: it leaves the Studio, and its folder stays", async () => {
    expect((await call("DELETE", `/${id}`)).json.folder).toBe(engine.getProjectPathBroker(id).canonicalRoot);
    expect((await call("GET", "")).json.projects).toEqual([]);
    expect((await call("GET", "?removed=1")).json.projects).toMatchObject([{ project_id: id, name: "Trial" }]);
    expect(existsSync(at("Game.uproject"))).toBe(true);
    await call("POST", `/${id}/back`);
    expect((await call("PUT", `/${id}`, { name: "Trial two" })).json.project.name).toBe("Trial two");
    expect((await call("GET", "")).json.projects).toHaveLength(1);
  });

  it("removes and lists a project even when its folder is gone or cannot be created", async () => {
    const blockedRoot = path.join(home, "blocked-game");
    mkdirSync(blockedRoot);
    const target = { platform: "windows-x64" as const, resolution: [1920, 1080] as [number, number], fps_goal: 60 };
    const blocked = engine.adoptProject({ name: "Blocked", root_path: blockedRoot, engine: { id: "unreal", version: "5.9" }, target, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
    const blockedFolder = engine.getProjectRootPath(blocked.project_id);
    // Replacing the folder with a regular file makes mkdirSync fail like an inaccessible drive.
    rmSync(blockedRoot, { recursive: true, force: true });
    writeFileSync(blockedRoot, "not-a-dir");

    const deletedRoot = path.join(home, "deleted-game");
    mkdirSync(deletedRoot);
    const deleted = engine.adoptProject({ name: "Deleted", root_path: deletedRoot, engine: { id: "unreal", version: "5.9" }, target, privacy: "local-only", budget: { currency: "USD", max_micros: 0 } });
    const deletedFolder = engine.getProjectRootPath(deleted.project_id);
    rmSync(deletedRoot, { recursive: true, force: true });

    const delBlocked = await call("DELETE", `/${blocked.project_id}`);
    expect(delBlocked).toEqual({ status: 200, json: { folder: blockedFolder } });
    const delDeleted = await call("DELETE", `/${deleted.project_id}`);
    expect(delDeleted).toEqual({ status: 200, json: { folder: deletedFolder } });
    expect(existsSync(deletedRoot)).toBe(false);

    const listed = await call("GET", "?removed=1");
    expect(listed.status).toBe(200);
    expect(listed.json.projects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ project_id: blocked.project_id, folder: blockedFolder }),
        expect.objectContaining({ project_id: deleted.project_id, folder: deletedFolder }),
      ]),
    );
    expect(existsSync(deletedRoot)).toBe(false);
  });

  it("rejects concurrent restore and forget on a pending trash item and fails if files are gone", async () => {
    const broker = engine.getProjectPathBroker(id);
    lay("world/alley.json", "recipe");
    lay("Saved/World/alley/take.png", "pic");
    const gate = Promise.withResolvers<void>();
    const pendingTrash = new Trash();
    const removed = pendingTrash.put(broker, { what: "place", of: "alley", name: "Alley" }, ["world/alley.json", "Saved/World/alley"], gate.promise);

    const forgetting = pendingTrash.forget(broker, removed.id);
    await expect(pendingTrash.bringBack(broker, removed.id)).rejects.toMatchObject({ code: "TRASH_BUSY" });
    gate.resolve();
    await forgetting;
    expect(existsSync(at("world/alley.json"))).toBe(false);
    await expect(pendingTrash.bringBack(broker, removed.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Even when thing.json remains, bringBack must fail if the backed-up files were removed.
    lay("world/plaza.json", "recipe");
    const plaza = pendingTrash.put(broker, { what: "place", of: "plaza", name: "Plaza" }, ["world/plaza.json"]);
    await pendingTrash.settled(plaza.id);
    rmSync(at(`.zoawu-trash/${plaza.id}/files`), { recursive: true, force: true });
    await expect(pendingTrash.bringBack(broker, plaza.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
