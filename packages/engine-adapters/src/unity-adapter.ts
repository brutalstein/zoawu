import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SafePathBroker, writeFileAtomicSync, type CameraPath, type WordFile } from "@zoawu/core";
import type {
  EngineImportResult,
  EnginePort,
  EngineProbeResult,
  SliceStep,
  SliceStepResult,
} from "./adapters.js";
import { inspectGlbBuffer, type GlbBudgetRules } from "./glb-validator.js";
import { proveCamera, type CameraProof, type CameraRecord } from "./camera-proof.js";
import { proveSubtitles, type SubtitleProof, type SubtitleRecord } from "./subtitle-proof.js";
import { defaultCommandRunner, type CommandRunner } from "./unreal-adapter.js";
import { filesUnder, writeZip } from "./zip.js";

export const COPLAY_UNITY_MCP_UPM_URL =
  "https://github.com/CoplayDev/unity-mcp.git?path=/MCPForUnity#v10.3.0";

/** Unity's own glTF importer. Without it a .glb in Assets/ is an opaque file. */
export const GLTFAST_VERSION = "6.22.0";
const TIMELINE_VERSION = "1.8.12";

const SLICE_TEMPLATE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "templates",
  "unity-room",
);
const SLICE_SCENE = "Assets/Zoawu/Scenes/Room.unity";
const SLICE_SEQUENCES = ["Assets/Zoawu/Cinematics/Intro.playable", "Assets/Zoawu/Cinematics/Ending.playable"];
const SLICE_BUILD = "Builds/Win64/Game.exe";
const SLICE_CODE = "Library/ScriptAssemblies/Assembly-CSharp.dll";
const WORDS_DIR = "Assets/Zoawu/Resources/Words";
const FRAMES_DIR = "Builds/frames";
const OPENING = "Assets/Zoawu/Cinematics/intro-camera.json";

const EXCLUDED_PACKAGE = /ivanmurzak|wasd-engine|chongdashu\/unreal-mcp/i;
/** Third-party packages the generated project uses. Unity's own modules come with the editor. */
const PACKAGE_LICENSES: Record<string, string> = {
  "com.unity.cloud.gltfast": "Apache-2.0",
  "com.unity.timeline": "Unity Companion License",
  "com.unity.multiplayer.center": "Unity Companion License, editor only",
  "com.coplaydev.unity-mcp": "MIT, editor only",
};

/** What a checkpoint keeps. Assets/Zoawu holds the generated scene, scripts and materials. */
const CHECKPOINT_PATHS = [
  "Packages/manifest.json",
  "ProjectSettings/ProjectVersion.txt",
  "Assets/Zoawu",
];

export interface UnityInstallation {
  version: string;
  editorDir: string;
  editorExe: string;
  playbackEngines: string[];
}

export interface UnityProjectDescriptor {
  projectRoot: string;
  editorVersion?: string;
  hasUnityMcpPackage: boolean;
  hasGltfFastPackage: boolean;
}

export interface UnityMcpProbeResult {
  running: boolean;
  url: string;
  blockedCapabilities: string[];
  detail: string;
}

function sameScripts(source: string, target: string): boolean {
  if (!existsSync(target)) return false;
  const scripts = readdirSync(source);
  return (
    readdirSync(target).filter((name) => !name.endsWith(".meta")).length === scripts.length &&
    scripts.every(
      (name) =>
        existsSync(path.join(target, name)) &&
        readFileSync(path.join(source, name)).equals(readFileSync(path.join(target, name))),
    )
  );
}

