import { spawnSync } from "node:child_process";
import { statfsSync } from "node:fs";
import os from "node:os";
import { CONTRACT_SCHEMA_VERSION, type DoctorReport } from "@zoawu/contracts";
import { discoverBlenderExecutable } from "./blender-adapter.js";
import { discoverUnityInstallations } from "./unity-adapter.js";
import { discoverUnrealInstallations } from "./unreal-adapter.js";

type Check = DoctorReport["checks"][number];

function answerOf(cmd: string, args: string[]): string | undefined {
  const res = spawnSync(cmd, args, { encoding: "utf8", timeout: 5_000, windowsHide: true, shell: false });
  return res.status === 0 ? (res.stdout || res.stderr).trim().split(/\r?\n/)[0] : undefined;
}

/** What this computer is and has, read from the programs on its disk. Collects no secrets and sends nothing. */
export function runSystemDoctor(workspaceDir = process.cwd()): DoctorReport {
  const program = (id: string, category: Check["category"], name: string, found: string | undefined): Check => ({
    id,
    category,
    status: found ? "ok" : "missing",
    summary: found ? `${name} ${found}` : `${name} is not installed`,
  });

  const memory = Math.round(os.totalmem() / 1024 ** 3);
  const [card, video] = answerOf("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])?.split(", ") ?? [];
  const videoGb = Math.round(Number(video ?? 0) / 1024);
  let free: number | undefined;
  try {
    const disk = statfsSync(workspaceDir);
    free = Math.round((disk.bavail * disk.bsize) / 1024 ** 3);
  } catch {
    // some network drives do not say
  }
  const checks: Check[] = [
    {
      id: "hardware.gpu",
      category: "hardware",
      status: videoGb >= 8 ? "ok" : "warn",
      summary: card ? `${card}, ${videoGb} GB` : "No NVIDIA graphics card found",
      detail: videoGb >= 8 ? undefined : "Lifelike people and light need a card with ray tracing and 8 GB or more.",
    },
    {
      id: "hardware.ram",
      category: "hardware",
      status: memory >= 16 ? "ok" : "warn",
      summary: `${memory} GB memory, ${os.cpus().length} threads`,
      detail: memory >= 16 ? undefined : "Unreal and Blender want 16 GB or more.",
    },
    {
      id: "hardware.disk",
      category: "hardware",
      status: free === undefined || free < 60 ? "warn" : "ok",
      summary: free === undefined ? "Free disk space unknown" : `${free} GB free on this disk`,
      detail: free !== undefined && free < 60 ? "A lifelike Unreal game takes 20 to 60 GB while it is made." : undefined,
    },
    program("toolchain.node", "toolchain", "Node.js", process.versions.node),
    program("toolchain.git", "toolchain", "Git", answerOf("git", ["--version"])?.replace("git version ", "")),
    program("engine.unreal", "engine", "Unreal Engine", discoverUnrealInstallations().map((u) => u.version).join(", ") || undefined),
    program("engine.unity", "engine", "Unity", discoverUnityInstallations().map((u) => u.version).join(", ") || undefined),
    program("dcc.blender", "dcc", "Blender", discoverBlenderExecutable().executable),
    {
      id: "security.vault",
      category: "security",
      status: process.platform === "win32" ? "ok" : "warn",
      summary: process.platform === "win32" ? "Keys are locked to your Windows account" : "No safe place for keys on this system yet",
    },
  ];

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
