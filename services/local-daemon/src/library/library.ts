import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Project, WorldRecipe } from "@zoawu/contracts";
import { OrchestratorError, type SafePathBroker, writeFileAtomicSync, type ZoawuEngine } from "@zoawu/core";
import { ProviderAdapterError } from "@zoawu/provider-sdk";
import { AmbientCg, PolyHaven, type ScanCard, type ScanFile, type ScanKind, type ScanSource } from "@zoawu/providers";
import { isOwn } from "./models.js";
import { packMaps } from "./maps.js";
import type { Tools } from "../runtime/tools.js";

const DAY_MS = 86_400_000;
const AT_ONCE = 3;
const TRIES = 3;

interface Wanted {
  projectId: string;
  privacy: Project["privacy"];
  root: SafePathBroker;
  kind: ScanKind;
  id: string;
}

type ModelCard = Pick<ScanCard, "id" | "name" | "size" | "parts"> & Partial<Pick<ScanCard, "whole">>;
export type ScanMeasure = Pick<ModelCard, "name" | "size">;

/** An unnumbered scan is the first mesh, just as it is in the editor. */
export function scanMeasures(cards: readonly ModelCard[]): ReadonlyMap<string, ScanMeasure> {
  const measures = new Map<string, ScanMeasure>();
  for (const card of cards) {
    measures.set(card.id, card.parts?.[0] ?? card);
    card.parts?.forEach((part, i) => measures.set(`${card.id}#${i}`, part));
    if (!card.parts?.length) measures.set(`${card.id}#0`, card);
    measures.set(`${card.id}#whole`, { name: card.name, size: card.whole ?? card.size });
  }
  return measures;
}

/** Scanned things and surfaces, fetched into `Scans/<id>/` of a project the moment a place wants them. */
export class Library {
  private readonly queue: Wanted[] = [];
  private readonly coming = new Set<Wanted>();
  private readonly under = new Map<string, string | null>(); // folder to what went wrong, null while it is on its way

