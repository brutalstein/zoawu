import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkMission, chooseMoves, chooseSounds, stageMission, type MoveBook, type SoundBook } from "@zoawu/core";
import { yard } from "../support/yard.js";

const book = JSON.parse(readFileSync("packages/engine-adapters/templates/unreal-play/moves.json", "utf8")) as MoveBook;
const heard = JSON.parse(readFileSync("packages/engine-adapters/templates/unreal-play/sounds.json", "utf8")) as SoundBook;
const nothing = { bodies: {}, hero: {}, moves: { ways: {}, acts: {} }, sounds: chooseSounds(heard, "sea", () => false) };

describe("a mission", () => {
  it("that hangs together has no problems", () => expect(checkMission(yard())).toEqual([]));

  it("says what would keep it from being played", () => {
    const m = yard();
    m.goals = m.goals.filter((g) => g.id !== "viktor");
    m.things = m.things.filter((t) => t.id !== "rat-poison" && t.kind !== "exit");
    m.people[2]!.route[0]!.spot = "nowhere";
    m.zones[2]!.allows = ["linen"];
    m.outfits.push({ id: "pilot", name: "Pilot", look: "", colour: "#ffffff" });
    m.zones[1]!.allows = ["pilot"];
    const said = checkMission(m).map((p) => `${p.where}: ${p.say}`);
    expect(said).toEqual(expect.arrayContaining([
      "guard-gate: There is no spot called nowhere.",
      "glass: There is no item called rat-poison.",
      "one-for-the-road: There is no item called rat-poison.",
      "viktor: Viktor Sorel is a target, and no goal asks for them.",
      "things: There is no way out that is always open.",
      "house: Nobody wears what House allows.",
    ]));
    expect(() => stageMission(m, nothing)).toThrow();
  });

  it("notices a trap that no target ever comes to", () => {
    const m = yard();
    m.things.find((t) => t.id === "glass")!.spot = "stove";
    expect(checkMission(m)).toEqual([{ where: "glass", say: "No target ever comes to Viktor's glass." }]);
  });

  it("rejects a required item that can only be picked up with a key it unlocks", () => {
    const m = yard();
    m.people.find((p) => p.id === "guard-gate")!.carries = [];
    m.things.find((t) => t.id === "office-key")!.needs = "ledger";
    m.things.find((t) => t.id === "ledger")!.needs = "office-key";
    m.goals.find((g) => g.id === "ledger")!.optional = false;
    expect(checkMission(m)).toContainEqual({ where: "ledger", say: "Ledger is locked behind an item that cannot be obtained." });
    m.start_with.push("office-key");
    expect(checkMission(m)).toEqual([]);
  });

  it("rejects unwinnable outfits, guard loops, optional target goals, duplicate ids and impossible steps", () => {
    const m = yard();
    m.outfits.push({ id: "pilot", name: "Pilot", look: "", colour: "#ffffff" });
    m.things.push({ id: "pilot-suit", name: "Pilot Suit", kind: "outfit", at: [0, 0, 0], yaw: 0, scale: 1, needs: "office-key", does: "pilot", illegal: false, count: 1, silenced: false, says: "" });
    m.things.find((t) => t.id === "office-key")!.needs = "ledger";
    m.things.find((t) => t.id === "ledger")!.needs = "office-key";
    m.zones[1]!.allows = ["pilot"];
    m.people.push(
      { id: "loop-a", name: "Loop A", role: "guard", outfit: "guard", look: "", route: [], armed: true, knows: [], carries: [], guards: "loop-b" },
      { id: "loop-b", name: "Loop B", role: "guard", outfit: "guard", look: "", route: [], armed: true, knows: [], carries: [], guards: "loop-a" },
    );
    m.things = m.things.filter((t) => t.kind !== "container");
    m.stories.push(
      { id: "one-for-the-road", name: "Duplicate", steps: [
        { say: "Wear pilot", when: "wears:pilot" },
        { say: "Hide Viktor", when: "hid:viktor" },
        { say: "Use starting pistol", when: "used:pistol" },
      ] },
    );
    m.goals.find((g) => g.id === "viktor")!.optional = true;
    m.goals.push({ id: "leave", say: "Leave again", when: "left", optional: false });
    const said = checkMission(m).map((p) => `${p.where}: ${p.say}`);
    expect(said).toEqual(expect.arrayContaining([
      "house: Nobody wears what House allows.",
      "loop-a: Loop A is in a guard loop.",
      "loop-b: Loop B is in a guard loop.",
      "one-for-the-road: Two stories are called one-for-the-road.",
      "one-for-the-road: Nobody wears pilot and it cannot be obtained.",
      "one-for-the-road: There is nowhere to hide Viktor Sorel.",
      "one-for-the-road: Silenced pistol is already carried from the start and cannot be used as a step.",
      "leave: Two goals are called leave.",
      "viktor: Viktor Sorel is a target, and no goal asks for them.",
      "goals: Nothing has to be done.",
    ]));
  });

  it("is staged in the words of the engine", () => {
    const staged = stageMission(yard(), { ...nothing, bodies: { guard: "/Game/G", viktor: "/Game/V" }, lines: [{ person: "viktor", says: "Another one. And colder this time.", how: "", file: "yard/v.wav" }, { person: "guard-gate", of: "what", says: "What was that?", how: "" }] });
    expect(staged.Start).toEqual({ X: -1800, Y: 0, Z: 0 });
    expect(staged.People.map((p) => p.Body)).toEqual(["/Game/V", "/Game/G", "/Game/G", "", "", ""]);
    expect(staged.People[0]!.Route[0]!.Voice).toBe("yard/v.wav");
    expect(staged.People.flatMap((p) => p.Barks)).toEqual([{ Of: "what", Says: "What was that?", Voice: "" }]);
    expect(staged.Stories[0]!.Steps[1]!.Then).toBe("viktor>bar");
    expect(staged.Outfits[0]!.Colour.R).toBeCloseTo(0.016, 3);
  });

  // The names of fields are what the two sides share. A field that the engine does not know is lost without a word.
  it("uses only fields that the plugin has", () => {
    const header = readFileSync("packages/engine-adapters/templates/unreal-play/ZoawuPlay/Source/ZoawuPlay/ZwMission.h", "utf8");
    const known = new Map([...header.matchAll(/struct (FZw\w+)\s*\{([\s\S]*?)\n\};/g)].map(([, name, body]) => [name!, new Set([...body!.matchAll(/UPROPERTY\(\) [\w<>, ]+? (\w+)(?: =.*)?;/g)].map((m) => m[1]!))]));
    const same = (struct: string, value: object) => expect([struct, Object.keys(value).filter((k) => !known.get(struct)!.has(k))]).toEqual([struct, []]);
    const staged = stageMission(yard(), { ...nothing, moves: chooseMoves(book, () => true), sounds: chooseSounds(heard, "sea", () => true), lines: [{ person: "guard-gate", of: "what", says: "What was that?", how: "" }], things: { "glass-use": "yard/sounds/glass-use.wav", "glass-works": "yard/sounds/glass-works.wav" } });
    expect(staged.Things.find((t) => t.Id === "glass")).toMatchObject({ UseSound: "yard/sounds/glass-use.wav", WorkSound: "yard/sounds/glass-works.wav" });
    expect(staged.Things.find((t) => t.Id !== "glass")).toMatchObject({ UseSound: "", WorkSound: "" });
    same("FZwMission", staged);
    same("FZwPersonSpec", staged.Hero);
    for (const [struct, list] of [["FZwOutfit", staged.Outfits], ["FZwZone", staged.Zones], ["FZwSpot", staged.Spots], ["FZwPersonSpec", staged.People], ["FZwThingSpec", staged.Things], ["FZwStory", staged.Stories], ["FZwGoal", staged.Goals], ["FZwPath", staged.Paths]] as const) for (const each of list) same(struct, each);
    for (const person of staged.People) {
      for (const stop of person.Route) same("FZwStop", stop);
      for (const bark of person.Barks) same("FZwBark", bark);
    }
    for (const way of Object.values(staged.Moves.Ways)) same("FZwWays", way);
    for (const act of Object.values(staged.Moves.Acts)) same("FZwAct", act);
    for (const sound of Object.values(staged.Sounds)) for (const layer of sound.Layers) same("FZwTake", layer);
    for (const ground of staged.Ground) same("FZwGround", ground);
    for (const air of staged.Around) same("FZwAir", air);
  });
});

