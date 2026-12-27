import type { LicenseClassification, ProviderManifest } from "@zoawu/contracts";
import type { ScanPart } from "./scan-parts.js";

/** What a library lends out: whole things, the surfaces that things are made of, and skies that were photographed all around with the light they give. */
export type ScanKind = "models" | "textures" | "hdris";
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
  license?: LicenseClassification;
}
export interface ScanFile {
  /** Where it goes in the folder of the scan. */
  path: string;
  bytes: Buffer;
}

/** A library of free things. Another one joins by this alone: its cards and files come out the same. */
export interface ScanSource {
  /** Its switch in Tools: it is asked only while that is on. */
  readonly tool: string;
  readonly manifest: ProviderManifest;
  /** Whether an id is one of its own. */
  has(id: string): boolean;
  /** Where a person reads about the thing. */
  page(id: string): string;
  catalog(kind: ScanKind): Promise<ScanCard[]>;
  scan(kind: ScanKind, id: string, resolution?: string): Promise<ScanFile[]>;
}
