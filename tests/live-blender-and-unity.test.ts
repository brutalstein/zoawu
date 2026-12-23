import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SafePathBroker } from "@zoawu/core";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  discoverUnityInstallations,
  RealBlenderDccAdapter,
  RealUnityEngineAdapter,
} from "@zoawu/engine-adapters";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("T2 Live Blender 5.x DCC & Unity 6 + CoplayDev/unity-mcp Integration", () => {
  it("runs REAL headless Blender to generate .blend -> normalize GLB -> import into native Unity 6 project", async ({ skip }) => {
    const installed = discoverUnityInstallations();
    if (!installed.length) skip("Unity 6 is required");
    expect(installed[0]?.editorExe).toContain("Unity");
    const discovered = discoverBlenderExecutable();
    if (!discovered.found || !discovered.executable) {
      skip("Blender is required");
      return;
    }

    const workDir = makeTempDir("zoawu-live-t2-");
    const broker = new SafePathBroker(workDir);
    const fixtureScript = path.resolve(process.cwd(), "workers", "dcc", "generate_fixture.py");
    const blendAbs = broker.resolveRelative("SourceArt/door_security_01.blend");

    // 1. Generate a real 3D .blend fixture using real installed Blender
    const genRes = spawnSync(
      discovered.executable,
      [
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        fixtureScript,
        "--",
        "--output",
        blendAbs,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 120_000 },
    );
    expect(genRes.status).toBe(0);
    expect(existsSync(blendAbs)).toBe(true);

    // 2. Run REAL RealBlenderDccAdapter (headless Blender + prepare_asset.py + post-export GLB validator)
    const blender = new RealBlenderDccAdapter({
      blenderExecutable: discovered.executable,
    });
    const probe = await blender.probe();
    expect(probe.available).toBe(true);
    expect(probe.mode).toBe("real");
    expect(probe.version).toMatch(/^Blender \d+\.\d+/);

    const processed = await blender.processProjectAsset({
      pathBroker: broker,
      sourceRelativePath: "SourceArt/door_security_01.blend",
      outputRelativePath: "Processed/door_security_01.glb",
      maxTriangles: 5000,
    });
    expect(processed.mode).toBe("real");
    expect(processed.metrics.mesh_count).toBe(1);
    expect(processed.metrics.triangle_count).toBe(12);
    expect(processed.metrics.material_count).toBe(1);
    expect(processed.metrics.has_uvs).toBe(true);
    expect(processed.metrics.bounds_m[0]).toBeCloseTo(1.1, 2);
    expect(processed.metrics.bounds_m[1]).toBeCloseTo(0.14, 2);
    expect(processed.metrics.bounds_m[2]).toBeCloseTo(2.2, 2);

    // 3. Scaffold native Unity 6 project (with CoplayDev/unity-mcp) and import the real Blender GLB
    const unityDir = makeTempDir("zoawu-unity-live-proj-");
    const unityBroker = new SafePathBroker(unityDir);
    const unity = new RealUnityEngineAdapter();
    const unityDesc = unity.createNativeUnityProject({
      pathBroker: unityBroker,
      includeUnityMcp: true,
    });
    expect(unityDesc.hasUnityMcpPackage).toBe(true);
    expect(unityDesc.hasGltfFastPackage).toBe(true);

    const manifestJson = JSON.parse(
      readFileSync(path.join(unityDir, "Packages", "manifest.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(manifestJson.dependencies["com.coplaydev.unity-mcp"]).toBe(COPLAY_UNITY_MCP_UPM_URL);

    const glbBytes = readFileSync(processed.outputPath);
    const imported = await unity.importAsset({
      pathBroker: unityBroker,
      sourceBuffer: glbBytes,
      targetRelativePath: "Assets/Zoawu/Imported/door_security_01.glb",
      assetId: "door_security_01",
      budgetRules: { maxTriangles: 5000 },
    });
    expect(imported.mode).toBe("real");
    expect(imported.validation.valid).toBe(true);
    expect(imported.validation.triangleCount).toBe(12);
    expect(existsSync(path.join(unityDir, "Assets", "Zoawu", "Imported", "door_security_01.glb"))).toBe(
      true,
    );
  }, 120_000);
});
