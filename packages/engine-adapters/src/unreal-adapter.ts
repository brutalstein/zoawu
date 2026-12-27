import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SafePathBroker, writeFileAtomicSync } from "@zoawu/core";
import { inspectGlbBuffer, type GlbBudgetRules } from "./glb-validator.js";
import type { EngineImportResult, EnginePort, EngineProbeResult } from "./adapters.js";

const GAME_TEMPLATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "unreal-game");

export interface CommandExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  executable: string,
  args: string[],
  options: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; visible?: boolean; signal?: AbortSignal | undefined; maxBuffer?: number },
) => Promise<CommandExecutionResult>;

/** Ends a child process and every worker it started so nothing lingers in memory. */
export function killProcessTree(child: ChildProcess): ReturnType<typeof setTimeout> | undefined {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill();
    } catch {}
    return undefined;
  }
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true }, () => undefined);
    return undefined;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {}
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  }, 1_000);
  timer.unref();
  return timer;
}

export const defaultCommandRunner: CommandRunner = (executable, args, options) =>
  new Promise((resolve) => {
    // Windows starts a batch file only through its shell, which reads the whole line: so each part stands in quotes of its own.
    const batch = /\.(?:bat|cmd)$/i.test(executable);
    if (batch && [executable, ...args].some((part) => /["%\r\n]/.test(part))) throw new Error("This cannot be handed to a batch file.");
    const maxBuffer = options.maxBuffer ?? 32 * 1024 * 1024;
    const child = spawn(
      batch ? "cmd.exe" : executable,
      batch ? ["/d", "/s", "/c", `"${[executable, ...args].map((part) => `"${part}"`).join(" ")}"`] : args,
      {
        windowsVerbatimArguments: batch,
        cwd: options.cwd,
        windowsHide: !options.visible,
        env: options.env ?? process.env,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let overflowError: string | undefined;
    let ended = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    // What a program started goes with it: a batch file or shell that ends alone leaves an engine behind that fills the memory.
    const end = () => {
      if (ended) return;
      ended = true;
      killTimer = killProcessTree(child);
    };
    const finish = (exitCode: number, errMsg = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(clock);
      options.signal?.removeEventListener("abort", end);
      if (killTimer && child.pid && process.platform !== "win32") {
        try {
          process.kill(-child.pid, 0);
        } catch {
          clearTimeout(killTimer);
        }
      }
      resolve({
        exitCode,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8") || errMsg,
      });
    };
    const take = (chunks: Buffer[], chunk: Buffer, kind: "stdout" | "stderr") => {
      if (overflowError) return;
      const next = kind === "stdout" ? (outBytes += chunk.length) : (errBytes += chunk.length);
      if (next > maxBuffer) {
        overflowError = `${kind} maxBuffer length exceeded`;
        child.stdout?.destroy();
        child.stderr?.destroy();
        end();
        return;
      }
      chunks.push(chunk);
    };
    child.stdout?.on("data", (chunk: Buffer) => take(outChunks, chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => take(errChunks, chunk, "stderr"));
    child.on("error", (error) => {
      end();
      finish(1, error.message);
    });
    child.on("close", (code, sig) => {
      if (ended || overflowError) {
        finish(code && code !== 0 ? code : 1, overflowError ?? (sig ? `Process terminated by ${sig}` : "Process terminated"));
        return;
      }
      finish(code ?? (sig ? 1 : 0), sig ? `Process terminated by ${sig}` : "");
    });
    const clock = setTimeout(end, options.timeoutMs ?? 600_000);
    if (options.signal?.aborted) end();
    else options.signal?.addEventListener("abort", end, { once: true });
  });

export interface UnrealInstallation {
  version: string;
  rootDir: string;
  editorExe: string;
  editorCmdExe: string;
  buildScript: string;
  runUatScript: string;
}

export interface UProjectDescriptor {
  fileName: string;
  fullPath: string;
  projectName: string;
  engineAssociation: string;
  version?: string;
  hasCppModules: boolean;
  /** A plugin of the project itself with C++ in it. */
  hasCppPlugins: boolean;
}

export interface UnrealMcpProbeResult {
  running: boolean;
  url: string;
  bridgeKind: "epic-official-mcp" | "funplay-unreal-mcp" | "none";
  blockedCapabilities: string[];
  detail: string;
}

const UE_DIR_RE = /^UE_(\d+\.\d+)$/;

export function discoverUnrealInstallations(
  searchRoots?: string[],
): UnrealInstallation[] {
  const roots =
    searchRoots ??
    (process.platform === "win32"
      ? [
          "C:\\Program Files\\Epic Games",
          "C:\\Epic Games",
          "D:\\Epic Games",
          "D:\\Program Files\\Epic Games",
        ]
      : ["/Users/Shared/Epic Games", path.join(os.homedir(), "UnrealEngine")]);

  const found: UnrealInstallation[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const match = UE_DIR_RE.exec(entry.name);
      if (!match?.[1]) continue;
      const rootDir = path.join(root, entry.name);
      const editorExe =
        process.platform === "win32"
          ? path.join(rootDir, "Engine", "Binaries", "Win64", "UnrealEditor.exe")
          : path.join(rootDir, "Engine", "Binaries", "Linux", "UnrealEditor");
      const editorCmdExe =
        process.platform === "win32"
          ? path.join(rootDir, "Engine", "Binaries", "Win64", "UnrealEditor-Cmd.exe")
          : editorExe;
      const buildScript =
        process.platform === "win32"
          ? path.join(rootDir, "Engine", "Build", "BatchFiles", "Build.bat")
          : path.join(rootDir, "Engine", "Build", "BatchFiles", "Linux", "Build.sh");
      const runUatScript =
        process.platform === "win32"
          ? path.join(rootDir, "Engine", "Build", "BatchFiles", "RunUAT.bat")
          : path.join(rootDir, "Engine", "Build", "BatchFiles", "RunUAT.sh");

      // Only report installations whose actual editor command binary exists on disk
      if (existsSync(editorCmdExe)) {
        found.push({
          version: match[1],
          rootDir,
          editorExe,
          editorCmdExe,
          buildScript,
          runUatScript,
        });
      }
    }
  }
  return found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

export function readUProject(projectRoot: string): UProjectDescriptor {
  const entries = readdirSync(projectRoot).filter((name) => name.endsWith(".uproject"));
  if (entries.length === 0) {
    throw new Error(`No .uproject file found in '${projectRoot}'.`);
  }
  if (entries.length > 1) {
    throw new Error(
      `Multiple .uproject files found in '${projectRoot}' (${entries.join(", ")}); keep exactly one.`,
    );
  }
  const fileName = entries[0]!;
  const fullPath = path.join(projectRoot, fileName);
  const parsed = JSON.parse(readFileSync(fullPath, "utf8")) as {
    EngineAssociation?: unknown;
    Modules?: unknown;
  };
  const association = String(parsed.EngineAssociation ?? "");
  return {
    fileName,
    fullPath,
    projectName: fileName.slice(0, -".uproject".length),
    engineAssociation: association,
    version: /^\d+\.\d+$/.test(association) ? association : undefined,
    hasCppModules: Array.isArray(parsed.Modules) && parsed.Modules.length > 0,
    hasCppPlugins: existsSync(path.join(projectRoot, "Plugins")) && readdirSync(path.join(projectRoot, "Plugins")).some((p) => existsSync(path.join(projectRoot, "Plugins", p, "Source"))),
  };
}

/** Unreal writes each byte of a compiler message in another language as a character of its own, with FF in front of it. */
const readable = (text: string) => text.replace(/[\uff80-\uffff]+/g, (bytes) => Buffer.from([...bytes].map((c) => c.charCodeAt(0) & 0xff)).toString("utf8"));

export function parseUnrealCppErrors(output: string): string[] {
  const matches = [
    ...output.matchAll(
      /^\s*(.+?\.(?:cpp|h|hpp|inl|cs))(?:\((\d+)(?:,(\d+))?\)|:(\d+):(\d+)):\s*(?:fatal )?error(?: \w+)?:\s*(.+)$/gim,
    ),
  ];
  return [
    ...new Set(
      matches.map(
        (m) => `${m[1]}:${m[2] ?? m[4]}:${m[3] ?? m[5] ?? 1} ${readable(String(m[6] ?? "").trim())}`,
      ),
    ),
  ].slice(0, 40);
}

export function parseUnrealBlueprintErrors(output: string): {
  errors: string[];
  warnings: number;
  failedToLoad: number;
} {
  const errors = [
    ...new Set(
      [...output.matchAll(/^.*LogBlueprint:\s*Error:\s*(.+)$/gm)].map((m) =>
        String(m[1] ?? "").trim(),
      ),
    ),
  ].slice(0, 40);
  const summary =
    /Compiling Completed with (\d+) errors? and (\d+) warnings?(?: and (\d+) blueprints? that failed to load)?/.exec(
      output,
    );
  return {
    errors,
    warnings: Number(summary?.[2] ?? 0),
    failedToLoad: Number(summary?.[3] ?? 0),
  };
}

export interface RealUnrealAdapterOptions {
  searchRoots?: string[];
  installations?: UnrealInstallation[];
  runner?: CommandRunner;
  fetchFn?: typeof fetch;
}

/**
 * Production Unreal Engine adapter (U01-U02, U09).
 * Enforces exact EngineAssociation matching (never silently converts projects),
 * safe checkpoint/rollback, typed CLI execution, and loopback-only MCP probing
 * with arbitrary `execute_python` blocked by default.
 */
export class RealUnrealEngineAdapter implements EnginePort {
  private readonly installations: UnrealInstallation[];
  private readonly runner: CommandRunner;
  private readonly fetchFn: typeof fetch;

  constructor(options: RealUnrealAdapterOptions = {}) {
    this.installations =
      options.installations ?? discoverUnrealInstallations(options.searchRoots);
    this.runner = options.runner ?? defaultCommandRunner;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  listInstallations(): UnrealInstallation[] {
    return [...this.installations];
  }

  async probe(): Promise<EngineProbeResult> {
    const primary = this.installations[0];
    if (!primary) {
      return {
        engineId: "unreal",
        mode: "real",
        available: false,
        version: "not-installed",
        capabilities: [],
      };
    }
    return {
      engineId: "unreal",
      mode: "real",
      available: true,
      version: primary.version,
      capabilities: [
        "probe",
        "create_project",
        "checkpoint_rollback",
        "compile_blueprints",
        "build_cpp",
        "package_win64",
        "mcp_probe",
      ],
    };
  }

  createProject(pathBroker: SafePathBroker, name: string): void {
    const newest = this.installations[0];
    if (!newest) throw new Error("Unreal Engine is not installed on this computer.");
    const letters = name.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "").replace(/^[^A-Za-z]+/, "").slice(0, 20);
    this.createMinimalProject({ pathBroker, projectName: letters.length > 1 ? letters : "Game", engineVersion: newest.version });
  }

  /**
   * Matches the exact Unreal version required by `.uproject` without silently upgrading.
   */
  resolveInstallationForProject(projectRoot: string): {
    project: UProjectDescriptor;
    installation: UnrealInstallation;
  } {
    const project = readUProject(projectRoot);
    if (!project.version) {
      throw new Error(
        `${project.fileName} has unsupported EngineAssociation '${project.engineAssociation || "(empty)"}'. Set an exact UE major.minor version.`,
      );
    }
    const match = this.installations.find((inst) => inst.version === project.version);
    if (!match) {
      const installed = this.installations.map((i) => i.version).join(", ") || "none";
      throw new Error(
        `Project '${project.projectName}' requires Unreal Engine ${project.version}, but installed versions are: ${installed}. Refusing silent engine conversion.`,
      );
    }
    return { project, installation: match };
  }

  /**
   * Scaffolds a minimal, native, zero-lock-in Unreal Engine `.uproject` inside `pathBroker`.
   */
  createMinimalProject(input: {
    pathBroker: SafePathBroker;
    projectName: string;
    engineVersion: string;
  }): UProjectDescriptor {
    if (!/^[A-Za-z][A-Za-z0-9_]{1,48}$/.test(input.projectName)) {
      throw new Error(`Invalid Unreal project name: '${input.projectName}'.`);
    }
    const relFile = `${input.projectName}.uproject`;
    const uprojectPath = input.pathBroker.resolveRelative(relFile);
    const content = {
      FileVersion: 3,
      EngineAssociation: input.engineVersion,
      Category: "",
      Description: `Zoawu native Unreal project (${input.projectName})`,
      Plugins: [
        { Name: "PythonScriptPlugin", Enabled: true },
        { Name: "Interchange", Enabled: true },
        { Name: "MetaHumanCharacter", Enabled: true, Optional: true },
        { Name: "HairStrands", Enabled: true },
        // On by itself, and it writes a token into the settings.
        { Name: "AndroidFileServer", Enabled: false },
      ],
    };
    writeFileAtomicSync(uprojectPath, `${JSON.stringify(content, null, 2)}\n`);
    mkdirSync(input.pathBroker.resolveRelative("Content/Zoawu"), { recursive: true });
    cpSync(path.join(GAME_TEMPLATE, "Config"), input.pathBroker.resolveRelative("Config"), { recursive: true, force: false });
    return readUProject(input.pathBroker.canonicalRoot);
  }

  /**
   * Somebody who can walk, run and jump, seen over the shoulder: the character that comes with the engine.
   * Copied from the installed engine into the project, where it may be used but not handed on by itself.
   */
  bringPlayer(pathBroker: SafePathBroker): void {
    const templates = path.join(this.resolveInstallationForProject(pathBroker.canonicalRoot).installation.rootDir, "Templates");
    const packs = path.join(templates, "TemplateResources", "High");
    for (const [from, to] of [
      [path.join(templates, "TP_ThirdPersonBP", "Content", "ThirdPerson", "Blueprints"), "Content/ThirdPerson/Blueprints"],
      ...["Characters", "Input", "LevelPrototyping"].map((pack) => [path.join(packs, pack, "Content"), `Content/${pack}`]),
      [path.join(templates, "TemplateResources", "Standard", "Weapons", "Content", "Pistol"), "Content/Weapons/Pistol"],
    ] as Array<[string, string]>) {
      const target = pathBroker.resolveRelative(to);
      if (existsSync(from) && !existsSync(target)) cpSync(from, target, { recursive: true });
    }
  }

  /**
   * Creates a local checkpoint of `.uproject` and `Config/` before risky mutations.
   */
  createCheckpoint(pathBroker: SafePathBroker, checkpointId: string): string {
    const uproject = readUProject(pathBroker.canonicalRoot);
    const cpRel = `.zoawu-checkpoints/${checkpointId}`;
    const cpDir = pathBroker.resolveRelative(cpRel);
    mkdirSync(cpDir, { recursive: true });
    cpSync(uproject.fullPath, path.join(cpDir, uproject.fileName));
    const configDir = path.join(pathBroker.canonicalRoot, "Config");
    if (existsSync(configDir)) {
      cpSync(configDir, path.join(cpDir, "Config"), { recursive: true });
    }
    return cpRel;
  }

  /**
   * Restores `.uproject` and `Config/` from a previously recorded checkpoint.
   */
  rollbackCheckpoint(pathBroker: SafePathBroker, checkpointId: string): void {
    const cpDir = pathBroker.resolveRelative(`.zoawu-checkpoints/${checkpointId}`);
    if (!existsSync(cpDir)) {
      throw new Error(`Checkpoint not found: ${checkpointId}`);
    }
    const files = readdirSync(cpDir).filter((f) => f.endsWith(".uproject"));
    if (files.length !== 1) {
      throw new Error(`Invalid checkpoint '${checkpointId}': expected 1 .uproject file.`);
    }
    const uprojectFile = files[0]!;
    cpSync(path.join(cpDir, uprojectFile), path.join(pathBroker.canonicalRoot, uprojectFile), {
      force: true,
    });
    const cpConfig = path.join(cpDir, "Config");
    if (existsSync(cpConfig)) {
      const targetConfig = path.join(pathBroker.canonicalRoot, "Config");
      rmSync(targetConfig, { recursive: true, force: true });
      cpSync(cpConfig, targetConfig, { recursive: true });
    }
  }

  /**
   * Stages a validated GLB into the project's Content directory with an import manifest
   * ready for Unreal Interchange/Editor MCP import.
   */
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
        `Asset '${input.assetId}' failed GLB validation before Unreal import.`,
      );
    }
    const dest = input.pathBroker.resolveRelative(input.targetRelativePath);
    writeFileAtomicSync(dest, input.sourceBuffer);
    const nativeReference = `/Game/Zoawu/Imported/${input.assetId}.${input.assetId}`;
    const { createHash } = await import("node:crypto");
    const sourceHash = createHash("sha256").update(input.sourceBuffer).digest("hex");
    return {
      mode: "real",
      nativeReference,
      importedRelativePath: input.targetRelativePath,
      sourceHash,
      validation: inspection,
    };
  }

  /**
   * Compiles all Blueprints headlessly via `UnrealEditor-Cmd -run=CompileAllBlueprints`.
   */
  async compileAndCheck(projectRoot: string, signal?: AbortSignal): Promise<{
    mode: "real";
    passed: boolean;
    errors: string[];
  }> {
    const { project, installation } = this.resolveInstallationForProject(projectRoot);
    const res = await this.runner(
      installation.editorCmdExe,
      [
        project.fullPath,
        "-run=CompileAllBlueprints",
        "-unattended",
        "-nullrhi",
        "-nosplash",
        "-nopause",
        "-stdout",
        "-FullStdOutLogOutput",
      ],
      { cwd: projectRoot, timeoutMs: 1_800_000, ...(signal ? { signal } : {}) },
    );
    const combined = `${res.stdout}\n${res.stderr}`;
    const parsed = parseUnrealBlueprintErrors(combined);
    const passed = res.exitCode === 0 && parsed.errors.length === 0 && parsed.failedToLoad === 0;
    return {
      mode: "real",
      passed,
      errors:
        parsed.errors.length > 0
          ? parsed.errors
          : passed
            ? []
            : [`CompileAllBlueprints exited with code ${res.exitCode}`],
    };
  }

  /**
   * Compiles C++ Editor target via Unreal's Build.bat / Build.sh when C++ modules exist.
   */
  async buildCppEditor(projectRoot: string, signal?: AbortSignal): Promise<{
    built: boolean;
    skipped: boolean;
    errors: string[];
  }> {
    const { project, installation } = this.resolveInstallationForProject(projectRoot);
    if (!project.hasCppModules && !project.hasCppPlugins) {
      return { built: false, skipped: true, errors: [] };
    }
    const platform = process.platform === "win32" ? "Win64" : "Linux";
    const res = await this.runner(
      installation.buildScript,
      [
        project.hasCppModules ? `${project.projectName}Editor` : "UnrealEditor",
        platform,
        "Development",
        `-Project=${project.fullPath}`,
        "-WaitMutex",
      ],
      { cwd: projectRoot, timeoutMs: 1_800_000, signal },
    );
    const errors = parseUnrealCppErrors(`${res.stdout}\n${res.stderr}`);
    return {
      built: res.exitCode === 0 && errors.length === 0,
      skipped: false,
      errors:
        errors.length > 0
          ? errors
          : res.exitCode === 0
            ? []
            : [`Build script exited with code ${res.exitCode}`],
    };
  }

  /**
   * Packages a standalone Windows x64 build via RunUAT BuildCookRun into a safe project-scoped directory: the game to hand on
   * (Shipping), and beside it the same game with a log (Development), so that what is handed on can be tried first.
   * Without `release` only the one with a log is made: what may not be handed on has no build to hand on.
   */
  async packageWindowsBuild(input: {
    pathBroker: SafePathBroker;
    archiveRelativeDir: string;
    release?: boolean;
    signal?: AbortSignal | undefined;
  }): Promise<{ passed: boolean; archiveDir: string; exitCode: number; outputTail: string }> {
    const { project, installation } = this.resolveInstallationForProject(
      input.pathBroker.canonicalRoot,
    );
    const archiveDir = input.pathBroker.resolveRelative(input.archiveRelativeDir);
    mkdirSync(archiveDir, { recursive: true });
    // The cook takes some 14 GB, and each core that it may use up to 2 more. All cores of a laptop would fill its memory.
    const cores = Math.max(2, Math.min(os.cpus().length, Math.floor((os.totalmem() / 2 ** 30 - 14) / 2)));
    const res = await this.runner(
      installation.runUatScript,
      [
        "BuildCookRun",
        `-project=${project.fullPath}`,
        "-noP4",
        "-platform=Win64",
        `-clientconfig=Development${input.release === false ? "" : "+Shipping"}`,
        "-nodebuginfo",
        "-utf8output",
        "-cook",
        `-additionalcookeroptions=-corelimit=${cores}`,
        "-build",
        "-stage",
        "-pak",
        "-archive",
        `-archivedirectory=${archiveDir}`,
      ],
      { cwd: input.pathBroker.canonicalRoot, timeoutMs: 4 * 3_600_000, signal: input.signal },
    );
    const combined = `${res.stdout}\n${res.stderr}`;
    return {
      passed: res.exitCode === 0,
      archiveDir,
      exitCode: res.exitCode,
      outputTail: combined.trim().split(/\r?\n/).slice(-30).join("\n"),
    };
  }

  /**
   * Probes local loopback Unreal Editor MCP server (Epic UE 5.8+ official or MIT funplay-unreal-mcp).
   * Strictly rejects non-loopback hosts and keeps raw `execute_python` blocked by default.
   */
  async probeMcpEndpoint(options: {
    port?: number;
    path?: string;
    token?: string;
  } = {}): Promise<UnrealMcpProbeResult> {
    const port = options.port ?? 8000;
    const endpointPath = options.path ?? "/mcp";
    const url = `http://127.0.0.1:${port}${endpointPath}`;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (options.token) {
      headers.authorization = `Bearer ${options.token}`;
    }

    try {
      const response = await this.fetchFn(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      const bridgeKind: UnrealMcpProbeResult["bridgeKind"] =
        port === 8765 || options.token ? "funplay-unreal-mcp" : "epic-official-mcp";
      return {
        running: response.status >= 200 && response.status < 500,
        url,
        bridgeKind,
        blockedCapabilities: ["execute_python"],
        detail: `Loopback MCP server responded with HTTP ${response.status} (execute_python blocked by Zoawu policy).`,
      };
    } catch (err) {
      return {
        running: false,
        url,
        bridgeKind: "none",
        blockedCapabilities: ["execute_python"],
        detail: `No Unreal Editor MCP server listening on ${url}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