export function discoverUnityInstallations(searchRoots?: string[]): UnityInstallation[] {
  const roots =
    searchRoots ??
    (process.platform === "win32"
      ? [
          "C:\\Program Files\\Unity\\Hub\\Editor",
          "D:\\Program Files\\Unity\\Hub\\Editor",
          "D:\\Unity\\Hub\\Editor",
        ]
      : ["/Applications/Unity/Hub/Editor", path.join(os.homedir(), "Unity", "Hub", "Editor")]);

  const found: UnityInstallation[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const editorDir = path.join(root, entry.name);
      const editorExe =
        process.platform === "win32"
          ? path.join(editorDir, "Editor", "Unity.exe")
          : process.platform === "darwin"
            ? path.join(editorDir, "Unity.app", "Contents", "MacOS", "Unity")
            : path.join(editorDir, "Editor", "Unity");
      if (!existsSync(editorExe)) continue;

      const pbDir = path.join(editorDir, "Editor", "Data", "PlaybackEngines");
      const playbackEngines = existsSync(pbDir)
        ? readdirSync(pbDir, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
            .sort()
        : [];

      found.push({
        version: entry.name,
        editorDir,
        editorExe,
        playbackEngines,
      });
    }
  }
  return found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

export function readUnityProject(projectRoot: string): UnityProjectDescriptor {
  const versionFile = path.join(projectRoot, "ProjectSettings", "ProjectVersion.txt");
  let editorVersion: string | undefined;
  if (existsSync(versionFile)) {
    const raw = readFileSync(versionFile, "utf8");
    const match = /^m_EditorVersion:\s*(.+)$/m.exec(raw);
    if (match?.[1]) editorVersion = match[1].trim();
  }

  const manifestFile = path.join(projectRoot, "Packages", "manifest.json");
  let hasUnityMcpPackage = false;
  let hasGltfFastPackage = false;
  if (existsSync(manifestFile)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestFile, "utf8")) as {
        dependencies?: Record<string, string>;
      };
      const deps = parsed.dependencies ?? {};
      hasUnityMcpPackage = Boolean(deps["com.coplaydev.unity-mcp"]);
      hasGltfFastPackage = Boolean(deps["com.unity.cloud.gltfast"]);
    } catch {
      // Leave flags false if manifest is unreadable
    }
  }

  return {
    projectRoot,
    editorVersion,
    hasUnityMcpPackage,
    hasGltfFastPackage,
  };
}

export function parseUnityCompilerErrors(logText: string): {
  errors: string[];
  licenseError: boolean;
} {
  const licenseError = /No valid Unity Editor license found|Entitlement.*failed|return code 198/i.test(
    logText,
  );
  const csMatches = [...logText.matchAll(/^(.+?\.cs\(\d+,\d+\):\s*error\s+CS\d+:\s*.+)$/gm)].map(
    (m) => String(m[1] ?? "").trim(),
  );
  const genericErrors = [...logText.matchAll(/^Error building Player.*$/gm)].map((m) => m[0].trim());
  const errors = [...new Set([...csMatches, ...genericErrors])].slice(0, 40);
  return { errors, licenseError };
}

/** The loudest sample of a 16-bit WAV file with a plain 44-byte header, from 0 to 1. */
export function wavPeak(wav: Buffer): number {
  let peak = 0;
  for (let at = 44; at + 1 < wav.length; at += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(at)));
  return peak / 32768;
}

/** "Kayıp Gemi: Son" becomes "Kayip-Gemi-Son". */
export function fileNameOf(title: string): string {
  const plain = title.replace(/ı/g, "i").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return plain.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "Game";
}

export interface RealUnityAdapterOptions {
  searchRoots?: string[];
  installations?: UnityInstallation[];
  runner?: CommandRunner;
  fetchFn?: typeof fetch;
}

/**
 * Primary verified Unity 6 Engine Adapter (ADR-0002).
 * Integrates Unity Hub Editor installations, strict ProjectVersion matching,
 * MIT CoplayDev/unity-mcp UPM bridge provisioning, headless batchmode compile/test/build,
 * and loopback MCP probing with raw `execute_code` blocked by default.
 */
export class RealUnityEngineAdapter implements EnginePort {
  private readonly installations: UnityInstallation[];
  private readonly runner: CommandRunner;
  private readonly fetchFn: typeof fetch;

