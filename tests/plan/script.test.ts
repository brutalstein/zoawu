import { PlanIdeaSchema, type Language, type PlanIdea } from "@zoawu/contracts";
import {
  addGoal,
  assemblePlan,
  cuesOf,
  draftPlan,
  follow,
  LANGUAGES,
  languagesOf,
  layOut,
  readingTime,
  removeGoal,
  sceneTiming,
  SCREEN_TEXT,
  scriptProblems,
  SIGNAL_BELOW,
  subtitleProblems,
  untranslated,
  withScript,
} from "@zoawu/core";
import { loadForgeKits } from "@zoawu/providers";
import { describe, expect, it } from "vitest";

const kits = loadForgeKits();
const read = (brief: string) => draftPlan(brief, kits, "Untitled").idea;
const BRIEFS = [
  SIGNAL_BELOW.brief,
  "Batan bir denizaltında elektrik kesilmiş. Oyuncu iki vanayı çevirsin, gücü geri getirsin ve 3 dakika içinde kaçsın.",
  "Terk edilmiş bir madenden kaç. Oksijen bitiyor. 90 saniye.",
  "Make a bright space station heist called Cold Orbit. Steal three keycards and two blue crates, hack the white console.",
  "Turn six valves, open five crates, collect four barrels, switch on three lamps and take two keycards in a reactor within 1 minute.",
  "abc",
  "???",
];
const said = (idea: PlanIdea, language: Language, on = "intro") =>
  idea.script.scenes.filter((s) => s.when.on === on).flatMap((s) => s.lines.map((l) => l.text[language]));

describe("a script from a brief", () => {
  it("gives every brief scenes with a purpose, a place, a voice and readable subtitles in every language", () => {
    for (const brief of BRIEFS) {
      const idea = read(brief);
      expect(PlanIdeaSchema.safeParse(idea).error, brief).toBeUndefined();
      expect(languagesOf(idea).sort(), brief).toEqual([...LANGUAGES].sort());
      expect(scriptProblems(idea), brief).toEqual([]);
      expect(idea.script.scenes.map((s) => s.when.on)).toEqual(["intro", ...idea.objectives.map(() => "goal"), "ending"]);
    }
  });

  it("says what the brief says", () => {
    const idea = read(BRIEFS[1]!);
    expect(said(idea, "tr")).toEqual([
      "İçeri su giriyor. Elektrik kesildi.",
      "Önce 2 vanayı çevir. Hepsi bitince kapı açılır.",
      "3 dakikan var.",
    ]);
    expect(said(idea, "en")).toEqual([
      "Water is coming in. The power is out.",
      "First, turn 2 valves. The door opens when everything is done.",
      "You have 3 minutes.",
    ]);
    expect(idea.script.characters[0]!.name).toEqual({ en: "Captain", tr: "Kaptan" });
    expect(said(idea, "tr", "ending")).toEqual(["Denizaltından çıkmayı başardın."]);
  });

  it("has every menu text in every language", () => {
    const keys = Object.keys(SCREEN_TEXT.en).sort();
    for (const language of LANGUAGES) expect(Object.keys(SCREEN_TEXT[language]).sort()).toEqual(keys);
  });
});

