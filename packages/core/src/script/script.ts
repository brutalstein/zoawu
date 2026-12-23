import {
  LANGUAGE_NAMES,
  LanguageSchema,
  type GamePlan,
  type Language,
  type Localized,
  type Moment,
  type PlanIdea,
  type Scene,
  type Script,
  type ScriptLine,
} from "@zoawu/contracts";
import { cuesOf, readingTime, subtitleProblems } from "./subtitles.js";

/** The narrative department: what a game says, in every language, and what keeps it consistent. */

export const LANGUAGES = LanguageSchema.options;
type InEvery<T> = Record<Language, T>;
/** The same text in every language, made by a function of the language. */
const each = <T>(make: (language: Language) => T): InEvery<T> =>
  Object.fromEntries(LANGUAGES.map((l) => [l, make(l)])) as InEvery<T>;
const isWritten = (text: Localized) => LANGUAGES.some((l) => text[l]);
const sameText = (a: Localized, b: Localized) => isWritten(a) && LANGUAGES.every((l) => a[l] === b[l]);

type Action = PlanIdea["objectives"][number]["action"];
type Objective = PlanIdea["objectives"][number];

/** One, several, done. */
const PHRASES: Record<string, InEvery<[string, string, string]>> = {
  "power_terminal:activate": {
    en: ["Restart the power terminal", "Restart {n} power terminals", "The power is back."],
    tr: ["Güç terminalini çalıştır", "{n} güç terminalini çalıştır", "Güç geri geldi."],
  },
  "valve_pipe:activate": {
    en: ["Turn the valve", "Turn {n} valves", "The pressure is under control."],
    tr: ["Vanayı çevir", "{n} vanayı çevir", "Basınç kontrol altında."],
  },
  "bulkhead_light:activate": {
    en: ["Switch on the lamp", "Switch on {n} lamps", "The lamps are on."],
    tr: ["Lambayı yak", "{n} lambayı yak", "Lambalar yandı."],
  },
  "access_keycard:collect": {
    en: ["Take the access keycard", "Collect {n} access keycards", "You have what the door needs."],
    tr: ["Erişim kartını al", "{n} erişim kartını topla", "Kapının istediği kart sende."],
  },
  "fuel_barrel:collect": {
    en: ["Collect the fuel barrel", "Collect {n} fuel barrels", "All the fuel is accounted for."],
    tr: ["Yakıt varilini al", "{n} yakıt varilini topla", "Yakıtın hepsi tamam."],
  },
  "supply_crate:collect": {
    en: ["Collect the supply crate", "Collect {n} supply crates", "The supplies are yours."],
    tr: ["Erzak sandığını al", "{n} erzak sandığını topla", "Erzak artık sende."],
  },
  "supply_crate:activate": {
    en: ["Open the supply crate", "Open {n} supply crates", "The crates are open."],
    tr: ["Erzak sandığını aç", "{n} erzak sandığını aç", "Sandıklar açıldı."],
  },
};

/** The wording for a goal. Undefined when the kit cannot do that. */
export function goalText(kit: string, action: Action, count: number) {
  const phrase = PHRASES[`${kit}:${action}`];
  return (
    phrase && {
      label: each((l) => phrase[l][count > 1 ? 1 : 0].replace("{n}", String(count))),
      done: each((l) => phrase[l][2]),
    }
  );
}

/** What each kit can be used for as a goal, in the order Studio offers it. */
export const GOAL_KINDS = Object.keys(PHRASES).map((key) => {
  const [kit, action] = key.split(":") as [string, Action];
  return { kit, action };
});

/** What went wrong, as briefs put it (folded text), in the words of the voice that explains it. */
const SITUATIONS: Array<{ match: RegExp; text: InEvery<string> }> = [
  { match: /flood|leak|sinking|su bas|su al|\bbatan|batiyor/, text: { en: "Water is coming in.", tr: "İçeri su giriyor." } },
  {
    match: /(lost|no|without) power|power (is )?(out|off|gone|cut|fail)|blackout|(elektri|guc|enerji)\S* (kesi|yok|git|bit)/,
    text: { en: "The power is out.", tr: "Elektrik kesildi." },
  },
  { match: /oxygen|air is running|oksijen|hava(si)? (bit|azal|tuken)/, text: { en: "The air is running out.", tr: "Hava tükeniyor." } },
  { match: /radiation|radioactive|radyasyon|radyoaktif/, text: { en: "The radiation is rising.", tr: "Radyasyon yükseliyor." } },
  { match: /abandon|derelict|terk edil/, text: { en: "Nobody has been here for years.", tr: "Yıllardır buraya kimse uğramadı." } },
  { match: /trapped|locked in|mahsur|kilitli kal/, text: { en: "You are locked in.", tr: "İçeride kilitli kaldın." } },
];
const NO_SITUATION: InEvery<string> = { en: "The door is locked. Nobody is coming.", tr: "Kapı kilitli. Gelen de yok." };

