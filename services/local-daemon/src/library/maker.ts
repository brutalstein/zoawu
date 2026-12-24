import { execFile } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OrchestratorError } from "@zoawu/core";
import { memoryFull } from "@zoawu/engine-adapters";
import { z } from "zod";
import { hidePaths } from "../play/takes.js";
import type { Line } from "../runtime/line.js";
import type { VoiceProgram } from "../runtime/tools.js";
import type { Models } from "./models.js";

export const MakeSchema = z.object({
  /** What it should be. With a picture it is only its name. */
  words: z.string().trim().min(2).max(600),
  /** Its longest side in cm. */
  size: z.number().int().min(1).max(10_000),
  /** A PNG or JPEG in base64. Without one, it is drawn first. */
  picture: z.string().max(900_000).optional(),
});
export type Make = z.infer<typeof MakeSchema>;

export interface Making {
  id: string;
  name: string;
  now: "waits" | "picture" | "shape";
  problem?: string;
}
type Kind = "pictures" | "shapes";
/** Runs a program to its end. Tests put their own in place. */
export type RunProgram = (exe: string, args: string[], signal: AbortSignal) => Promise<void>;

const LONGEST_MS = 30 * 60_000;
export const runProgram: RunProgram = (exe, args, signal) =>
  new Promise((resolve, reject) => {
    execFile(exe, args, { cwd: path.dirname(exe), windowsHide: true, timeout: LONGEST_MS, maxBuffer: 64 * 1024 * 1024, signal }, (error, out, err) => {
      if (!error) resolve();
      else if (signal.aborted) reject(signal.reason);
      else reject(new Error(memoryFull(`${err}\n${out}`) ?? (`${err}\n${out}`.trim().split("\n").findLast((line) => /error|fail|memory/i.test(line))?.trim().slice(0, 300) || "The program stopped before it was done.")));
    });
  });

/** One thing by itself, whole and evenly lit: a shape is read best from such a picture. */
const portrait = (words: string) =>
  `${words}. A single object, complete and centred with space around it, seen from the front at a slight three-quarter angle and a little from above, soft even studio light, plain light grey background, no shadow on the ground, sharp detail, realistic materials. No text, no other objects.`;

/** Models from words or from a picture, made on this computer. One at a time, and never beside a mission that is being made. */
export class Maker {
  private readonly makings = new Map<string, Map<string, Making & { end: AbortController; over?: Promise<void> }>>();

  constructor(
    private readonly models: Models,
    private readonly program: (kind: Kind) => VoiceProgram | null,
    private readonly line: Line,
    private readonly run: RunProgram = runProgram,
  ) {}

  /** What can be made from here, with what is installed. */
  can(): { words: boolean; picture: boolean } {
    const picture = this.program("shapes") !== null;
    return { picture, words: picture && this.program("pictures") !== null };
  }

  list(projectId: string): Making[] {
    return [...(this.makings.get(projectId)?.values() ?? [])].map(({ id, name, now, problem }) => ({ id, name, now, ...(problem && { problem }) }));
  }

  begin(projectId: string, wish: Make): Making {
    const shapes = this.program("shapes"), pictures = wish.picture ? null : this.program("pictures");
    if (!shapes || (!wish.picture && !pictures)) throw new OrchestratorError("KIT_MISSING", `Install ${shapes ? "Pictures" : "Shapes"} under Tools first.`);
    const given = wish.picture ? Buffer.from(wish.picture, "base64") : undefined;
    const kind = given && given.length > 8 && (given.readUInt32BE(0) === 0x89504e47 ? "png" : given.readUInt16BE(0) === 0xffd8 ? "jpg" : false);
    if (given && !kind) throw new OrchestratorError("BAD_PICTURE", "The picture has to be a PNG or a JPEG.");
    const making: Making & { end: AbortController; over?: Promise<void> } = { id: randomUUID(), name: wish.words.split(/[,.;\n]/)[0]!.trim().slice(0, 60), now: "waits", end: new AbortController() };
    const mine = this.makings.get(projectId) ?? new Map();
    this.makings.set(projectId, mine.set(making.id, making));
    const { signal } = making.end;
    making.over = this.line
      .take(signal, () => undefined, async () => {
        const folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-model-"));
        try {
          const picture = path.join(folder, `picture.${kind || "png"}`);
          if (given) writeFileSync(picture, given);
          else {
            making.now = "picture";
            await this.draw(pictures!, wish.words, picture, signal);
          }
          making.now = "shape";
          const glb = path.join(folder, "model.glb");
          await this.shape(shapes, picture, glb, signal);
          signal.throwIfAborted();
          // From words alone, everything in it comes from these two programs, and their licenses let it be sold.
          const licenses = [shapes.license, pictures?.license];
          this.models.bring(projectId, making.name, readFileSync(glb), {
            size: wish.size, picture: readFileSync(picture),
            ...(pictures && licenses.every((l) => l === "mit" || l === "apache_2_0") && { made: { license: pictures.license, by: [pictures.name, shapes.name], words: wish.words } }),
          });
        } finally {
          await rm(folder, { recursive: true, force: true }).catch(() => undefined); // a stopped program may still hold a file
        }
      })
      .then(
        () => void mine.delete(making.id),
        (error: unknown) => {
          if (signal.aborted) mine.delete(making.id);
          else making.problem = hidePaths(error instanceof Error ? error.message : String(error));
        },
      );
    return this.list(projectId).find((m) => m.id === making.id)!;
  }

  /** Stops it, or puts away what went wrong. */
  drop(projectId: string, id: string): void {
    const mine = this.makings.get(projectId), making = mine?.get(id);
    making?.end.abort(new Error("Stopped."));
    mine?.delete(id);
  }

  async stopAll(projectId?: string): Promise<void> {
    const all = [...this.makings].filter(([key]) => !projectId || key === projectId).flatMap(([, mine]) => [...mine.values()]);
    for (const making of all) making.end.abort(new Error("Stopped."));
    await Promise.all(all.map((m) => m.over));
  }

  private async draw({ cli, model }: VoiceProgram, words: string, to: string, signal: AbortSignal): Promise<void> {
    const beside = (name: string) => path.join(path.dirname(model), name);
    await this.run(cli, [
      "--diffusion-model", model, "--vae", beside("ae.safetensors"), "--llm", beside("words.gguf"), "--prompt", portrait(words),
      "--cfg-scale", "1.0", "--steps", "8", "--width", "1024", "--height", "1024", "--seed", String(randomInt(2 ** 31)), "--offload-to-cpu", "--diffusion-fa", "--output", to,
    ], signal);
    if (!existsSync(to)) throw new Error("No picture came out. Say it in other words and try again.");
  }

  /** Fine first. A graphics card without the room for that makes it coarser. */
  private async shape({ cli, model }: VoiceProgram, picture: string, to: string, signal: AbortSignal): Promise<void> {
    const make = (res: string) => this.run(cli, [picture, to, "--models", model, "--res", res, "--atlas", "2048", "--webp", "off", "--require-gpu"], signal);
    await make("1024").catch((error: unknown) => {
      if (signal.aborted) throw error;
      return make("512");
    });
    if (!existsSync(to)) throw new Error("No model came out of this picture. Take one that shows a single thing as a whole.");
  }
}
