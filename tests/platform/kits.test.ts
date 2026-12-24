import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Kits, type Kit } from "../../services/local-daemon/src/runtime/kits.js";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

let home: string;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const kit: Kit = {
  id: "voice",
  files: [
    { url: "https://example.invalid/app", sha256: hash("zip"), bytes: 3, to: "app.zip" },
    { url: "https://example.invalid/model", sha256: hash("model"), bytes: 5, to: "voice.gguf" },
  ],
  card: { name: "New voice", cli: "app/voice.exe", model: "voice.gguf", license: "apache_2_0" },
};
const at = (file: string) => path.join(home, "tools", "voice", file);
const unpack = async (_zip: string, to: string) => {
  mkdirSync(to, { recursive: true });
  writeFileSync(path.join(to, "voice.exe"), "app");
};
const free = async () => 20e9;

beforeEach(() => { home = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "zoawu-kits-"))); }); // The runner of the CI has a short name for it.
afterEach(() => rmSync(home, { recursive: true, force: true }));

it("finishes a kit in order, continuing the partial file with Range", async () => {
  const get = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("zip"))
    .mockResolvedValueOnce(new Response("mo"))
    .mockResolvedValueOnce(new Response("del", { status: 206, headers: { "content-range": "bytes 2-4/5" } }));
  const kits = new Kits(home, [kit], get, unpack, free);
  expect(kits.bytes("voice")).toBe(8);
  await expect(kits.fetch("voice")).rejects.toThrow("connection broke off");
  expect(existsSync(at("voice.json"))).toBe(false);
  await kits.fetch("voice");
  expect(get.mock.calls.map(([url]) => url)).toEqual([kit.files[0]!.url, kit.files[1]!.url, kit.files[1]!.url]);
  expect(get.mock.calls[2]![1]?.headers).toEqual({ range: "bytes=2-" });
  expect(readFileSync(at("voice.gguf"), "utf8")).toBe("model");
  expect(JSON.parse(readFileSync(at("voice.json"), "utf8"))).toEqual(kit.card);
  expect(existsSync(at("app.zip"))).toBe(false);
  expect(kits.state("voice")).toBeUndefined();
});

it("throws away a wrong hash and starts that file over", async () => {
  const get = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("zip"))
    .mockResolvedValueOnce(new Response("wrong"))
    .mockResolvedValueOnce(new Response("model"));
  const kits = new Kits(home, [kit], get, unpack, free);
  await expect(kits.fetch("voice")).rejects.toThrow("thrown away");
  await kits.fetch("voice");
  expect(get.mock.calls[2]![1]?.headers).toBeUndefined();
});

it("checks free space before asking for a file", async () => {
  const get = vi.fn<typeof fetch>();
  const kits = new Kits(home, [kit], get, unpack, async () => 0);
  await expect(kits.fetch("voice")).rejects.toThrow("not enough room");
  expect(get).not.toHaveBeenCalled();
});

it("stops an unpack before publishing the card and resumes without fetching again", async () => {
  const entered = Promise.withResolvers<void>();
  const leave = Promise.withResolvers<void>();
  const get = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("zip")).mockResolvedValueOnce(new Response("model"));
  const expand = vi.fn(async (zip: string, to: string) => {
    entered.resolve();
    await leave.promise;
    await unpack(zip, to);
  });
  const kits = new Kits(home, [kit], get, expand, free);
  const job = kits.fetch("voice");
  await entered.promise;
  kits.stop("voice");
  leave.resolve();
  await expect(job).rejects.toThrow();
  expect(existsSync(at("voice.json"))).toBe(false);
  await kits.fetch("voice");
  expect(get).toHaveBeenCalledTimes(2);
});

it.each(["setting aside", "publishing"])("keeps the old program when Windows blocks %s a kit", async (when) => {
  mkdirSync(at(""), { recursive: true });
  writeFileSync(at("voice.json"), "Breeze");
  const get = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("zip")).mockResolvedValueOnce(new Response("model"));
  const expand = async (zip: string, to: string) => {
    expect(readFileSync(at("voice.json"), "utf8")).toBe("Breeze");
    await unpack(zip, to);
  };
  const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
  vi.mocked(renameSync).mockImplementation((from, to) => {
    if (when === "setting aside" ? from === at("") : to === at("") && from === path.join(home, "tools", "voice.coming", "kit")) {
      throw Object.assign(new Error("Locked"), { code: "EPERM" });
    }
    fs.renameSync(from, to);
  });
  const kits = new Kits(home, [kit], get, expand, free);
  try {
    await expect(kits.fetch("voice")).rejects.toThrow("Close the program");
    expect(readFileSync(at("voice.json"), "utf8")).toBe("Breeze");
  } finally {
    vi.mocked(renameSync).mockImplementation(fs.renameSync);
  }
  await kits.fetch("voice");
  expect(get).toHaveBeenCalledTimes(2);
  expect(JSON.parse(readFileSync(at("voice.json"), "utf8"))).toEqual(kit.card);
});
