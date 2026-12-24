import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askTools, type Tool } from "@zoawu/engine-adapters";
import { sizeOf, StockRoom, Tools } from "@zoawu/local-daemon";

let home: string, stock: StockRoom;
const put = (file: string, bytes: number) => {
  mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  writeFileSync(path.join(home, file), Buffer.alloc(bytes));
};
const measured = async () => {
  for (;;) {
    const answer = await stock.list();
    if (!answer.measuring) return answer;
    await new Promise((r) => setTimeout(r, 5));
  }
};

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-stock-"));
  stock = new StockRoom(home, new Tools(home, []));
  vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(home, { recursive: true, force: true });
});

describe("the room that things take", () => {
  it("counts what becomes free apart from what a game holds as well", async () => {
    put("warehouse/Content/Weapons/a.uasset", 100);
    put("warehouse/Content/Weapons/deep/b.uasset", 30);
    mkdirSync(path.join(home, "game"));
    linkSync(path.join(home, "warehouse/Content/Weapons/a.uasset"), path.join(home, "game", "a.uasset"));
    expect(await sizeOf(path.join(home, "warehouse"))).toEqual({ bytes: 30, shared: 100 });

    const { items } = await measured();
    expect(items).toMatchObject([{ id: "pack.Weapons", kind: "pack", needed: true, bytes: 30, shared: 100 }]);
    await stock.remove("pack.Weapons");
    expect(readdirSync(path.join(home, "warehouse/Content"))).toEqual([]);
    expect(readFileSync(path.join(home, "game", "a.uasset"))).toHaveLength(100);
  });

  it("names packs and leftovers, never what Zoawu or the engine made there", async () => {
    for (const dir of ["Zoawu", "ZoawuSounds", "Developers", "__ExternalActors__", "Old_Rocks"]) put(`warehouse/Content/${dir}/x.uasset`, 5);
    put("warehouse/Intermediate/x", 7);
    put("warehouse/Saved/x", 7);
    expect((await measured()).items.map((i) => [i.id, i.name, i.needed, i.bytes])).toEqual([["pack.Old_Rocks", "Old Rocks", false, 5], ["leftover.Intermediate", "Build leftovers", false, 7]]);
  });

  it("names a download that was stopped, and lets it go", async () => {
    put("tools/pictures.coming/kit/model.gguf.part", 40);
    const { items } = await measured();
    expect(items).toMatchObject([{ id: "leftover.pictures", kind: "leftover", bytes: 40 }]);
    await stock.remove("leftover.pictures");
    expect(readdirSync(path.join(home, "tools"))).toEqual([]);
  });

  it("keeps a running download out of the list", async () => {
    const tools = new Tools(home, []);
    vi.spyOn(tools, "fetching").mockImplementation((id) => id === "pictures");
    stock = new StockRoom(home, tools);
    put("tools/pictures.coming/kit/model.gguf.part", 40);
    expect((await measured()).items).toEqual([]);
  });

  it("deletes only what it has named", async () => {
    put("warehouse/Content/Zoawu/x.uasset", 5);
    put("state/zoawu.db", 5);
    for (const id of ["pack.Zoawu", "pack...", "pack.../../state", "program.state", ""]) await expect(stock.remove(id), id).rejects.toThrow("not on the computer");
    expect(existsSync(path.join(home, "state/zoawu.db"))).toBe(true);
  });

  it("works through a store that is a link, and never deletes what a link inside leads to", async () => {
    put("elsewhere/Content/Rocks/x.uasset", 5);
    put("mine/precious.txt", 5);
    symlinkSync(path.join(home, "elsewhere"), path.join(home, "warehouse"), "junction");
    symlinkSync(path.join(home, "mine"), path.join(home, "elsewhere/Content/Rocks/link"), "junction");
    expect((await measured()).items).toMatchObject([{ id: "pack.Rocks", bytes: 5 }]);
    await stock.remove("pack.Rocks");
    expect(existsSync(path.join(home, "elsewhere/Content/Rocks"))).toBe(false);
    expect(existsSync(path.join(home, "mine/precious.txt"))).toBe(true);
  });

  it("leaves a program alone that lies where somebody else put it, and says so", async () => {
    put("far/voice.exe", 50);
    put("far/voice.gguf", 50);
    mkdirSync(path.join(home, "tools/voice"), { recursive: true });
    writeFileSync(path.join(home, "tools/voice/voice.json"), JSON.stringify({ name: "V", cli: path.join(home, "far/voice.exe"), model: path.join(home, "far/voice.gguf") }));
    const { items } = await measured();
    expect(items[0]!.about).toContain("leaves it");
    await stock.remove("program.voice");
    expect((await stock.list()).items).toEqual([]);
    expect(existsSync(path.join(home, "far/voice.gguf"))).toBe(true);
  });

  it("counts and removes the new kits, including a folder of shape models", async () => {
    for (const id of ["effects", "pictures", "shapes"]) {
      const model = id === "shapes" ? "models" : "model.bin";
      put(`tools/${id}/app.exe`, 2);
      put(`tools/${id}/${id === "shapes" ? "models/model.bin" : model}`, 9);
      const card = JSON.stringify({ name: id, cli: "app.exe", model });
      writeFileSync(path.join(home, "tools", id, `${id}.json`), card);
      const answer = await measured();
      expect(answer.programs[id]).toBe(11 + Buffer.byteLength(card));
      expect(answer.items).toMatchObject([{ id: `program.${id}`, kind: "program", bytes: answer.programs[id], back: "Install it again under Tools." }]);
      expect((await stock.remove(`program.${id}`)).items).toEqual([]);
      expect(existsSync(path.join(home, "tools", id))).toBe(false);
    }
  });

  it("has Ollama delete its own models", async () => {
    const asked: Array<[string | undefined, unknown]> = [];
    let models = [{ name: "qwen3:8b", size: 5e9 }];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (url.endsWith("/api/delete")) (asked.push([init.method, JSON.parse(String(init.body))]), (models = []));
      return new Response(JSON.stringify({ models }));
    });
    expect((await stock.list()).items).toMatchObject([{ id: "model.qwen3:8b", bytes: 5e9 }]);
    expect((await stock.remove("model.qwen3:8b")).items).toEqual([]);
    expect(asked).toEqual([["DELETE", { model: "qwen3:8b" }]]);
  });
});

describe("programs that come and go", () => {
  it("opens the installer for a missing program, and its own way out for one that is here", async () => {
    let here = false;
    const opened: string[] = [];
    const tool: Tool = { id: "blender", name: "Blender", group: "make", does: "Builds.", get: "https://blender.org", installer: { get: "get it", remove: "take it off" }, probe: async () => ({ state: here ? "ready" : "missing" }) };
    const tools = new Tools(home, [tool, { ...tool, id: "fab", installer: undefined as never }], (command) => void opened.push(command));
    await tools.start("blender");
    here = true;
    tools.remove("blender");
    expect(opened).toEqual(["get it", "take it off"]);
    expect(() => tools.remove("fab")).toThrow("not removed from here");
    await expect(tools.start("blender")).rejects.toThrow("cannot be started");
    if (process.platform === "win32") {
      expect(await askTools([tool], new Set())).toMatchObject([{ state: "ready", removal: "Remove" }]);
      here = false;
      expect(await askTools([tool], new Set())).toMatchObject([{ state: "missing", action: "Install" }]);
    }
  });
});
