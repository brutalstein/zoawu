import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export class SecurityPathError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SecurityPathError";
    this.code = code;
  }
}

const RESERVED_SEGMENTS = new Set([".zoawu-secrets", ".env", ".env.local"]);

export interface ArchiveEntryDescriptor {
  entryPath: string;
  uncompressedBytes: number;
  isSymlink?: boolean;
}

export interface ArchiveLimits {
  maxFiles: number;
  maxTotalBytes: number;
  maxSingleFileBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxFiles: 2_000,
  maxTotalBytes: 256 * 1024 * 1024, // 256 MiB
  maxSingleFileBytes: 64 * 1024 * 1024, // 64 MiB
};

/**
 * Enforces canonical project-root boundaries against path traversal, drive tricks,
 * symlink/junction escapes, reserved secret paths, and zip-slip/zip-bomb archives.
 */
export class SafePathBroker {
  readonly canonicalRoot: string;

  constructor(projectRoot: string) {
    const resolved = path.resolve(projectRoot);
    mkdirSync(resolved, { recursive: true });
    this.canonicalRoot = realpathSync.native(resolved);
  }

  /**
   * Resolves a user/agent-supplied relative path safely inside the canonical root.
   */
  resolveRelative(relativePath: string): string {
    if (!relativePath || typeof relativePath !== "string") {
      throw new SecurityPathError("EMPTY_PATH", "Relative path must be non-empty.");
    }
    if (relativePath.includes("\0")) {
      throw new SecurityPathError("NULL_BYTE", "Path contains illegal null byte.");
    }

    const normalized = relativePath.replace(/\\/g, "/");
    if (
      normalized.startsWith("/") ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.startsWith("//")
    ) {
      throw new SecurityPathError(
        "ABSOLUTE_PATH_DENIED",
        `Absolute path denied outside project root: ${relativePath}`,
      );
    }

    const segments = normalized.split("/").filter((s) => s.length > 0 && s !== ".");
    if (segments.length === 0) {
      throw new SecurityPathError("EMPTY_PATH", "Path resolves to project root directly.");
    }

    for (const seg of segments) {
      if (seg === "..") {
        throw new SecurityPathError(
          "PATH_TRAVERSAL",
          `Path traversal segment '..' denied: ${relativePath}`,
        );
      }
      if (RESERVED_SEGMENTS.has(seg.toLowerCase().replace(/[ .]+$/, ""))) {
        throw new SecurityPathError(
          "RESERVED_PATH_DENIED",
          `Access to protected segment '${seg}' is denied.`,
        );
      }
      if (process.platform === "win32" && /:|[ .]$/.test(seg)) {
        throw new SecurityPathError("INVALID_PATH_SEGMENT", `Illegal Windows path segment: ${seg}`);
      }
    }

    // Resolve existing components before applying the allowlist, including Windows aliases.
    let current = this.canonicalRoot;
    for (const seg of segments) {
      const candidate = path.join(current, seg);
      const entry = lstatSync(candidate, { throwIfNoEntry: false });
      if (entry) {
        if (entry.isSymbolicLink() && !existsSync(candidate)) throw new SecurityPathError("SYMLINK_ESCAPE", `Link has no accessible target: ${relativePath}`);
        const targetReal = realpathSync.native(candidate);
        if (!this.isInsideRoot(targetReal)) {
          throw new SecurityPathError("SYMLINK_ESCAPE", `Symlink or junction escapes project root: ${relativePath}`);
        }
        if (path.relative(this.canonicalRoot, targetReal).split(path.sep).some((part) => RESERVED_SEGMENTS.has(part.toLowerCase()))) {
          throw new SecurityPathError("RESERVED_PATH_DENIED", `Path resolves to a protected path: ${relativePath}`);
        }
        current = targetReal;
        continue;
      }
      current = candidate;
    }

    const finalPath = path.resolve(current);
    if (!this.isInsideRoot(finalPath)) {
      throw new SecurityPathError(
        "ROOT_ESCAPE",
        `Resolved path escapes project root: ${relativePath}`,
      );
    }
    return finalPath;
  }