const lowerFirst = (text: string, language: Language) => text.charAt(0).toLocaleLowerCase(language) + text.slice(1);

/** The line that says what to do first. */
function taskLine(objectives: Array<Pick<Objective, "label">>): Localized {
  const first = objectives[0]!.label;
  const several = objectives.length > 1;
  const say: InEvery<(label: string) => string> = {
    en: (label) => (several ? `First, ${label}. The door opens when everything is done.` : `${label}. Then the door will open.`),
    tr: (label) => (several ? `Önce ${label}. Hepsi bitince kapı açılır.` : `${label}. Kapı o zaman açılır.`),
  };
  return Object.fromEntries(
    LANGUAGES.filter((l) => first[l]).map((l) => [l, say[l](several ? lowerFirst(first[l]!, l) : first[l]!)]),
  );
}

/** The line that names the time limit, or nothing without one. */
function timeLine(seconds: number): Localized | undefined {
  if (seconds === 0) return undefined;
  const minutes = seconds % 60 === 0;
  const n = minutes ? seconds / 60 : seconds;
  return {
    en: `You have ${n} ${minutes ? "minute" : "second"}${n === 1 ? "" : "s"}.`,
    tr: `${n} ${minutes ? "dakikan" : "saniyen"} var.`,
  };
}

type Notes = Omit<Scene, "when" | "lines">;
/** Purpose and states of a scene nobody has described yet, in the language the script is written in. */
function sceneNotes(on: Moment["on"], language: Language, place: string, label = "", done = "", premise = ""): Notes {
  const notes: Record<Moment["on"], InEvery<Omit<Notes, "place">>> = {
    intro: {
      en: {
        purpose: "The player learns what is wrong and what to do first.",
        first_state: premise || "The door is locked and the player does not know why.",
        last_state: "The player knows the first goal and has control.",
      },
      tr: {
        purpose: "Oyuncu neyin ters gittiğini ve önce ne yapacağını öğrenir.",
        first_state: premise || "Kapı kilitli ve oyuncu nedenini bilmiyor.",
        last_state: "Oyuncu ilk hedefi biliyor ve kontrol onda.",
      },
    },
    goal: {
      en: { purpose: "The player hears that this goal is done.", first_state: `Still open: ${label}.`, last_state: done },
      tr: { purpose: "Oyuncu bu hedefin tamamlandığını duyar.", first_state: `Henüz açık: ${label}.`, last_state: done },
    },
    ending: {
      en: {
        purpose: "The player sees that the way out worked.",
        first_state: "The door is open and the player walks through it.",
        last_state: "The player is out.",
      },
      tr: {
        purpose: "Oyuncu çıkış yolunun işe yaradığını görür.",
        first_state: "Kapı açık ve oyuncu içinden geçiyor.",
        last_state: "Oyuncu dışarıda.",
      },
    },
  };
  return { ...notes[on][language], place };
}

const goalScene = (goal: Objective, done: Localized, speaker: string | null, language: Language, place: string): Scene => ({
  when: { on: "goal", goal: goal.id },
  ...sceneNotes("goal", language, place, goal.label[language], done[language]),
  lines: [{ id: "l1", speaker, text: done }],
});

export interface ScriptBrief {
  /** The brief in lower case without accents. */
  folded: string;
  /** Its first sentence, when that describes the place rather than the game. */
  premise: string;
  language: Language;
  place: InEvery<string>;
  voice: InEvery<string>;
  ending: InEvery<string>;
  objectives: Objective[];
  time_limit_s: number;
}

