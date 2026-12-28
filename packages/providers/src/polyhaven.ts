import { createHash } from "node:crypto";
import { CONTRACT_SCHEMA_VERSION, type ProviderManifest } from "@zoawu/contracts";
import { ProviderAdapterError } from "@zoawu/provider-sdk";
import known from "./polyhaven-parts.json" with { type: "json" };
import { assemble, type Gltf, type ScanPart } from "./scan-parts.js";
import type { ScanCard, ScanFile, ScanKind, ScanSource } from "./scan-source.js";

/** Which things a file of the library holds, by `scripts/polyhaven-parts.ts`: name, width, depth and height. */
const PARTS = known as unknown as Record<string, Array<[string, number, number, number]>>;

const HOSTS = new Set(["api.polyhaven.com", "dl.polyhaven.org", "cdn.polyhaven.com"]);
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;

interface Listed {
  name?: string;
  description?: string;
  categories?: string[];
  tags?: string[];
  dimensions?: number[];
  thumbnail_url?: string;
  authors?: Record<string, string>;
  download_count?: number;
}
interface Cut {
  materials?: Array<{ alphaMode?: string; pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }>;
  textures?: Array<{ source?: number }>;
  images?: Array<{ name?: string }>;
}
interface Offered {
  url: string;
  md5?: string;
}

/** Poly Haven: scans of real things under CC0, free for any use. Without an account, over its public API. */
export class PolyHaven implements ScanSource {
  readonly tool = "polyhaven";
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

  /** Its ids stand without a mark: it was the first. */
  has = (id: string) => !/^[a-z]{2,5}-[A-Z]/.test(id);
  page = (id: string) => `https://polyhaven.com/a/${id}`;

  async catalog(kind: ScanKind): Promise<ScanCard[]> {
    const listed = (await (await this.get(`https://api.polyhaven.com/assets?t=${kind}`)).json()) as Record<string, Listed>;
    return Object.entries(listed)
      .filter(([id]) => NAME.test(id))
      // Of a thousand skies only the first ones are told of: the best liked.
      .sort(([, a], [, b]) => (kind === "hdris" ? (b.download_count ?? 0) - (a.download_count ?? 0) : 0))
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

  /** Every file of a thing: the model with its pictures, the three pictures that make a surface, or the light of a sky. */
  async scan(kind: ScanKind, id: string, resolution = "2k"): Promise<ScanFile[]> {
    const offered = await this.offered(id);
    if (kind === "hdris") return [{ path: `${id}.hdr`, bytes: await this.fetch(`${id}.hdr`, (offered.hdri?.["4k"] ?? offered.hdri?.["2k"])?.hdr) }];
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
      files.push(...(await this.cuts(id, offered, made.gltf, resolution)));
    }
    return files;
  }

  /** Where leaves and wires end. The pictures of the model are JPEG and cannot say it, so it lies beside them as `alpha/<picture>.jpg`. */
  private async cuts(id: string, offered: Record<string, any>, { materials = [], textures = [], images = [] }: Gltf & Cut, resolution: string): Promise<ScanFile[]> {
    const names = new Set(materials.filter(({ alphaMode = "OPAQUE" }) => alphaMode !== "OPAQUE").flatMap(({ pbrMetallicRoughness: m }) => images[textures[m?.baseColorTexture?.index ?? -1]?.source ?? -1]?.name ?? []));
    return Promise.all([...names].flatMap((name) => {
      const of = name.replace(new RegExp(`^${id}_?`), "").replace(/_?diff.*$/, "").toLowerCase();
      const key = Object.keys(offered).find((k) => ["alpha", "opacity"].some((last) => k.toLowerCase() === (of ? `${of}_${last}` : last)));
      const map = key === undefined ? undefined : (offered[key][resolution] ?? offered[key]["1k"]);
      const file = map?.jpg ?? map?.png;
      return file && NAME.test(name) ? [this.fetch(name, file).then((bytes) => ({ path: `alpha/${name}.jpg`, bytes }))] : [];
    }));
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
