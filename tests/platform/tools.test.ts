import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asksForRoom, chooseTools, readGame, ZoawuEngine } from "@zoawu/core";
import { MINDS, withoutPaidKeys, type Mind, type TokenUse, type Tool } from "@zoawu/engine-adapters";
import { freeFolder, startLocalDaemon } from "@zoawu/local-daemon";
import { allAsked, askMind, loadForgeKits, LocalLlmProvider, MindProvider, onlyGiven } from "@zoawu/providers";
import { SitePlanSchema } from "@zoawu/contracts";
import { SKILLS, skillTools } from "../../services/local-daemon/src/arcade/skills.js";
import { askJson } from "../../services/local-daemon/src/runtime/minds.js";
import { Tools } from "../../services/local-daemon/src/runtime/tools.js";
import { testServices } from "../support/doubles.js";

const ready = (...ids: string[]) => ids.map((id) => ({ id, state: "ready" as const }));
const AGENT = "A field agent follows a courier through a harbour city in the rain. Third person, realistic, with a pistol and acted scenes.";
const ROOM = "A flooded submarine. Turn two valves and escape through the door within 3 minutes.";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

describe("tool set", () => {
  const pickOf = (brief: string, tools: Parameters<typeof chooseTools>[1], wanted = {}) =>
    Object.fromEntries(chooseTools(readGame(brief), tools, wanted).map((p) => [p.craft, p.tool]));

  it("picks lifelike people and Unreal for a film-like game, and Unity for one room", () => {
    const all = ready("unreal", "unity", "metahuman", "claude", "blender", "polyhaven", "voice", "ace-step", "ffmpeg");
    expect(pickOf(AGENT, all)).toMatchObject({ engine: "unreal", people: "metahuman", writing: "claude", props: "polyhaven", light: "polyhaven", voice: "voice", music: "ace-step" });
    expect(pickOf(ROOM, all)).toMatchObject({ engine: "unity", writing: "claude", props: "blender" });
    expect(pickOf(ROOM, all)).not.toHaveProperty("people");
    expect(pickOf(ROOM, all)).not.toHaveProperty("music");
  });

  it("goes by what the computer has, says what would be better, and keeps to a person's choice", () => {
    const [engine] = chooseTools(readGame(AGENT), ready("unity"));
    expect(engine).toMatchObject({ tool: "unity", state: "ready", better: "unreal" });
    expect(pickOf(AGENT, ready("unity"))).not.toHaveProperty("people"); // no engine here that could show them
    expect(pickOf(AGENT, ready("unreal", "unity"), { engine: "unity" }).engine).toBe("unity");
    expect(chooseTools(readGame(ROOM), [])[0]).toMatchObject({ tool: "unity", state: "missing" });
  });

  it("reads Turkish briefs too", () => {
    expect(readGame("Yağmurlu bir liman şehrinde tabancalı bir ajan. Üçüncü şahıs, gerçekçi, sinematik.")).toMatchObject({
      view: "third",
      space: "open",
      people: 3,
      realism: 3,
      combat: 3,
    });
    expect(readGame("Adada bir suikast: hedefe sessizce ulaş.")).toMatchObject({ people: 2, combat: 2 });
  });

  it("takes a light game for what it is, on whatever it is played, and never a tale for one", () => {
    const all = ready("unreal", "unity", "web", "metahuman", "claude", "blender", "polyhaven", "voice", "ace-step", "ffmpeg");
    for (const brief of ["A 2D platformer with a fox", "Hypercasual bir oyun yap", "Telefon oyunu: şeker eşleştirme", "Endless runner in a neon city", "Kule savunma oyunu", "Telefon için şeker eşleştirme", "Telefon için tek dokunuşluk kuş oyunu", "a bird game for phones", "a word game for phones", "Piksel bir uzay oyunu", "A calm puzzle"]) {
      expect(readGame(brief), brief).toMatchObject({ light: 3, people: 0 });
      expect(pickOf(brief, all), brief).toEqual({ engine: "web", writing: "claude" });
    }
    for (const brief of [AGENT, ROOM, "She answers the phone in an endless storm, realistic", "Gerçekçi bir ajan mobil bir üsse sızar", "Hitman on an island"]) {
      expect(readGame(brief).light, brief).toBe(0);
      expect(pickOf(brief, all).engine, brief).not.toBe("web");
    }
    expect(pickOf("Hitman on an island", all, { engine: "web" })).toMatchObject({ engine: "web", writing: "claude" });
  });

  it("never sends open country to the engine that builds one closed room", () => {
    for (const brief of ["Açık dünya, araba kullanmalı bir oyun", "Drive through a desert"]) expect(pickOf(brief, ready("unreal", "unity")).engine, brief).toBe("unreal");
  });

  it("tells a closed room with valves from everything else", () => {
    const kits = loadForgeKits();
    expect([ROOM, AGENT, "Bir otelde hedefi bul ve kapıdan kaç."].map((brief) => asksForRoom(brief, kits))).toEqual([true, false, false]);
  });

  it("hands pictures to each mind in the way that it takes them", () => {
    const [claude, codex] = ["claude", "codex"].map((tool) => MINDS.find((m) => m.tool === tool)!);
    const ask = { schema: "{}", schemaFile: "s", answerFile: "a" };
    expect(claude!.args(ask)).not.toContain("--input-format");
    expect(claude!.args({ ...ask, pictures: ["p.jpg"] })).toContain("--input-format");
    expect(JSON.parse(claude!.input!("What is it?", [Buffer.from("x")])).message.content).toMatchObject([{ type: "image", source: { data: "eA==" } }, { text: "What is it?" }]);
    expect(codex!.args({ ...ask, pictures: ["p.jpg"] })).toContain("--image=p.jpg");
    expect(claude!.args({ ...ask, model: "one" }).join(" ")).toContain("--model one");
    expect(codex!.args({ ...ask, model: "one" }).join(" ")).toContain("-m one -c model_reasoning_effort=medium");
    expect(codex!.args({ ...ask, quick: true }).join(" ")).toContain("model_reasoning_effort=low");
    expect([...claude!.args(ask), ...codex!.args(ask)]).not.toContain("-m");
  });
});

