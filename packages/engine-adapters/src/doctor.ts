import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statfsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONTRACT_SCHEMA_VERSION, type DoctorReport } from "@zoawu/contracts";
import { discoverUnityInstallations } from "./unity-adapter.js";

function probeCommand(cmd: string, args: string[] = ["--version"]): { found: boolean; version?: string } {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 5_000,
    windowsHide: true,
    shell: false,
  });
  if (res.status === 0) {
    const firstLine = (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] ?? "installed";
    return { found: true, version: firstLine };
  }
  return { found: false };
}

function findInstalledUnrealVersions(): string[] {
  const found: string[] = [];
  const roots =
    process.platform === "win32"
      ? ["C:\\Program Files\\Epic Games", "C:\\Epic Games", "D:\\Epic Games", "D:\\Program Files\\Epic Games"]
      : ["/Users/Shared/Epic Games", path.join(os.homedir(), "UnrealEngine")];

  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^UE_\d+\.\d+/.test(entry.name)) continue;
      const editorExe =
        process.platform === "win32"
          ? path.join(root, entry.name, "Engine", "Binaries", "Win64", "UnrealEditor-Cmd.exe")
          : path.join(root, entry.name, "Engine", "Binaries", "Linux", "UnrealEditor");
      if (existsSync(editorExe)) {
        found.push(`${entry.name} (${path.join(root, entry.name)})`);
      }
    }
  }
  return found;
}

function findBlender(): string | undefined {
  const fromPath = probeCommand("blender");
  if (fromPath.found) return fromPath.version ?? "blender (PATH)";

  if (process.platform === "win32") {
    const base = "C:\\Program Files\\Blender Foundation";
    if (existsSync(base)) {
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        const exe = path.join(base, entry.name, "blender.exe");
        if (existsSync(exe)) return exe;
      }
    }
  }
  return undefined;
}

/**
 * Read-only local environment doctor (zero secrets collected).
 * Verifies actual binaries on disk rather than trusting stale registry keys.
 */
export function runSystemDoctor(workspaceDir = process.cwd()): DoctorReport {
  const checks: DoctorReport["checks"] = [];

  const totalRamGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  checks.push({
    id: "hardware.ram",
    category: "hardware",
    status: totalRamGb >= 16 ? "ok" : "warn",
    summary: `${totalRamGb} GB system RAM (${os.cpus().length} logical threads)`,
  });

  try {
    const fsStats = statfsSync(workspaceDir);
    const freeGb = Math.round(((fsStats.bavail * fsStats.bsize) / 1024 ** 3) * 10) / 10;
    checks.push({
      id: "hardware.disk",
      category: "hardware",
      status: freeGb >= 60 ? "ok" : "warn",
      summary: `${freeGb} GB free disk space on workspace volume`,
      detail:
        freeGb < 60
          ? "Tight for full Unreal Engine (40-65 GB) + local ML weights; Phase 0 mock workflows unaffected."
          : undefined,
    });
  } catch {
    checks.push({
      id: "hardware.disk",
      category: "hardware",
      status: "warn",
      summary: "Could not read volume free space",
    });
  }

  const git = probeCommand("git");
  checks.push({
    id: "toolchain.git",
    category: "toolchain",
    status: git.found ? "ok" : "missing",
    summary: git.found ? `Git available (${git.version})` : "Git not found in PATH",
  });

  const nodeMajor = Number(process.versions.node.split(".")[0] ?? 0);
  checks.push({
    id: "toolchain.node",
    category: "toolchain",
    status: nodeMajor >= 24 ? "ok" : "warn",
    summary: `Node.js ${process.versions.node} (built-in node:sqlite WAL ready)`,
  });

  const unityList = discoverUnityInstallations();
  checks.push({
    id: "engine.unity",
    category: "engine",
    status: unityList.length > 0 ? "ok" : "missing",
    summary:
      unityList.length > 0
        ? `Unity installed: ${unityList.map((u) => `${u.version} [${u.playbackEngines.join(", ")}]`).join("; ")}`
        : "Unity Editor not found on disk",
    detail:
      unityList.length > 0
        ? "Primary live engine (ADR-0002, CoplayDev/unity-mcp MIT). Ensure Unity Hub Personal license is activated for batchmode."
        : undefined,
  });

  const ueList = findInstalledUnrealVersions();
  checks.push({
    id: "engine.unreal",
    category: "engine",
    status: ueList.length > 0 ? "ok" : "missing",
    summary:
      ueList.length > 0
        ? `Unreal Engine installed: ${ueList.join(", ")}`
        : "Unreal Engine binary not found on disk (optional secondary engine; Unity 6 is primary)",
  });

  const blender = findBlender();
  checks.push({
    id: "dcc.blender",
    category: "dcc",
    status: blender ? "ok" : "missing",
    summary: blender
      ? `Blender installed: ${blender}`
      : "Blender not found on disk (Phase 1 U03 blocker; Phase 0 mock GLB validator ready)",
  });

  checks.push({
    id: "security.vault",
    category: "security",
    status: process.platform === "win32" ? "ok" : "warn",
    summary:
      process.platform === "win32"
        ? "Windows DPAPI CurrentUser secret vault supported"
        : "Non-Windows platform: OS keychain adapter pending",
  });

  return {
    schema_version: CONTRACT_SCHEMA_VERSION,
    checked_at: new Date().toISOString(),
    platform: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    node_version: process.versions.node,
    offline_ready: true,
    checks,
  };
}
