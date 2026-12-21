import type { CameraProof } from "./camera-proof.js";
import type { SubtitleProof } from "./subtitle-proof.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { SafePathBroker, writeFileAtomicSync } from "@zoawu/core";
import { inspectGlbBuffer, type GlbBudgetRules, type GlbInspectionResult } from "./glb-validator.js";

export interface EngineProbeResult {
  engineId: "unreal" | "unity" | "mock";
  mode: "real" | "mock";
  available: boolean;
  version: string;
  capabilities: string[];
}

export interface EngineImportResult {
  mode: "real" | "mock";
  nativeReference: string;
  importedRelativePath: string;
  sourceHash: string;
  validation: GlbInspectionResult;
}

/** scene: the playable room. sequence: the timelines of its scenes. package: Windows build, played to its ending. */
export type SliceStep = "prepare" | "scene" | "sequence" | "package";

export interface SliceStepResult {
  mode: "real";
  /** Project-relative files this step wrote. */
  outputs: string[];
  /** Project-relative screenshots taken by the packaged game. */
  frames: string[];
  /** What the packaged game sounded like, as a WAV file. */
  recording?: string;
  /** What the packaged game showed in each language, measured against the word files. */
  subtitles?: SubtitleProof[];
  /** What its camera did in every frame, and whether skipping a scene leaves the same world. */
  camera?: CameraProof;
}

export interface EnginePort {
  probe(): Promise<EngineProbeResult>;
  importAsset(input: {
    pathBroker: SafePathBroker;
    sourceBuffer: Buffer;
    targetRelativePath: string;
    assetId: string;
    budgetRules?: GlbBudgetRules;
  }): Promise<EngineImportResult>;
  compileAndCheck(projectRoot: string): Promise<{
    mode: "real" | "mock";
    passed: boolean;
    errors: string[];
  }>;
  /** Only engines that can build a planned room natively have this. Reads `Assets/Zoawu/game-plan.json`. */
  buildSlice?(step: SliceStep, pathBroker: SafePathBroker): Promise<SliceStepResult>;
  /**
   * Packs the native project, rebuilds the game from that package alone, and packs that build.
   * Returns the project-relative archives.
   */
  exportRelease?(pathBroker: SafePathBroker, release: { title: string; notices: string }): Promise<string[]>;
}

export interface DccPort {
  probe(): Promise<{ dccId: "blender" | "mock"; mode: "real" | "mock"; available: boolean; version: string }>;
  normalizeAndValidateGlb(
    sourceBuffer: Buffer,
    budgetRules?: GlbBudgetRules,
  ): Promise<{
    mode: "real" | "mock";
    outputBuffer: Buffer;
    processedHash: string;
    inspection: GlbInspectionResult;
    /** Only real DCC runs produce these. */
    preview?: Buffer;
    lods?: Array<{ level: number; triangleCount: number; buffer: Buffer }>;
    boundsM?: [number, number, number];
  }>;
}

/**
 * Deterministic mock Unreal Engine adapter for Phase 0 (T0/T1) integration tests.
 * Always labels outputs as `mode: "mock"` — never falsely claims real Unreal execution.
 */
export class MockUnrealEngineAdapter implements EnginePort {
  async probe(): Promise<EngineProbeResult> {
    return {
      engineId: "unreal",
      mode: "mock",
      available: true,
      version: "mock-unreal-5.6-contract",
      capabilities: ["probe", "import_asset", "compile_check"],
    };
  }

  async importAsset(input: {
    pathBroker: SafePathBroker;
    sourceBuffer: Buffer;
    targetRelativePath: string;
    assetId: string;
    budgetRules?: GlbBudgetRules;
  }): Promise<EngineImportResult> {
    const inspection = inspectGlbBuffer(input.sourceBuffer, input.budgetRules);
    if (!inspection.valid) {
      throw new Error(
        `Asset '${input.assetId}' failed GLB validation before engine import: ${inspection.report.checks
          .filter((c) => !c.passed)
          .map((c) => `${c.id}: ${c.detail}`)
          .join("; ")}`,
      );
    }

    const safeDest = input.pathBroker.resolveRelative(input.targetRelativePath);
    writeFileAtomicSync(safeDest, input.sourceBuffer);

    const nativeReference = `/Game/Zoawu/Imported/${input.assetId}.${input.assetId}`;
    const sidecarPath = input.pathBroker.resolveRelative(`${input.targetRelativePath}.zoawu-import.json`);
    const sourceHash = createHash("sha256").update(input.sourceBuffer).digest("hex");
    writeFileAtomicSync(
      sidecarPath,
      JSON.stringify(
        {
          mode: "mock",
          asset_id: input.assetId,
          native_reference: nativeReference,
          source_hash: sourceHash,
          validation: inspection.report,
        },
        null,
        2,
      ),
    );

    return {
      mode: "mock",
      nativeReference,
      importedRelativePath: input.targetRelativePath,
      sourceHash,
      validation: inspection,
    };
  }

  async compileAndCheck(projectRoot: string): Promise<{
    mode: "real" | "mock";
    passed: boolean;
    errors: string[];
  }> {
    if (!existsSync(projectRoot)) {
      return { mode: "mock", passed: false, errors: [`Missing project root: ${projectRoot}`] };
    }
    const uproject = path.join(projectRoot, "SignalBelow.uproject");
    if (existsSync(uproject)) {
      try {
        JSON.parse(readFileSync(uproject, "utf8"));
      } catch {
        return { mode: "mock", passed: false, errors: ["Invalid JSON in SignalBelow.uproject"] };
      }
    }
    return { mode: "mock", passed: true, errors: [] };
  }
}

/**
 * Deterministic mock Blender DCC adapter for Phase 0 (T0/T1).
 */
export class MockBlenderDccAdapter implements DccPort {
  async probe() {
    return {
      dccId: "blender" as const,
      mode: "mock" as const,
      available: true,
      version: "mock-blender-4.3-contract",
    };
  }

  async normalizeAndValidateGlb(sourceBuffer: Buffer, budgetRules?: GlbBudgetRules) {
    const inspection = inspectGlbBuffer(sourceBuffer, budgetRules);
    const processedHash = createHash("sha256").update(sourceBuffer).digest("hex");
    return {
      mode: "mock" as const,
      outputBuffer: sourceBuffer,
      processedHash,
      inspection,
    };
  }
}
