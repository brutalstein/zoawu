import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OrchestratorError, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { z } from "zod";
import { hidePaths } from "../play/takes.js";
import type { Line } from "../runtime/line.js";
import type { Removed, Trash } from "../runtime/trash.js";
import { canChange, changePicture, drawPicture, free, kindOf, nameIn, runProgram, shapeModel, type Kind, type RunProgram } from "./maker.js";
import type { Models } from "./models.js";
import type { VoiceProgram } from "../runtime/tools.js";

const WordsSchema = z.string().trim().min(2).max(600);
const PictureSchema = z.string().max(900_000);
const SideSchema = z.number().min(1).max(10_000);
/** `size` is the longest side in cm, `picture` a PNG or JPEG in base64 to begin with instead of a drawing. */
export const NewDesignSchema = z.object({ words: WordsSchema, size: SideSchema, picture: PictureSchema.optional() });
/** `from` is the picture that is changed. `mask` is a PNG in base64, white where it may change. */
export const ChangeSchema = z.object({ from: z.number().int().min(1), words: WordsSchema, mask: PictureSchema.optional() });
export const ShapeSchema = z.object({ from: z.number().int().min(1), size: SideSchema });
export const SizeSchema = z.object({ model: z.string(), size: z.tuple([SideSchema, SideSchema, SideSchema]) });

const StepSchema = z.object({
  n: z.number().int(),
  file: z.string().regex(/^\d+\.(png|jpg)$/),
  /** The picture it was changed from. */
  from: z.number().int().optional(),
  /** What the person asked for. */
  words: z.string(),
  /** Every program that had a part in it. Empty when it goes back to a picture of the person's own. */
  by: z.array(z.object({ name: z.string(), license: z.string() })),
  /** The models that were made of it, the newest last. */
  models: z.array(z.string()),
});
const DesignSchema = z.object({ name: z.string(), words: z.string(), size: z.number(), at: z.string(), steps: z.array(StepSchema) });
type Design = z.infer<typeof DesignSchema>;
type Step = z.infer<typeof StepSchema>;
export type Work = { now: "waits" | "words" | "picture" | "shape"; problem?: string };
/** Puts the words of a person so that the program that draws understands them best. */
export type Phrase = (words: string, change: { of: string } | undefined, signal: AbortSignal) => Promise<string>;

/**
 * A thing on its way from words to a model: every picture of it is kept, so that one can be changed, and an
 * older one taken again. A model is only made of a picture that the person likes, because that is what takes long.
 */
export class Designs {
  private readonly works = new Map<string, Work & { end: AbortController; over?: Promise<void> }>();

  constructor(
    private readonly engine: ZoawuEngine,
    private readonly models: Models,
    private readonly program: (kind: Kind) => VoiceProgram | null,
    private readonly line: Line,
    private readonly run: RunProgram = runProgram,
  ) {}

  list(projectId: string) {
    const folder = this.engine.getProjectPathBroker(projectId).resolveRelative("designs");
    const pictures = this.program("pictures");
    const designs = (existsSync(folder) ? readdirSync(folder) : []).flatMap((id) => {
      try {
        const { steps, ...design } = this.read(projectId, id);
        const { now, problem } = this.works.get(`${projectId}/${id}`) ?? {};
        return [{ id, ...design, steps: steps.map(({ n, from, words, models, by }) => ({ n, from, words, models, own: by.length === 0 })), ...(now && { work: { now, problem } }) }];
      } catch {
        return []; // one that cannot be read takes no other out of sight
      }
    });
    return { can: { draw: pictures !== null, change: canChange(pictures), shape: this.program("shapes") !== null }, designs: designs.sort((a, b) => b.at.localeCompare(a.at)) };
  }

  create(projectId: string, wish: z.infer<typeof NewDesignSchema>, phrase?: Phrase): { id: string } {
    const given = wish.picture === undefined ? undefined : Buffer.from(wish.picture, "base64");
    const kind = given && kindOf(given);
    if (!given) this.need("pictures");
    const name = nameIn(wish.words) || "Thing";
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "thing";
    const root = this.engine.getProjectPathBroker(projectId);
    let id = slug;
    for (let n = 2; existsSync(root.resolveRelative(`designs/${id}`)); n++) id = `${slug}-${n}`;
    mkdirSync(root.resolveRelative(`designs/${id}`), { recursive: true });
    this.write(projectId, id, { name, words: wish.words, size: wish.size, at: new Date().toISOString(), steps: [] });
    if (given) this.add(projectId, id, given, { words: wish.words, by: [] }, kind);
    else this.draw(projectId, id, phrase);
    return { id };
  }

