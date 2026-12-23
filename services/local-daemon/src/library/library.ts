import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Project, WorldRecipe } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { PolyHaven, type ScanCard, type ScanKind } from "@zoawu/providers";
import { isOwn } from "./models.js";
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
    private readonly source = new PolyHaven(),
  ) {}

  /** The whole list, from a day-old copy when there is one: it is one large answer. */
  async catalog(kind: ScanKind): Promise<ScanCard[]> {
    // The number goes up when a card holds something new.
    const file = path.join(this.homeDir, "library", `polyhaven-${kind}-2.json`);
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY_MS) return JSON.parse(readFileSync(file, "utf8")) as ScanCard[];
    try {
      this.permit();
      const cards = await this.source.catalog(kind);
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
    this.permit(privacy);
    const files = await this.source.scan(kind, id);
    // The model file last: the editor takes a thing in as soon as that is there.
    for (const { path: name, bytes } of files.reverse()) {
      const file = root.resolveRelative(`Scans/${id}/${name}`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomicSync(file, bytes);
    }
    const card = (await this.catalog(kind)).find((c) => c.id === id);
    writeFileAtomicSync(
      root.resolveRelative(`Scans/${id}/source.json`),
      `${JSON.stringify({ source: `https://polyhaven.com/a/${id}`, license: "cc0", by: card?.by ?? [], fetched_at: new Date().toISOString() }, null, 1)}\n`,
    );
  }

  private permit(privacy: Project["privacy"] = "hybrid-consent"): void {
    const allowed = this.tools.allowed().has("polyhaven");
    if (!allowed) throw new OrchestratorError("TOOL_OFF", "Poly Haven is off. Turn it on in Tools, and scanned things come from there.");
    if (privacy === "local-only") throw new OrchestratorError("PROJECT_LOCAL", "This game is set to stay on this computer, so nothing is fetched for it. Change that in Tools.");
    this.engine.policy.evaluateProvider(
      this.source.manifest,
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
