import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicSync } from "./path-broker.js";

export interface StoredArtifact {
  sha256: string;
  bytes: number;
  path: string;
}

/**
 * Content-addressable immutable artifact store keyed by SHA-256.
 */
export class ContentAddressableStore {
  readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
    mkdirSync(this.baseDir, { recursive: true });
  }

  put(data: Buffer | string): StoredArtifact {
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const target = this.objectPath(sha256);
    if (!existsSync(target)) {
      writeFileAtomicSync(target, buf);
    }
    return { sha256, bytes: buf.byteLength, path: target };
  }

  has(sha256: string): boolean {
    this.assertValidDigest(sha256);
    return existsSync(this.objectPath(sha256));
  }

  get(sha256: string): Buffer {
    this.assertValidDigest(sha256);
    const target = this.objectPath(sha256);
    if (!existsSync(target)) {
      throw new Error(`Artifact not found: ${sha256}`);
    }
    const buf = readFileSync(target);
    const actual = createHash("sha256").update(buf).digest("hex");
    if (actual !== sha256) {
      throw new Error(`Artifact checksum mismatch: expected ${sha256}, got ${actual}`);
    }
    return buf;
  }

  stat(sha256: string): { sha256: string; bytes: number } | undefined {
    this.assertValidDigest(sha256);
    const target = this.objectPath(sha256);
    if (!existsSync(target)) return undefined;
    return { sha256, bytes: statSync(target).size };
  }

  delete(sha256: string): boolean {
    this.assertValidDigest(sha256);
    const target = this.objectPath(sha256);
    if (!existsSync(target)) return false;
    rmSync(target, { force: true });
    return true;
  }

  private objectPath(sha256: string): string {
    return path.join(this.baseDir, sha256.slice(0, 2), sha256);
  }

  private assertValidDigest(sha256: string): void {
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error(`Invalid SHA-256 digest: ${sha256}`);
    }
  }
}
