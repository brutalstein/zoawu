import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ToolGroup, ToolState, ToolStatus } from "@zoawu/contracts";
import { findAndroid } from "./android.js";
import { discoverBlenderExecutable } from "./blender-adapter.js";
import { discoverUnityInstallations } from "./unity-adapter.js";
import { discoverUnrealInstallations } from "./unreal-adapter.js";

interface Probe {
  state: ToolState;
  version?: string;
  note?: string;
}
/** One program or service of this computer. `packages/core/src/orchestration/toolset.ts` says which game it suits. */
export interface Tool {
  id: string;
  name: string;
  group: ToolGroup;
  does: string;
  get: string;
  sends?: string;
  probe(): Promise<Probe>;
  /** Brings a tool that is `stopped` or waits for `sign_in` to life. The person sees the tool's own window. */
  start?: { label: string; run(): void };
  /** The commands that bring the program and take it off again, each in a window of its own where the person confirms. */
  installer?: { get: string; remove: string | (() => string); removal?: string };
  /** Where it lies, to say how much room it takes. */
  folder?(): string | undefined;
}

export const OLLAMA = "http://127.0.0.1:11434";
/** The package manager of Windows. It asks before it changes anything, and shows whose program it is. */
const winget = (id: string) => ({ get: `winget install --id ${id} -e`, remove: `winget uninstall --id ${id} -e` });

/** The full path of a program on the PATH, without asking a shell. */
export function findProgram(name: string): string | undefined {
  const files = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    for (const file of dir ? files : []) if (existsSync(path.join(dir, file))) return path.join(dir, file);
  }
  return undefined;
}

/** How to call a program: npm puts a script in front of its own, which needs a shell; this goes around it. */
export function launch(name: string, script?: string): { exe: string; args: string[] } | undefined {
  const found = findProgram(name);
  if (!found) return undefined;
  if (!found.endsWith(".cmd")) return { exe: found, args: [] };
  const file = script && path.join(path.dirname(found), "node_modules", script);
  return file && existsSync(file) ? { exe: process.execPath, args: [file] } : undefined;
}

export function run(
  { exe, args }: { exe: string; args: string[] },
  more: string[],
  { timeoutMs = 15_000, input = "", cwd, env, heard, signal }: { timeoutMs?: number; input?: string; cwd?: string; env?: NodeJS.ProcessEnv; heard?: (printed: string) => void; signal?: AbortSignal | undefined } = {},
): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      exe,
      [...args, ...more],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024, cwd, env: env ?? process.env, signal },
      (error, out, err) => resolve({ ok: !error, out, err: err || error?.message || "" }),
    );
    if (heard) child.stdout?.on("data", heard);
    child.stdin?.on("error", () => undefined); // it may leave before it has read everything
    child.stdin?.end(input);
  });
}

const versionIn = (text: string) => /\d+\.\d+(?:\.\d+)?/.exec(text)?.[0];

/** A window of its own, where the owner signs in to their own account. Nothing of it passes through Zoawu. */
export function terminal(command: string): void {
  if (process.platform !== "win32") throw new Error(`Run '${command}' in a terminal.`);
  spawn("cmd.exe", ["/c", "start", "", "cmd.exe", "/k", command], { detached: true, stdio: "ignore" }).unref();
}

/** The keys that would make a signed-in program charge per use instead of using the subscription. */
const PAID_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "AGY_ADC_AUTH",
];
export function withoutPaidKeys(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !PAID_KEYS.includes(key.toUpperCase())));
}

/** What one question took, as the program itself counts it. `input` holds what came from its cache too. */
export interface TokenUse {
  input: number;
  cached: number;
  output: number;
}
const count = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0);

export interface Mind {
  tool: string;
  program: string;
  script?: string;
  /** Is the owner signed in with a subscription? Reads the program's own answer, never its keys. */
  signedIn(call: { exe: string; args: string[] }): Promise<{ yes: boolean; plan?: string }>;
  /** What to call it with. The question comes in on standard input; `folder` is empty and only for this call. */
  args(ask: { schema: string; schemaFile: string; answerFile: string; /** One of its models by name; else the one that the program itself takes. */ model?: string | undefined; /** Little thought beforehand: somebody is watching. */ quick?: boolean | undefined; /** JPEG files that belong to the question. */ pictures?: readonly string[] }): string[];
  /** What goes in on standard input when there are pictures, for a program that takes them there. Else it is the question alone. */
  input?(prompt: string, pictures: readonly Buffer[]): string;
  /** Its answer as JSON text, from what it printed or wrote. */
  answer(printed: string, written: string): string;
  /** What it took, if the program says so. An answer that failed took something too. */
  used?(printed: string): TokenUse | undefined;
  /** Its service refuses a question whose answer may leave a field out. */
  wantsAll?: true;
  /** What a printed line adds to the answer, for a program that answers piece by piece. */
  adds?(line: string): string;
  login: string;
}

