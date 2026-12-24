import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicSync } from "./path-broker.js";

export interface SecretVault {
  readonly backendName: string;
  set(key: string, secretValue: string): void;
  get(key: string): string | undefined;
  delete(key: string): boolean;
  listKeys(): string[];
}

function assertValidSecretKey(key: string): void {
  if (!/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) {
    throw new Error(`Invalid secret key name: ${key}`);
  }
}

/**
 * In-memory vault strictly for isolated T0 tests (zero disk footprint).
 */
export class MemorySecretVault implements SecretVault {
  readonly backendName = "memory-test-vault";
  private readonly store = new Map<string, string>();

  set(key: string, secretValue: string): void {
    assertValidSecretKey(key);
    this.store.set(key, secretValue);
  }

  get(key: string): string | undefined {
    assertValidSecretKey(key);
    return this.store.get(key);
  }

  delete(key: string): boolean {
    assertValidSecretKey(key);
    return this.store.delete(key);
  }

  listKeys(): string[] {
    return [...this.store.keys()].sort();
  }
}

/**
 * Windows DPAPI CurrentUser vault using System.Security.Cryptography.ProtectedData.
 * Secret values are passed strictly via stdin (never CLI arguments or environment).
 */
export class WindowsDpapiVault implements SecretVault {
  readonly backendName = "windows-dpapi-current-user";
  readonly vaultDir: string;

  constructor(vaultDir: string) {
    if (process.platform !== "win32") {
      throw new Error("WindowsDpapiVault is only supported on Windows.");
    }
    this.vaultDir = path.resolve(vaultDir);
    mkdirSync(this.vaultDir, { recursive: true });
  }

  set(key: string, secretValue: string): void {
    assertValidSecretKey(key);
    const script = [
      "Add-Type -AssemblyName System.Security",
      "$raw = [Console]::In.ReadToEnd()",
      "$bytes = [Text.Encoding]::UTF8.GetBytes($raw)",
      "$enc = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)",
      "[Console]::Out.Write([Convert]::ToBase64String($enc))",
    ].join("; ");

    const res = spawnSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        input: secretValue,
        encoding: "utf8",
        windowsHide: true,
        timeout: 60_000,
      },
    );
    if (res.status !== 0 || !res.stdout) {
      throw new Error(`DPAPI protect failed (exit ${res.status}): ${res.stderr}`);
    }
    const payload = JSON.stringify({ key, cipher_b64: res.stdout.trim() });
    writeFileAtomicSync(this.keyFile(key), payload);
  }

  get(key: string): string | undefined {
    assertValidSecretKey(key);
    const file = this.keyFile(key);
    if (!existsSync(file)) return undefined;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { cipher_b64: string };
    const script = [
      "Add-Type -AssemblyName System.Security",
      "$b64 = [Console]::In.ReadToEnd().Trim()",
      "$enc = [Convert]::FromBase64String($b64)",
      "$dec = [Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)",
      "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($dec))",
    ].join("; ");

    const res = spawnSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        input: parsed.cipher_b64,
        encoding: "utf8",
        windowsHide: true,
        timeout: 60_000,
      },
    );
    if (res.status !== 0) {
      throw new Error(`DPAPI unprotect failed (exit ${res.status}): ${res.stderr}`);
    }
    return res.stdout;
  }

  delete(key: string): boolean {
    assertValidSecretKey(key);
    const file = this.keyFile(key);
    if (!existsSync(file)) return false;
    rmSync(file, { force: true });
    return true;
  }

  listKeys(): string[] {
    if (!existsSync(this.vaultDir)) return [];
    const keys: string[] = [];
    for (const entry of readdirSync(this.vaultDir)) {
      if (!entry.endsWith(".dpapi.json")) continue;
      try {
        const parsed = JSON.parse(readFileSync(path.join(this.vaultDir, entry), "utf8")) as {
          key?: string;
        };
        if (parsed.key) keys.push(parsed.key);
      } catch {
        // Ignore unreadable entries rather than failing key enumeration.
      }
    }
    return keys.sort();
  }

  private keyFile(key: string): string {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return path.join(this.vaultDir, `${hash}.dpapi.json`);
  }
}

const TOKEN_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bgh[opsu]_[A-Za-z0-9]{12,}\b/g,
  /([?&](?:sig|signature|token|api_key|key)=)[^&\s]+/gi,
];

/**
 * Redacts known secret values and common credential patterns from logs and errors.
 */
export function redactSecrets(input: string, knownSecrets: readonly string[] = []): string {
  let output = input;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) {
      output = output.split(secret).join("[REDACTED]");
    }
  }
  for (const pattern of TOKEN_PATTERNS) {
    output = output.replace(pattern, (match, group1?: string) =>
      group1 ? `${group1}[REDACTED]` : "[REDACTED]",
    );
  }
  return output;
}
