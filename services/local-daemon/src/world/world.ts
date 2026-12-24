import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { WorldDeskSchema, WorldRecipeSchema, type WorldDesk, type WorldRecipe } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { RealUnrealEngineAdapter } from "@zoawu/engine-adapters";
import type { Library } from "../library/library.js";
import { lightOf } from "./place.js";
import { revisionOf, Rooms, type Stage } from "../runtime/room.js";

/** A new place: an evening, a floor to stand on, and somebody to walk there. */
export const EMPTY_WORLD: WorldRecipe = {
  name: "New place",
  sky: { sun_height: 24, sun_bearing: 40, clouds: 0.4, fog: 0.1, rain: 0, wet: 0, wind: 3, wind_bearing: 0, exposure: 0, warmth: 6500 },
  pieces: [
    { id: "ground", what: "shape", shape: "box", size: [20_000, 20_000, 50], at: [0, 0, -50] },
    { id: "start", what: "start", at: [0, 0, 100] },
  ],
  view: { at: [-520, -420, 230], to: [0, 0, 90] },
};

/** The places of an Unreal project. */
export class World extends Rooms<WorldRecipe, WorldDesk> {
  protected readonly folder = "world";
  protected readonly saved = "World";
  protected readonly recipe = WorldRecipeSchema;
  protected readonly deskSchema = WorldDeskSchema;
  protected readonly empty: WorldDesk = {};

  constructor(
    engine: ZoawuEngine,
    stage: Stage,
    private readonly library: Library,
    /** Puts somebody who can walk into the project. */
    private readonly bringPlayer = (root: SafePathBroker) => new RealUnrealEngineAdapter().bringPlayer(root),
  ) {
    super(engine, stage);
  }

  list(projectId: string) {
    const root = this.root(projectId);
    return {
      stage: Boolean(this.projectFile(root)),
      places: this.ids(root).map((id) => ({ id, name: this.readable(root, id)?.name ?? id, open: this.isOpen(root, id) })),
    };
  }

  create(projectId: string, id: string, recipe: Partial<WorldRecipe> = {}): { id: string } {
    const file = this.newRecipeFile(this.root(projectId), id);
    if (existsSync(file)) throw new OrchestratorError("WORLD_EXISTS", `There is already a place called ${id}.`);
    this.write(file, WorldRecipeSchema.parse({ ...EMPTY_WORLD, ...recipe }));
    return { id };
  }

  read(projectId: string, id: string) {
    const bytes = this.recipeBytes(this.root(projectId), id);
    return { recipe: this.parsed(bytes), revision: revisionOf(bytes) };
  }

  override save(projectId: string, id: string, revision: string, recipe: unknown) {
    const next = WorldRecipeSchema.parse(recipe);
    // Only the light follows. The numbers a person set stay as they set them.
    if (next.sky.lighting) next.sky = { ...next.sky, lighting: lightOf(next.sky) };
    if (next.review) {
      // What was found is of the place as it was: it goes when somebody works on.
      const { recipe: before } = this.read(projectId, id);
      if (JSON.stringify(before.review) === JSON.stringify(next.review) &&
        JSON.stringify([before.pieces, before.sky, before.view]) !== JSON.stringify([next.pieces, next.sky, next.view])) delete next.review;
    }
    const saved = super.save(projectId, id, revision, next);
    this.library.want(projectId, next);
    return saved;
  }

  override open(projectId: string, id: string): void {
    const root = this.root(projectId);
    if (this.projectFile(root)) this.bringPlayer(root);
    this.library.want(projectId, this.read(projectId, id).recipe);
    super.open(projectId, id);
  }

  protected thing(id: string, recipe: WorldRecipe | undefined) {
    return { what: "place" as const, of: id, name: recipe?.name ?? id };
  }
  protected belongings(_root: SafePathBroker, id: string) {
    return [`Content/Zoawu/Worlds/${id}.umap`];
  }
  /** Where a model stands, by the name of the place, with how many of it. */
  uses(projectId: string, scan: string): Array<[place: string, pieces: number]> {
    const root = this.root(projectId);
    return this.ids(root)
      .flatMap((id) => this.readable(root, id) ?? [])
      .map(({ name, pieces }): [string, number] => [name, pieces.filter((p) => p.what === "scan" && p.scan.split("#")[0] === scan).length])
      .filter(([, pieces]) => pieces > 0);
  }

  ask(projectId: string, id: string, ask: WorldDesk): WorldDesk {
    return this.lay(projectId, id, (desk) => ({ ...desk, ...ask, make: { ...desk.make, ...ask.make } }));
  }

  override status(projectId: string, id: string) {
    const root = this.root(projectId);
    const recipe = this.parsed(this.recipeBytes(root, id));
    const pictures = (recipe.shots ?? []).map(({ name }) => [name, path.join(this.outDir(root, id), `${name}.png`)] as const);
    const takes = Object.fromEntries(pictures.filter(([, file]) => existsSync(file)).map(([name, file]) => [name, statSync(file).mtimeMs]));
    return { ...super.status(projectId, id), ...this.library.arriving(root, recipe), takes };
  }
}