  constructor(options: RealUnityAdapterOptions = {}) {
    this.installations =
      options.installations ?? discoverUnityInstallations(options.searchRoots);
    this.runner = options.runner ?? defaultCommandRunner;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  listInstallations(): UnityInstallation[] {
    return [...this.installations];
  }

  async probe(): Promise<EngineProbeResult> {
    const primary = this.installations[0];
    if (!primary) {
      return {
        engineId: "unity",
        mode: "real",
        available: false,
        version: "not-installed",
        capabilities: [],
      };
    }
    return {
      engineId: "unity",
      mode: "real",
      available: true,
      version: `unity-${primary.version}`,
      capabilities: [
        "unity.probe",
        "unity.create_project",
        "unity.install_coplay_mcp",
        "unity.import_glb",
        "unity.batchmode_compile",
        "unity.run_tests",
        "unity.mcp_probe",
        ...(primary.playbackEngines.includes("windowsstandalonesupport")
          ? ["unity.build_win64"]
          : []),
      ],
    };
  }

  createProject(pathBroker: SafePathBroker): void {
    this.createNativeUnityProject({ pathBroker, includeUnityMcp: false });
  }

  resolveInstallationForProject(projectRoot: string): {
    descriptor: UnityProjectDescriptor;
    installation: UnityInstallation;
  } {
    const descriptor = readUnityProject(projectRoot);
    if (!descriptor.editorVersion) {
      throw new Error(
        `Missing ProjectSettings/ProjectVersion.txt in '${projectRoot}'.`,
      );
    }
    const match = this.installations.find((i) => i.version === descriptor.editorVersion);
    if (!match) {
      const installed = this.installations.map((i) => i.version).join(", ") || "none";
      throw new Error(
        `Unity project requires editor '${descriptor.editorVersion}', but installed versions are: ${installed}. Refusing silent Unity project upgrade.`,
      );
    }
    return { descriptor, installation: match };
  }

  /**
   * Scaffolds a native, zero-lock-in Unity 6 project pre-wired with MIT CoplayDev/unity-mcp
   * (151 editor tools), glTFast (GLB importer), Timeline, and the built-in modules the game uses.
   */
  createNativeUnityProject(input: {
    pathBroker: SafePathBroker;
    editorVersion?: string;
    includeUnityMcp?: boolean;
  }): UnityProjectDescriptor {
    const version = input.editorVersion ?? this.installations[0]?.version ?? "6000.4.8f1";
    mkdirSync(input.pathBroker.resolveRelative("Assets/Imported"), { recursive: true });
    mkdirSync(input.pathBroker.resolveRelative("Assets/Zoawu/Scenes"), { recursive: true });
    mkdirSync(input.pathBroker.resolveRelative("Assets/Zoawu/Scripts"), { recursive: true });
    mkdirSync(input.pathBroker.resolveRelative("Packages"), { recursive: true });
    mkdirSync(input.pathBroker.resolveRelative("ProjectSettings"), { recursive: true });

    writeFileAtomicSync(
      input.pathBroker.resolveRelative("ProjectSettings/ProjectVersion.txt"),
      `m_EditorVersion: ${version}\n`,
    );

    const dependencies: Record<string, string> = {
      "com.unity.cloud.gltfast": GLTFAST_VERSION,
      "com.unity.timeline": TIMELINE_VERSION,
      // Built-in modules are off unless listed.
      "com.unity.modules.animation": "1.0.0",
      "com.unity.modules.audio": "1.0.0",
      "com.unity.modules.director": "1.0.0",
      "com.unity.modules.imageconversion": "1.0.0",
      "com.unity.modules.imgui": "1.0.0",
      "com.unity.modules.physics": "1.0.0",
      "com.unity.modules.screencapture": "1.0.0",
      "com.unity.modules.unitywebrequesttexture": "1.0.0",
    };
    if (input.includeUnityMcp !== false) {
      dependencies["com.coplaydev.unity-mcp"] = COPLAY_UNITY_MCP_UPM_URL;
    }

    writeFileAtomicSync(
      input.pathBroker.resolveRelative("Packages/manifest.json"),
      `${JSON.stringify({ dependencies }, null, 2)}\n`,
    );

    return readUnityProject(input.pathBroker.canonicalRoot);
  }

  createCheckpoint(pathBroker: SafePathBroker, checkpointId: string): string {
    const cpRel = `.zoawu-checkpoints/${checkpointId}`;
    const cpDir = pathBroker.resolveRelative(cpRel);
    mkdirSync(cpDir, { recursive: true });
    for (const sub of CHECKPOINT_PATHS) {
      const abs = path.join(pathBroker.canonicalRoot, sub);
      if (existsSync(abs)) {
        const dest = path.join(cpDir, sub);
        mkdirSync(path.dirname(dest), { recursive: true });
        cpSync(abs, dest, { recursive: true });
      }
    }
    return cpRel;
  }

  rollbackCheckpoint(pathBroker: SafePathBroker, checkpointId: string): void {
    const cpDir = pathBroker.resolveRelative(`.zoawu-checkpoints/${checkpointId}`);
    if (!existsSync(cpDir)) {
      throw new Error(`Unity checkpoint not found: ${checkpointId}`);
    }
    for (const sub of CHECKPOINT_PATHS) {
      const src = path.join(cpDir, sub);
      if (existsSync(src)) {
        const dest = path.join(pathBroker.canonicalRoot, sub);
        mkdirSync(path.dirname(dest), { recursive: true });
        rmSync(dest, { recursive: true, force: true });
        cpSync(src, dest, { recursive: true });
      }
    }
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
      throw new Error(`Asset '${input.assetId}' failed GLB validation before Unity import.`);
    }
    const safeDest = input.pathBroker.resolveRelative(input.targetRelativePath);
    writeFileAtomicSync(safeDest, input.sourceBuffer);
    const sourceHash = createHash("sha256").update(input.sourceBuffer).digest("hex");
    return {
      mode: "real",
      nativeReference: input.targetRelativePath.replace(/\\/g, "/"),
      importedRelativePath: input.targetRelativePath,
      sourceHash,
      validation: inspection,
    };
  }

