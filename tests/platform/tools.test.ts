import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chooseTools, readGame, ZoawuEngine } from "@zoawu/core";
import type { Tool } from "@zoawu/engine-adapters";
import { freeFolder, startLocalDaemon } from "@zoawu/local-daemon";
import { MINDS } from "@zoawu/engine-adapters";
import { MindProvider } from "@zoawu/providers";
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
  });
});

describe("connected tools", () => {
  async function studio(answer: string) {
    const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-tools-"));
    const engine = new ZoawuEngine({ dbPath: path.join(home, "z.db"), artifactsDir: path.join(home, "a"), offlineMode: false });
    const claude: Tool = { id: "claude", name: "Claude", group: "mind", does: "Reads.", get: "https://claude.com", sends: "The brief", probe: async () => ({ state: "ready" }) };
    const services = testServices(engine, home, [claude]);
    const asked: string[] = [];
    services.providers.register(
      new MindProvider(MINDS.find((m) => m.tool === "claude")!, async (_mind, prompt) => {
        asked.push(prompt);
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
    return { home, call, asked };
  }
  const reading = { kind: "Third-person action", view: "third", space: "open", people: 3, realism: 3, speech: 2, film: 2, combat: 3 };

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
});
