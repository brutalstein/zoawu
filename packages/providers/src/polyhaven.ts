import { createHash } from "node:crypto";
import { CONTRACT_SCHEMA_VERSION, type ProviderManifest } from "@zoawu/contracts";
import { ProviderAdapterError } from "@zoawu/provider-sdk";
import known from "./polyhaven-parts.json" with { type: "json" };
import { assemble, type Gltf, type ScanPart } from "./scan-parts.js";

/** Which things a file of the library holds, by `scripts/polyhaven-parts.ts`: name, width, depth and height. */
const PARTS = known as unknown as Record<string, Array<[string, number, number, number]>>;

const HOSTS = new Set(["api.polyhaven.com", "dl.polyhaven.org", "cdn.polyhaven.com"]);
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;

/** What the library lends out: whole things, and the surfaces that things are made of. */
export type ScanKind = "models" | "textures";
export interface ScanCard {
  id: string;
  name: string;
  about: string;
  /** Words it can be found by. */
  tags: string[];
  /** Width, depth and height in cm. Of a surface, one repeat of it. */
  size: number[];
  /** The size of everything in the file. */
  whole: number[];
  /** The things in the file, when there are several. `id#1` is the second of them. */
  parts?: ScanPart[];
  picture: string;
  by: string[];
}
export interface ScanFile {
  /** Where it goes in the folder of the scan. */
  path: string;
  bytes: Buffer;
}

interface Listed {
  name?: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  dimensions?: number[];
  thumbnail_url?: string;
  authors?: Record<string, string>;
}
interface Offered {
  url: string;
  md5?: string;
}

/** Poly Haven: scans of real things under CC0, free for any use. Without an account, over its public API. */
export class PolyHaven {
  readonly manifest: ProviderManifest = {
    schema_version: CONTRACT_SCHEMA_VERSION,
    id: "polyhaven.cc0",
    provider: "polyhaven",
    adapter_version: "0.2.0",
    status: "sandbox_pass",
    capabilities: ["library_scan"],
    access_modes: ["FREE_LIBRARY"],
    auth: { type: "none", secret_ref: null },
    model: { id: "polyhaven-library", version: "v1", sunset_at: null },
    formats: { inputs: ["json"], outputs: ["gltf", "jpg"] },
    price: { currency: "USD", unit: "asset", amount_micros: 0, source_url: "https://polyhaven.com/license", checked_at: "2026-12-22T00:00:00.000Z" },
    rights: { code_license: "apache_2_0", output_license: "cc0", commercial_use: "allowed", attribution_required: false, managed_resale: "allowed" },
    data_policy: { retention: "none", training_opt_out: "yes" },
  };

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async catalog(kind: ScanKind): Promise<ScanCard[]> {
    const listed = (await (await this.get(`https://api.polyhaven.com/assets?t=${kind}`)).json()) as Record<string, Listed>;
    return Object.entries(listed)
      .filter(([id]) => NAME.test(id))
      .map(([id, a]) => {
        const whole = (a.dimensions ?? []).map((mm) => Math.round(mm / 10));
        const parts = (PARTS[id] ?? []).map(([name, ...size]): ScanPart => ({ name, size }));
        return {
          id,
          name: a.name ?? id,
          about: a.description ?? "",
          tags: [...(a.categories ?? []).map((c) => c.replace(/^collection: /, "").replaceAll("_", " ")), ...(a.tags ?? [])],
          size: parts[0]?.size ?? whole,
          whole,
          ...(parts.length > 1 && { parts }),
          picture: a.thumbnail_url && allowed(a.thumbnail_url) ? a.thumbnail_url : "",
          by: Object.keys(a.authors ?? {}),
        };
      });
  }

  /** Only the description of a model, without its vertices and pictures. */
  async outline(id: string): Promise<Buffer> {
    return this.fetch(`${id}.gltf`, (await this.offered(id)).gltf?.["1k"]?.gltf);
  }

  /** Every file of a thing: the model with its pictures, or the three pictures that make a surface. */
  async scan(kind: ScanKind, id: string, resolution = "2k"): Promise<ScanFile[]> {
    const offered = await this.offered(id);
    const wanted: Array<[string, Offered | undefined]> = [];
    if (kind === "models") {
      const sizes = offered.gltf as Record<string, { gltf: Offered & { include?: Record<string, Offered> } }> | undefined;
      const model = (sizes?.[resolution] ?? Object.values(sizes ?? {}).at(-1))?.gltf;
      wanted.push([`${id}.gltf`, model], ...Object.entries(model?.include ?? {}));
    } else {
      for (const [map, name] of [["Diffuse", "diff"], ["nor_dx", "nor_dx"], ["arm", "arm"]] as const) {
        wanted.push([`T_${id}_${name}.jpg`, (offered[map]?.[resolution] ?? offered[map]?.["1k"])?.jpg]);
      }
    }
    const files = await Promise.all(wanted.map(async ([path, file]) => ({ path, bytes: await this.fetch(path, file) })));
    if (kind === "models") {
      const [model, bin] = [files[0]!, files.find((f) => f.path.endsWith(".bin"))];
      if (!bin) throw new ProviderAdapterError("invalid_output", `The library has no vertices for '${id}'.`);
      const whole = (await (await this.get(`https://api.polyhaven.com/info/${id}`)).json()) as Listed;
      const made = assemble(id, JSON.parse(model.bytes.toString("utf8")) as Gltf, bin.bytes, (whole.dimensions ?? []).map((mm) => mm / 10));
      model.bytes = Buffer.from(JSON.stringify(made.gltf));
      bin.bytes = made.bin;
    }
    return files;
  }

  private async offered(id: string): Promise<Record<string, any>> {
    if (!NAME.test(id)) throw new ProviderAdapterError("unsupported_input", `'${id}' is not a name of the library.`);
    return (await (await this.get(`https://api.polyhaven.com/files/${id}`)).json()) as Record<string, any>;
  }

  private async fetch(path: string, file: Offered | undefined): Promise<Buffer> {
    if (!file?.url) throw new ProviderAdapterError("invalid_output", `The library has no ${path}.`);
    const bytes = Buffer.from(await (await this.get(file.url)).arrayBuffer());
    if (file.md5 && createHash("md5").update(bytes).digest("hex") !== file.md5) {
      throw new ProviderAdapterError("transient", `${path} arrived damaged.`, true);
    }
    return bytes;
  }

  private async get(url: string): Promise<Response> {
    if (!allowed(url)) throw new ProviderAdapterError("rights", `SSRF guard blocked a host that is not Poly Haven's: ${new URL(url).hostname}`);
    const res = await this.fetchFn(url, { headers: { "user-agent": "local-asset-client/1.0" }, redirect: "error" });
    if (res.status === 429) throw new ProviderAdapterError("rate_limit", "Poly Haven is busy. It answers again in a while.", true);
    if (!res.ok) throw new ProviderAdapterError("transient", `Poly Haven answered HTTP ${res.status}.`, true);
    return res;
  }
}

function allowed(url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && HOSTS.has(hostname);
}
