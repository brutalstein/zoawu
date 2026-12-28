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
  /** The model that came out. */
  made?: string;
}
export type Kind = "pictures" | "shapes";
/** Runs a program to its end, and passes on the lines that it writes. Tests put their own in place. */
export type RunProgram = (exe: string, args: string[], signal: AbortSignal, hear?: Hear) => Promise<void>;
type Hear = (line: string) => void;

/** The ending that the file of a picture gets. */
export function kindOf(picture: Buffer): "png" | "jpg" {
  if (picture.length > 8 && picture.readUInt32BE(0) === 0x89504e47) return "png";
  if (picture.length > 8 && picture.readUInt16BE(0) === 0xffd8) return "jpg";
  throw new OrchestratorError("BAD_PICTURE", "The picture has to be a PNG or a JPEG.");
}
export const nameIn = (words: string) => words.split(/[,.;\n]/)[0]!.trim().slice(0, 60);

const LONGEST_MS = 60 * 60_000;
export const runProgram: RunProgram = (exe, args, signal, hear) =>
  new Promise((resolve, reject) => {
    const { stdout, stderr } = execFile(exe, args, { cwd: path.dirname(exe), windowsHide: true, timeout: LONGEST_MS, maxBuffer: 64 * 1024 * 1024, signal }, (error, out, err) => {
      if (!error) resolve();
      else if (signal.aborted) reject(signal.reason);
      else if (error.killed && error.signal) reject(new Error(`It was not done after ${LONGEST_MS / 60_000} minutes and was stopped. Try a lower detail.`));
      else reject(new Error(memoryFull(`${err}\n${out}`) ?? (`${err}\n${out}`.trim().split("\n").findLast((line) => /error|fail|memory/i.test(line))?.trim().slice(0, 300) || "The program stopped before it was done.")));
    });
    for (const from of hear ? [stdout, stderr] : []) {
      let rest = "";
      from?.on("data", (text: string) => {
        const lines = (rest + text).split(/[\r\n]+/);
        rest = lines.at(-1)!; // a bar that is still being drawn has no end yet, so it is heard at once and again when it is whole
        lines.filter(Boolean).forEach(hear!);
      });
    }
  });

const seed = () => String(randomInt(2 ** 31));

/** One thing by itself, whole and evenly lit: a shape is read best from such a picture. */
export const portrait = (words: string) =>
  `${words}. A single object, complete and centred with space around it, seen from the front at a slight three-quarter angle and a little from above, soft even studio light, plain light grey background, no shadow on the ground, sharp detail, realistic materials. No text, no other objects.`;

/** The game itself, as its player would see it. */
export const scene = (words: string) => `${words}. One picture from inside a finished video game, exactly in the style that is described. No text, no logo, no buttons, no frame.`;

/** Whether what these programs made may be sold. Of nobody at all, nothing is known. */
export const free = (by: ReadonlyArray<{ license: string }>) => by.length > 0 && by.every(({ license }) => license === "mit" || license === "apache_2_0");

/** The other files of a kit lie beside its model. */
const beside = ({ model }: VoiceProgram, name: string) => path.join(path.dirname(model), name);
const CHANGES = "changes.gguf";
/** Whoever installed the kit before it could change pictures has one without the files for it. */
export const canChange = (pictures: VoiceProgram | null): pictures is VoiceProgram => pictures !== null && existsSync(beside(pictures, CHANGES));

/**
 * Weights wait in the memory of the computer, and 3 GB of the card stay free for the work itself. Without that a card
 * of 8 GB overflows on a change of a picture and takes ten times as long.
 */
const MEMORY = ["--offload-to-cpu", "--max-vram", "-3"];

export async function drawPicture(run: RunProgram, kit: VoiceProgram, words: string, to: string, signal: AbortSignal, hear?: Hear, as = portrait): Promise<void> {
  await run(kit.cli, [
    "--diffusion-model", kit.model, "--vae", beside(kit, "ae.safetensors"), "--llm", beside(kit, "words.gguf"), "--prompt", as(words),
    "--cfg-scale", "1.0", "--steps", "8", "--width", "1024", "--height", "1024", "--seed", seed(), ...MEMORY, "--diffusion-fa", "--output", to,
  ], signal, hear);
  if (!existsSync(to)) throw new Error("No picture came out. Say it in other words and try again.");
}

/** Changes a picture as the words say. With a mask, only where that is white. */
export const changePicture = (run: RunProgram, kit: VoiceProgram, { words, ...of }: { picture: string; mask?: string; words: string }, to: string, signal: AbortSignal, hear?: Hear) =>
  edit(run, kit, { ...of, prompt: `${words}. Keep everything else exactly as it is: the same single object, seen from the same side, in the same light, before the same plain background.` }, to, signal, hear);