  async compileAndCheck(projectRoot: string, signal?: AbortSignal): Promise<{
    mode: "real";
    passed: boolean;
    errors: string[];
  }> {
    const errors = await this.runEditor(projectRoot, "zoawu-batch-compile.log", [], signal);
    return { mode: "real", passed: errors.length === 0, errors };
  }

  /** Runs the editor headless and returns what went wrong, or an empty list. */
  private async runEditor(projectRoot: string, logName: string, args: string[], signal?: AbortSignal): Promise<string[]> {
    const { installation } = this.resolveInstallationForProject(projectRoot);
    const logFile = path.join(projectRoot, "Logs", logName);
    mkdirSync(path.dirname(logFile), { recursive: true });
    rmSync(logFile, { force: true });

    const res = await this.runner(
      installation.editorExe,
      ["-batchmode", "-nographics", "-quit", "-projectPath", projectRoot, ...args, "-logFile", logFile],
      { cwd: projectRoot, timeoutMs: 900_000, ...(signal ? { signal } : {}) },
    );

    const logText = existsSync(logFile)
      ? readFileSync(logFile, "utf8")
      : `${res.stdout}\n${res.stderr}`;
    const parsed = parseUnityCompilerErrors(logText);

    if (res.exitCode === 198 || parsed.licenseError) {
      return [
        "Unity Editor license not activated (exit 198). Sign in to Unity Hub and activate a Personal license.",
      ];
    }
    if (/another Unity instance is running|Multiple Unity instances cannot open/i.test(logText)) {
      return ["This project is open in the Unity Editor. Close it there and run the step again."];
    }
    if (parsed.errors.length > 0) return parsed.errors;
    if (res.exitCode === 0) return [];
    const reason = /^\[Zoawu\] \w+ failed: .*?: (.+)$/m.exec(logText)?.[1]?.trim();
    return [reason ?? `Unity batchmode exited with code ${res.exitCode}. See Logs/${logName}.`];
  }

  /** Puts the game's code and packages in the project. */
  private installTemplate(pathBroker: SafePathBroker): void {
    const manifestPath = pathBroker.resolveRelative("Packages/manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      dependencies: Record<string, string>;
    };
    manifest.dependencies["com.unity.cloud.gltfast"] ??= GLTFAST_VERSION;
    manifest.dependencies["com.unity.timeline"] ??= TIMELINE_VERSION;
    writeFileAtomicSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    for (const [from, to] of [
      ["Runtime", "Assets/Zoawu/Scripts"],
      ["Editor", "Assets/Zoawu/Editor"],
    ] as const) {
      const [source, target] = [path.join(SLICE_TEMPLATE_DIR, from), pathBroker.resolveRelative(to)];
      // Unity compiles again whatever is written again.
      if (sameScripts(source, target)) continue;
      // Both folders are generated. Scripts of an older template would no longer compile next to these.
      rmSync(target, { recursive: true, force: true });
      cpSync(source, target, { recursive: true });
    }
  }

