import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Story } from "@zoawu/contracts";
import { ZoawuEngine } from "@zoawu/core";
import { howFar, leftOf, sayLeft, type Step } from "../../apps/studio-ui/src/shared/howfar.js";
import { whole } from "../../services/local-daemon/src/film/story.js";
import { SaySchema, Talks, type TalkHands, type Turn } from "../../services/local-daemon/src/plan/talk.js";
import type { PlanStep, Toolbox } from "../../services/local-daemon/src/plan/toolbox.js";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16)]);
const mind = { tool: "claude" };
const asks: Turn = { say: "Two things first.", understood: null, questions: [{ ask: "Hangi tarz?", options: [{ text: "Çizgi film", picture: "a toon door" }, { text: "Gerçekçi", picture: "a real door" }] }, { ask: "Kaç kişi?", options: [{ text: "Hiç", picture: "" }, { text: "Bir", picture: "" }] }] };
const room: PlanStep = { id: "room", tool: "room", of: "room", name: "Oda", ask: "A locked door", takes: [], after: [], why: "Kapı burada açılır." };
const box: Toolbox = { engine: "unreal", missing: {}, crafts: [], holds: { story: false, places: [], people: [], scenes: [], missions: [], models: [], room: false, game: null } };
const got = (steps: PlanStep[] = [room]): Turn => ({ say: "", questions: [], understood: { title: "Kapı", steps, summary: "Bir kapıyı açmaya çalışıyorsun.", points: ["Kimse yok"], mine: ["Gece geçer"], picture: "" } });

let home: string, engine: ZoawuEngine, id: string, turns: Array<Turn | Error>, prompts: string[], begin: ReturnType<typeof vi.fn<TalkHands["begin"]>>, draw: TalkHands["draw"];
const talks = () => new Talks(engine, {
  think: async (_project, _wish, prompt) => {
    prompts.push(prompt);
    const next = turns.shift()!;
    if (next instanceof Error) throw next;
    return structuredClone(next);
  },
  read: async () => "Kırmızı kapı.",
  draw: (...of) => draw!(...of),
  box: () => box,
  begin,
});
const rests = (all: Talks) => expect.poll(() => all.state(id)?.now).toBeNull();
const say = (what: object) => SaySchema.parse(what);

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-talk-"));
  mkdirSync(path.join(home, "game"));
  writeFileSync(path.join(home, "game", "Game.uproject"), "{}");
  engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
  id = engine.adoptProject({ name: "Kapı", root_path: path.join(home, "game"), engine: { id: "unreal", version: "5.9" }, privacy: "hybrid-consent", budget: { currency: "USD", max_micros: 0 } }).project_id;
  [turns, prompts, begin, draw] = [[], [], vi.fn<TalkHands["begin"]>(), async () => PNG];
});
afterEach(() => {
  engine.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

it("asks, says how it understood, is put right, and begins only after the yes", async () => {
  turns = [asks, got(), { ...got(), understood: { ...got().understood!, points: ["Kimse yok", "Gündüz geçer"] } }];
  const all = talks();
  all.begin(id, { ask: "Bir kapı oyunu", mind });
  expect(() => all.say(id, say({ text: "Dur" }))).toThrow(/still thinking/);
  await rests(all);
  expect(all.state(id)).toMatchObject({ understood: null, problem: null, asks: [{ ask: "Hangi tarz?" }, { ask: "Kaç kişi?" }] });
  expect(() => all.agree(id)).toThrow(/nothing to agree/);
  // The examples come after the questions, and each belongs to its answer.
  await expect.poll(() => all.state(id)!.asks[0]!.options.map((o) => o.example?.n)).toEqual([expect.any(Number), expect.any(Number)]);
  expect(all.picture(id, "1")).toEqual({ bytes: PNG, type: "image/png" });

  all.say(id, say({ answers: [{ ask: "Hangi tarz?", answer: "Gerçekçi" }, { ask: "Kaç kişi?", answer: "Hiç" }] }));
  await rests(all);
  expect(prompts[1]).toContain("You: Hangi tarz?\nPerson: Gerçekçi\nYou: Kaç kişi?\nPerson: Hiç");
  expect(all.state(id)!.understood).toMatchObject({ title: "Kapı", steps: [room] });
  expect(begin).not.toHaveBeenCalled();
  expect(all.agreed(id)).toBeUndefined();

  all.say(id, say({ text: "Gündüz olsun" }));
  await rests(all);
  expect(prompts[2]).toContain("How you understood it last");
  expect(all.agree(id)).toEqual({ room: "pipeline", of: "room" });
  expect(begin).toHaveBeenCalledWith(id, "Kapı", [room], { mind, ask: expect.stringMatching(/^Bir kapı oyunu[^]*- Gündüz geçer[^]*Add no people, names, story or film scenes/) });
  expect(all.open(id)).toBe(false);
  expect(all.agreed(id)).toContain("- Gündüz geçer");
  expect(() => all.agree(id)).toThrow(/Nothing is being talked/);
});

it("asks nothing more once the person says that it is enough", async () => {
  turns = [asks, asks, got()];
  const all = talks();
  all.begin(id, { ask: "Bir kapı oyunu", mind });
  await rests(all);
  all.say(id, say({ enough: true }));
  await rests(all);
  // More questions are no answer to that.
  expect(all.state(id)!.problem).toMatch(/Try it once more/);
  all.again(id);
  await rests(all);
  expect(prompts[2]).toContain("Ask nothing more");
  expect(all.state(id)).toMatchObject({ problem: null, understood: { title: "Kapı" } });
});

it("goes on without a picture that did not come, and after a restart", async () => {
  turns = [asks];
  draw = async (_project, words) => {
    if (words === "a toon door") throw new Error("Full.");
    return PNG;
  };
  const all = talks();
  all.begin(id, { ask: "Bir kapı oyunu", mind, papers: [all.bring(id, "not.txt", Buffer.from("Kapı kırmızı"))] });
  await rests(all);
  expect(prompts[0]).toContain("Kırmızı kapı.");
  await expect.poll(() => all.state(id)!.asks[0]!.options.map((o) => o.example)).toEqual([{ failed: true }, { n: 1 }]);
  turns = [new Error("No connection."), got()];
  const next = talks();
  expect(next.open(id)).toBe(true);
  next.say(id, say({ text: "Gerçekçi" }));
  await rests(next);
  expect(next.state(id)).toMatchObject({ problem: "No connection.", understood: null });
  next.again(id);
  await rests(next);
  expect(next.state(id)!.said.filter((l) => l.text === "Gerçekçi")).toHaveLength(1);
  expect(next.state(id)!.understood).not.toBeNull();
});

it("stops, and a stopped talk can go on", async () => {
  const all = new Talks(engine, { think: (_p, _w, _t, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))), read: async () => "", box: () => box, begin });
  all.begin(id, { ask: "Bir kapı oyunu", mind });
  await all.stop(id);
  expect(all.state(id)).toMatchObject({ now: null, problem: "Stopped." });
  expect(JSON.parse(readFileSync(path.join(home, "game", "talk", "state.json"), "utf8"))).toMatchObject({ now: null });
  expect(existsSync(path.join(home, "game", "talk", "pictures"))).toBe(false);
});

