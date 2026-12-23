import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { assemble, type Gltf } from "@zoawu/providers";
import type { Removed, Trash } from "../runtime/trash.js";

export interface OwnModel {
  /** What a piece of a place calls it, like a scan of the library. */
  id: string;
  name: string;
  /** Width, depth and height in cm. */
  size: number[];
  picture: boolean;
}
export const MAX_MODEL_BYTES = 256 * 1024 * 1024;
export const MAX_PICTURE_BYTES = 1024 * 1024;

/** The library never has a name that begins like this, and nothing with it is ever asked for outside. */
const OWN = "own_";
export const isOwn = (id: string) => id.startsWith(OWN);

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
      .map(({ id, name, size, picture }) => ({ id, name, size, picture }));
  }

  /** Takes a model in. The same file a second time is the same model. */
  bring(projectId: string, given: string, glb: Buffer): OwnModel {
    const root = this.engine.getProjectPathBroker(projectId);
    const name = given.replace(/\.glb$/i, "").replace(/[_\s]+/g, " ").trim().slice(0, 60) || "Model";
    const sha256 = createHash("sha256").update(glb).digest("hex");
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "model";
    let id = `${OWN}${slug}`;
    for (let n = 2; existsSync(root.resolveRelative(`Scans/${id}/source.json`)) || existsSync(root.resolveRelative(imported(id))); n++) {
      const old = existsSync(root.resolveRelative(`Scans/${id}/source.json`)) && this.read(root, id);
      if (old && old.sha256 === sha256) return { id, name: old.name, size: old.size, picture: old.picture };
      id = `${OWN}${slug}-${n}`;
    }
    const made = take(id, glb);
    const write = (file: string, content: Buffer | string) => writeFileAtomicSync(root.resolveRelative(`Scans/${id}/${file}`), content);
    mkdirSync(root.resolveRelative(`Scans/${id}`), { recursive: true });
    write(`${id}.bin`, made.bin);
    write(`${id}.gltf`, JSON.stringify(made.gltf));
    // Whose it is, only the person knows: a release has to ask.
    write("source.json", `${JSON.stringify({ source: "own file", name, license: "unknown", sha256, size: made.size, brought_at: new Date().toISOString() }, null, 1)}\n`);
    return { id, name, size: made.size, picture: false };
  }

  remove(projectId: string, id: string, trash: Trash): Removed {
    this.file(projectId, id);
    const root = this.engine.getProjectPathBroker(projectId);
    return trash.put(root, { what: "model", of: id, name: this.read(root, id).name }, [`Scans/${id}`, imported(id)]);
  }

  picture(projectId: string, id: string): { bytes: Buffer; type: string } {
    const file = this.file(projectId, id);
    if (!existsSync(file)) throw new OrchestratorError("NOT_FOUND", "This model has no picture.");
    return { bytes: readFileSync(file), type: "image/webp" };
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
    const facts = JSON.parse(readFileSync(root.resolveRelative(`Scans/${id}/source.json`), "utf8")) as { name: string; size: number[]; sha256: string; brought_at: string };
    return { ...facts, id, picture: existsSync(root.resolveRelative(`Scans/${id}/picture.webp`)) };
  }
}

/** One .glb as one upright thing with its foot in the middle at zero. */
function take(id: string, glb: Buffer): { gltf: Gltf; bin: Buffer; size: number[] } {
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
  if (gltf.buffers?.length !== 1 || gltf.buffers[0]!.uri || gltf.images?.some((i) => i.uri && !i.uri.startsWith("data:"))) throw new Error("The model keeps parts of itself in other files. Export it as one single .glb.");
  // It stands still here: how it moves belongs to bones that are laid flat now.
  const { animations: _moves, skins: _bones, ...still } = gltf;
  const bin = chunk(20 + json.length);
  try {
    const made = assemble(id, still, bin, [], true);
    if (made.parts.length !== 1) throw new Error("empty");
    made.gltf.buffers![0]!.uri = `${id}.bin`;
    return { gltf: made.gltf, bin: made.bin, size: made.parts[0]!.size };
  } catch {
    throw new Error("There is no model in this file that can be read.");
  }
}
