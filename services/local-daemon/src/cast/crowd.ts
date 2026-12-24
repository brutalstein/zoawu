import { existsSync, readdirSync, readFileSync } from "node:fs";
import { CreateCrowdSchema, CrowdStockSchema, type CrowdStock } from "@zoawu/contracts";
import { generateCrowd, OrchestratorError, SafePathBroker, writeFileAtomicSync } from "@zoawu/core";
import type { Cast } from "./cast.js";
import { stockHair } from "./person.js";

const SHELF = "library/cast";
const STOCK = `${SHELF}/crowds`;
const summary = ({ id, seed, profile, people, distinct }: CrowdStock) => ({ id, seed, profile, count: people.length, distinct });

export class Crowds {
  private readonly home: SafePathBroker;

  constructor(homeDir: string, private readonly cast: Cast) {
    this.home = new SafePathBroker(homeDir);
  }

  create(body: unknown) {
    const { id, garments = [], ...plan } = CreateCrowdSchema.parse(body);
    const file = this.file(id);
    if (existsSync(file)) throw new OrchestratorError("CROWD_EXISTS", `There is already a crowd called ${id}.`);
    const clothes = this.cast.wardrobe();
    const tags = new Map(garments.map((tag) => [tag.item, tag]));
    for (const item of tags.keys()) {
      if (!clothes.some((piece) => piece.item === item)) throw new OrchestratorError("GARMENT_NOT_FOUND", `The wardrobe has no ${item}.`);
    }
    const wardrobe = clothes.map((piece) => ({ ...piece, ...tags.get(piece.item) }));
    const { people, problem, distinct } = generateCrowd({ ...plan, wardrobe, hair: this.hair() });
    if (problem) {
      throw new OrchestratorError("CROWD_UNDRESSED",
        `The wardrobe needs a full outfit or pieces for ${problem.missing.join(", ")}. ${problem.untagged} pieces have no coverage tag.`);
    }
    const stock = CrowdStockSchema.parse({ version: 1, id, seed: plan.seed, profile: plan.profile, people, distinct });
    writeFileAtomicSync(file, `${JSON.stringify(stock)}\n`);
    return summary(stock);
  }

  list() {
    const folder = this.home.resolveRelative(STOCK);
    return (existsSync(folder) ? readdirSync(folder) : []).sort().flatMap((name) => {
      const match = /^crowd-([a-z0-9-]+)\.json$/.exec(name);
      if (!match || !CrowdStockSchema.shape.id.safeParse(match[1]).success) return [];
      try {
        return [summary(this.read(match[1]!))];
      } catch {
        return []; // one that cannot be read does not take the others out of sight
      }
    });
  }

  add(projectId: string, id: string) {
    const stock = this.read(id);
    const people = stock.people.map(({ recipe }, i) => {
      const who = `crowd-${id}-${i + 1}`;
      return { id: who, recipe: { ...recipe, name: who.replace(/^crowd-/, "Crowd_").replaceAll("-", "_") } };
    });
    return { people: this.cast.addRecipes(projectId, people) };
  }

  private file(id: string) {
    return this.home.resolveRelative(`${STOCK}/crowd-${CrowdStockSchema.shape.id.parse(id)}.json`);
  }

  private read(id: string) {
    const file = this.file(id);
    if (!existsSync(file)) throw new OrchestratorError("CROWD_NOT_FOUND", `There is no crowd called ${id}.`);
    return CrowdStockSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  }

  private hair(): string[] {
    const file = this.home.resolveRelative(`${SHELF}/catalog.json`);
    const catalog = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as { library?: Record<string, unknown> } : null;
    const hair = Object.values(catalog?.library ?? {}).flatMap((items) => Array.isArray(items) ?
      items.filter((item): item is string => typeof item === "string" && /^WI_Hair_[A-Za-z0-9_]+$/.test(item) && item.length <= 200) : []);
    return hair.length ? [...new Set(hair)].sort() : stockHair;
  }
}
