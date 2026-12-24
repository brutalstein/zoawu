import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SafePathBroker, writeFileAtomicSync } from "@zoawu/core";
import type { DccPort } from "./adapters.js";
import { inspectGlbBuffer, type GlbBudgetRules } from "./glb-validator.js";
import { defaultCommandRunner, type CommandRunner } from "./unreal-adapter.js";

const RESULT_PREFIX = "ZOAWU_DCC_RESULT ";

/** Same depth from `src/` and `dist/`, so it holds for tsx, vitest and built runs. */
export const DCC_WORKER_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "workers",
  "dcc",
);

/** LOD1 and LOD2 triangle ratios relative to LOD0. */
const LOD_RATIOS = "0.6,0.35";

/**
 * Runs a worker script in background Blender. Isolated BLENDER_USER_* directories keep
 * host addons and preferences out of asset builds.
 */
export async function runBlenderScript(
  executable: string,
  runner: CommandRunner,
  job: { script: string; args: string[]; cwd: string; signal?: AbortSignal | undefined },
) {
  const isolatedHome = mkdtempSync(path.join(os.tmpdir(), "zoawu-blender-env-"));
  try {
    return await runner(
      executable,
      ["--background", "--factory-startup", "--python-exit-code", "1", "--python", job.script, "--", ...job.args],
      {
        cwd: job.cwd,
        timeoutMs: 600_000,
        ...(job.signal ? { signal: job.signal } : {}),
        env: {
          ...process.env,
          BLENDER_USER_RESOURCES: isolatedHome,
          BLENDER_USER_CONFIG: path.join(isolatedHome, "config"),
          BLENDER_USER_SCRIPTS: path.join(isolatedHome, "scripts"),
          BLENDER_USER_DATAFILES: path.join(isolatedHome, "datafiles"),
          BLENDER_USER_EXTENSIONS: path.join(isolatedHome, "extensions"),
          PYTHONDONTWRITEBYTECODE: "1",
        },
      },
    );
  } finally {
    rmSync(isolatedHome, { recursive: true, force: true });
  }
}

export interface BlenderDiscoveryResult {
  found: boolean;
  executable?: string;
}

export function discoverBlenderExecutable(): BlenderDiscoveryResult {
  if (process.platform === "win32") {
    const base = "C:\\Program Files\\Blender Foundation";
    if (existsSync(base)) {
      const dirs = readdirSync(base, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const name of dirs) {
        const exe = path.join(base, name, "blender.exe");
        if (existsSync(exe)) return { found: true, executable: exe };
      }
    }
  }
  return { found: false };
}

export interface RealBlenderDccOptions {
  blenderExecutable?: string;
  prepScriptPath?: string;
  runner?: CommandRunner;
}

/**
 * Production headless Blender background worker (U03-U04).
 * Uses `--background --factory-startup --python-exit-code 1` with isolated
 * BLENDER_USER_* directories so host user addons never contaminate asset builds.
 */
export class RealBlenderDccAdapter implements DccPort {
  private readonly executable: string | undefined;
  private readonly prepScriptPath: string;
  private readonly runner: CommandRunner;

  constructor(options: RealBlenderDccOptions = {}) {
    this.executable = options.blenderExecutable ?? discoverBlenderExecutable().executable;
    this.prepScriptPath =
      options.prepScriptPath ?? path.join(DCC_WORKER_DIR, "prepare_asset.py");
    this.runner = options.runner ?? defaultCommandRunner;
  }

  async probe() {
    if (!this.executable) {
      return {
        dccId: "blender" as const,
        mode: "real" as const,
        available: false,
        version: "not-installed",
      };
    }
    const res = await this.runner(this.executable, ["--version"], { timeoutMs: 30_000 });
    const version =
      res.stdout
        .split(/\r?\n/)
        .find((line) => line.startsWith("Blender ")) ??
      (res.exitCode === 0 ? "Blender (detected)" : "probe-failed");
    return {
      dccId: "blender" as const,
      mode: "real" as const,
      available: res.exitCode === 0,
      version: version.trim(),
    };
  }