  /**
   * Validates an archive's entry table before extraction (zip-slip, symlinks, zip-bomb).
   */
  validateArchiveEntries(
    entries: ArchiveEntryDescriptor[],
    limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
  ): void {
    if (entries.length > limits.maxFiles) {
      throw new SecurityPathError(
        "ARCHIVE_TOO_MANY_FILES",
        `Archive contains ${entries.length} files (max ${limits.maxFiles}).`,
      );
    }

    let totalBytes = 0;
    for (const entry of entries) {
      if (entry.isSymlink) {
        throw new SecurityPathError(
          "ARCHIVE_SYMLINK_DENIED",
          `Archive contains forbidden symlink entry: ${entry.entryPath}`,
        );
      }
      if (!Number.isSafeInteger(entry.uncompressedBytes) || entry.uncompressedBytes < 0) {
        throw new SecurityPathError("INVALID_ARCHIVE_SIZE", `Archive entry '${entry.entryPath}' must have a non-negative integer size.`);
      }
      if (entry.uncompressedBytes > limits.maxSingleFileBytes) {
        throw new SecurityPathError(
          "ARCHIVE_FILE_TOO_LARGE",
          `Archive entry '${entry.entryPath}' exceeds single-file limit (${entry.uncompressedBytes} bytes).`,
        );
      }
      totalBytes += entry.uncompressedBytes;
      if (totalBytes > limits.maxTotalBytes) {
        throw new SecurityPathError(
          "ARCHIVE_BOMB_DETECTED",
          `Archive uncompressed total (${totalBytes} bytes) exceeds limit (${limits.maxTotalBytes} bytes).`,
        );
      }
      // Verify every archive entry stays strictly inside canonicalRoot.
      this.resolveRelative(entry.entryPath);
    }
  }

  private isInsideRoot(targetPath: string): boolean {
    const rootCmp = process.platform === "win32" ? this.canonicalRoot.toLowerCase() : this.canonicalRoot;
    const targetCmp = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
    if (targetCmp === rootCmp) return true;
    const prefix = rootCmp.endsWith(path.sep) ? rootCmp : `${rootCmp}${path.sep}`;
    return targetCmp.startsWith(prefix);
  }
}

/**
 * Atomic file write. The bytes reach the disk before the new name does, so that a power cut leaves the old file or the
 * new one and never an empty one. With Windows EPERM/EACCES/EBUSY rename retry
 * (pattern acknowledged from OhMyGame Apache-2.0 in NOTICE).
 */
export function writeFileAtomicSync(filePath: string, data: string | Buffer, { ownerOnly = false } = {}): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tempPath, ownerOnly && process.platform === "win32" ? "" : data, { flag: "wx", mode: ownerOnly ? 0o600 : 0o666, flush: true });
  try {
    if (ownerOnly && process.platform === "win32") {
      const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", [
        "$ErrorActionPreference = 'Stop'",
        "$file = $env:ZOAWU_PRIVATE_FILE",
        "$acl = [System.Security.AccessControl.FileSecurity]::new()",
        "$owner = [System.IO.File]::GetAccessControl($file).GetOwner([System.Security.Principal.SecurityIdentifier])",
        "$acl.SetAccessRuleProtection($true, $false)",
        "$acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($owner, 'FullControl', 'Allow'))",
        "[System.IO.File]::SetAccessControl($file, $acl)",
      ].join("; ")], { env: { ...process.env, ZOAWU_PRIVATE_FILE: tempPath }, windowsHide: true, timeout: 60_000 });
      writeFileSync(tempPath, data, { flush: true });
    }
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tempPath, filePath);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code ?? "";
        const retryable =
          process.platform === "win32" &&
          (code === "EPERM" || code === "EACCES" || code === "EBUSY");
        if (!retryable || attempt >= 20) {
          throw err;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
  } catch (err) {
    rmSync(tempPath, { force: true });
    throw err;
  }
}
