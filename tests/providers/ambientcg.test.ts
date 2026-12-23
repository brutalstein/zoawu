import { execFileSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { findProgram } from "@zoawu/engine-adapters";
import { AmbientCg, PolyHaven, type MapPacker } from "@zoawu/providers";
import { scanPage } from "../../packages/core/src/orchestration/release-rights.js";
import { packMaps } from "../../services/local-daemon/src/library/maps.js";

/** A zip as the library sends it. Of `deep` files the bytes are packed. */
function zip(files: Record<string, string>, deep = false): Buffer {
  const [bodies, list]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [raw, title] = [Buffer.from(text), Buffer.from(name)];
    const bytes = deep ? deflateRawSync(raw) : raw;
    const [head, entry] = [Buffer.alloc(30), Buffer.alloc(46)];
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deep ? 8 : 0, 10);
    entry.writeUInt32LE(bytes.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(title.length, 28);
    entry.writeUInt32LE(at, 42);
    bodies.push(head, title, bytes);
    list.push(entry, title);
    at += 30 + title.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(list.length / 2, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...bodies, ...list, end]);
}
const MAPS = { "Sand1_2K-JPG_Color.jpg": "colour", "Sand1_2K-JPG_NormalDX.jpg": "bumps", "Sand1_2K-JPG_Roughness.jpg": "rough", "Sand1_2K-JPG_AmbientOcclusion.jpg": "shade", "../../evil.jpg": "x" };
const listed = (id: string, maps: string[], width = 0) => ({ id, title: id, maps, prettyTags: ["beach"], dimensions: { width, height: width }, thumbnails: { "256-JPG-242424": "https://elsewhere.example/a.jpg" } });
const pack: MapPacker = async (maps) => Buffer.from(Object.entries(maps).map(([k, v]) => `${k}=${v}`).sort().join(" "));

function library(sent: Buffer, to = "https://acg-download.struffelproductions.com/a.zip") {
  return new AmbientCg(pack, async (input) => {
    const url = String(input);
    if (url.includes("/api/v3/")) return Response.json({ totalResults: 3, assets: [listed("Sand1", ["color", "normal", "roughness"], 120), listed("Leaf1", ["color", "normal", "roughness", "opacity"]), listed("Plain1", ["color"])] });
    return url.includes("/get?") ? new Response(null, { status: 302, headers: { location: to } }) : new Response(new Uint8Array(sent));
  });
}

describe("the surfaces of ambientCG", () => {
  it("are listed when all three pictures are there, under a mark of their own", async () => {
    const cards = await library(zip(MAPS)).catalog("textures");
    expect(cards).toEqual([{ id: "acg-Sand1", name: "Sand1", about: "", tags: ["beach"], size: [120, 120], whole: [120, 120], picture: "", by: ["ambientCG"] }]);
    expect(await library(zip(MAPS)).catalog("models")).toEqual([]);
    expect([new PolyHaven().has("acg-Sand1"), new PolyHaven().has("coast_sand_01"), library(zip(MAPS)).has("acg-Sand1")]).toEqual([false, true, true]);
  });

  it.each([false, true])("come out of the zip as Zoawu names them, packed: %s", async (deep) => {
    const files = await library(zip(MAPS, deep)).scan("textures", "acg-Sand1");
    expect(files.map((f) => [f.path, f.bytes.toString()])).toEqual([["T_acg-Sand1_diff.jpg", "colour"], ["T_acg-Sand1_nor_dx.jpg", "bumps"], ["T_acg-Sand1_arm.jpg", "rough=rough shade=shade"]]);
  });

  it("say where they come from in the words that a release believes", () => {
    for (const [library, id] of [[new PolyHaven(), "sand_01"], [new AmbientCg(packMaps), "acg-Ground054"]] as const) {
      expect(library.has(id)).toBe(true);
      expect(scanPage(id)).toBe(library.page(id));
    }
  });

  it("come from nowhere else, and not broken", async () => {
    await expect(library(zip(MAPS), "http://169.254.169.254/x").scan("textures", "acg-Sand1")).rejects.toThrow(/SSRF guard/);
    await expect(library(Buffer.from("no zip")).scan("textures", "acg-Sand1")).rejects.toThrow(/damaged/);
    await expect(library(zip({})).scan("textures", "acg-Sand1")).rejects.toThrow(/has no Roughness/);
    await expect(library(zip(MAPS)).scan("textures", "acg-../x")).rejects.toThrow(/not a surface/);
  });

  const ffmpeg = findProgram("ffmpeg");
  it.skipIf(!ffmpeg)("have shade in red, roughness in green and metal in blue", async () => {
    const grey = (level: number) => execFileSync(ffmpeg!, ["-v", "error", "-f", "lavfi", "-i", `color=c=0x${level.toString(16).repeat(3)}:s=16x16,format=yuvj444p`, "-frames:v", "1", "-f", "mjpeg", "-"]);
    const pixel = async (maps: Parameters<MapPacker>[0]) => [...execFileSync(ffmpeg!, ["-v", "error", "-f", "mjpeg", "-i", "-", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { input: await packMaps(maps) }).subarray(0, 3)];
    const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(Math.abs(v - want[i]!), `${got}`).toBeLessThan(6));
    near(await pixel({ shade: grey(0xc0), rough: grey(0x80), metal: grey(0x40) }), [0xc0, 0x80, 0x40]);
    near(await pixel({ rough: grey(0x80) }), [255, 0x80, 0]);
  });
});
