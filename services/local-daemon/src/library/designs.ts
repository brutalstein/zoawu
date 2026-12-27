import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { OrchestratorError, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { z } from "zod";
import { hidePaths } from "../play/takes.js";
import type { Line } from "../runtime/line.js";
import type { Removed, Trash } from "../runtime/trash.js";
import { canChange, changePicture, clearPicture, drawPicture, free, kindOf, nameIn, runProgram, shapeModel, type Detail, type Kind, type RunProgram } from "./maker.js";
import type { Models } from "./models.js";
import { CHANGING, DRAWING, ONLINE, Progress, SHAPING, SHAPING_BEST } from "./progress.js";
import type { VoiceProgram } from "../runtime/tools.js";

const WordsSchema = z.string().trim().min(2).max(600);
const PictureSchema = z.string().max(900_000);
const SideSchema = z.number().min(1).max(10_000);
const DetailSchema = z.enum(["high", "best"]).default("high");
/** `size` is the longest side in cm, `picture` a PNG or JPEG in base64 to begin with instead of a drawing. With `make`, the model follows by itself. */
export const NewDesignSchema = z.object({ words: WordsSchema, size: SideSchema, picture: PictureSchema.optional(), make: z.boolean().default(false), detail: DetailSchema });
/** `from` is the picture that is changed. `mask` is a PNG in base64, white where it may change. */
export const ChangeSchema = z.object({ from: z.number().int().min(1), words: WordsSchema, mask: PictureSchema.optional() });
/** `clear`: what stands behind the thing is taken away first. */
export const ShapeSchema = z.object({ from: z.number().int().min(1), size: SideSchema, clear: z.boolean().default(false), detail: DetailSchema });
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
/** `turn`: which of how many things that are made one after another. */
export type Work = { now: "waits" | "words" | "picture" | "shape"; problem?: string; progress?: Progress; turn?: [number, number] };
/** Puts the words of a person so that the program that draws understands them best. */
export type Phrase = (words: string, change: { of: string } | undefined, signal: AbortSignal) => Promise<string>;
/** Somebody online who draws, in place of the program on this computer. */
export interface Draws {
  by: { name: string; license: string };
  draw(words: string, signal: AbortSignal): Promise<Buffer>;
}

/**
 * A thing on its way from words to a model: every picture of it is kept, so that one can be changed, and an
 * older one taken again. The model follows by itself, or is made of the picture that the person likes.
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
        const { now, problem, progress, turn } = this.works.get(`${projectId}/${id}`) ?? {};
        return [{ id, ...design, steps: steps.map(({ n, from, words, models, by }) => ({ n, from, words, models, own: by.length === 0, free: free(by), by: by.map(({ name }) => name) })), ...(now && { work: { now, problem, turn, ...(!problem && progress?.now()) } }) }];
      } catch {
        return []; // one that cannot be read takes no other out of sight
      }
    });
    return { can: { draw: pictures !== null, change: canChange(pictures), shape: this.program("shapes") !== null }, designs: designs.sort((a, b) => b.at.localeCompare(a.at)) };
  }

  create(projectId: string, wish: z.infer<typeof NewDesignSchema>, phrase?: Phrase, artist?: Draws): { id: string } {
    const given = wish.picture === undefined ? undefined : Buffer.from(wish.picture, "base64");
    const kind = given && kindOf(given);
    if (!given && !artist) this.need("pictures");
    if (wish.make) this.need("shapes");
    const name = nameIn(wish.words) || "Thing";
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "thing";
    const root = this.engine.getProjectPathBroker(projectId);
    let id = slug;
    for (let n = 2; existsSync(root.resolveRelative(`designs/${id}`)); n++) id = `${slug}-${n}`;
    mkdirSync(root.resolveRelative(`designs/${id}`), { recursive: true });
    this.write(projectId, id, { name, words: wish.words, size: wish.size, at: new Date().toISOString(), steps: [] });
    if (given) this.add(projectId, id, given, { words: wish.words, by: [] }, kind);
    if (given && wish.make) this.shape(projectId, id, { from: 1, size: wish.size, detail: wish.detail, clear: canChange(this.program("pictures")) });
    else if (!given) this.draw(projectId, id, phrase, artist, wish.make ? wish.detail : undefined);
    return { id };
  }

  /** Another picture from the words that it began with, and with `model` the model of it right after. */
  draw(projectId: string, id: string, phrase?: Phrase, artist?: Draws, model?: Detail): void {
    const { words, size } = this.read(projectId, id), pictures = artist ? this.program("pictures") : this.need("pictures");
    this.begin(projectId, id, async (work, signal, folder) => {
      if (model) work.turn = [1, 2];
      const said = await this.phrased(work, signal, words, undefined, phrase);
      work.now = "picture";
      const online = artist && (await this.online(work, artist, said, signal, pictures !== null));
      if (online) this.add(projectId, id, online, { words, by: [artist.by] });
      else {
        const to = path.join(folder, "new.png");
        await drawPicture(this.run, pictures!, said, to, signal, (work.progress = new Progress(DRAWING)).hear);
        signal.throwIfAborted();
        this.add(projectId, id, readFileSync(to), { words, by: [credit(pictures!)] });
      }
      if (!model) return;
      work.turn = [2, 2];
      await this.model(projectId, id, { from: this.read(projectId, id).steps.at(-1)!.n, size, detail: model }, work, signal, folder);
    });
  }

  /** The picture of somebody online. When none comes and this computer can draw, it does that instead: the picture says who drew it. */
  private async online(work: Work, artist: Draws, words: string, signal: AbortSignal, here: boolean): Promise<Buffer | undefined> {
    work.progress = new Progress(ONLINE);
    try {
      const picture = await artist.draw(words, signal);
      signal.throwIfAborted();
      kindOf(picture);
      return picture;
    } catch (error) {
      if (signal.aborted || !here) throw error;
      return undefined;
    }
  }

  /** Changes one of its pictures, everywhere or only where the mask is white. The old one stays. */
  change(projectId: string, id: string, ask: z.infer<typeof ChangeSchema>, phrase?: Phrase): void {
    const design = this.read(projectId, id), step = stepOf(design, ask.from), pictures = this.need("pictures");
    if (!canChange(pictures)) throw new OrchestratorError("KIT_OLD", TOO_OLD);
    const mask = ask.mask === undefined ? undefined : Buffer.from(ask.mask, "base64");
    if (mask && kindOf(mask) !== "png") throw new OrchestratorError("BAD_PICTURE", "The painted part has to be a PNG.");
    this.begin(projectId, id, async (work, signal, folder) => {
      const said = await this.phrased(work, signal, ask.words, { of: design.words }, phrase);
      work.now = "picture";
      const painted = path.join(folder, "mask.png"), to = path.join(folder, "new.png");
      if (mask) writeFileSync(painted, mask);
      await changePicture(this.run, pictures, { picture: this.path(projectId, id, step.file), ...(mask && { mask: painted }), words: said }, to, signal, (work.progress = new Progress(CHANGING)).hear);
      signal.throwIfAborted();
      // Whose a picture of the person's own is, stays open, whatever is changed in it.
      this.add(projectId, id, readFileSync(to), { from: step.n, words: ask.words, by: step.by.length ? [...step.by, credit(pictures)] : [] });
    });
  }

  /** Makes a model of one of its pictures. Again is another try, and the models before it stay. */
  shape(projectId: string, id: string, { from, clear, ...wish }: z.infer<typeof ShapeSchema>): void {
    const step = stepOf(this.read(projectId, id), from), pictures = clear ? this.need("pictures") : null;
    this.need("shapes");
    if (clear && !canChange(pictures)) throw new OrchestratorError("KIT_OLD", TOO_OLD);
    this.begin(projectId, id, async (work, signal, folder) => {
      let of = from;
      if (pictures) {
        [work.now, work.turn] = ["picture", [1, 2]];
        const to = path.join(folder, "clear.png");
        await clearPicture(this.run, pictures, this.path(projectId, id, step.file), to, signal, (work.progress = new Progress(CHANGING)).hear);
        signal.throwIfAborted();
        this.add(projectId, id, readFileSync(to), { from, words: step.words, by: step.by.length ? [...step.by, credit(pictures)] : [] });
        of = this.read(projectId, id).steps.at(-1)!.n;
        work.turn = [2, 2];
      }
      await this.model(projectId, id, { ...wish, from: of }, work, signal, folder);
    });
  }

  private async model(projectId: string, id: string, { from, size, detail }: { from: number; size: number; detail: Detail }, work: Work, signal: AbortSignal, folder: string): Promise<void> {
    const design = this.read(projectId, id), step = stepOf(design, from), shapes = this.need("shapes");
    work.now = "shape";
    const picture = this.path(projectId, id, step.file), glb = path.join(folder, "model.glb");
    const make = (fine: Detail) => shapeModel(this.run, shapes, picture, glb, signal, (work.progress = new Progress(fine === "best" ? SHAPING_BEST : SHAPING)).hear, fine);
    await make(detail).catch((error: unknown) => {
      if (signal.aborted || detail === "high") throw error;
      return make("high"); // more than this card can hold
    });
    signal.throwIfAborted();
    const by = step.by.length ? [...step.by, credit(shapes)] : [];
    const model = this.models.bring(projectId, design.name, readFileSync(glb), {
      size, picture: readFileSync(picture),
      ...(free(by) && { made: { license: by[0]!.license, by: [...new Set(by.map(({ name }) => name))], words: design.words } }),
    });
    this.keep(projectId, id, step.n, model.id, size);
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

const TOO_OLD = "Pictures was installed before it could change them. Remove it under Tools and install it again.";
const credit = ({ name, license }: VoiceProgram) => ({ name, license });
function stepOf(design: Design, n: number): Step {
  const step = design.steps.find((s) => s.n === n);
  if (!step) throw new OrchestratorError("NOT_FOUND", "There is no such picture.");
  return step;
}