describe("changes to the plan", () => {
  it("carries standard text along and keeps what a person wrote", () => {
    const idea = read(BRIEFS[1]!);
    const [first, ...others] = idea.objectives;
    const more = follow(idea, { ...idea, objectives: [{ ...first!, count: 3 }, ...others], time_limit_s: 0 });
    expect(more.objectives[0]!.label).toEqual({ en: "Turn 3 valves", tr: "3 vanayı çevir" });
    expect(said(more, "en")).toEqual([
      "Water is coming in. The power is out.",
      "First, turn 3 valves. The door opens when everything is done.",
    ]);
    expect(said(follow(more, { ...more, time_limit_s: 90 }), "en").at(-1)).toBe("You have 90 seconds.");

    const own = structuredClone(idea);
    own.script.scenes[0]!.lines[1]!.text = { en: "You know the valves.", tr: "Vanaları bilirsin." };
    own.script.scenes[1]!.lines[0]!.text = { en: "Good.", tr: "Güzel." };
    const changed = follow(own, { ...own, objectives: [{ ...first!, count: 3 }, ...others] });
    expect(said(changed, "en")[1]).toBe("You know the valves.");
    expect(said(changed, "en", "goal")[0]).toBe("Good.");
  });

  it("adds and removes a goal together with its scene", () => {
    const idea = read(BRIEFS[1]!);
    const more = addGoal(idea, "access_keycard", "collect");
    expect(PlanIdeaSchema.safeParse(more).error).toBeUndefined();
    expect(more.script.scenes.map((s) => (s.when.on === "goal" ? s.when.goal : s.when.on))).toEqual(["intro", "g1", "g2", "g3", "ending"]);
    const fewer = removeGoal(more, "g1");
    expect(PlanIdeaSchema.safeParse(fewer).error).toBeUndefined();
    expect(said(fewer, "en")[1]).toMatch(/^First, restart the power terminal\./);
    // A new goal never takes the name of one that is still there.
    expect(addGoal(fewer, "fuel_barrel", "collect").objectives.map((o) => o.id)).toEqual(["g2", "g3", "g4"].slice(0, 2).concat("g4"));
    expect(PlanIdeaSchema.safeParse(addGoal(fewer, "fuel_barrel", "collect")).error).toBeUndefined();
  });

  it("ships a translation only when it is complete", () => {
    const idea = structuredClone(SIGNAL_BELOW.idea);
    delete idea.script.scenes[0]!.lines[1]!.text.tr;
    expect(PlanIdeaSchema.safeParse(idea).success).toBe(true);
    expect(languagesOf(idea)).toEqual(["en"]);
    expect(untranslated(idea, "tr")).toEqual(["intro, line 2"]);

    delete idea.script.scenes[0]!.lines[1]!.text.en;
    expect(PlanIdeaSchema.safeParse(idea).error!.issues[0]).toMatchObject({
      path: ["script", "scenes", 0, "lines", 1, "text", "en"],
      message: "This text is missing.",
    });
  });

  it("refuses names that point at nothing", () => {
    const broken = (change: (idea: PlanIdea) => void) => {
      const idea = structuredClone(SIGNAL_BELOW.idea);
      change(idea);
      return PlanIdeaSchema.safeParse(idea).error?.issues[0]?.message;
    };
    expect(broken((i) => (i.script.scenes[0]!.lines[0]!.speaker = "nobody"))).toMatch(/no character/);
    expect(broken((i) => (i.script.scenes[1]!.when = { on: "goal", goal: "g9" }))).toMatch(/no goal/);
    expect(broken((i) => i.script.scenes.pop())).toMatch(/no ending/);
    expect(broken((i) => (i.script.scenes[0]!.lines[1]!.id = "l1"))).toMatch(/twice/);
  });

  it("opens a plan from before games had a script", () => {
    const { script: _script, objectives, ...rest } = structuredClone(SIGNAL_BELOW.idea);
    const old = {
      ...rest,
      intro: "The door will not open without power.",
      ending: "The signal is back.",
      objectives: objectives.map(({ id: _id, ...o }, i) => ({
        ...o,
        label: ["Restore backup power", "Take the access keycard"][i],
        done: ["Backup power is online.", "You have what the door needs."][i],
      })),
    };
    const idea = PlanIdeaSchema.parse(withScript(old));
    expect(said(idea, "en")).toEqual([old.intro]);
    expect(said(idea, "en", "goal")).toEqual(old.objectives.map((o) => o.done));
    expect(idea.objectives[1]!.label.tr).toBe("Erişim kartını al");
    expect(languagesOf(idea)).toEqual(["en"]);
    expect(withScript(idea)).toBe(idea);
  });
});

describe("timing sheet", () => {
  it("gives each line the time its slowest translation needs, one after the other", () => {
    const scene = SIGNAL_BELOW.idea.script.scenes[0]!;
    const { rows, length_s } = sceneTiming(scene, ["en", "tr"], layOut(assemblePlan(SIGNAL_BELOW.idea, kits), kits).level);
    const lines = rows.filter((r) => r.ref.endsWith(".en"));
    lines.forEach((row, i) => {
      const text = scene.lines[i]!.text;
      expect(row.length_s).toBe(Math.max(readingTime(text.en!), readingTime(text.tr!)));
      if (i > 0) expect(row.at_s).toBeGreaterThan(lines[i - 1]!.at_s + lines[i - 1]!.length_s);
    });
    const shots = rows.filter((r) => r.ref.startsWith("shot."));
    expect(shots.at(-1)!.at_s + shots.at(-1)!.length_s).toBeCloseTo(length_s, 5);
    // The camera changes shot where somebody starts to speak.
    for (const shot of shots.slice(0, -1)) expect(lines.map((r) => r.at_s)).toContain(shot.at_s);
  });

  it("keeps even a one-word sentence on screen long enough", () => {
    for (const text of ["Go. Sector 01 is running on its last battery and nobody else will come for you.", "No.", "Run! Now! Go!"]) {
      expect(subtitleProblems(cuesOf(text, 0, readingTime(text)))).toEqual([]);
    }
  });

  it("names the line that cannot be read, before anything is built", () => {
    const idea = structuredClone(SIGNAL_BELOW.idea);
    idea.script.scenes[0]!.lines[0]!.text.tr = "a".repeat(50);
    expect(scriptProblems(assemblePlan(idea, kits))[0]).toMatch(/^Türkçe, intro, line 1: .*longer than 42/);
  });
});