describe("skills for light games", () => {
  it("are on until their owner turns one off, and leave what was allowed as it is", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-skills-"));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const online: Tool = { id: "claude", name: "Claude", group: "mind", does: "Reads.", get: "https://claude.com", sends: "The brief", probe: async () => ({ state: "ready" }) };
    const fresh = () => new Tools(home, [online, ...skillTools()]);
    const stateOf = async (id: string) => (await fresh().list()).find((t) => t.id === id)?.state;
    expect(fresh().skills()).toEqual(SKILLS);
    expect([await stateOf("claude"), await stateOf("skill-camera")]).toEqual(["off", "ready"]);

    await fresh().allow("claude", true);
    const after = await fresh().allow("skill-camera", false);
    expect(after.find((t) => t.id === "skill-camera")).toMatchObject({ group: "skill", state: "off", note: expect.stringContaining("Apache-2.0") });
    expect(fresh().skills().map(({ id }) => id)).toEqual(SKILLS.map(({ id }) => id).filter((id) => id !== "skill-camera"));
    expect([...fresh().allowed()]).toEqual(["claude"]); // a skill is no consent

    await fresh().allow("claude", false);
    expect([await stateOf("claude"), await stateOf("skill-camera")]).toEqual(["off", "off"]);
    await fresh().allow("skill-camera", true);
    expect(fresh().skills()).toEqual(SKILLS);
  });
});

