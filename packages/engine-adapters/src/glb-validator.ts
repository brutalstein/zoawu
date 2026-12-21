import type { AssetValidationReport } from "@zoawu/contracts";

export interface GlbInspectionResult {
  valid: boolean;
  meshCount: number;
  materialCount: number;
  triangleCount: number;
  hasUvs: boolean;
  hasNormals: boolean;
  bytes: number;
  report: AssetValidationReport;
}

export interface GlbBudgetRules {
  maxTriangles?: number;
  requireMaterials?: boolean;
  requireNormals?: boolean;
  requireUvs?: boolean;
}

/**
 * Deterministic glTF 2.0 binary (GLB) header and JSON chunk validator.
 * Rejects corrupted binaries, missing meshes/materials/normals/UVs, and triangle-budget overflows.
 */
export function inspectGlbBuffer(
  bytes: Buffer,
  rules: GlbBudgetRules = {},
): GlbInspectionResult {
  const checkedAt = new Date().toISOString();
  const checks: AssetValidationReport["checks"] = [];
  const maxTriangles = rules.maxTriangles ?? 50_000;

  if (bytes.length < 20) {
    checks.push({
      id: "glb.header_size",
      passed: false,
      detail: `File too small (${bytes.length} bytes) to be a valid GLB.`,
    });
    return {
      valid: false,
      meshCount: 0,
      materialCount: 0,
      triangleCount: 0,
      hasUvs: false,
      hasNormals: false,
      bytes: bytes.length,
      report: { passed: false, checks, checked_at: checkedAt },
    };
  }

  const magic = bytes.toString("latin1", 0, 4);
  const version = bytes.readUInt32LE(4);
  const declaredLen = bytes.readUInt32LE(8);
  const jsonChunkLen = bytes.readUInt32LE(12);
  const jsonChunkType = bytes.toString("latin1", 16, 20);

  const headerOk =
    magic === "glTF" &&
    version === 2 &&
    jsonChunkType === "JSON" &&
    declaredLen <= bytes.length &&
    20 + jsonChunkLen <= bytes.length;

  checks.push({
    id: "glb.header_magic",
    passed: headerOk,
    detail: headerOk
      ? `Valid glTF 2.0 binary header (${bytes.length} bytes).`
      : `Invalid GLB header (magic='${magic}', version=${version}, chunk='${jsonChunkType}').`,
  });

  if (!headerOk) {
    return {
      valid: false,
      meshCount: 0,
      materialCount: 0,
      triangleCount: 0,
      hasUvs: false,
      hasNormals: false,
      bytes: bytes.length,
      report: { passed: false, checks, checked_at: checkedAt },
    };
  }

  let parsed: {
    meshes?: Array<{
      primitives?: Array<{
        attributes?: Record<string, number>;
        indices?: number;
        extras?: { zoawu_triangle_count?: number };
      }>;
    }>;
    materials?: unknown[];
    accessors?: Array<{ count?: number }>;
  };

  try {
    parsed = JSON.parse(bytes.toString("utf8", 20, 20 + jsonChunkLen)) as typeof parsed;
  } catch (err) {
    checks.push({
      id: "glb.json_chunk",
      passed: false,
      detail: `Corrupt JSON chunk: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {
      valid: false,
      meshCount: 0,
      materialCount: 0,
      triangleCount: 0,
      hasUvs: false,
      hasNormals: false,
      bytes: bytes.length,
      report: { passed: false, checks, checked_at: checkedAt },
    };
  }

  const meshes = parsed.meshes ?? [];
  const materials = parsed.materials ?? [];
  const accessors = parsed.accessors ?? [];

  let triangleCount = 0;
  let hasUvs = true;
  let hasNormals = true;

  for (const mesh of meshes) {
    for (const prim of mesh.primitives ?? []) {
      const attrs = prim.attributes ?? {};
      if (attrs.TEXCOORD_0 === undefined) hasUvs = false;
      if (attrs.NORMAL === undefined) hasNormals = false;

      if (typeof prim.extras?.zoawu_triangle_count === "number") {
        triangleCount += prim.extras.zoawu_triangle_count;
      } else if (typeof prim.indices === "number" && accessors[prim.indices]?.count) {
        triangleCount += Math.floor((accessors[prim.indices]?.count ?? 0) / 3);
      } else if (typeof attrs.POSITION === "number" && accessors[attrs.POSITION]?.count) {
        triangleCount += Math.floor((accessors[attrs.POSITION]?.count ?? 0) / 3);
      }
    }
  }

  if (meshes.length === 0) {
    hasUvs = false;
    hasNormals = false;
  }

  checks.push({
    id: "glb.meshes_present",
    passed: meshes.length > 0,
    detail: `Found ${meshes.length} mesh(es).`,
  });
  checks.push({
    id: "glb.triangle_budget",
    passed: triangleCount > 0 && triangleCount <= maxTriangles,
    detail: `Evaluated triangles: ${triangleCount} (max ${maxTriangles}).`,
  });

  if (rules.requireMaterials !== false) {
    checks.push({
      id: "glb.materials_present",
      passed: materials.length > 0,
      detail: `Found ${materials.length} material(s).`,
    });
  }
  if (rules.requireNormals !== false) {
    checks.push({
      id: "glb.normals_present",
      passed: hasNormals,
      detail: hasNormals ? "All primitives contain NORMAL attributes." : "Missing NORMAL attribute.",
    });
  }
  if (rules.requireUvs !== false) {
    checks.push({
      id: "glb.uvs_present",
      passed: hasUvs,
      detail: hasUvs ? "All primitives contain TEXCOORD_0 UVs." : "Missing TEXCOORD_0 UVs.",
    });
  }

  const passed = checks.every((c) => c.passed);
  return {
    valid: passed,
    meshCount: meshes.length,
    materialCount: materials.length,
    triangleCount,
    hasUvs,
    hasNormals,
    bytes: bytes.length,
    report: { passed, checks, checked_at: checkedAt },
  };
}
