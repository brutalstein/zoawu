import type { CameraProof } from "./camera-proof.js";
import type { SubtitleProof } from "./subtitle-proof.js";
import type { SafePathBroker } from "@zoawu/core";
import type { GlbBudgetRules, GlbInspectionResult } from "./glb-validator.js";

export interface EngineProbeResult {
  engineId: "unreal" | "unity";
  mode: "real";
  available: boolean;
  version: string;
  capabilities: string[];
}

export interface EngineImportResult {
  mode: "real";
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
  /** Turns an empty folder into a native project of this engine. */
  createProject(pathBroker: SafePathBroker, name: string): void;
  importAsset(input: {
    pathBroker: SafePathBroker;
    sourceBuffer: Buffer;
    targetRelativePath: string;
    assetId: string;
    budgetRules?: GlbBudgetRules;
  }): Promise<EngineImportResult>;
  compileAndCheck(projectRoot: string, signal?: AbortSignal): Promise<{
    mode: "real";
    passed: boolean;
    errors: string[];
  }>;
  /** Only engines that can build a planned room natively have this. Reads `Assets/Zoawu/game-plan.json`. */
  buildSlice?(step: SliceStep, pathBroker: SafePathBroker, inFull?: boolean, signal?: AbortSignal): Promise<SliceStepResult>;
  /**
   * Packs the native project, rebuilds the game from that package alone, and packs that build.
   * Returns the project-relative archives.
   */
  exportRelease?(pathBroker: SafePathBroker, release: { title: string; notices: string }, signal?: AbortSignal): Promise<string[]>;
}

export interface DccPort {
  probe(): Promise<{ dccId: "blender"; mode: "real"; available: boolean; version: string }>;
  normalizeAndValidateGlb(
    sourceBuffer: Buffer,
    budgetRules?: GlbBudgetRules,
    signal?: AbortSignal,
  ): Promise<{
    mode: "real";
    outputBuffer: Buffer;
    processedHash: string;
    inspection: GlbInspectionResult;
    /** Only real DCC runs produce these. */
    preview?: Buffer;
    lods?: Array<{ level: number; triangleCount: number; buffer: Buffer }>;
    boundsM?: [number, number, number];
  }>;
}
