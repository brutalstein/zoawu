import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { SafePathBroker, writeFileAtomicSync } from "../packages/core/src/index.js";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  discoverUnityInstallations,
  parseUnityCompilerErrors,
  RealBlenderDccAdapter,
} from "../packages/engine-adapters/src/index.js";

async function main() {
  const repoRoot = process.cwd();
  const projectDir = path.resolve(repoRoot, "samples", "signal-below-unity");
  const blenderInfo = discoverBlenderExecutable();
  const unityInstallations = discoverUnityInstallations();

  if (!blenderInfo.found || !blenderInfo.executable) {
    throw new Error("Blender not found on disk. Install Blender before running live T2 proof.");
  }
  const unity = unityInstallations[0];
  if (!unity) {
    throw new Error("Unity Editor not found on disk.");
  }

  console.log(`[T2] Blender: ${blenderInfo.executable}`);
  console.log(`[T2] Unity:   ${unity.version} (${unity.editorExe})`);
  console.log(`[T2] Target:  ${projectDir}`);

  // Step 1: Create official native Unity 6 project if ProjectSettings does not yet exist
  if (!existsSync(path.join(projectDir, "ProjectSettings", "ProjectVersion.txt"))) {
    mkdirSync(path.dirname(projectDir), { recursive: true });
    const initLog = path.join(projectDir, "Logs", "zoawu-create.log");
    mkdirSync(path.dirname(initLog), { recursive: true });
    console.log("[T2] Step 1/5: Creating native Unity 6 project...");
    const createRes = spawnSync(
      unity.editorExe,
      ["-batchmode", "-nographics", "-quit", "-createProject", projectDir, "-logFile", initLog],
      { encoding: "utf8", windowsHide: true, timeout: 300_000 },
    );
    if (createRes.status !== 0) {
      throw new Error(`Unity -createProject failed (exit ${createRes.status}). See ${initLog}`);
    }
  }

  const broker = new SafePathBroker(projectDir);

  // Step 2: Inject pinned MIT CoplayDev/unity-mcp (#v10.3.0) into Packages/manifest.json
  console.log("[T2] Step 2/5: Wiring MIT CoplayDev/unity-mcp (#v10.3.0) into Packages/manifest.json...");
  const manifestPath = broker.resolveRelative("Packages/manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    dependencies: Record<string, string>;
  };
  manifest.dependencies["com.coplaydev.unity-mcp"] = COPLAY_UNITY_MCP_UPM_URL;
  writeFileAtomicSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  // Step 3: Generate & normalize 3 real 3D props with live headless Blender 5.3.1
  console.log("[T2] Step 3/5: Generating & normalizing 3D props via live Blender 5.3.1...");
  const propGenScript = path.resolve(repoRoot, "workers", "dcc", "generate_signal_below_props.py");
  const blender = new RealBlenderDccAdapter({ blenderExecutable: blenderInfo.executable });
  const props = ["door_security_01", "power_terminal_01", "keycard_access_01"] as const;
  const assetEvidence: Array<Record<string, unknown>> = [];

  for (const prop of props) {
    const blendRel = `SourceArt/${prop}.blend`;
    const glbRel = `Assets/Zoawu/Imported/${prop}.glb`;
    const blendAbs = broker.resolveRelative(blendRel);
    mkdirSync(path.dirname(blendAbs), { recursive: true });

    const genRes = spawnSync(
      blenderInfo.executable,
      [
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        propGenScript,
        "--",
        "--prop",
        prop,
        "--output",
        blendAbs,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 120_000 },
    );
    if (genRes.status !== 0) {
      throw new Error(`Blender prop generation failed for ${prop}: ${genRes.stderr}`);
    }

    const processed = await blender.processProjectAsset({
      pathBroker: broker,
      sourceRelativePath: blendRel,
      outputRelativePath: glbRel,
      maxTriangles: 5000,
    });
    assetEvidence.push({
      asset_id: prop,
      relative_path: glbRel,
      sha256: processed.processedHash,
      license: "cc0",
      commercial_use: "allowed",
      metrics: processed.metrics,
    });
    console.log(
      `  ✓ ${prop}.glb (${processed.metrics.triangle_count} tris, bounds=${JSON.stringify(processed.metrics.bounds_m)})`,
    );
  }

  // Step 4: Copy Zoawu C# Runtime & Editor scripts into Assets/Zoawu/
  console.log("[T2] Step 4/5: Installing Signal Below C# gameplay, cinematics & Editor build runner...");
  const templateRoot = path.resolve(
    repoRoot,
    "packages",
    "engine-adapters",
    "templates",
    "unity-signal-below",
  );
  cpSync(
    path.join(templateRoot, "Runtime"),
    broker.resolveRelative("Assets/Zoawu/Scripts"),
    { recursive: true, force: true },
  );
  cpSync(
    path.join(templateRoot, "Editor"),
    broker.resolveRelative("Assets/Zoawu/Editor"),
    { recursive: true, force: true },
  );

  // Step 5: Run live Unity 6 batchmode scene build, invariant check, and Win64 SignalBelow.exe packaging!
  console.log("[T2] Step 5/5: Running live Unity 6 batchmode compile + scene build + Win64 packaging...");
  const buildLog = path.join(projectDir, "Logs", "zoawu-build-win64.log");
  mkdirSync(path.dirname(buildLog), { recursive: true });
  const buildRes = spawnSync(
    unity.editorExe,
    [
      "-batchmode",
      "-nographics",
      "-quit",
      "-projectPath",
      projectDir,
      "-executeMethod",
      "Zoawu.Editor.ZoawuBuildRunner.BuildSignalBelowWindows",
      "-logFile",
      buildLog,
    ],
    { encoding: "utf8", windowsHide: true, timeout: 900_000 },
  );

  const logText = existsSync(buildLog) ? readFileSync(buildLog, "utf8") : "";
  const parsed = parseUnityCompilerErrors(logText);
  if (buildRes.status !== 0 || parsed.errors.length > 0) {
    console.error("Unity build errors:", parsed.errors);
    console.error("Log tail:\n", logText.split(/\r?\n/).slice(-40).join("\n"));
    throw new Error(`Unity Win64 build failed (exit ${buildRes.status}). See ${buildLog}`);
  }

  const exePath = path.join(projectDir, "Builds", "Win64", "SignalBelow.exe");
  if (!existsSync(exePath)) {
    throw new Error(`Expected packaged executable not found at ${exePath}`);
  }
  const exeBytes = readFileSync(exePath);
  const exeSha256 = createHash("sha256").update(exeBytes).digest("hex");
  const exeStat = statSync(exePath);

  const evidenceReport = {
    schema_version: 1,
    proof: "Phase 1 Live T2 Vertical Slice — Signal Below (Sector 01)",
    recorded_at: new Date().toISOString(),
    engine: {
      id: "unity",
      version: unity.version,
      mcp_package: COPLAY_UNITY_MCP_UPM_URL,
      mode: "real",
    },
    dcc: {
      id: "blender",
      executable: blenderInfo.executable,
      mode: "real",
    },
    assets: assetEvidence,
    scene: "Assets/Zoawu/Scenes/SignalBelow_Sector01.unity",
    packaged_build: {
      path: "Builds/Win64/SignalBelow.exe",
      bytes: exeStat.size,
      sha256: exeSha256,
    },
    rights_status: "PASS (100% original procedural assets + Apache-2.0 Zoawu + MIT CoplayDev/unity-mcp)",
  };

  const evidencePath = path.resolve(repoRoot, "docs", "phase-1-t2-evidence.json");
  writeFileAtomicSync(evidencePath, `${JSON.stringify(evidenceReport, null, 2)}\n`);
  console.log(`\n✅ LIVE T2 PROOF SUCCEEDED!`);
  console.log(`   Packaged Win64 EXE: ${exePath} (${exeStat.size} bytes, sha256=${exeSha256.slice(0, 16)}...)`);
  console.log(`   Evidence Report:    ${evidencePath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