/** Takes the thing out of a photo. What stands behind it would become a part of the model. */
export const clearPicture = (run: RunProgram, kit: VoiceProgram, picture: string, to: string, signal: AbortSignal, hear?: Hear) =>
  edit(run, kit, { picture, prompt: "Show only the main object of this picture, whole and complete with nothing cut off, centred with space around it, on a plain light grey background with soft even studio light. Remove everything else: no scenery, no smoke, no other things, no borders. Keep its shape, colours, markings and lettering exactly as they are." }, to, signal, hear);

async function edit(run: RunProgram, kit: VoiceProgram, { picture, mask, prompt }: { picture: string; mask?: string; prompt: string }, to: string, signal: AbortSignal, hear?: Hear): Promise<void> {
  await run(kit.cli, [
    "--diffusion-model", beside(kit, CHANGES), "--vae", beside(kit, "changes-vae.safetensors"), "--llm", beside(kit, "words.gguf"),
    "--ref-image", picture, ...(mask ? ["--init-img", picture, "--mask", mask, "--strength", "1.0"] : []),
    "--prompt", prompt,
    "--cfg-scale", "1.0", "--sampling-method", "euler", "--steps", "4", "--width", "1024", "--height", "1024", "--seed", seed(), ...MEMORY, "--diffusion-fa", "--output", to,
  ], signal, hear);
  if (!existsSync(to)) throw new Error("No picture came out. Say the change in other words and try again.");
}

/** The first graphics card with memory of its own, in the list that the program of the shapes writes. */
export const cardIn = (list: string) => /^ggml_vulkan: (\d+) = .*\| uma: 0 \|/m.exec(list)?.[1];

/**
 * By itself the program takes the card that reports the most memory. In a laptop that is the small one inside the
 * processor, which counts the memory of the whole computer: a model takes an hour there and minutes on the other.
 * Asked for a card that cannot be, it lists the ones there are and ends.
 */
const ownCard = ({ cli, model }: VoiceProgram, picture: string, to: string, signal: AbortSignal) =>
  new Promise<string | undefined>((resolve) => {
    execFile(cli, [picture, to, "--models", model, "--backend", "none"], { cwd: path.dirname(cli), windowsHide: true, timeout: 30_000, signal }, (_error, out, err) => resolve(cardIn(`${err}\n${out}`)));
  }).catch(() => undefined);

/**
 * `best` works the shape out in twice the steps and paints it four times as large; when the card cannot, it falls back
 * to `high`. The program can also do 1536, but on a card of 8 GB that was not done after an hour.
 */
export type Detail = "high" | "best";
const DETAIL: Record<Detail, string[]> = {
  high: ["--res", "1024", "--atlas", "2048"],
  best: ["--res", "1024", "--steps", "25", "--atlas", "4096"],
};

/**
 * At 1024 a rivet is round and metal looks worn; at 512 both melt into the surface. One model takes about ten minutes on
 * a card of 8 GB, and without `--fa-fast` over twenty.
 */
export async function shapeModel(run: RunProgram, kit: VoiceProgram, picture: string, to: string, signal: AbortSignal, hear?: Hear, detail: Detail = "high"): Promise<void> {
  const card = await ownCard(kit, picture, to, signal);
  signal.throwIfAborted();
  await run(kit.cli, [picture, to, "--models", kit.model, ...DETAIL[detail], "--fa-fast", "--webp", "off", "--seed", seed(), "--require-gpu", ...(card ? ["--backend", `Vulkan${card}`] : [])], signal, hear);
  if (!existsSync(to)) throw new Error("No model came out of this picture. Take one that shows a single thing as a whole.");
}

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
    const kind = given && kindOf(given);
    const making: Making & { end: AbortController; over?: Promise<void> } = { id: randomUUID(), name: nameIn(wish.words), now: "waits", end: new AbortController() };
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
            await drawPicture(this.run, pictures!, wish.words, picture, signal);
          }
          making.now = "shape";
          const glb = path.join(folder, "model.glb");
          await shapeModel(this.run, shapes, picture, glb, signal);
          signal.throwIfAborted();
          // From words alone, everything in it comes from these two programs, and their licenses let it be sold.
          const by = pictures ? [pictures, shapes] : [];
          making.made = this.models.bring(projectId, making.name, readFileSync(glb), {
            size: wish.size, picture: readFileSync(picture),
            ...(free(by) && { made: { license: by[0]!.license, by: by.map(({ name }) => name), words: wish.words } }),
          }).id;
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

  /** Makes a model and answers with its id. */
  async make(projectId: string, wish: Make, signal: AbortSignal): Promise<string> {
    const { id } = this.begin(projectId, wish), making = this.makings.get(projectId)!.get(id)!;
    const stop = () => this.drop(projectId, id);
    signal.addEventListener("abort", stop, { once: true });
    await making.over;
    signal.removeEventListener("abort", stop);
    signal.throwIfAborted();
    if (!making.made) throw new Error(making.problem ?? "Stopped.");
    return making.made;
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
}
