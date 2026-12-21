import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { SafePathBroker, writeFileAtomicSync } from "../packages/core/src/index.js";
import {
  COPLAY_UNITY_MCP_UPM_URL,
  discoverBlenderExecutable,
  discoverUnityInstallations,
  GLTFAST_VERSION,
  parseUnityCompilerErrors,
  RealBlenderDccAdapter,
} from "../packages/engine-adapters/src/index.js";
import type { ForgeSpec } from "../packages/contracts/src/index.js";
import { ForgeProvider, loadForgeKits } from "../packages/providers/src/index.js";

const PROPS: Array<{ id: string; spec: ForgeSpec }> = [
  // Sized to fill the 1.4 m doorway.
  { id: "door_security_01", spec: { kit: "security_door", size_m: [1.4, 0.16, 2.4] } },
  { id: "power_terminal_01", spec: { kit: "power_terminal" } },
  { id: "keycard_access_01", spec: { kit: "access_keycard" } },
  { id: "wall_panel_01", spec: { kit: "wall_panel" } },
  { id: "bulkhead_light_01", spec: { kit: "bulkhead_light" } },
  { id: "supply_crate_01", spec: { kit: "supply_crate" } },
  { id: "fuel_barrel_01", spec: { kit: "fuel_barrel" } },
  { id: "valve_pipe_01", spec: { kit: "valve_pipe" } },
];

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

  // Step 2: Pin CoplayDev/unity-mcp (MIT) and Unity glTFast (Apache-2.0) in Packages/manifest.json
  console.log("[T2] Step 2/5: Pinning unity-mcp and glTFast in Packages/manifest.json...");
  const manifestPath = broker.resolveRelative("Packages/manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    dependencies: Record<string, string>;
  };
  manifest.dependencies["com.coplaydev.unity-mcp"] = COPLAY_UNITY_MCP_UPM_URL;
  manifest.dependencies["com.unity.cloud.gltfast"] = GLTFAST_VERSION;
  writeFileAtomicSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  // Step 3: Generate, validate and import the props with the same Forge kits Studio uses
  console.log("[T2] Step 3/5: Generating props with Forge in headless Blender...");
  const forge = new ForgeProvider(blenderInfo.executable);
  const blender = new RealBlenderDccAdapter({ blenderExecutable: blenderInfo.executable });
  const kits = loadForgeKits();
  const pending = [...PROPS];
  const assetEvidence: Array<Record<string, unknown>> = [];

  const worker = async () => {
    for (let prop = pending.shift(); prop; prop = pending.shift()) {
      const { id, spec } = prop;
      const job = await forge.submit({
        projectId: "signal-below",
        taskId: id,
        idempotencyKey: id,
        capability: "primitive_prop",
        accessMode: "LOCAL",
        params: { forge: spec },
      });
      const { bytes } = await forge.download(job.providerJobId);
      const maxTriangles = kits.find((k) => k.id === spec.kit)?.max_triangles;
      const done = await blender.normalizeAndValidateGlb(bytes, { maxTriangles });
      if (!done.inspection.valid) throw new Error(`'${id}' failed GLB validation.`);
      const relative = `Assets/Zoawu/Imported/${id}.glb`;
      writeFileAtomicSync(broker.resolveRelative(relative), done.outputBuffer);
      assetEvidence.push({
        asset_id: id,
        relative_path: relative,
        sha256: done.processedHash,
        license: "cc0",
        commercial_use: "allowed",
        recipe: spec,
        metrics: {
          triangle_count: done.inspection.triangleCount,
          material_count: done.inspection.materialCount,
          bytes: done.inspection.bytes,
          bounds_m: done.boundsM,
        },
      });
      console.log(`  ✓ ${id}.glb (${done.inspection.triangleCount} tris)`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  assetEvidence.sort((x, y) => String(x.asset_id).localeCompare(String(y.asset_id)));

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

  // The packaged game plays itself to the ending and exits with 0 only if it gets there.
  console.log("[T2] Playing the packaged game from intro to ending...");
  const shots = path.join(projectDir, "Builds", "frames");
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const play = spawnSync(
    exePath,
    ["-screen-fullscreen", "0", "-screen-width", "1600", "-screen-height", "900", "-zoawu-playthrough", shots],
    { timeout: 60_000 }, // a hidden window renders black
  );
  const frames = ["intro.png", "play.png", "ending.png"].map((name) => path.join(shots, name));
  // A flat 1600x900 PNG is about 19 KB.
  if (play.status !== 0 || !frames.every((file) => existsSync(file) && statSync(file).size > 200_000)) {
    throw new Error(`Packaged game did not reach the ending with rendered frames (exit ${play.status}). See ${shots}`);
  }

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
      executable: path.basename(blenderInfo.executable),
      mode: "real",
    },
    assets: assetEvidence,
    scene: "Assets/Zoawu/Scenes/SignalBelow_Sector01.unity",
    packaged_build: {
      path: "Builds/Win64/SignalBelow.exe",
      bytes: exeStat.size,
      sha256: exeSha256,
      reached_ending: true,
      rendered_frames: frames.map((file) => ({
        file: path.basename(file),
        sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
      })),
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