  constructor(
    private readonly engine: ZoawuEngine,
    private readonly tools: Tools,
    private readonly homeDir: string,
    private readonly sources: readonly ScanSource[] = [new PolyHaven(), new AmbientCg(packMaps)],
    private readonly waitMs = 1500,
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
    const kept = () => {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as ScanCard[];
      } catch {
        return undefined; // there is none, or nobody can read it
      }
    };
    const fresh = existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY_MS ? kept() : undefined;
    if (fresh) return fresh;
    try {
      this.permit(source);
      const cards = await source.catalog(kind);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomicSync(file, JSON.stringify(cards));
      return cards;
    } catch (error) {
      const old = kept();
      if (old) return old;
      throw error;
    }
  }

  /** Fetches what the place needs and the project does not have. */
  want(projectId: string, world: WorldRecipe): void {
    this.order(projectId, needs(world));
  }

  /** Fetches these and waits for them. What does not come is said. */
  async bring(projectId: string, wanted: ReadonlyArray<{ kind: ScanKind; id: string }>, tell: (left: number) => void): Promise<void> {
    const root = this.engine.getProjectPathBroker(projectId), folder = (id: string) => root.resolveRelative(`Scans/${id}`);
    this.order(projectId, wanted);
    for (let was = 0; ; ) {
      const left = wanted.filter(({ kind, id }) => !this.complete(root, kind, id)), lost = left.find(({ id }) => this.under.get(folder(id)) !== null);
      if (!left.length) return;
      if (lost) throw new OrchestratorError("SCAN_LOST", this.under.get(folder(lost.id)) ?? `${lost.id} did not come.`);
      if (left.length !== was) tell(was = left.length);
      await sleep(200);
    }
  }

  private order(projectId: string, wanted: ReadonlyArray<{ kind: ScanKind; id: string }>): void {
    const root = this.engine.getProjectPathBroker(projectId);
    const { privacy } = this.engine.getProject(projectId);
    for (const { kind, id } of wanted) {
      const folder = root.resolveRelative(`Scans/${id}`);
      if (this.complete(root, kind, id) || this.under.get(folder) === null) continue;
      this.under.set(folder, null);
      this.queue.push({ projectId, privacy, root, kind, id });
    }
    this.next();
  }

  /** Nothing more comes for a project that is removed, or for any when the daemon ends. What is being fetched just now is thrown away. */
  stop(projectId?: string): void {
    const drop = (wanted: Wanted) => (projectId !== undefined && wanted.projectId !== projectId ? false : (this.under.delete(this.folderOf(wanted)), true));
    this.queue.splice(0, this.queue.length, ...this.queue.filter((wanted) => !drop(wanted)));
    for (const wanted of [...this.coming]) if (drop(wanted)) this.coming.delete(wanted);
    this.next();
  }

  private folderOf = ({ root, id }: Wanted) => root.resolveRelative(`Scans/${id}`);

  private complete(root: SafePathBroker, kind: ScanKind, id: string): boolean {
    const sourceFile = root.resolveRelative(`Scans/${id}/source.json`);
    if (!existsSync(sourceFile)) return false;
    let meta: { files?: unknown };
    try {
      meta = JSON.parse(readFileSync(sourceFile, "utf8")) as { files?: unknown };
    } catch {
      return false;
    }
    const expected = Array.isArray(meta.files) && meta.files.length > 0 && meta.files.every((f): f is string => typeof f === "string" && f.length > 0)
      ? meta.files
      : kind === "models"
        ? [`${id}.gltf`]
        : kind === "hdris"
        ? [`${id}.hdr`]
        : [`T_${id}_diff.jpg`, `T_${id}_nor_dx.jpg`, `T_${id}_arm.jpg`];
    return expected.every((name) => {
      try {
        return existsSync(root.resolveRelative(`Scans/${id}/${name}`));
      } catch {
        return false;
      }
    });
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
    while (this.coming.size < AT_ONCE) {
      const wanted = this.queue.shift();
      if (!wanted) return;
      this.coming.add(wanted);
      const folder = this.folderOf(wanted);
      void this.fetch(wanted)
        .then(
          () => null,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        )
        .then((problem) => {
          if (!this.coming.delete(wanted)) return; // stopped, and perhaps wanted anew since
          if (problem === null) this.under.delete(folder);
          else this.under.set(folder, problem);
          this.next();
        });
    }
  }

  private async fetch(wanted: Wanted): Promise<void> {
    const { privacy, root, kind, id } = wanted;
    const source = this.sources.find((each) => each.has(id));
    if (!source) throw new OrchestratorError("SCAN_UNKNOWN", `No library has ${id}.`);
    this.permit(source, privacy);
    const [card, files] = [
      (await this.listOf(source, kind)).find((c) => c.id === id),
      await this.scan(source, wanted),
    ];
    if (!this.coming.has(wanted)) return;
    const target = root.resolveRelative(`Scans/${id}`);
    const stagingRel = `Scans/.${id}.${randomBytes(4).toString("hex")}.tmp`;
    const staging = root.resolveRelative(stagingRel);
    mkdirSync(staging, { recursive: true });
    try {
      const written: string[] = [];
      for (const { path: name, bytes } of files) {
        // Validate against both final and staging roots so no entry can escape Scans/<id>.
        const finalFile = root.resolveRelative(`Scans/${id}/${name}`);
        const relInside = path.relative(target, finalFile);
        if (!relInside || relInside.startsWith("..") || path.isAbsolute(relInside)) {
          throw new OrchestratorError("SCAN_PATH_INVALID", `Scan file '${name}' escapes its folder.`);
        }
        const stagedFile = root.resolveRelative(`${stagingRel}/${name}`);
        mkdirSync(path.dirname(stagedFile), { recursive: true });
        writeFileAtomicSync(stagedFile, bytes);
        written.push(name);
      }
      const license = card?.license ?? source.manifest.rights.output_license ?? "unknown";
      writeFileAtomicSync(
        root.resolveRelative(`${stagingRel}/source.json`),
        `${JSON.stringify({ source: source.page(id), license, by: card?.by ?? [], files: written, fetched_at: new Date().toISOString() }, null, 1)}\n`,
      );
      if (existsSync(target)) rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
    } catch (error) {
      rmSync(staging, { recursive: true, force: true });
      throw error;
    }
  }

  /** A free file may be asked for again. A line that is gone comes back in a moment, or it is said in plain words. */
  private async scan(source: ScanSource, wanted: Wanted): Promise<ScanFile[]> {
    for (let tries = 1; ; tries++) {
      try {
        return await source.scan(wanted.kind, wanted.id);
      } catch (error) {
        const lost = error instanceof TypeError && /fetch failed|terminated|network/i.test(error.message);
        const again = lost || (error instanceof ProviderAdapterError && error.retryable);
        if (again && tries < TRIES && this.coming.has(wanted)) {
          await sleep(this.waitMs * tries, undefined, { ref: false });
          continue;
        }
        throw lost ? new ProviderAdapterError("transient", `${source.manifest.provider} cannot be reached. Look at your internet connection, then open the place again.`, true) : error;
      }
    }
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
    if (piece.what === "grow" || piece.what === "wares") for (const { scan } of piece.kinds) if (scan && !isOwn(scan)) found.set(scan.split("#")[0]!, "models");
    if (piece.what === "shape" && piece.surface) found.set(piece.surface, "textures");
    if (piece.what === "land") for (const surface of Object.values(piece.layers ?? {})) found.set(surface, "textures");
    if (piece.what === "house") for (const { surface } of Object.values(piece.of ?? {})) found.set(surface, "textures");
  }
  return [...found].map(([id, kind]) => ({ id, kind }));
}
