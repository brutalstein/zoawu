import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { giveSkeleton, type Body } from "@zoawu/engine-adapters";
import { MADE_HERE, OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { assemble, type Gltf } from "@zoawu/providers";
import type { Removed, Trash } from "../runtime/trash.js";

export interface OwnModel {
  /** What a piece of a place calls it, like a scan of the library. */
  id: string;
  name: string;
  /** Width, depth and height in cm. */
  size: number[];
  picture: boolean;
  /** The body whose skeleton it has, and what it can do with it in a light game. */
  body: Body | null;
  moves: string[];
}
export const MAX_MODEL_BYTES = 256 * 1024 * 1024;
export const MAX_PICTURE_BYTES = 1024 * 1024;

/** The library never has a name that begins like this, and nothing with it is ever asked for outside. */
const OWN = "own_";
export const isOwn = (id: string) => id.startsWith(OWN);

const RIG = "moving.glb";
/** What Unreal made of it. */
const imported = (id: string) => `Content/Zoawu/Scans/${id}`;

/** Models that the person brings along, from any generator or modeller, as a .glb. They lie beside the scans. */
export class Models {
  constructor(private readonly engine: ZoawuEngine) {}

  list(projectId: string): OwnModel[] {
    const root = this.engine.getProjectPathBroker(projectId);
    const scans = root.resolveRelative("Scans");
    if (!existsSync(scans)) return [];
    return readdirSync(scans)
      .filter((id) => isOwn(id) && existsSync(path.join(scans, id, "source.json")))
      .map((id) => this.read(root, id))
      .sort((a, b) => b.brought_at.localeCompare(a.brought_at))
      .map(shown);
  }

  /** Takes a model in. The same file a second time is the same model. `size` is its longest side in cm, or its width, depth and height, `picture` shows it, and `made` says what made it here. */
  bring(projectId: string, given: string, glb: Buffer, { size, picture, made: by }: { size?: number | readonly number[]; picture?: Buffer; made?: { license: string; by: string[]; words: string } } = {}): OwnModel {
    const root = this.engine.getProjectPathBroker(projectId);
    const name = given.replace(/\.glb$/i, "").replace(/[_\s]+/g, " ").trim().slice(0, 60) || "Model";
    const sha256 = createHash("sha256").update(glb).digest("hex");
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "model";
    let id = `${OWN}${slug}`;
    for (let n = 2; existsSync(root.resolveRelative(`Scans/${id}/source.json`)) || existsSync(root.resolveRelative(imported(id))); n++) {
      const old = existsSync(root.resolveRelative(`Scans/${id}/source.json`)) && this.read(root, id);
      if (old && old.sha256 === sha256 && fits(old.size, size)) return shown(old);
      id = `${OWN}${slug}-${n}`;
    }
    const made = take(id, glb, size);
    const write = (file: string, content: Buffer | string) => writeFileAtomicSync(root.resolveRelative(`Scans/${id}/${file}`), content);
    mkdirSync(root.resolveRelative(`Scans/${id}`), { recursive: true });
    write(`${id}.bin`, made.bin);
    write(`${id}.gltf`, JSON.stringify(made.gltf));
    // Whose a file is, only the person knows: a release has to ask. What was made here speaks for exactly this model.
    const origin = by ? { source: MADE_HERE, ...by, model_sha256: createHash("sha256").update(made.bin).digest("hex") } : { source: "own file", license: "unknown" };
    write("source.json", `${JSON.stringify({ ...origin, name, sha256, size: made.size, brought_at: new Date().toISOString() }, null, 1)}\n`);
    if (picture) write("picture.webp", picture);
    return { id, name, size: made.size, picture: picture !== undefined, body: null, moves: [] };
  }

  /** The model as one file, as it stands in the game. */
  glb(projectId: string, id: string): Buffer {
    this.file(projectId, id);
    const read = (end: string) => readFileSync(this.engine.getProjectPathBroker(projectId).resolveRelative(`Scans/${id}/${id}.${end}`));
    const gltf = JSON.parse(read("gltf").toString("utf8")) as Gltf, bin = read("bin");
    const { uri: _beside, ...buffer } = gltf.buffers![0]!;
    const text = Buffer.from(JSON.stringify({ ...gltf, buffers: [buffer] }));
    const full = (part: Buffer, by: string) => Buffer.concat([part, Buffer.alloc((4 - (part.length % 4)) % 4, by)]);
    const [json, body] = [full(text, " "), full(bin, "\0")];
    const head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
    return Buffer.concat([head(0x46546c67, 2, 28 + json.length + body.length, json.length, 0x4e4f534a), json, head(body.length, 0x004e4942), body]);
  }

  /** The model with its skeleton, or nothing when it has none. */
  moving(projectId: string, id: string): Buffer | undefined {
    this.file(projectId, id);
    const file = this.engine.getProjectPathBroker(projectId).resolveRelative(`Scans/${id}/${RIG}`);
    return existsSync(file) ? readFileSync(file) : undefined;
  }
  /** Gives it the skeleton and the moves of a body, or takes them away. That lies beside the still one, which stays as it is for Unreal. */
  async move(projectId: string, id: string, body: Body | null): Promise<void> {
    const at = path.dirname(this.file(projectId, id)), about = path.join(at, "moves.json");
    if (!body) return [about, path.join(at, RIG)].forEach((file) => rmSync(file, { force: true }));
    const { glb } = await giveSkeleton(this.glb(projectId, id), body);
    const { animations = [] } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as { animations?: Array<{ name: string }> };
    this.file(projectId, id); // it may have been removed meanwhile
    writeFileAtomicSync(path.join(at, RIG), glb);
    writeFileAtomicSync(about, JSON.stringify({ body, moves: animations.map(({ name }) => name) }));
  }

  /** The same model as another one with these sides in cm. What is known of it stays true. */
  resize(projectId: string, id: string, size: readonly number[]): OwnModel {
    const glb = this.glb(projectId, id);
    const { name, picture, source, license, by, words } = this.read(this.engine.getProjectPathBroker(projectId), id);
    return this.bring(projectId, name, glb, {
      size, ...(picture && { picture: this.picture(projectId, id).bytes }),
      ...(source === MADE_HERE && license && by && this.untouched(projectId, id) && { made: { license, by, words: words ?? "" } }),
    });
  }
  /** Only what this computer made and nobody has changed since is known to be free. */
  private untouched(projectId: string, id: string): boolean {
    const root = this.engine.getProjectPathBroker(projectId);
    return this.read(root, id).model_sha256 === createHash("sha256").update(readFileSync(root.resolveRelative(`Scans/${id}/${id}.bin`))).digest("hex");
  }

  remove(projectId: string, id: string, trash: Trash): Removed {
    this.file(projectId, id);
    const root = this.engine.getProjectPathBroker(projectId);
    return trash.put(root, { what: "model", of: id, name: this.read(root, id).name }, [`Scans/${id}`, imported(id)]);
  }

  picture(projectId: string, id: string): { bytes: Buffer; type: string } {
    const file = this.file(projectId, id);
    if (!existsSync(file)) throw new OrchestratorError("NOT_FOUND", "This model has no picture.");
    const bytes = readFileSync(file);
    // The picture that a model was made from stays as it was, under the same name.
    return { bytes, type: bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : "image/webp" };
  }
  keepPicture(projectId: string, id: string, bytes: Buffer): void {
    if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP") throw new Error("The picture has to be a WebP file.");
    writeFileAtomicSync(this.file(projectId, id), bytes);
  }

  private file(projectId: string, id: string): string {
    const root = this.engine.getProjectPathBroker(projectId);
    if (!/^own_[a-z0-9-]{1,60}$/.test(id) || !existsSync(root.resolveRelative(`Scans/${id}/source.json`))) throw new OrchestratorError("NOT_FOUND", "There is no such model.");
    return root.resolveRelative(`Scans/${id}/picture.webp`);
  }

  private read(root: SafePathBroker, id: string) {
    let facts: { name: string; size: number[]; sha256: string; brought_at: string; source?: string; license?: string; by?: string[]; words?: string; model_sha256?: string } = { name: id.slice(OWN.length), size: [0, 0, 0], sha256: "", brought_at: "" };
    try {
      facts = { ...facts, ...JSON.parse(readFileSync(root.resolveRelative(`Scans/${id}/source.json`), "utf8")) as Partial<typeof facts> };
    } catch {
      // It can still be seen and removed, and does not take the others out of sight.
    }
    let rig: { body: Body | null; moves: string[] } = { body: null, moves: [] };
    try {
      rig = JSON.parse(readFileSync(root.resolveRelative(`Scans/${id}/moves.json`), "utf8")) as typeof rig;
    } catch {
      // It stands still.
    }
    return { ...facts, ...rig, id, picture: existsSync(root.resolveRelative(`Scans/${id}/picture.webp`)) };
  }
}

const shown = ({ id, name, size, picture, body, moves }: OwnModel): OwnModel => ({ id, name, size, picture, body, moves });

/** Whether a model has the size that is asked for, to the full cm. */
const fits = (now: readonly number[], size?: number | readonly number[]) =>
  size === undefined || (typeof size === "number" ? Math.abs(Math.max(...now) - size) < 1 : now.every((side, i) => Math.abs(side - size[i]!) < 1));

/** One .glb as one upright thing with its foot in the middle at zero. */
function take(id: string, glb: Buffer, size?: number | readonly number[]): { gltf: Gltf; bin: Buffer; size: number[] } {
  if (glb.length < 20 || glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2) throw new Error("This is not a .glb file. Export the model as GLB (glTF 2.0) and bring that.");
  const chunk = (at: number) => {
    const long = glb.readUInt32LE(at);
    if (at + 8 + long > glb.length) throw new Error("The file ends in the middle. Download or export it again.");
    return glb.subarray(at + 8, at + 8 + long);
  };
  const json = chunk(12);
  const gltf = JSON.parse(json.toString("utf8")) as Gltf & { extensionsRequired?: string[]; images?: Array<{ uri?: string }>; animations?: unknown; skins?: unknown };
  const packed = gltf.extensionsRequired?.find((name) => /draco|meshopt|quantization/i.test(name));
  if (packed) throw new Error("The model is compressed (Draco, Meshopt or quantized). Export it without compression.");
  if (gltf.extensionsRequired?.includes("EXT_texture_webp")) throw new Error("The pictures of the model are WebP, which Unreal cannot read. Export it with PNG or JPEG textures.");
  if (gltf.buffers?.length !== 1 || gltf.buffers[0]!.uri || gltf.images?.some((i) => i.uri && !i.uri.startsWith("data:"))) throw new Error("The model keeps parts of itself in other files. Export it as one single .glb.");
  // It stands still here: how it moves belongs to bones that are laid flat now.
  const { animations: _moves, skins: _bones, ...still } = gltf;
  const bin = chunk(20 + json.length);
  try {
    let made = assemble(id, still, bin, [], true);
    if (size && made.parts.length === 1) {
      const nodes = still.nodes ?? [], now = made.parts[0]!.size;
      const [w, d, h] = now.map((side, i) => (typeof size === "number" ? size / Math.max(...now) : size[i]! / Math.max(side, 0.01))) as [number, number, number];
      const roots = still.scenes?.[still.scene ?? 0]?.nodes ?? nodes.map((_, n) => n);
      made = assemble(id, { ...still, nodes: [...nodes, { children: roots, scale: [w, h, d] }], scenes: [{ nodes: [nodes.length] }], scene: 0 }, bin, [], true);
    }
    if (made.parts.length !== 1) throw new Error("empty");
    made.gltf.buffers![0]!.uri = `${id}.bin`;
    return { gltf: made.gltf, bin: made.bin, size: made.parts[0]!.size };
  } catch {
    throw new Error("There is no model in this file that can be read.");
  }
}
