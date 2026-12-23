import { inflateRawSync } from "node:zlib";
import { CONTRACT_SCHEMA_VERSION, type ProviderManifest } from "@zoawu/contracts";
import { ProviderAdapterError } from "@zoawu/provider-sdk";
import type { ScanCard, ScanFile, ScanKind, ScanSource } from "./scan-source.js";

const HOSTS = new Set(["ambientcg.com", "acg-download.struffelproductions.com", "acg-media.struffelproductions.com"]);
/** In front of its ids: other libraries have a `Ground054` too. */
const MINE = "acg-";
const ID = /^acg-[A-Za-z0-9]{2,60}$/;
const PAGE = 500;
/** The library says of few surfaces how large they are. The others are taken for this many centimetres. */
const USUAL_CM = 200;
const MOST_BYTES = 200 * 1_048_576;

interface Listed {
  id: string;
  title?: string;
  maps?: string[];
  tags?: string[];
  prettyTags?: string[];
  dimensions?: { width: number; height: number };
  thumbnails?: Record<string, string>;
}

/** Puts three grey pictures into one: shade, roughness and metal in red, green and blue. A missing one is all white, or for metal all black. */
export type MapPacker = (maps: { shade?: Buffer; rough: Buffer; metal?: Buffer }) => Promise<Buffer>;

/** ambientCG: two thousand scanned and drawn surfaces under CC0, without an account, over its public API. */
export class AmbientCg implements ScanSource {
  readonly tool = "ambientcg";
  readonly manifest: ProviderManifest = {
    schema_version: CONTRACT_SCHEMA_VERSION,
    id: "ambientcg.cc0",
    provider: "ambientcg",
    adapter_version: "0.1.0",
    status: "sandbox_pass",
    capabilities: ["library_scan"],
    access_modes: ["FREE_LIBRARY"],
    auth: { type: "none", secret_ref: null },
    model: { id: "ambientcg-library", version: "v3", sunset_at: null },
    formats: { inputs: ["json"], outputs: ["jpg"] },
    price: { currency: "USD", unit: "asset", amount_micros: 0, source_url: "https://docs.ambientcg.com/license/", checked_at: "2026-12-23T00:00:00.000Z" },
    rights: { code_license: "apache_2_0", output_license: "cc0", commercial_use: "allowed", attribution_required: false, managed_resale: "allowed" },
    data_policy: { retention: "none", training_opt_out: "yes" },
  };

  constructor(
    private readonly pack: MapPacker,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  has = (id: string) => id.startsWith(MINE);
  page = (id: string) => `https://ambientcg.com/a/${id.slice(MINE.length)}`;

  /** The best liked first. */
  async catalog(kind: ScanKind): Promise<ScanCard[]> {
    if (kind !== "textures") return [];
    const cards: ScanCard[] = [];
    for (let from = 0, all = 1; from < all; from += PAGE) {
      const answer = await this.get(`https://ambientcg.com/api/v3/assets?type=material&include=maps,tags,dimensions,title,thumbnails&limit=${PAGE}&offset=${from}`);
      const { totalResults, assets } = (await answer.json()) as { totalResults: number; assets: Listed[] };
      all = totalResults;
      for (const a of assets) {
        if (!ID.test(MINE + a.id) || !["color", "normal", "roughness"].every((m) => a.maps?.includes(m)) || a.maps?.includes("opacity")) continue;
        const size = [a.dimensions?.width || USUAL_CM, a.dimensions?.height || USUAL_CM];
        const picture = a.thumbnails?.["256-JPG-242424"] ?? "";
        cards.push({ id: MINE + a.id, name: a.title ?? a.id, about: "", tags: a.prettyTags ?? a.tags ?? [], size, whole: size, picture: picture && allowed(picture) ? picture : "", by: ["ambientCG"] });
      }
    }
    return cards;
  }

  /** The three pictures that make a surface, named and packed as everywhere in Zoawu. */
  async scan(kind: ScanKind, id: string, resolution = "2k"): Promise<ScanFile[]> {
    if (kind !== "textures" || !ID.test(id)) throw new ProviderAdapterError("unsupported_input", `'${id}' is not a surface of ambientCG.`);
    const name = `${id.slice(MINE.length)}_${resolution.toUpperCase()}-JPG`;
    const maps = unpack(await this.load(`https://ambientcg.com/get?file=${name}.zip`), name);
    const need = (map: string) => {
      const bytes = maps.get(map);
      if (!bytes) throw new ProviderAdapterError("invalid_output", `ambientCG has no ${map} of ${id}.`);
      return bytes;
    };
    const [shade, metal] = [maps.get("AmbientOcclusion"), maps.get("Metalness")];
    const arm = await this.pack({ rough: need("Roughness"), ...(shade && { shade }), ...(metal && { metal }) });
    return [
      { path: `T_${id}_diff.jpg`, bytes: need("Color") },
      { path: `T_${id}_nor_dx.jpg`, bytes: need("NormalDX") },
      { path: `T_${id}_arm.jpg`, bytes: arm },
    ];
  }

  /** Its downloads are sent on to another host of its own, once. */
  private async load(url: string): Promise<Buffer> {
    const first = await this.get(url, true);
    const to = first.headers.get("location");
    const answer = to ? await this.get(new URL(to, url).href) : first;
    if (Number(answer.headers.get("content-length") ?? 0) > MOST_BYTES) throw new ProviderAdapterError("invalid_output", "The download is larger than a surface can be.");
    return Buffer.from(await answer.arrayBuffer());
  }

  private async get(url: string, sentOn = false): Promise<Response> {
    if (!allowed(url)) throw new ProviderAdapterError("rights", `SSRF guard blocked a host that is not ambientCG's: ${new URL(url).hostname}`);
    const res = await this.fetchFn(url, { headers: { "user-agent": "local-asset-client/1.0" }, redirect: sentOn ? "manual" : "error" });
    if (res.status === 429) throw new ProviderAdapterError("rate_limit", "ambientCG is busy. It answers again in a while.", true);
    if (!res.ok && !(sentOn && res.status >= 300 && res.status < 400)) throw new ProviderAdapterError("transient", `ambientCG answered HTTP ${res.status}.`, true);
    return res;
  }
}

function allowed(url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && HOSTS.has(hostname);
}

/** The pictures `<name>_<map>.jpg` of a zip, by map. Nothing is written to disk, so no name in it can lead anywhere. */
function unpack(zip: Buffer, name: string): Map<string, Buffer> {
  const maps = new Map<string, Buffer>();
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new ProviderAdapterError("transient", `${name} arrived damaged.`, true);
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const [how, packed, full, long, extra, note, head] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const file = zip.toString("utf8", at + 46, at + 46 + long);
    at += 46 + long + extra + note;
    const map = file.startsWith(`${name}_`) && file.endsWith(".jpg") ? file.slice(name.length + 1, -4) : undefined;
    if (!map || full > MOST_BYTES) continue;
    const from = head + 30 + zip.readUInt16LE(head + 26) + zip.readUInt16LE(head + 28), bytes = zip.subarray(from, from + packed);
    maps.set(map, how === 8 ? inflateRawSync(bytes, { maxOutputLength: MOST_BYTES }) : bytes);
  }
  return maps;
}