/** A complete script in every language: one voice that explains, answers each goal and says goodbye. */
export function writeScript(brief: ScriptBrief): Script {
  const { folded, language } = brief;
  const place = brief.place[language];
  const speaker = "voice";
  const found = SITUATIONS.filter(({ match }) => match.test(folded)).slice(0, 2);
  const why = found.length ? each((l) => found.map((s) => s.text[l]).join(" ")) : NO_SITUATION;
  const intro = [why, taskLine(brief.objectives), timeLine(brief.time_limit_s)].filter((t) => t !== undefined);
  return {
    characters: [
      {
        id: speaker,
        name: brief.voice,
        role: { en: "A voice on the radio. Never seen.", tr: "Telsizdeki ses. Hiç görünmez." }[language],
      },
    ],
    scenes: [
      {
        when: { on: "intro" },
        ...sceneNotes("intro", language, place, "", "", brief.premise),
        lines: intro.map((text, i) => ({ id: `l${i + 1}`, speaker, text })),
      },
      ...brief.objectives.map((goal) =>
        goalScene(goal, goalText(goal.forge.kit, goal.action, goal.count)!.done, speaker, language, place),
      ),
      { when: { on: "ending" }, ...sceneNotes("ending", language, place), lines: [{ id: "l1", speaker, text: brief.ending }] },
    ],
  };
}

export const freeId = (prefix: string, taken: Array<{ id: string }>) => {
  let n = taken.length + 1;
  while (taken.some((t) => t.id === `${prefix}${n}`)) n++;
  return `${prefix}${n}`;
};

const inOrder = (idea: PlanIdea): PlanIdea => {
  const rank = ({ when }: Scene) =>
    when.on === "intro" ? -1 : when.on === "ending" ? Infinity : idea.objectives.findIndex((o) => o.id === when.goal);
  return { ...idea, script: { ...idea.script, scenes: [...idea.script.scenes].sort((a, b) => rank(a) - rank(b)) } };
};

export function addGoal(idea: PlanIdea, kit: string, action: Action): PlanIdea {
  const { label, done } = goalText(kit, action, 1)!;
  const goal: Objective = { id: freeId("g", idea.objectives), forge: { kit }, action, count: 1, label };
  const intro = idea.script.scenes.find((s) => s.when.on === "intro")!;
  const scene = goalScene(goal, done, intro.lines[0]!.speaker, idea.language, intro.place);
  const next = { ...idea, objectives: [...idea.objectives, goal], script: { ...idea.script, scenes: [...idea.script.scenes, scene] } };
  return follow(idea, inOrder(next));
}

export function removeGoal(idea: PlanIdea, id: string): PlanIdea {
  const scenes = idea.script.scenes.filter((s) => s.when.on !== "goal" || s.when.goal !== id);
  return follow(idea, { ...idea, objectives: idea.objectives.filter((o) => o.id !== id), script: { ...idea.script, scenes } });
}

/**
 * Carries a change of the goals or the time limit into the script. Standard text follows the change;
 * text a person wrote stays as it is.
 */
export function follow(before: PlanIdea, after: PlanIdea): PlanIdea {
  const swaps: Array<{ scene?: string; old: Localized; new: Localized | undefined }> = [];
  const objectives = after.objectives.map((goal) => {
    const old = before.objectives.find((o) => o.id === goal.id);
    const was = old && goalText(old.forge.kit, old.action, old.count);
    const now = goalText(goal.forge.kit, goal.action, goal.count);
    if (!old || !now) return goal;
    const otherKind = old.forge.kit !== goal.forge.kit || old.action !== goal.action;
    if (was) swaps.push({ scene: goal.id, old: was.done, new: now.done });
    // Text about another object is wrong whoever wrote it.
    return otherKind || (was && sameText(goal.label, was.label)) ? { ...goal, label: now.label } : goal;
  });
  const [oldTime, newTime] = [timeLine(before.time_limit_s), timeLine(after.time_limit_s)];
  swaps.push({ old: taskLine(before.objectives), new: taskLine(objectives) });
  if (oldTime) swaps.push({ old: oldTime, new: newTime });

  const scenes = after.script.scenes.map((scene) => {
    const goal = scene.when.on === "goal" ? scene.when.goal : undefined;
    const lines = scene.lines.flatMap((line): ScriptLine[] => {
      const swap = swaps.find((s) => s.scene === goal && sameText(s.old, line.text));
      return !swap || (swap.new && !isWritten(swap.new)) ? [line] : swap.new ? [{ ...line, text: swap.new }] : [];
    });
    if (scene.when.on === "intro" && !oldTime && newTime && lines.length < 12) {
      lines.push({ id: freeId("l", lines), speaker: lines.at(-1)!.speaker, text: newTime });
    }
    return { ...scene, lines: lines.length ? lines : scene.lines };
  });
  return { ...after, objectives, script: { ...after.script, scenes } };
}