  /**
   * Runs headless Blender normalization on a project-scoped source file.
   */
  async processProjectAsset(input: {
    pathBroker: SafePathBroker;
    sourceRelativePath: string;
    outputRelativePath: string;
    maxTriangles?: number | undefined;
    /** Also write LOD files and `preview.webp` beside the output. */
    withPreviewAndLods?: boolean;
    signal?: AbortSignal | undefined;
  }): Promise<{
    mode: "real";
    outputPath: string;
    processedHash: string;
    metrics: {
      mesh_count: number;
      triangle_count: number;
      material_count: number;
      has_uvs: boolean;
      bounds_m: [number, number, number];
      lods?: Array<{ level: number; triangle_count: number; output: string }>;
    };
  }> {
    if (!this.executable) {
      throw new Error(
        "Blender is not installed on this workstation. Install Blender 4.2+ from blender.org before running real DCC processing.",
      );
    }

    const srcAbs = input.pathBroker.resolveRelative(input.sourceRelativePath);
    const dstAbs = input.pathBroker.resolveRelative(input.outputRelativePath);
    const args = [
      "--input",
      srcAbs,
      "--output",
      dstAbs,
      "--max-triangles",
      String(input.maxTriangles ?? 50_000),
    ];
    if (input.withPreviewAndLods) {
      args.push("--lods", LOD_RATIOS, "--preview", path.join(path.dirname(dstAbs), "preview.webp"));
    }
    const res = await runBlenderScript(this.executable, this.runner, {
      script: this.prepScriptPath,
      args,
      cwd: input.pathBroker.canonicalRoot,
      ...(input.signal ? { signal: input.signal } : {}),
    });

    const combined = `${res.stdout}\n${res.stderr}`;
    const resultLine = combined
      .split(/\r?\n/)
      .find((line) => line.startsWith(RESULT_PREFIX));

    if (res.exitCode !== 0 || !resultLine) {
      throw new Error(
        `Blender normalization failed (exit ${res.exitCode}): ${combined.trim().slice(-1000)}`,
      );
    }

    const metrics = JSON.parse(resultLine.slice(RESULT_PREFIX.length)) as {
      mesh_count: number;
      triangle_count: number;
      material_count: number;
      has_uvs: boolean;
      bounds_m: [number, number, number];
    };

    const outBytes = readFileSync(dstAbs);
    const glbCheck = inspectGlbBuffer(outBytes, {
      maxTriangles: input.maxTriangles ?? 50_000,
    });
    if (!glbCheck.valid) {
      throw new Error(
        `Blender output failed post-export GLB verification: ${glbCheck.report.checks
          .filter((c) => !c.passed)
          .map((c) => c.detail)
          .join("; ")}`,
      );
    }

    return {
      mode: "real",
      outputPath: dstAbs,
      processedHash: createHash("sha256").update(outBytes).digest("hex"),
      metrics,
    };
  }

  async normalizeAndValidateGlb(sourceBuffer: Buffer, budgetRules?: GlbBudgetRules, signal?: AbortSignal) {
    const tempWork = mkdtempSync(path.join(os.tmpdir(), "zoawu-dcc-buf-"));
    try {
      const broker = new SafePathBroker(tempWork);
      writeFileAtomicSync(broker.resolveRelative("input.glb"), sourceBuffer);
      const result = await this.processProjectAsset({
        pathBroker: broker,
        sourceRelativePath: "input.glb",
        outputRelativePath: "output.glb",
        ...(budgetRules?.maxTriangles !== undefined ? { maxTriangles: budgetRules.maxTriangles } : {}),
        withPreviewAndLods: true,
        ...(signal ? { signal } : {}),
      });
      const outputBuffer = readFileSync(result.outputPath);
      const inspection = inspectGlbBuffer(outputBuffer, budgetRules);
      return {
        mode: "real" as const,
        outputBuffer,
        processedHash: result.processedHash,
        inspection,
        preview: readFileSync(path.join(tempWork, "preview.webp")),
        lods: (result.metrics.lods ?? []).map((lod) => ({
          level: lod.level,
          triangleCount: lod.triangle_count,
          buffer: readFileSync(lod.output),
        })),
        boundsM: result.metrics.bounds_m,
      };
    } finally {
      rmSync(tempWork, { recursive: true, force: true });
    }
  }
}