describe("the sounds of a game", () => {
  it("are those that are here, each recording by its own name", () => {
    const own = chooseSounds(heard, "sea", (asset) => !asset.endsWith("Walk_3") && !asset.includes("PistolHandGun"));
    expect(own.named.step_sand![0]!.of).toHaveLength(7);
    expect(own.gun).toBe("/Game/Weapons/Pistol/Meshes/SKM_Pistol");
    expect(chooseSounds(heard, "sea", () => false)).toMatchObject({ named: {}, around: [], gun: undefined });
  });
  it("cover every ground, walked and run on", () => {
    for (const { as } of heard.ground) expect(Object.keys(heard.sounds)).toEqual(expect.arrayContaining([`step_${as}`, `run_${as}`]));
    expect(heard.ground.at(-1)!.on).toEqual([""]);
  });
});

describe("the clips of a game", () => {
  it("are the best that it has, and never half a walk", () => {
    const own = chooseMoves(book, (asset) => asset.startsWith("/Game/Characters/"));
    expect(Object.keys(own.ways)).toEqual(["unarmed", "pistol"]);
    expect(own.acts.choke!.clip).toBe("/Game/Characters/Mannequins/Anims/Unarmed/Attack/MM_Attack_02");
    expect(own.acts.drink).toBeUndefined();
  });
  it("stand, sit and hold something as well as the game allows", () => {
    const all = chooseMoves(book, () => true);
    const without = (part: string) => chooseMoves(book, (asset) => !asset.includes(part));
    // People who stand do not all stand alike: a crowd in step is the first thing that looks made.
    expect(all.ways.unarmed!.idle.length).toBeGreaterThan(2);
    expect(all.ways.unarmed!.breaks!.length).toBeGreaterThan(2);
    expect(book.acts.stand).toBeUndefined();
    const plain = chooseMoves(book, (asset) => asset.startsWith("/Game/Characters/")).ways.unarmed!;
    expect(plain.idle).toEqual([book.ways.unarmed!.idle.at(-1)]);
    expect(plain.breaks).toEqual([]);
    expect(all.ways.pistol!.grips).toBe(true);
    expect(all.acts.holster!.back).toBe(true);
    expect(all.acts.sit!.seat).toBe(true);
    expect(all.acts.sit!.or!.length).toBeGreaterThan(1);
    expect(all.acts.drink!.hold!.mesh).toBe(book.acts.drink!.hold!.mesh);
    // Nobody holds a glass that is not there.
    expect(without("SM_GlassWine").acts.drink!.hold).toBeUndefined();
    // An empty or blank walk list cannot stand in for a full gait, and an act falls back to its alternatives.
    const emptyWalk = chooseMoves({
      ways: { broken: { idle: ["/Game/A"], walk: [], jog: [] }, blank: { idle: [""], walk: [""], jog: [] } },
      acts: { sit: { clips: ["/Game/Missing"], or: ["/Game/Sit1", "/Game/Sit2"], loop: true, seat: true } },
    }, (asset) => asset !== "/Game/Missing");
    expect(emptyWalk.ways).toEqual({});
    expect(emptyWalk.acts.sit).toEqual({ clip: "/Game/Sit1", or: ["/Game/Sit2"], loop: true, seat: true });
  });
  it("cover every act that the plugin asks for", () => {
    const dir = "packages/engine-adapters/templates/unreal-play/ZoawuPlay/Source/ZoawuPlay";
    expect(existsSync(dir)).toBe(true);
    const code = ["ZwHero", "ZwMind", "ZwPerson"].map((f) => readFileSync(`${dir}/${f}.cpp`, "utf8")).join("");
    const acts = [...code.matchAll(/\bDo\((?:\w+ \? )?TEXT\("(\w+)"\)/g)].map((m) => m[1]!);
    expect(acts.length).toBeGreaterThan(10);
    expect(acts.filter((act) => !book.acts[act])).toEqual([]);
  });
});