  /** Another picture from the words that it began with. */
  draw(projectId: string, id: string, phrase?: Phrase): void {
    const { words } = this.read(projectId, id), pictures = this.need("pictures");
    this.begin(projectId, id, async (work, signal, folder) => {
      const said = await this.phrased(work, signal, words, undefined, phrase);
      work.now = "picture";
      const to = path.join(folder, "new.png");
      await drawPicture(this.run, pictures, said, to, signal);
      signal.throwIfAborted();
      this.add(projectId, id, readFileSync(to), { words, by: [credit(pictures)] });
    });
  }

  /** Changes one of its pictures, everywhere or only where the mask is white. The old one stays. */
  change(projectId: string, id: string, ask: z.infer<typeof ChangeSchema>, phrase?: Phrase): void {
    const design = this.read(projectId, id), step = stepOf(design, ask.from), pictures = this.need("pictures");
    if (!canChange(pictures)) throw new OrchestratorError("KIT_OLD", "Pictures was installed before it could change them. Remove it under Tools and install it again.");
    const mask = ask.mask === undefined ? undefined : Buffer.from(ask.mask, "base64");
    if (mask && kindOf(mask) !== "png") throw new OrchestratorError("BAD_PICTURE", "The painted part has to be a PNG.");
    this.begin(projectId, id, async (work, signal, folder) => {
      const said = await this.phrased(work, signal, ask.words, { of: design.words }, phrase);
      work.now = "picture";
      const painted = path.join(folder, "mask.png"), to = path.join(folder, "new.png");
      if (mask) writeFileSync(painted, mask);
      await changePicture(this.run, pictures, { picture: this.path(projectId, id, step.file), ...(mask && { mask: painted }), words: said }, to, signal);
      signal.throwIfAborted();
      // Whose a picture of the person's own is, stays open, whatever is changed in it.
      this.add(projectId, id, readFileSync(to), { from: step.n, words: ask.words, by: step.by.length ? [...step.by, credit(pictures)] : [] });
    });
  }

  /** Makes a model of one of its pictures. Again is another try, and the models before it stay. */
  shape(projectId: string, id: string, { from, size }: z.infer<typeof ShapeSchema>): void {
    const design = this.read(projectId, id), step = stepOf(design, from), shapes = this.need("shapes");
    this.begin(projectId, id, async (work, signal, folder) => {
      work.now = "shape";
      const picture = this.path(projectId, id, step.file), glb = path.join(folder, "model.glb");
      await shapeModel(this.run, shapes, picture, glb, signal);
      signal.throwIfAborted();
      const by = step.by.length ? [...step.by, credit(shapes)] : [];
      const model = this.models.bring(projectId, design.name, readFileSync(glb), {
        size, picture: readFileSync(picture),
        ...(free(by) && { made: { license: by[0]!.license, by: [...new Set(by.map(({ name }) => name))], words: design.words } }),
      });
      this.keep(projectId, id, step.n, model.id, size);
    });
  }

  /** The same model with other sides. The one that stands in the game already stays as it is. */
  resize(projectId: string, id: string, { model, size }: z.infer<typeof SizeSchema>): { model: string } {
    const step = this.read(projectId, id).steps.find(({ models }) => models.includes(model));
    if (!step) throw new OrchestratorError("NOT_FOUND", "This model does not belong to it.");
    const made = this.models.resize(projectId, model, size);
    this.keep(projectId, id, step.n, made.id);
    return { model: made.id };
  }

  picture(projectId: string, id: string, n: number): { bytes: Buffer; type: string } {
    const { file } = stepOf(this.read(projectId, id), n);
    return { bytes: readFileSync(this.path(projectId, id, file)), type: file.endsWith("png") ? "image/png" : "image/jpeg" };
  }

  /** Stops what is being made, or puts away what went wrong. */
  stop(projectId: string, id: string): void {
    const key = `${projectId}/${id}`;
    this.works.get(key)?.end.abort(new Error("Stopped."));
    this.works.delete(key);
  }