describe("connected tools", () => {
  async function studio(answer: string, used?: TokenUse) {
    const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-tools-"));
    const engine = new ZoawuEngine({ dbPath: path.join(home, "z.db"), artifactsDir: path.join(home, "a"), offlineMode: false });
    const claude: Tool = { id: "claude", name: "Claude", group: "mind", does: "Reads.", get: "https://claude.com", sends: "The brief", probe: async () => ({ state: "ready" }) };
    const services = testServices(engine, home, [claude]);
    const asked: string[] = [];
    services.providers.register(
      new MindProvider(MINDS.find((m) => m.tool === "claude")!, async (_mind, prompt, _schema, heard) => {
        asked.push(prompt);
        if (used) heard?.used?.(used);
        return answer;
      }),
    );
    const daemon = await startLocalDaemon({ homeDir: home, engine, services });
    cleanups.push(async () => {
      await daemon.close();
      engine.close();
      rmSync(home, { recursive: true, force: true });
    });
    const call = async (method: string, route: string, body?: unknown) => {
      const res = await fetch(`${daemon.url}/v1${route}`, {
        method,
        headers: { authorization: `Bearer ${daemon.token}` },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    return { home, call, asked, engine, services };
  }
  const reading = { kind: "Third-person action", view: "third", space: "open", people: 3, realism: 3, speech: 2, film: 2, combat: 3 };

  it("counts what the minds of a project took, also when the answer was of no use", async () => {
    const told = await studio("no answer at all", { input: 1200, cached: 1000, output: 300 });
    await told.call("POST", "/tools/claude/allow", { on: true });
    const project = told.engine.createProject({ name: "Count", root_path: path.join(told.home, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "hybrid-consent", budget: { currency: "USD", max_micros: 0 } });
    const ask = () => askJson(told.services, { tool: "claude" }, { project, prompt: "hi", schema: SitePlanSchema });
    await expect(ask()).rejects.toThrow(/no usable answer/);
    await expect(ask()).rejects.toThrow();
    told.engine.noteTokens(project.project_id, { tool: "codex" });
    const sum = { asked: 3, untold: 1, input: 2400, cached: 2000, output: 600 };
    expect((await told.call("GET", `/projects/${project.project_id}`)).body.tokens).toEqual(sum);
    expect(told.engine.exportAuditReport(project.project_id).tokens).toEqual(sum);
  });

  it("reads what a question took out of what each program prints", () => {
    const [claude, codex] = ["claude", "codex"].map((tool) => MINDS.find((m) => m.tool === tool)!);
    expect(claude!.used!(`{"type":"system"}\n${JSON.stringify({ type: "result", is_error: true, usage: { input_tokens: 4, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 50 } })}\n`)).toEqual({ input: 1004, cached: 900, output: 50 });
    expect(codex!.used!(`{"type":"turn.started"}\n${JSON.stringify({ type: "turn.completed", usage: { input_tokens: 700, cached_input_tokens: 600, output_tokens: 20 } })}\n`)).toEqual({ input: 700, cached: 600, output: 20 });
    for (const mind of [claude!, codex!]) expect(mind.used!("it stopped")).toBeUndefined();
  });

  it("hears a local model while it writes, and says what is wrong when it cannot", async () => {
    const ask = (answer: () => Promise<Response>, more: object = {}) => new LocalLlmProvider({ fetchFn: async (url) => (String(url).endsWith("/api/show") ? Response.json({ license: "MIT License" }) : answer()) })
      .submit({ projectId: "p", taskId: "t", idempotencyKey: "k", capability: "gdd_draft", accessMode: "LOCAL", params: { prompt: "hi" }, ...more });
    const heard: string[] = [], used: unknown[] = [];
    // The pieces of a line do not have to come together, nor those of a letter.
    const bytes = Buffer.from([{ response: '{"a":' }, { response: '"ğ"}' }, { response: "", done: true, prompt_eval_count: 30, eval_count: 7 }].map((part) => JSON.stringify(part)).join("\n"));
    const stream = new ReadableStream({ start(to) { for (const byte of bytes) to.enqueue(Uint8Array.of(byte)); to.close(); } });
    await ask(async () => new Response(stream), { heard: (soFar: string) => heard.push(soFar), used: (tokens: unknown) => used.push(tokens) });
    expect([heard, used]).toEqual([['{"a":', '{"a":"ğ"}'], [{ input: 30, cached: 0, output: 7 }]]);
    await expect(ask(async () => { throw new TypeError("fetch failed"); })).rejects.toMatchObject({ kind: "transient", message: expect.stringContaining("Ollama does not answer") });
    await expect(ask(async () => new Response('{"error":"model requires more system memory"}', { status: 500 }))).rejects.toThrow(/memory .* is full/);
    await expect(ask(async () => Response.json({ error: "CUDA error: out of memory" }))).rejects.toThrow(/memory .* is full/);
    const end = new AbortController();
    end.abort(new Error("Stopped."));
    await expect(ask(async () => { throw new TypeError("aborted"); }, { signal: end.signal })).rejects.toThrow("Stopped.");
  });

  it("asks an online tool only after the person turned it on", async () => {
    const { home, call, asked } = await studio(JSON.stringify({ title: "Cold Water", ...reading }));
    expect((await call("GET", "/tools")).body.tools).toMatchObject([{ id: "claude", state: "off", sends: "The brief" }]);
    const refused = await call("POST", "/read", { brief: AGENT, tool: "claude" });
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "TOOL_OFF" } } });
    expect(asked).toEqual([]);

    expect((await call("POST", "/tools/claude/allow", { on: true })).body.tools[0].state).toBe("ready");
    expect(JSON.parse(readFileSync(path.join(home, "tools.json"), "utf8"))).toEqual({ allowed: ["claude"] });
    const read = await call("POST", "/read", { brief: AGENT, tool: "claude" });
    expect(read.body).toMatchObject({ title: "Cold Water", reading });
    expect(asked).toHaveLength(1);
  });

  it("counts as off when nobody can read what was allowed, and can be turned on again", async () => {
    const { home, call } = await studio("{}");
    writeFileSync(path.join(home, "tools.json"), "{");
    expect((await call("GET", "/tools")).body.tools[0].state).toBe("off");
    expect((await call("POST", "/tools/claude/allow", { on: true })).body.tools[0].state).toBe("ready");
  });

  it("never asks it for a game that stays on this computer", async () => {
    const { home, call, asked } = await studio("{}");
    await call("POST", "/tools/claude/allow", { on: true });
    const { body } = await call("POST", "/projects/create", {
      name: "Rain",
      root_path: path.join(home, "rain"),
      brief: AGENT,
      toolset: { reading, picks: { engine: "unreal" } },
    });
    const route = `/projects/${body.project.project_id}`;
    expect((await call("GET", route)).body).toMatchObject({ brief: AGENT, toolset: { picks: { engine: "unreal" } }, project: { privacy: "local-only" } });
    expect((await call("POST", `${route}/plan/draft`, { brief: AGENT, tool: "claude" })).body.error.code).toBe("PROJECT_LOCAL");
    expect(asked).toEqual([]);

    await call("PUT", route, { privacy: "hybrid-consent" });
    expect((await call("POST", `${route}/plan/draft`, { brief: AGENT, tool: "claude" })).body.error.message).toMatch(/Claude gave no usable answer/);
    expect(asked).toHaveLength(1);
  });

  it("gives every new game a folder of its own", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-folders-"));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    expect(freeFolder('Cold: "Water"?', home)).toBe(path.join(home, "Zoawu Games", "Cold Water"));
    expect(freeFolder("..", home)).toBe(path.join(home, "Zoawu Games", "New game"));
  });

  it("never reuses an empty or registered game folder, while still opening existing shared folders", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-folders-dup-"));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const first = path.join(home, "Zoawu Games", "Arcade");
    mkdirSync(first, { recursive: true });
    expect(freeFolder("Arcade", home)).toBe(path.join(home, "Zoawu Games", "Arcade 2"));
    expect(freeFolder("Arcade", home, [path.join(home, "Zoawu Games", "Arcade 2")])).toBe(path.join(home, "Zoawu Games", "Arcade 3"));

    const { call } = await studio("{}");
    const sameRoot = path.join(home, "shared-root");
    const created = await call("POST", "/projects/create", { name: "Arcade", root_path: sameRoot, engine: { id: "web", version: "1" } });
    expect(created.status).toBe(201);
    const clash = await call("POST", "/projects/create", { name: "Arcade Again", root_path: sameRoot, engine: { id: "web", version: "1" } });
    expect(clash).toMatchObject({ status: 409, body: { error: { code: "PROJECT_FOLDER_TAKEN" } } });

    // Existing databases that already have two projects on one folder must still open.
    const dbPath = path.join(home, "legacy.db");
    const artifactsDir = path.join(home, "legacy-artifacts");
    const legacy = new ZoawuEngine({ dbPath, artifactsDir, offlineMode: true });
    const legacyRoot = path.join(home, "legacy-game");
    const p1 = legacy.createProject({
      name: "Legacy 1",
      root_path: legacyRoot,
      engine: { id: "web", version: "1" },
      target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
      privacy: "local-only",
      budget: { currency: "USD", max_micros: 0 },
    });
    const now = new Date().toISOString();
    legacy.zdb.db
      .prepare(
        `INSERT INTO projects (project_id, name, revision, engine_id, engine_version, target_json, root_handle, local_root_path, privacy, budget_currency, budget_max_micros, gdd_revision, style_revision, created_at, updated_at)
         VALUES (?, ?, 1, 'web', '1', ?, ?, ?, 'local-only', 'USD', 0, 0, 0, ?, ?)`,
      )
      .run("proj_legacy_2", "Legacy 2", JSON.stringify(p1.target), "root_legacy_2", legacy.getProjectRootPath(p1.project_id), now, now);
    legacy.close();

    const reopened = new ZoawuEngine({ dbPath, artifactsDir, offlineMode: true });
    cleanups.push(() => reopened.close());
    expect(reopened.listProjects().map((p) => p.project_id).sort()).toEqual([p1.project_id, "proj_legacy_2"].sort());
    expect(reopened.getProjectPathBroker("proj_legacy_2").canonicalRoot).toBe(reopened.getProjectPathBroker(p1.project_id).canonicalRoot);
  });

  it("asks a service that wants every field for null instead, and takes it out of the answer again", () => {
    const text = { type: "string" }, number = { type: "number" };
    const words = { type: "object", properties: { play: text, next: text }, required: ["play"], additionalProperties: false };
    const schema = {
      type: "object",
      properties: {
        title: text, levels: number, note: { anyOf: [text, { type: "null" }] },
        design: { anyOf: [{ type: "object", properties: { words, required: text } }, { type: "null" }] },
        sounds: { type: "array", items: { type: "object", properties: { id: text, seconds: number }, required: ["id"] } },
      },
      required: ["title", "note", "design"],
    };
    const missing = (at: unknown): boolean => typeof at === "object" && at !== null && (("properties" in at && Object.keys(at.properties as object).some((key) => !(at as { required?: string[] }).required?.includes(key))) || Object.values(at).some(missing));
    expect(missing(schema)).toBe(true);
    expect(missing(allAsked(schema))).toBe(false);
    expect(onlyGiven({ title: "A", levels: null, note: null, design: { words: { play: "Go", next: null }, required: null }, sounds: [{ id: "a", seconds: null }, { id: "b", seconds: 1 }] }, schema))
      .toEqual({ title: "A", note: null, design: { words: { play: "Go" } }, sounds: [{ id: "a" }, { id: "b", seconds: 1 }] });
    expect(onlyGiven({ title: "A", note: "x", design: null }, schema)).toEqual({ title: "A", note: "x", design: null });
  });

  it("strips cloud-billing and custom base-URL env vars, requires a subscription on Claude, and blocks askMind when not signed in", async () => {
    const vars = [
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
      "ANTHROPIC_FOUNDRY_API_KEY",
      "ANTHROPIC_BASE_URL",
      "OPENAI_BASE_URL",
    ] as const;
    const saved = Object.fromEntries(vars.map((k) => [k, process.env[k]]));
    const savedPath = process.env.PATH;
    try {
      for (const k of vars) process.env[k] = "1";
      const cleaned = withoutPaidKeys();
      for (const k of vars) expect(cleaned[k]).toBeUndefined();

      const claude = MINDS.find((m) => m.tool === "claude")!;
      const statusCall = (payload: unknown) => ({ exe: process.execPath, args: ["-e", `console.log(${JSON.stringify(JSON.stringify(payload))})`] });
      expect(await claude.signedIn(statusCall({ loggedIn: true }))).toEqual({ yes: false });
      expect(await claude.signedIn(statusCall({ loggedIn: true, subscriptionType: "  " }))).toEqual({ yes: false });
      expect(await claude.signedIn(statusCall({ loggedIn: true, subscriptionType: "max" }))).toEqual({ yes: true, plan: "max" });

      process.env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${savedPath ?? ""}`;
      let invoked = false;
      const unsigned: Mind = {
        tool: "fake",
        program: path.basename(process.execPath, ".exe"),
        signedIn: async () => ({ yes: false }),
        args: () => {
          invoked = true;
          return ["-e", "console.log('{}')"];
        },
        answer: (out) => out,
        login: "fake login",
      };
      await expect(askMind(unsigned, "hi", {})).rejects.toMatchObject({ kind: "auth" });
      expect(invoked).toBe(false);
    } finally {
      for (const k of vars) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
    }
  });

  it("rejects failed CLI exits and Claude is_error results in askMind", async () => {
    const claude = MINDS.find((m) => m.tool === "claude")!;
    expect(claude.answer(JSON.stringify({ type: "result", is_error: true, result: '{"ok":true}' }), "")).toBe("");

    const savedPath = process.env.PATH;
    try {
      process.env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${savedPath ?? ""}`;
      const program = path.basename(process.execPath, ".exe");

      const failedWithFile: Mind = {
        tool: "codex-fail",
        program,
        signedIn: async () => ({ yes: true }),
        args: ({ answerFile }) => [
          "-e",
          `require("fs").writeFileSync(${JSON.stringify(answerFile)}, '{"ok":true}'); process.exit(1);`,
        ],
        answer: (_printed, written) => written,
        login: "codex login",
      };
      await expect(askMind(failedWithFile, "hi", {})).rejects.toMatchObject({ kind: "transient" });

      const claudeError: Mind = {
        ...claude,
        program,
        signedIn: async () => ({ yes: true, plan: "max" }),
        args: () => [
          "-e",
          `console.log(${JSON.stringify(JSON.stringify({ type: "result", is_error: true, result: "503 overloaded" }))})`,
        ],
      };
      await expect(askMind(claudeError, "hi", {})).rejects.toMatchObject({ kind: "transient" });
    } finally {
      if (savedPath === undefined) delete process.env.PATH;
      else process.env.PATH = savedPath;
    }
  });
});
