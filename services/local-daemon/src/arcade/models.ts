import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ArcadeDesign } from "@zoawu/contracts";
import { writeFileAtomicSync, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { lightModel, lightSky, packGlb, type Gltf, type LightModel, type LightSky, type LightSurface, type Shrink } from "@zoawu/engine-adapters";
import type { ScanCard, ScanKind } from "@zoawu/providers";
import type { Browser } from "playwright-core";
import type { Library } from "../library/library.js";
import { isOwn, Models } from "../library/models.js";
import { openBrowser } from "./tester.js";

/** Runs in the page: there is no other way here to read every kind of picture. Where the second one is dark, the first has a hole. */
const SMALLER = `async ([data, side, holes]) => {
  const read = async (from) => createImageBitmap(await (await fetch(from)).blob()), image = await read(data), by = Math.min(1, side / Math.max(image.width, image.height)), wide = Math.max(1, Math.round(image.width * by)), tall = Math.max(1, Math.round(image.height * by));
  const draw = (what) => { const paint = new OffscreenCanvas(wide, tall).getContext("2d"); paint.imageSmoothingQuality = "high"; paint.drawImage(what, 0, 0, wide, tall); return paint; }, paint = draw(image);
  if (holes) { const all = paint.getImageData(0, 0, wide, tall), cut = draw(await read(holes)).getImageData(0, 0, wide, tall).data; for (let i = 0; i < cut.length; i += 4) all.data[i + 3] = Math.max(1, cut[i]); paint.putImageData(all, 0, 0); }
  const bytes = new Uint8Array(await (await paint.canvas.convertToBlob({ type: "image/webp", quality: 0.82 })).arrayBuffer()); let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return "data:image/webp;base64," + btoa(text);
}`;

/** A picture as an address that a page can carry in itself, its longer side at most `side`. */
export async function smaller(picture: Buffer, side: number): Promise<string> {
  const browser = await openBrowser();
  try {
    return await (await browser.newPage()).evaluate(`(${SMALLER})(${JSON.stringify([`data:image/png;base64,${picture.toString("base64")}`, side])})`);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** What somebody who writes a game is told of a model. Sides in metres: width, height, depth. */
export interface OwnThing { id: string; name: string; size: readonly number[]; moves: string[] }
/** The ready things that a deep game is built of, the best liked skies first. */
export interface Stock { things: ScanCard[]; surfaces: ScanCard[]; skies: ScanCard[] }
/** Everything that lies with a game in a light copy. */
export interface Goods { models: Record<string, LightModel>; surfaces: Record<string, LightSurface>; sky?: LightSky }

/** Trees of a hundred megabytes and more: nobody waits for these. */
const TOO_HEAVY = new Set(["pine_tree_01", "fir_tree_01", "pine_sapling_medium", "jacaranda_tree"]);
/** Raised when a light copy is made in another way, so that all are made anew. */
const COPY = 2;
/** Of what each copy that lies with a game was made. */
export const copied = (root: SafePathBroker): Record<string, string> => {
  const file = root.resolveRelative("arcade/models/made.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>) : {};
};
/** The names under which the copies of a game lie. */
export const goodsOf = ({ models = [], assets }: Pick<ArcadeDesign, "models" | "assets">): string[] => [...models, ...(assets ? [...assets.things, ...assets.surfaces.map((id) => `surface-${id}`), `sky-${assets.sky}`] : [])];
const TRIANGLES = 12_000, SIDE = 1024;

/** The models of a project, and what a library lends out, in its light game. A copy is made once and lies with the game: what is done to a model later changes no game that was tried. */
export class GameModels {
  private readonly models: Models;
  constructor(private readonly engine: ZoawuEngine, private readonly library?: Pick<Library, "catalog" | "bring">, private readonly open: () => Promise<Browser> = openBrowser) {
    this.models = new Models(engine);
  }

  offered = (projectId: string): OwnThing[] =>
    this.models.list(projectId).map(({ id, name, size: [w = 0, d = 0, h = 0], moves }) => ({ id, name, size: [w, h, d].map((cm) => Math.round(cm) / 100), moves }));

  /** Nothing when a game stays on this computer. */
  async stock(projectId: string): Promise<Stock | undefined> {
    if (!this.library || this.engine.getProject(projectId).privacy === "local-only") return undefined;
    const [things, surfaces, skies] = await Promise.all((["models", "textures", "hdris"] as const).map((kind) => this.library!.catalog(kind)));
    if (!things!.length || !surfaces!.length || !skies!.length) throw new Error("Things and skies come from Poly Haven, and it is off. Turn it on in Tools.");
    return { things: things!.filter(({ id }) => !TOO_HEAVY.has(id)), surfaces: surfaces!, skies: skies! };
  }

  /** The copies that a game asks for. `fresh`: those whose model has changed are made again. What the owner has no longer is left out, and the game says so when it is tried. */
  async copies(root: SafePathBroker, projectId: string, design: Pick<ArcadeDesign, "models" | "assets">, { fresh = false, tell }: { fresh?: boolean; tell?: (said: string) => void } = {}): Promise<Goods> {
    const { assets } = design, all: Record<string, unknown> = {}, made = copied(root), missing: Array<{ key: string; file: string; from: string; make: (shrink: Shrink) => Promise<unknown> }> = [];
    const look = (key: string, from: string | undefined, make: (shrink: Shrink) => Promise<unknown>) => {
      const file = root.resolveRelative(`arcade/models/${key.replace("#", ".")}.json`), kept = made[key] && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : undefined;
      if (kept && (!fresh || from === undefined || made[key] === from)) all[key] = kept;
      else if (from !== undefined) missing.push({ key, file, from, make });
    };
    for (const id of new Set((design.models ?? []).filter(isOwn))) {
      const own = this.models.list(projectId).find((m) => m.id === id), glb = own && (this.models.moving(projectId, id) ?? this.models.glb(projectId, id));
      look(id, glb && `${COPY}-${createHash("sha256").update(glb).digest("hex")}`, (shrink) => lightModel(glb!, { name: own!.name, triangles: TRIANGLES, side: SIDE, shrink }));
    }
    if (assets) {
      const from = (id: string) => `${COPY}-${id}`;
      for (const id of new Set(assets.things)) look(id, from(id), (shrink) => lightModel(scanGlb(root, id), { name: id, triangles: TRIANGLES, side: SIDE, fine: true, shrink }));
      for (const id of new Set(assets.surfaces)) look(`surface-${id}`, from(id), async (shrink) => {
        const map = (of: string, side: number) => shrink(readFileSync(root.resolveRelative(`Scans/${id}/T_${id}_${of}.jpg`)), "image/jpeg", side), tile = (await this.library!.catalog("textures")).find((card) => card.id === id)?.size[0];
        return { picture: await map("diff", SIDE), bumps: await map("nor_dx", SIDE), shine: await map("arm", SIDE / 2), tile: Math.max(0.3, (tile || 200) / 100) } satisfies LightSurface;
      });
      look(`sky-${assets.sky}`, from(assets.sky), (shrink) => lightSky(readFileSync(root.resolveRelative(`Scans/${assets.sky}/${assets.sky}.hdr`)), shrink));
    }
    if (missing.length) {
      const kinds = new Map(assets && [...assets.things.map((id) => [id.split("#")[0]!, "models"] as const), ...assets.surfaces.map((id) => [id, "textures"] as const), [assets.sky, "hdris"] as const]);
      const wanted = [...kinds].filter(([id]) => missing.some(({ key }) => key.replace(/^(surface|sky)-/, "").split("#")[0] === id)).map(([id, kind]): { id: string; kind: ScanKind } => ({ id, kind }));
      if (wanted.length) await this.library!.bring(projectId, wanted, (left) => tell?.(`Fetches ${left} ready ${left === 1 ? "thing" : "things"}`));
      const browser = await this.open();
      try {
        const page = await browser.newPage(), address = (bytes: Buffer, type: string) => `data:${type};base64,${bytes.toString("base64")}`;
        const shrink: Shrink = (picture, type, side, holes) => page.evaluate(`(${SMALLER})(${JSON.stringify([address(picture, type), side, holes && address(holes, "image/jpeg")])})`);
        mkdirSync(root.resolveRelative("arcade/models"), { recursive: true });
        for (const [i, { key, file, from, make }] of missing.entries()) {
          tell?.(`Makes ${i + 1} of ${missing.length} light enough for a phone`);
          all[key] = await make(shrink);
          writeFileAtomicSync(file, JSON.stringify(all[key]));
          writeFileAtomicSync(root.resolveRelative("arcade/models/made.json"), JSON.stringify({ ...copied(root), [key]: from }));
        }
      } finally {
        await browser.close().catch(() => undefined);
      }
    }
    const some = <T>(keys: readonly string[], prefix = "") => Object.fromEntries(keys.flatMap((id) => (all[prefix + id] ? [[id, all[prefix + id] as T]] : [])));
    return { models: some<LightModel>([...(design.models ?? []), ...(assets?.things ?? [])]), surfaces: some<LightSurface>(assets?.surfaces ?? [], "surface-"), ...(assets && { sky: all[`sky-${assets.sky}`] as LightSky }) };
  }
}

/** One thing of a scan, with its pictures, as one file. */
function scanGlb(root: SafePathBroker, id: string): Buffer {
  const [scan, part = "0"] = id.split("#") as [string, string?], folder = `Scans/${scan}`, read = (name: string) => readFileSync(root.resolveRelative(`${folder}/${name}`));
  const gltf = JSON.parse(read(`${scan}.gltf`).toString("utf8")) as Omit<Gltf, "images"> & { images?: Array<{ name?: string; uri?: string; mimeType?: string; bufferView?: number }> };
  if (!gltf.nodes?.[Number(part)]) throw new Error(`${scan} has no part #${part}.`);
  gltf.scenes = [{ nodes: [Number(part)] }];
  const bins: Buffer[] = [read(`${scan}.bin`)], views = (gltf.bufferViews ??= []);
  let length = bins[0]!.length;
  const add = (bytes: Buffer) => { const pad = (4 - (length % 4)) % 4; bins.push(Buffer.alloc(pad), bytes); views.push({ buffer: 0, byteOffset: length + pad, byteLength: bytes.length }); length += pad + bytes.length; return views.length - 1; };
  const used = new Set(gltf.meshes![gltf.nodes[Number(part)]!.mesh!]!.primitives.map((p) => p.material));
  for (const [n, material] of (gltf.materials ?? []).entries()) {
    if (!used.has(n)) continue;
    for (const texture of [material.normalTexture, material.pbrMetallicRoughness?.baseColorTexture, material.pbrMetallicRoughness?.metallicRoughnessTexture]) {
      const image = texture && gltf.images?.[gltf.textures?.[texture.index]?.source ?? -1];
      if (image?.uri) { image.bufferView = add(read(image.uri)); image.mimeType ??= path.extname(image.uri) === ".png" ? "image/png" : "image/jpeg"; delete image.uri; }
    }
    const base = gltf.images?.[gltf.textures?.[material.pbrMetallicRoughness?.baseColorTexture?.index ?? -1]?.source ?? -1], holes = base?.name && root.resolveRelative(`${folder}/alpha/${base.name}.jpg`);
    if (holes && existsSync(holes) && (material.alphaMode ?? "OPAQUE") !== "OPAQUE") material.extras = { holes: add(readFileSync(holes)) };
  }
  return packGlb(gltf, Buffer.concat(bins));
}