  /** `inFull` plays a packaged game in all its languages and measures its camera, not only once to its ending. */
  async buildSlice(step: SliceStep, pathBroker: SafePathBroker, inFull = true, signal?: AbortSignal): Promise<SliceStepResult> {
    const root = pathBroker.canonicalRoot;
    if (step === "prepare" || step === "scene") {
      this.resolveInstallationForProject(root);
      // Both steps replace generated files, so edits made to those by hand stay recoverable.
      this.createCheckpoint(pathBroker, `${step}-${Date.now()}`);
      this.installTemplate(pathBroker);
    }

    const { method, outputs } = {
      prepare: { method: undefined, outputs: [SLICE_CODE] }, // opening the project compiles it
      scene: { method: "BuildScene", outputs: [SLICE_SCENE] },
      sequence: { method: "AuthorCinematics", outputs: [...SLICE_SEQUENCES, SLICE_SCENE] },
      package: { method: "PackageWindows", outputs: [SLICE_BUILD] },
    }[step];
    const errors = await this.runEditor(
      root,
      `zoawu-${step}.log`,
      method ? ["-executeMethod", `Zoawu.Editor.ZoawuBuildRunner.${method}`] : [],
      signal,
    );
    if (errors.length > 0) throw new Error(errors.join("; "));
    const missing = outputs.filter((file) => !existsSync(pathBroker.resolveRelative(file)));
    if (missing.length > 0) throw new Error(`Unity finished without writing ${missing.join(", ")}.`);
    return { mode: "real", outputs, frames: [], ...(step === "package" && (await this.playSlice(pathBroker, inFull, signal))) };
  }