it("has a plan that cannot be carried out put right, and keeps what was agreed to before", async () => {
  const scene: PlanStep = { ...room, id: "end", tool: "scene", of: "end", takes: ["nowhere"] };
  turns = [got([scene]), got(), got(), asks, got([room, { ...room, id: "hall", tool: "place", of: "hall" }])];
  const all = talks();
  all.begin(id, { ask: "Bir kapı oyunu", mind });
  await rests(all);
  expect(prompts[1]).toMatch(/cannot be carried out:\n- Step end: it takes "nowhere"/);
  all.agree(id);
  const first = all.agreed(id)!;
  // The next talk about the same game knows of it, and one that is left changes nothing.
  all.begin(id, { ask: "Bir de avlu", mind });
  await rests(all);
  expect(prompts[2]).toContain(first);
  await all.leave(id);
  expect([all.open(id), all.agreed(id)]).toEqual([false, first]);
  expect(() => all.agree(id)).toThrow(/Nothing is being talked/);
  all.begin(id, { ask: "Bir de bahçe", mind });
  await rests(all);
  all.say(id, say({ enough: true }));
  await rests(all);
  // Several tools are at it, so no single room shows it.
  expect(all.agree(id)).toBeNull();
  expect(all.agreed(id)).toMatch(/^Bir de bahçe[^]*Agreed to earlier[^]*Bir kapı oyunu/);
});

it("lets a game be without anybody in it", () => {
  const story: Story = { title: "Kapı", pitch: "", mood: "", hero: "", people: [], places: [{ id: "room", name: "Oda", look: "" }], beats: [{ id: "a", name: "Aç", place: "nowhere", people: ["ghost"], play: "", turn: "" }] };
  expect(whole(story, mind)).toMatchObject({ hero: "", people: [], beats: [{ place: "room", people: [] }] });
  expect(() => whole({ ...story, places: [] }, mind)).toThrow();
});

it("tells how far a game is, and never that it is done before it is", () => {
  const step = (is: Step["is"], usual: number, since?: number): Step => ({ id: String(usual), label: "", is, usual, since });
  expect(howFar([step("now", 100, 0), step("later", 300)], 0)).toBe(0);
  const later = [50, 100, 1000, 100000].map((s) => howFar([step("now", 100, 0), step("later", 300)], s * 1000));
  expect(later).toEqual([...later].sort((a, b) => a - b));
  expect(later.at(-1)).toBeLessThan(25);
  expect(howFar([step("done", 100), step("done", 300)], 0)).toBe(99);
});

it("tells how long is left: what goes on together counts once, and a count tells its own pace", () => {
  const step = (id: string, is: Step["is"], more: Partial<Step> = {}): Step => ({ id, label: "", is, usual: 300, since: is === "now" ? 0 : undefined, ...more });
  const both = [step("a", "now"), step("b", "now"), step("c", "later", { after: ["a", "b"], usual: 120 })];
  expect(leftOf(both, 0)).toBe(420);
  expect(sayLeft(both, 0)).toBe("about 7 min left");
  expect(leftOf([step("a", "now"), step("b", "later", { after: [] })], 60_000)).toBe(300);
  expect(leftOf([step("a", "later", { after: ["b"] }), step("b", "later", { after: ["a"] })], 0)).toBeGreaterThan(0);
  const counted = [step("a", "now", { part: 0.5 })];
  expect([howFar(counted, 1_000_000), leftOf(counted, 1_000_000)]).toEqual([50, 1000]);
  expect(sayLeft([step("a", "now")], 1_000_000)).toMatch(/longer than usual/);
});