/** Subscriptions that come with a program. Each is asked without tools, files or a memory of the call. */
export const MINDS: Mind[] = [
  {
    tool: "claude",
    program: "claude",
    signedIn: async (call) => {
      const { out } = await run(call, ["auth", "status"], { env: withoutPaidKeys() });
      const status = parsed(out) as { loggedIn?: boolean; subscriptionType?: string } | undefined;
      const plan = typeof status?.subscriptionType === "string" ? status.subscriptionType.trim() : "";
      return { yes: Boolean(status?.loggedIn && plan), ...(plan && { plan }) };
    },
    args: ({ schema, model, quick, pictures }) => ["-p", ...(model ? ["--model", model] : []), ...(quick ? ["--effort", "low"] : []), ...(pictures?.length ? ["--input-format", "stream-json"] : []), "--output-format", "stream-json", "--include-partial-messages", "--verbose", "--json-schema", schema, "--tools", "", "--setting-sources", "", "--no-session-persistence", "--system-prompt", "You plan games. Answer only with the structure asked for."],
    input: (prompt, pictures) => `${JSON.stringify({ type: "user", message: { role: "user", content: [...pictures.map((p) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.toString("base64") } })), { type: "text", text: prompt }] } })}\n`,
    answer: (printed) => {
      const reply = parsed(printed.trimEnd().split("\n").findLast((line) => line.includes('"type":"result"')) ?? "") as { is_error?: boolean; structured_output?: unknown; result?: string } | undefined;
      if (reply?.is_error) return "";
      return reply?.structured_output ? JSON.stringify(reply.structured_output) : (reply?.result ?? "");
    },
    used: (printed) => {
      const { usage } = (parsed(printed.trimEnd().split("\n").findLast((line) => line.includes('"type":"result"')) ?? "") ?? {}) as { usage?: Record<string, unknown> };
      const cached = count(usage?.cache_read_input_tokens);
      return usage && { input: count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + cached, cached, output: count(usage.output_tokens) };
    },
    adds: (line) => (line.includes("input_json_delta") ? ((parsed(line) as { event?: { delta?: { partial_json?: string } } } | undefined)?.event?.delta?.partial_json ?? "") : ""),
    login: "claude auth login",
  },
  {
    tool: "codex",
    program: "codex",
    script: "@openai/codex/bin/codex.js",
    wantsAll: true,
    signedIn: async (call) => {
      const { out, err } = await run(call, ["login", "status"], { env: withoutPaidKeys() });
      return { yes: /logged in using chatgpt/i.test(out + err), plan: "ChatGPT" };
    },
    // Some of its models think little unless they are told to.
    args: ({ schemaFile, answerFile, model, quick, pictures = [] }) => ["exec", ...pictures.map((p) => `--image=${p}`), ...(model ? ["-m", model] : []), "-c", `model_reasoning_effort=${quick ? "low" : "medium"}`, "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "-s", "read-only", "--json", "--output-schema", schemaFile, "-o", answerFile, "-"],
    answer: (_printed, written) => written,
    used: (printed) => {
      const turns = printed.split("\n").flatMap((line) => (line.includes('"turn.completed"') ? [(parsed(line) as { usage?: Record<string, unknown> } | undefined)?.usage] : []));
      const sum = (of: string) => turns.reduce((all, turn) => all + count(turn?.[of]), 0);
      return turns.some(Boolean) ? { input: sum("input_tokens"), cached: sum("cached_input_tokens"), output: sum("output_tokens") } : undefined;
    },
    login: "codex login",
  },
];
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const MIND_NAMES: Record<string, [name: string, get: string]> = {
  claude: ["Claude", "https://claude.com/product/claude-code"],
  codex: ["ChatGPT", "https://developers.openai.com/codex/cli"],
};

const mindTool = (mind: Mind): Tool => {
  const [name, get] = MIND_NAMES[mind.tool]!;
  const call = () => launch(mind.program, mind.script);
  return {
    id: mind.tool,
    name,
    group: "mind",
    does: "Reads your brief, plans the game and writes its script.",
    get,
    sends: `The words of your brief and plan, ${mind.tool === "codex" ? "of what it draws, " : ""}and the files you attach`,
    probe: async () => {
      const program = call();
      if (!program) return { state: "missing" };
      const [version, login] = await Promise.all([run(program, ["--version"]), mind.signedIn(program)]);
      return {
        state: login.yes ? "ready" : "sign_in",
        version: versionIn(version.out),
        ...(login.yes && login.plan && { note: `Uses your ${login.plan} plan. No API key, no extra bill.` }),
      };
    },
    start: { label: "Sign in", run: () => terminal(mind.login) },
  };
};

const androidHome = () => {
  const kit = findAndroid();
  return "missing" in kit ? undefined : path.dirname(path.dirname(kit.tools));
};

/** The daemon's home folder knows where its own programs are. */
export function localTools(program: (id: string) => string | undefined): Tool[] {
  const local = (id: string, name: string, group: ToolGroup, does: string, get: string): Tool => ({
    id, name, group, does, get,
    probe: async () => {
      const note = program(id);
      return note ? { state: "ready", note } : { state: "missing" };
    },
  });
  const unreal = () => discoverUnrealInstallations()[0];
  return [
    ...MINDS.map(mindTool),
    {
      id: "ollama",
      name: "Ollama",
      group: "mind",
      does: "Reads your brief with a model that runs on this computer.",
      get: "https://ollama.com/download",
      installer: winget("Ollama.Ollama"),
      probe: async () => {
        try {
          const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) });
          const { models = [] } = (await res.json()) as { models?: unknown[] };
          return models.length > 0
            ? { state: "ready", note: `${models.length} ${models.length === 1 ? "model" : "models"} installed.` }
            : { state: "stopped", note: "It runs, but has no model yet. Get one with: ollama pull qwen3:8b" };
        } catch {
          return { state: findProgram("ollama") ? "stopped" : "missing" };
        }
      },
      start: {
        label: "Start",
        run: () =>
          spawn(findProgram("ollama") ?? "ollama", ["serve"], {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
            env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" }, // never open to the network
          }).unref(),
      },
    },
    {
      id: "unreal",
      name: "Unreal Engine",
      group: "engine",
      does: "Builds and shows worlds with lifelike people, light and film scenes.",
      get: "https://www.unrealengine.com/download",
      installer: { get: winget("EpicGames.EpicGamesLauncher").get, remove: "start com.epicgames.launcher://ue/library", removal: "Remove in the Epic launcher" },
      folder: () => unreal()?.rootDir,
      probe: async () => {
        const found = unreal();
        return found ? { state: "ready", version: found.version } : { state: "missing" };
      },
    },
    {
      id: "unity",
      name: "Unity",
      group: "engine",
      does: "Builds small rooms with goals, a script and film scenes.",
      get: "https://unity.com/download",
      installer: { get: winget("Unity.UnityHub").get, remove: "start unityhub://", removal: "Remove in Unity Hub" },
      folder: () => discoverUnityInstallations()[0]?.editorDir,
      probe: async () => {
        const [found] = discoverUnityInstallations();
        return found ? { state: "ready", version: found.version } : { state: "missing" };
      },
    },
    {
      id: "web",
      name: "Light games",
      group: "engine",
      does: "Makes 2D, hypercasual and simple 3D games for phones, browsers and computers, with Phaser and three.js.",
      get: "https://phaser.io",
      probe: async () => ({ state: "ready", note: "Comes with Zoawu." }),
    },
    {
      id: "metahuman",
      name: "MetaHuman",
      group: "make",
      does: "Makes the people of the Cast, with faces that speak.",
      get: "https://www.metahuman.com",
      probe: async () => {
        const root = unreal()?.rootDir;
        const content = root && path.join(root, "Engine", "Plugins", "MetaHuman", "MetaHumanCharacter", "Content", "Optional");
        if (!content || !existsSync(content)) {
          return { state: "missing", note: "Add 'MetaHuman Creator Core Data' to Unreal in the Epic launcher, under Options." };
        }
        return { state: "ready", version: unreal()?.version, note: "A new face is rigged by Epic's service, with the Epic account in Unreal." };
      },
    },
    {
      id: "blender",
      name: "Blender",
      group: "make",
      does: "Builds objects to your size, with textures and light versions.",
      get: "https://www.blender.org/download/",
      installer: winget("BlenderFoundation.Blender"),
      folder: () => {
        const { executable } = discoverBlenderExecutable();
        return executable && path.dirname(executable);
      },
      probe: async () => {
        const { executable } = discoverBlenderExecutable();
        return executable ? { state: "ready", version: versionIn(path.basename(path.dirname(executable))) } : { state: "missing" };
      },
    },
    {
      id: "agy",
      name: "Antigravity",
      group: "make",
      does: "Draws the pictures that models are made from, with your Google plan.",
      get: "https://antigravity.google/docs/cli",
      sends: "The words of what it draws",
      probe: async () => {
        const call = launch("agy");
        if (!call) return { state: "missing" };
        const [version, login] = await Promise.all([run(call, ["--version"]), run(call, ["login", "--status"], { env: withoutPaidKeys() })]);
        return { state: login.ok ? "ready" : "sign_in", version: versionIn(version.out), ...(login.ok && { note: "Uses your Google plan. No API key." }) };
      },
      start: { label: "Sign in", run: () => terminal("agy login") },
    },
    local("pictures", "Pictures", "make", "Draws pictures from words on this computer.", "https://github.com/leejet/stable-diffusion.cpp"),
    local("shapes", "Shapes", "make", "Makes a 3D model from a picture or a sentence.", "https://github.com/pwilkin/trellis.cpp"),
    {
      id: "fab",
      name: "Fab",
      group: "library",
      does: "Free ready clothes for people, from Epic's market.",
      get: "https://www.fab.com",
      sends: "The words you look for, and the names of what it downloads",
      probe: async () => ({ state: "ready" }),
    },
    {
      id: "polyhaven",
      name: "Poly Haven",
      group: "library",
      does: "Free scanned objects, grounds and skies for any use.",
      get: "https://polyhaven.com",
      sends: "The names of the things it downloads",
      probe: async () => ({ state: "ready" }),
    },
    {
      id: "ambientcg",
      name: "ambientCG",
      group: "library",
      does: "Two thousand free surfaces for any use.",
      get: "https://ambientcg.com",
      sends: "The names of the things it downloads",
      // Its pictures come apart, and FFmpeg puts them together.
      probe: async () => (findProgram("ffmpeg") ? { state: "ready" } : { state: "missing", detail: "Needs FFmpeg." }),
    },
    local("voice", "Voice studio", "voice", "Records spoken lines in English, in a voice you describe.", "https://github.com/brutalstein/zoawu/tree/main/workers/voice"),
    local("ear", "Speech check", "voice", "Listens to recorded lines and has wrong ones spoken again.", "https://github.com/ggml-org/whisper.cpp/releases"),
    local("effects", "Sound effects", "music", "Makes short sounds from a description.", "https://github.com/0xShug0/audio.cpp"),
    {
      id: "ace-step",
      name: "ACE-Step 1.5",
      group: "music",
      does: "Composes instrumental music for missions on this computer.",
      get: "https://github.com/ace-step/ACE-Step-1.5",
      probe: async () => {
        const name = program("music");
        return name ? { state: "ready", note: name } : { state: "missing" };
      },
    },
    {
      id: "ffmpeg",
      name: "FFmpeg",
      group: "film",
      does: "Puts the pictures and sound of a shot together as a film.",
      get: "https://ffmpeg.org/download.html",
      installer: winget("Gyan.FFmpeg"),
      probe: async () => {
        const exe = findProgram("ffmpeg");
        return exe ? { state: "ready", version: versionIn((await run({ exe, args: [] }, ["-version"])).out) } : { state: "missing" };
      },
    },
    {
      id: "browser",
      name: "Chrome or Edge",
      group: "ship",
      does: "Plays every light game on a phone and a computer before you do.",
      get: "https://www.google.com/chrome/",
      probe: async () => {
        const at = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].flatMap((dir) => (dir ? ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].map((exe) => path.join(dir, exe)) : []));
        return { state: at.some((exe) => existsSync(exe)) || ["google-chrome", "chrome", "msedge"].some(findProgram) ? "ready" : "missing" };
      },
    },
    {
      id: "android",
      name: "Android SDK",
      group: "ship",
      does: "Packs light games as signed apps for Android phones.",
      get: "https://developer.android.com/studio",
      // The SDK is a folder of its own, which stays when Android Studio goes.
      installer: { get: winget("Google.AndroidStudio").get, remove: () => `explorer "${androidHome()}"`, removal: "Show its folder" },
      folder: androidHome,
      probe: async () => {
        const kit = findAndroid();
        return "missing" in kit ? { state: "missing", note: `What is missing: ${kit.missing}. Open Android Studio once after installing it.` } : { state: "ready", version: String(kit.level) };
      },
    },
  ];
}

/** Asks every tool at the same time. `allowed` are the online ones the person has turned on. */
export async function askTools(tools: Tool[], allowed: ReadonlySet<string>): Promise<ToolStatus[]> {
  return Promise.all(
    tools.map(async ({ id, name, group, does, get, sends, probe, start, installer }) => {
      const found = await probe().catch((err: unknown): Probe => ({ state: "stopped", note: err instanceof Error ? err.message : String(err) }));
      const state = found.state === "ready" && sends && !allowed.has(id) ? "off" : found.state;
      return {
        id,
        name,
        group,
        does,
        get,
        ...found,
        ...(sends && { sends }),
        ...(start && (state === "stopped" || state === "sign_in") && { action: start.label }),
        ...(process.platform === "win32" && installer && (state === "missing" ? { action: "Install" } : { removal: installer.removal ?? "Remove" })),
        state,
      };
    }),
  );
}