  /** Its models stay: they are things of the game by themselves. */
  remove(projectId: string, id: string, trash: Trash): Removed {
    const { name } = this.read(projectId, id);
    this.stop(projectId, id);
    return trash.put(this.engine.getProjectPathBroker(projectId), { what: "design", of: id, name }, [`designs/${id}`]);
  }

  async stopAll(projectId?: string): Promise<void> {
    const all = [...this.works].filter(([key]) => !projectId || key.startsWith(`${projectId}/`)).map(([, work]) => work);
    for (const work of all) work.end.abort(new Error("Stopped."));
    await Promise.all(all.map((w) => w.over));
  }

  private begin(projectId: string, id: string, make: (work: Work, signal: AbortSignal, folder: string) => Promise<void>): void {
    const key = `${projectId}/${id}`, before = this.works.get(key);
    if (before && !before.problem) throw new OrchestratorError("DESIGN_BUSY", "It is being worked on. Stop that first, or wait for it.");
    const work: Work & { end: AbortController; over?: Promise<void> } = { now: "waits", end: new AbortController() };
    const { signal } = work.end;
    this.works.set(key, work);
    const away = () => void (this.works.get(key) === work && this.works.delete(key));
    work.over = this.line
      .take(signal, () => undefined, async () => {
        const folder = mkdtempSync(path.join(os.tmpdir(), "zoawu-design-"));
        try {
          await make(work, signal, folder);
        } finally {
          await rm(folder, { recursive: true, force: true }).catch(() => undefined); // a stopped program may still hold a file
        }
      })
      .then(away, (error: unknown) => {
        if (signal.aborted) away();
        else work.problem = hidePaths(error instanceof Error ? error.message : String(error));
      });
  }

  /** A mind that is off, or has nothing to say, stops nobody: then the words go as they are. */
  private async phrased(work: Work, signal: AbortSignal, words: string, change: { of: string } | undefined, phrase: Phrase | undefined): Promise<string> {
    if (!phrase) return words;
    work.now = "words";
    const said = await phrase(words, change, signal).catch(() => words);
    signal.throwIfAborted();
    return said;
  }

  private need(kind: Kind): VoiceProgram {
    const found = this.program(kind);
    if (!found) throw new OrchestratorError("KIT_MISSING", `Install ${kind === "shapes" ? "Shapes" : "Pictures"} under Tools first.`);
    return found;
  }

  private add(projectId: string, id: string, bytes: Buffer, step: Pick<Step, "from" | "words" | "by">, kind = kindOf(bytes)): void {
    const design = this.read(projectId, id), n = Math.max(0, ...design.steps.map((s) => s.n)) + 1;
    writeFileAtomicSync(this.path(projectId, id, `${n}.${kind}`), bytes);
    this.write(projectId, id, { ...design, steps: [...design.steps, { n, file: `${n}.${kind}`, ...step, models: [] }] });
  }

  private keep(projectId: string, id: string, n: number, model: string, size?: number): void {
    const design = this.read(projectId, id);
    // The name of a removed model is free again: another picture may still list it.
    this.write(projectId, id, { ...design, ...(size && { size }), steps: design.steps.map((s) => ({ ...s, models: [...s.models.filter((m) => m !== model), ...(s.n === n ? [model] : [])] })) });
  }

  private path(projectId: string, id: string, file: string): string {
    if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new OrchestratorError("NOT_FOUND", "There is no such design.");
    return this.engine.getProjectPathBroker(projectId).resolveRelative(`designs/${id}/${file}`);
  }
  private read(projectId: string, id: string): Design {
    const file = this.path(projectId, id, "design.json");
    if (!existsSync(file)) throw new OrchestratorError("NOT_FOUND", "There is no such design.");
    return DesignSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  }
  private write(projectId: string, id: string, design: Design): void {
    writeFileAtomicSync(this.path(projectId, id, "design.json"), `${JSON.stringify(design, null, 1)}\n`);
  }
}

const credit = ({ name, license }: VoiceProgram) => ({ name, license });
function stepOf(design: Design, n: number): Step {
  const step = design.steps.find((s) => s.n === n);
  if (!step) throw new OrchestratorError("NOT_FOUND", "There is no such picture.");
  return step;
}
