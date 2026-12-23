import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Project, WorldRecipe } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { AmbientCg, PolyHaven, type ScanCard, type ScanKind, type ScanSource } from "@zoawu/providers";
import { isOwn } from "./models.js";
import { packMaps } from "./maps.js";
import type { Tools } from "../runtime/tools.js";

const DAY_MS = 86_400_000;
const AT_ONCE = 3;

interface Wanted {
  privacy: Project["privacy"];
  root: SafePathBroker;
  kind: ScanKind;
  id: string;
}

type ModelCard = Pick<ScanCard, "id" | "name" | "size" | "parts">;
export type ScanMeasure = Pick<ModelCard, "name" | "size">;

/** An unnumbered scan is the first mesh, just as it is in the editor. */
export function scanMeasures(cards: readonly ModelCard[]): ReadonlyMap<string, ScanMeasure> {
  const measures = new Map<string, ScanMeasure>();
  for (const card of cards) {
    measures.set(card.id, card.parts?.[0] ?? card);
    card.parts?.forEach((part, i) => measures.set(`${card.id}#${i}`, part));
    if (!card.parts?.length) measures.set(`${card.id}#0`, card);
  }
  return measures;
}

/** Scanned things and surfaces, fetched into `Scans/<id>/` of a project the moment a place wants them. */
export class Library {
  private readonly queue: Wanted[] = [];
  private readonly under = new Map<string, string | null>(); // folder to what went wrong, null while it is on its way
  private running = 0;

  constructor(
    private readonly engine: ZoawuEngine,
    private readonly tools: Tools,
    private readonly homeDir: string,
    private readonly sources: readonly ScanSource[] = [new PolyHaven(), new AmbientCg(packMaps)],
  ) {}

  /** What every library that is on has. One that does not answer leaves the others to be used. */
  async catalog(kind: ScanKind): Promise<ScanCard[]> {
    const on = this.sources.filter((source) => this.tools.allowed().has(source.tool));
    if (!on.length) throw new OrchestratorError("TOOL_OFF", "No library is on. Turn one on in Tools, and scanned things come from there.");
    const lists = await Promise.allSettled(on.map((source) => this.listOf(source, kind)));
    const came = lists.flatMap((list) => (list.status === "fulfilled" ? [list.value] : []));
    const lost = lists.find((list) => list.status === "rejected");
    if (!came.length && lost) throw lost.reason;
    return came.flat();
  }

  /** From a day-old copy when there is one: it is one large answer. */
  private async listOf(source: ScanSource, kind: ScanKind): Promise<ScanCard[]> {
    // The number goes up when a card holds something new.
    const file = path.join(this.homeDir, "library", `${source.tool}-${kind}-2.json`);
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY_MS) return JSON.parse(readFileSync(file, "utf8")) as ScanCard[];
    try {
      this.permit(source);
      const cards = await source.catalog(kind);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomicSync(file, JSON.stringify(cards));
      return cards;
    } catch (error) {
      if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as ScanCard[];
      throw error;
    }
  }

  /** Fetches what the place needs and the project does not have. */
  want(projectId: string, world: WorldRecipe): void {
    const root = this.engine.getProjectPathBroker(projectId);
    const { privacy } = this.engine.getProject(projectId);
    for (const { kind, id } of needs(world)) {
      const folder = root.resolveRelative(`Scans/${id}`);
      if (existsSync(path.join(folder, "source.json")) || this.under.get(folder) === null) continue;
      this.under.set(folder, null);
      this.queue.push({ privacy, root, kind, id });
    }
    this.next();
  }

  /** What is still on its way, and what did not come. */
  arriving(root: SafePathBroker, world: WorldRecipe) {
    const coming: string[] = [];
    const failed: Record<string, string> = {};
    for (const { id } of needs(world)) {
      const problem = this.under.get(root.resolveRelative(`Scans/${id}`));
      if (problem === null) coming.push(id);
      else if (problem) failed[id] = problem;
    }
    return { coming, failed };
  }

  private next(): void {
    while (this.running < AT_ONCE) {
      const wanted = this.queue.shift();
      if (!wanted) return;
      this.running += 1;
      const folder = wanted.root.resolveRelative(`Scans/${wanted.id}`);
      void this.fetch(wanted)
        .then(
          () => this.under.delete(folder),
          (error: unknown) => this.under.set(folder, error instanceof Error ? error.message : String(error)),
        )
        .finally(() => {
          this.running -= 1;
          this.next();
        });
    }
  }

  private async fetch({ privacy, root, kind, id }: Wanted): Promise<void> {
    const source = this.sources.find((each) => each.has(id));
    if (!source) throw new OrchestratorError("SCAN_UNKNOWN", `No library has ${id}.`);
    this.permit(source, privacy);
    const files = await source.scan(kind, id);
    // The model file last: the editor takes a thing in as soon as that is there.
    for (const { path: name, bytes } of files.reverse()) {
      const file = root.resolveRelative(`Scans/${id}/${name}`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomicSync(file, bytes);
    }
    const card = (await this.listOf(source, kind)).find((c) => c.id === id);
    writeFileAtomicSync(
      root.resolveRelative(`Scans/${id}/source.json`),
      `${JSON.stringify({ source: source.page(id), license: "cc0", by: card?.by ?? [], fetched_at: new Date().toISOString() }, null, 1)}\n`,
    );
  }

  private permit(source: ScanSource, privacy: Project["privacy"] = "hybrid-consent"): void {
    const allowed = this.tools.allowed().has(source.tool);
    if (!allowed) throw new OrchestratorError("TOOL_OFF", `This comes from ${source.manifest.provider}, which is off. Turn it on in Tools.`);
    if (privacy === "local-only") throw new OrchestratorError("PROJECT_LOCAL", "This game is set to stay on this computer, so nothing is fetched for it. Change that in Tools.");
    this.engine.policy.evaluateProvider(
      source.manifest,
      {
        projectPrivacy: privacy,
        offlineMode: this.engine.offlineMode,
        requestedAccessMode: "FREE_LIBRARY",
        requireCommercialRights: true,
        cloudConsentGranted: allowed,
        allowPaidFallback: false,
        maxCostMicros: 0,
      },
      0,
    );
  }
}

function needs(world: WorldRecipe): Array<{ kind: ScanKind; id: string }> {
  const found = new Map<string, ScanKind>();
  for (const piece of world.pieces) {
    if (piece.what === "scan" && !isOwn(piece.scan)) found.set(piece.scan.split("#")[0]!, "models");
    if (piece.what === "shape" && piece.surface) found.set(piece.surface, "textures");
    if (piece.what === "land") for (const surface of Object.values(piece.layers ?? {})) found.set(surface, "textures");
    if (piece.what === "house") for (const { surface } of Object.values(piece.of ?? {})) found.set(surface, "textures");
  }
  return [...found].map(([id, kind]) => ({ id, kind }));
}