type Written = Pick<PlanIdea | GamePlan, "language" | "script"> & { objectives: Array<{ id: string; label: Localized }> };

/** Every text the game shows, with where it stands. */
function textsOf({ script, objectives }: Written): Array<{ where: string; text: Localized }> {
  const speaks = new Set(script.scenes.flatMap((s) => s.lines.map((l) => l.speaker)));
  return [
    ...objectives.map((o, i) => ({ where: `goal ${i + 1}`, text: o.label })),
    ...script.characters.filter((c) => speaks.has(c.id)).map((c) => ({ where: `the name of ${c.id}`, text: c.name })),
    ...script.scenes.flatMap((s) => s.lines.map((l, i) => ({ where: `${sceneId(s.when)}, line ${i + 1}`, text: l.text }))),
  ];
}

/** Where a translation is still missing. */
export const untranslated = (idea: Written, language: Language): string[] =>
  textsOf(idea).filter(({ text }) => !text[language]).map(({ where }) => where);

/** The languages the game ships in: the one it is written in, and every complete translation. */
export const languagesOf = (idea: Written): Language[] => [
  idea.language,
  ...LANGUAGES.filter((l) => l !== idea.language && untranslated(idea, l).length === 0),
];

/** The name of a scene in the production bible, the word files and the game. */
export const sceneId = (when: Moment): string => (when.on === "goal" ? `goal_${when.goal}` : when.on);

/** What would make a subtitle unreadable, in any language the game ships in. */
export function scriptProblems(idea: Written): string[] {
  const missing = untranslated(idea, idea.language).map((where) => `${LANGUAGE_NAMES[idea.language]}, ${where}: the text is missing.`);
  const problems = languagesOf(idea).flatMap((language) =>
    textsOf({ ...idea, objectives: [] })
      .filter(({ where, text }) => !where.startsWith("the name") && text[language])
      .flatMap(({ where, text }) =>
        subtitleProblems(cuesOf(text[language]!, 0, readingTime(text[language]!))).map(
          (problem) => `${LANGUAGE_NAMES[language]}, ${where}: ${problem}`,
        ),
      ),
  );
  return [...missing, ...problems];
}

/**
 * Turns a plan saved before games had a script into one that has. Its three kinds of text were in
 * one language; standard goals get their translation, other text is left for a person to translate.
 */
export function withScript(saved: unknown): unknown {
  const old = saved as {
    intro?: unknown;
    ending?: unknown;
    language: Language;
    objectives: Array<{ forge: { kit: string; forge?: unknown }; action: Action; count: number; label: string; done: string }>;
  };
  if (typeof old?.intro !== "string" || typeof old.ending !== "string") return saved;
  const { intro, ending, objectives: goals, ...rest } = old;
  const { language } = old;
  const place = { en: "The room", tr: "Oda" }[language];
  const spread = (text: string, standard: InEvery<string> | undefined): Localized =>
    standard?.[language] === text ? standard : { [language]: text };
  const done: Localized[] = [];
  const objectives = goals.map(({ done: said, label, ...goal }, i) => {
    const standard = goalText(goal.forge.kit, goal.action, goal.count);
    done.push(spread(said, standard?.done));
    return { ...goal, id: `g${i + 1}`, label: spread(label, standard?.label) };
  });
  const caption = (on: "intro" | "ending", text: string) => ({
    when: { on },
    ...sceneNotes(on, language, place),
    lines: [{ id: "l1", speaker: null, text: { [language]: text } }],
  });
  return {
    ...rest,
    objectives,
    script: {
      characters: [],
      scenes: [
        caption("intro", intro),
        ...objectives.map((goal, i) => goalScene(goal as unknown as Objective, done[i]!, null, language, place)),
        caption("ending", ending),
      ],
    },
  };
}
