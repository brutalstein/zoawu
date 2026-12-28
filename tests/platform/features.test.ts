import { describe, expect, it } from "vitest";
import { chooseTools, FEATURES, lacking, leaveOut, readFeatures, readGame, tellLacking } from "@zoawu/core";
import { turnPrompt } from "../../services/local-daemon/src/plan/talk.js";

const ready = (...ids: string[]) => ids.map((id) => ({ id, state: "ready" as const }));
const asked = (brief: string) => readFeatures(brief, readGame(brief)).map((f) => f.id);
const engine = (brief: string, tools = ready("unreal", "unity", "web", "claude", "metahuman"), wanted = {}) => {
  const reading = readGame(brief);
  return chooseTools(reading, tools, wanted, readFeatures(brief, reading)).find((p) => p.craft === "engine");
};

describe("what a brief asks for", () => {
  it.each([
    ["A co-op heist for two players", "online"],
    ["Arkadaşlarla birlikte oynanan çok oyunculu bir savaş", "online"],
    ["Araba yarışı oyunu", "drive"],
    ["A car chase through the harbour", "drive"],
    ["A souls-like with sword fights", "melee"],
    ["Kılıç dövüşü olan bir oyun", "melee"],
    ["A survival game with crafting", "build"],
    ["An RPG with a skill tree", "levels"],
    ["A cabin on a snowy mountain", "cold"],
    ["Karlı bir dağda görev", "cold"],
    ["Bir şehirde geçen ajan oyunu", "cold"],
    ["A game for PlayStation", "console"],
    ["Sanal gerçeklik oyunu", "vr"],
    ["An iPhone game", "ios"],
    ["Telefon oyunu", "phone"],
    ["A runner with a leaderboard", "shop"],
  ])("hears it in %s", (brief, id) => expect(asked(brief)).toContain(id));

  it.each([
    ["A stealth mission without vehicles, no multiplayer", ["drive", "online"]],
    ["Çok oyunculu olmasın, tek kişilik", ["online"]],
    ["Araba sürme yok, sadece yürüyerek", ["drive"]],
    ["He answers the phone booth on the pier", ["phone"]],
    ["Guards drive him out of the villa", ["drive"]],
    ["Kar verdi ve kaçtı", ["cold"]],
    ["The hero fades into the shadows and reads a note", ["shop"]],
  ])("is not misled by %s", (brief, ids) => {
    for (const id of ids) expect(asked(brief)).not.toContain(id);
  });

  it("has each thing once and always says what comes nearest", () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length);
    for (const f of FEATURES) expect(f.instead.length, f.id).toBeGreaterThan(5);
  });
});

describe("choosing by what an engine can do", () => {
  it("takes no engine that lacks a hard part, even when it is the only one installed", () => {
    const agent = "A field agent on an island. Third person, realistic, with a pistol and acted scenes.";
    expect(engine(agent, ready("unity"))).toMatchObject({ tool: "unreal", state: "missing" });
    expect(engine("A puzzle for Android phones")).toMatchObject({ tool: "web" });
  });

  it("keeps to a person's own choice and still says what will be missing", () => {
    const brief = "A puzzle for Android phones";
    expect(engine(brief, undefined, { engine: "unity" })?.tool).toBe("unity");
    expect(tellLacking(lacking(readFeatures(brief), "unity"))).toContain("running on a phone");
  });

  it("names what no engine has and offers the nearest, instead of making something else in silence", () => {
    const text = tellLacking(lacking(readFeatures("A multiplayer stealth game on an island"), "unreal"));
    expect(text).toBe("Not possible yet: playing together. It is made for one player.");
    expect(tellLacking([])).toBe("");
  });

  it("tells the writer what to leave out, and nothing when there is nothing", () => {
    expect(leaveOut("A co-op mission on an island", "unreal")).toContain("cannot have: playing together");
    expect(leaveOut("A quiet mission on an island", "unreal")).toBe("");
  });

  it("is told to whoever talks the game over, also when it only comes up in the talk", () => {
    const box = { engine: "unreal", missing: {}, crafts: [], holds: { places: [], people: [], scenes: [], missions: [], models: [] } };
    const told = (ask: string, ...said: string[]) => turnPrompt(box as never, { wish: { ask } as never, said: [ask, ...said].map((text) => ({ who: "you", text })) as never, enough: false, rounds: 1, understood: null });
    expect(told("A co-op mission")).toContain("Not possible yet:");
    expect(told("A mission on an island", "I want to play it in co-op")).toContain("Not possible yet:");
    expect(told("A quiet mission on an island")).not.toContain("Not possible yet:");
  });
});