  async exportRelease(
    pathBroker: SafePathBroker,
    { title, notices }: { title: string; notices: string },
    signal?: AbortSignal,
  ): Promise<string[]> {
    const root = pathBroker.canonicalRoot;
    const { descriptor } = this.resolveInstallationForProject(root);
    const name = fileNameOf(title);
    const [source, game] = [`Release/${name}-Source.zip`, `Release/${name}-Win64.zip`];

    const { dependencies = {} } = JSON.parse(readFileSync(path.join(root, "Packages", "manifest.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const lockFile = path.join(root, "Packages", "packages-lock.json");
    const locked = existsSync(lockFile)
      ? ((JSON.parse(readFileSync(lockFile, "utf8")) as { dependencies?: Record<string, { version?: string; url?: string }> }).dependencies ?? {})
      : {};
    const packageIds = [...new Set([...Object.keys(dependencies), ...Object.keys(locked)])]
      .filter((id) => !id.startsWith("com.unity.modules."))
      .sort();
    const blocked: string[] = [];
    for (const id of packageIds) {
      const specs = [dependencies[id], locked[id]?.version, locked[id]?.url].filter((v): v is string => typeof v === "string");
      if (EXCLUDED_PACKAGE.test(id) || specs.some((s) => EXCLUDED_PACKAGE.test(s))) {
        blocked.push(`${id} (excluded license/source)`);
      } else if (!Object.hasOwn(PACKAGE_LICENSES, id)) {
        blocked.push(`${id} (unknown license)`);
      }
    }
    if (blocked.length > 0) {
      throw new Error(`Unity release blocked by unverified or excluded packages: ${blocked.join(", ")}.`);
    }
    const packages = packageIds.map((id) => `${id}: ${PACKAGE_LICENSES[id]}`);
    const allNotices = Buffer.from(
      `${title}\n\n${notices}\n\nUnity packages\n${packages.join("\n")}\n\nThe game contains the Unity runtime, under the Unity Editor Software Terms.\n`,
    );
    const readme = Buffer.from(`${title}

This is a normal Unity project. Zoawu is not needed to open, change or build it.

1. Install Unity ${descriptor.editorVersion} with Windows Build Support from Unity Hub.
2. In Unity Hub choose Add, then Add project from disk, and pick this folder.
3. Open ${SLICE_SCENE} and press Play.
4. To build the game, use File > Build Profiles > Windows > Build.

NOTICES.txt lists where every asset came from and its license.
`);

    mkdirSync(pathBroker.resolveRelative("Release"), { recursive: true });
    // Only these folders are source. Unity makes the rest again.
    await writeZip(
      pathBroker.resolveRelative(source),
      [
        ...["Assets", "Packages", "ProjectSettings"].flatMap((dir) => filesUnder(root, dir)),
        { name: "README.txt", source: readme },
        { name: "NOTICES.txt", source: allNotices },
      ].map((entry) => ({ ...entry, name: `${name}/${entry.name}` })),
    );

    // The package has to stand on its own: unpack it elsewhere, build there and play that build.
    const away = mkdtempSync(path.join(os.tmpdir(), "zoawu-release-"));
    try {
      const unpacked = await this.runner(
        process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "unzip",
        process.platform === "win32"
          ? ["-xf", pathBroker.resolveRelative(source), "-C", away]
          : ["-q", pathBroker.resolveRelative(source), "-d", away],
        { timeoutMs: 300_000, ...(signal ? { signal } : {}) },
      );
      if (unpacked.exitCode !== 0) throw new Error(`The source package could not be unpacked: ${unpacked.stderr}`);
      const copy = new SafePathBroker(path.join(away, name));
      // The compiler writes the folder's path, and with it the user's name, into the game's DLL.
      writeFileSync(copy.resolveRelative("Assets/csc.rsp"), `-pathmap:"${copy.canonicalRoot}"=${name}\n`);
      await this.buildSlice("package", copy, false, signal);
      await writeZip(
        pathBroker.resolveRelative(game),
        [
          ...filesUnder(copy.canonicalRoot, path.posix.dirname(SLICE_BUILD), (file) => /DoNotShip|DontShip/.test(file)),
          { name: `${path.posix.dirname(SLICE_BUILD)}/NOTICES.txt`, source: allNotices },
        ].map((entry) => ({ ...entry, name: `${name}/${path.posix.relative(path.posix.dirname(SLICE_BUILD), entry.name)}` })),
      );
    } catch (err) {
      for (const file of [source, game]) rmSync(pathBroker.resolveRelative(file), { force: true });
      throw new Error(`The exported project does not stand on its own. ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      rmSync(away, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    }
    return [source, game];
  }

  /** The languages the game ships in, the one it starts in first. Rooms built before games had a script have none. */
  private readWords(pathBroker: SafePathBroker): WordFile[] {
    const folder = pathBroker.resolveRelative(WORDS_DIR);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(path.join(folder, name), "utf8")) as WordFile)
      .sort((a, b) => Number(b.main) - Number(a.main) || a.language.localeCompare(b.language));
  }

  /**
   * The packaged game plays itself, once per language, and exits with 0 only if it reaches the
   * ending. One more time it takes no pictures and measures its camera. They play next to each other:
   * a playthrough mostly waits for its own clock. `inFull` is false for a copy of a game already proved.
   */
  private async playSlice(pathBroker: SafePathBroker, inFull: boolean, signal?: AbortSignal): Promise<Omit<SliceStepResult, "mode" | "outputs">> {
    rmSync(pathBroker.resolveRelative(FRAMES_DIR), { recursive: true, force: true });
    const opening = JSON.parse(readFileSync(pathBroker.resolveRelative(OPENING), "utf8")) as CameraPath;
    const [main, ...others] = this.readWords(pathBroker);
    const stop = new AbortController();
    const forward = () => stop.abort(signal?.reason);
    if (signal?.aborted) forward();
    else signal?.addEventListener("abort", forward, { once: true });
    let first: Awaited<ReturnType<RealUnityEngineAdapter["playThrough"]>>;
    let camera: CameraProof | undefined;
    let rest: Array<Awaited<ReturnType<RealUnityEngineAdapter["playThrough"]>>>;
    try {
      [first, camera, ...rest] = await Promise.all([
        this.playThrough(pathBroker, opening, FRAMES_DIR, main, "medium", stop.signal),
        inFull ? this.measureCamera(pathBroker, opening, stop.signal) : undefined,
        // At the largest size, which is where a longer language would run out of room.
        ...(inFull ? others : []).map((words) => this.playThrough(pathBroker, opening, `${FRAMES_DIR}/${words.language}`, words, "large", stop.signal)),
      ]);
    } catch (err) {
      stop.abort();
      throw err;
    } finally {
      signal?.removeEventListener("abort", forward);
    }
    const subtitles = [first, ...rest].flatMap((run) => run.subtitles ?? []);
    return {
      // The other languages show the same places. Their last shot before play is there for the subtitles.
      frames: [...first.frames, ...rest.map((run) => run.frames.at(-3)!)],
      ...(first.recording && { recording: first.recording }),
      ...(subtitles.length > 0 && { subtitles }),
      ...(camera && { camera }),
    };
  }

  /** Starts the packaged game and waits until it has played itself to the end. */
  private async runGame(pathBroker: SafePathBroker, name: string, opening: CameraPath, folder: string, args: string[], signal?: AbortSignal): Promise<void> {
    const log = path.join(pathBroker.canonicalRoot, "Logs", `zoawu-${name}.log`);
    const play = await this.runner(
      pathBroker.resolveRelative(SLICE_BUILD),
      [
        ...["-screen-fullscreen", "0", "-screen-width", "1600", "-screen-height", "900", "-logFile", log],
        ...["-zoawu-playthrough", folder, ...args],
      ],
      { timeoutMs: 240_000 + 3000 * opening.length_s, visible: true, signal }, // a hidden window renders black
    );
    if (play.exitCode === 0) return;
    const text = existsSync(log) ? readFileSync(log, "utf8") : "";
    const reason = /^\[Zoawu\] Playthrough failed: (.+)$/m.exec(text)?.[1]?.trim();
    throw new Error(`The packaged game did not reach its ending (${name}). ${reason ?? `Exit code ${play.exitCode}.`}`);
  }

  private async measureCamera(pathBroker: SafePathBroker, opening: CameraPath, signal?: AbortSignal): Promise<CameraProof> {
    const folder = pathBroker.resolveRelative(`${FRAMES_DIR}/camera`);
    mkdirSync(folder, { recursive: true });
    await this.runGame(pathBroker, "camera", opening, folder, ["-zoawu-camera"], signal);
    const file = path.join(folder, "camera.json");
    if (!existsSync(file)) throw new Error("The packaged game kept no record of its camera.");
    const proof = proveCamera(JSON.parse(readFileSync(file, "utf8")) as CameraRecord, opening);
    if (proof.problems.length > 0) throw new Error(`Camera: ${proof.problems.join(" ")}`);
    return proof;
  }

  private async playThrough(
    pathBroker: SafePathBroker,
    opening: CameraPath,
    folder: string,
    words: WordFile | undefined,
    size: string,
    signal?: AbortSignal,
  ): Promise<{ frames: string[]; recording?: string; subtitles?: SubtitleProof[] }> {
    const shots = pathBroker.resolveRelative(folder);
    mkdirSync(shots, { recursive: true });
    const inLanguage = words ? ` in ${words.name}` : "";
    const settings = words ? ["-zoawu-language", words.language, "-zoawu-subtitles", size] : [];
    await this.runGame(pathBroker, `playthrough${words ? `-${words.language}` : ""}`, opening, shots, settings, signal);

    // One picture per shot of the opening, then play and the ending.
    const names = [...opening.shots.filter((s) => s.subject !== "player").map((s) => `${s.name}.png`), "play.png", "ending.png"];
    const blank = names.filter((name) => {
      const file = path.join(shots, name);
      return !existsSync(file) || statSync(file).size < 200_000; // a flat 1600x900 PNG is about 19 KB
    });
    if (blank.length > 0) throw new Error(`The packaged game rendered no picture for ${blank.join(", ")}${inLanguage}.`);
    const frames = names.map((name) => `${folder}/${name}`);

    const subtitles: SubtitleProof[] = [];
    if (words) {
      const file = path.join(shots, "subtitles.json");
      if (!existsSync(file)) throw new Error(`The packaged game kept no record of its subtitles${inLanguage}.`);
      const proof = proveSubtitles(words, JSON.parse(readFileSync(file, "utf8")) as SubtitleRecord);
      if (proof.problems.length > 0) throw new Error(`Subtitles${inLanguage}: ${proof.problems.join(" ")}`);
      subtitles.push(proof);
    }
    // Rooms built before games had sound record nothing.
    if (!existsSync(pathBroker.resolveRelative("Assets/Zoawu/Audio"))) return { frames, subtitles };
    const recording = `${folder}/playthrough.wav`;
    const file = pathBroker.resolveRelative(recording);
    const peak = existsSync(file) ? wavPeak(readFileSync(file)) : 0;
    if (peak < 0.02) throw new Error(`The packaged game made no sound${inLanguage}.`);
    return { frames, recording, subtitles };
  }

  async probeMcpEndpoint(options: { port?: number; path?: string } = {}): Promise<UnityMcpProbeResult> {
    const port = options.port ?? 8080;
    const endpointPath = options.path ?? "/mcp";
    const url = `http://127.0.0.1:${port}${endpointPath}`;
    try {
      const response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      return {
        running: response.status >= 200 && response.status < 500,
        url,
        blockedCapabilities: ["execute_code"],
        detail: `CoplayDev/unity-mcp responded with HTTP ${response.status} (execute_code gated by Zoawu policy).`,
      };
    } catch (err) {
      return {
        running: false,
        url,
        blockedCapabilities: ["execute_code"],
        detail: `No Unity MCP server listening at ${url}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
