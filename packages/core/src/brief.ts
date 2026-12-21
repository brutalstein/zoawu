import type { ForgeKit, ForgeSpec, PlanIdea } from "@zoawu/contracts";
import { fitRoom } from "./layout.js";
import { interpretPrompt } from "./prompt.js";

export interface Draft {
  idea: PlanIdea;
  /** What the reader assumed or changed. */
  notes: string[];
  /** Things the brief asks for that this pipeline cannot build. */
  missing: string[];
}

type Language = PlanIdea["language"];
type Action = PlanIdea["objectives"][number]["action"];
type Colors = PlanIdea["colors"];

/** Lower case without accents, so "Çalıştır", "calistir" and "ÇALIŞTIR" read the same. */
const fold = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");

const DEFAULT_COLORS: Colors = { background: "#05070A", wall: "#66727A", accent: "#FFC27A", signal: "#26E673" };
interface Setting {
  match: RegExp;
  /** "the submarine" / "Denizaltından", for the ending line. */
  en: string;
  tr: string;
  colors: Colors;
  kelvin: number;
  side?: PlanIdea["room_m"][0];
  ambience?: PlanIdea["ambience"];
}
const SETTINGS: Setting[] = [
  { match: /submarine|denizalti/, en: "the submarine", tr: "Denizaltından", kelvin: 8500, ambience: "water", colors: { background: "#03090B", wall: "#4E6A6B", accent: "#FF9A4D", signal: "#4FE0D8" } },
  { match: /space|orbital|uzay|yorunge/, en: "the station", tr: "İstasyondan", kelvin: 9000, colors: { background: "#04060C", wall: "#8A949C", accent: "#7CC4FF", signal: "#4FE08E" } },
  { match: /\blab|laborat/, en: "the laboratory", tr: "Laboratuvardan", kelvin: 7000, colors: { background: "#080B0D", wall: "#AEB8B8", accent: "#DDF3FF", signal: "#4FE08E" } },
  { match: /bunker|siginak/, en: "the bunker", tr: "Sığınaktan", kelvin: 4200, colors: { background: "#070805", wall: "#6A7058", accent: "#FFD08A", signal: "#9BE05A" } },
  { match: /reactor|nuclear|reaktor|nukleer/, en: "the reactor", tr: "Reaktörden", kelvin: 5000, ambience: "machines", colors: { background: "#080806", wall: "#74766B", accent: "#FFD24A", signal: "#7CFF6B" } },
  { match: /factory|warehouse|hangar|fabrika|depo(?!l)/, en: "the building", tr: "Binadan", kelvin: 4600, side: 10, ambience: "machines", colors: { background: "#090806", wall: "#7A6E60", accent: "#FFB45E", signal: "#4FE08E" } },
  { match: /\bmine\b|\bmaden/, en: "the mine", tr: "Madenden", kelvin: 3200, ambience: "wind", colors: { background: "#080503", wall: "#6B563F", accent: "#FFA64D", signal: "#FFD24A" } },
  { match: /prison|\bjail|hapishane|cezaevi/, en: "the prison", tr: "Hapishaneden", kelvin: 6000, ambience: "wind", colors: { background: "#060708", wall: "#7C8080", accent: "#F2E3B0", signal: "#58A8FF" } },
  { match: /\bship\b|\bgemi/, en: "the ship", tr: "Gemiden", kelvin: 6500, ambience: "machines", colors: { background: "#05070A", wall: "#7B6A62", accent: "#FFC27A", signal: "#58A8FF" } },
];

/** What the brief says about sound goes before what fits the place. */
const AMBIENCES: Array<[RegExp, PlanIdea["ambience"]]> = [
  [/\bsilent\b|no sound|\bsessiz/, "none"],
  [/flood|leak|\bwater|\bdrip|su bas|\bsuyu?\b|sizinti/, "water"],
  [/\bwind|\bruzgar/, "wind"],
  [/machine|engine|makine|\bmotor/, "machines"],
];

const GENRES: Array<[RegExp, string]> = [
  [/horror|scary|korku|gerilim/, "First-person horror"],
  [/puzzle|bulmaca/, "First-person puzzle"],
  [/heist|stealth|soygun|gizlilik/, "First-person heist"],
  [/escape room|kacis oyunu/, "Escape room"],
];

/** Asked for often, and not something one room with these kits can do. */
const MISSING: Array<[RegExp, string]> = [
  [/enem(y|ies)|monster|zombie|\balien|creature|ghost|\bboss|dusman|canavar|zombi|yaratik|hayalet|uzayli/, "enemies or creatures"],
  [/weapon|\bguns?\b|shoot|\bfight|combat|silah|ates et|savas|dovus/, "weapons and combat"],
  [/multiplayer|co-?op|online|cok oyunculu|cevrimici/, "multiplayer"],
  [/\bcars?\b|vehicle|\bdriv(e|ing)|\bracing|araba|arac(?!ilig)|yaris/, "vehicles"],
  [/\bnpc|dialogue|characters?\b|diyalog|karakter/, "characters and dialogue"],
  [/open world|\bcity|forest|outdoor|acik dunya|sehir|orman/, "outdoor or open-world places"],
  [/second room|several rooms|many rooms|\b[2-9] rooms|levels\b|birden (cok|fazla) oda|\b[2-9] oda|bolumler/, "more than one room"],
  [/music|voice|soundtrack|muzik|seslendirme|\bkonusma/, "music and voices"],
  [/\bjump|platform|zipla/, "jumping and platforms"],
];

const NUMBERS: Array<[RegExp, number]> = [
  [/^(one|bir)$/, 1],
  [/^(two|iki)$/, 2],
  [/^(three|uc)$/, 3],
  [/^(four|dort)$/, 4],
  [/^(five|bes)$/, 5],
  [/^(six|alti)$/, 6],
  [/^(several|many|birkac|cok)$/, 3],
];
const numberOf = (word: string | undefined) =>
  word === undefined ? undefined : /^\d+$/.test(word) ? Number(word) : NUMBERS.find(([rule]) => rule.test(word))?.[1];

const COLLECT =
  /^(collect|find|grab|take|get|pick|gather|retriev|recover|steal|bring|topla|getir|bul(?!un)|al(sin|in|ip|arak|mali|ir|mak)?$|cal(sin|mak|ip)$)/;
const ACTIVATE =
  /^(activat|restor|restart|reboot|repair|fix|turn|switch|hack|start|open|clos|shut|use$|calistir|baslat|onar|tamir|kapat|etkinlestir|cevir|yak(sin|ip|mak)?$|ac(sin|ip|mali|ar|arak|mak)?$)/;

/** One, several, done. */
type Phrases = Record<Language, [string, string, string]>;
const PHRASES: Record<string, Phrases> = {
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

/** The wording for a goal, for example after its count changes. Undefined when the kit cannot do that. */
export function goalText(kit: string, action: Action, count: number, language: Language) {
  const phrase = PHRASES[`${kit}:${action}`]?.[language];
  return phrase && { label: (count > 1 ? phrase[1] : phrase[0]).replace("{n}", String(count)), done: phrase[2] };
}

/** What each kit can be used for as a goal, in the order Studio offers it. */
export const GOAL_KINDS = Object.keys(PHRASES).map((key) => {
  const [kit, action] = key.split(":") as [string, Action];
  return { kit, action };
});

interface Clause {
  text: string;
  join: string;
  collect: boolean;
  activate: boolean;
  mentions: Array<{ forge: ForgeSpec; word: string; count: number | undefined; plural: boolean }>;
}

const JOIN = /([.!?;:\n]+(?!\d)|,(?!\d)|(?<!\p{L})(?:and|then|while|but|so|to|ve|sonra|ardından|ama)(?!\p{L}))/iu;

function readClauses(brief: string, kits: ForgeKit[], language: Language): Clause[] {
  const parts = brief.split(JOIN);
  const clauses: Clause[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i] ?? "";
    const words = text.match(/\d+(?:[.,]\d+)?|\p{L}+/gu) ?? [];
    const folded = words.map(fold);
    const collect = folded.some((w) => COLLECT.test(w));
    const activate = folded.some((w) => ACTIVATE.test(w));

    const hits: Array<{ index: number; kit: string }> = [];
    words.forEach((word, index) => {
      const kit = interpretPrompt(word, kits)?.spec.kit;
      // "red light" on its own colors something; it does not ask for a lamp.
      if (!kit || (index > 0 && !interpretPrompt(`${words[index - 1]} ${word}`, kits))) return;
      if (hits.at(-1)?.kit === kit) hits.pop();
      hits.push({ index, kit });
    });
    const mentions = hits.map(({ index, kit }, n) => {
      const from = n === 0 ? 0 : hits[n - 1]!.index + 1;
      const to = n === hits.length - 1 ? words.length : index + 1;
      const own = folded.slice(from, index + 1);
      const amount = own.findIndex((w, k) => numberOf(w) !== undefined && !/^(m|cm|met|x|min|dak|dk|sec|san)/.test(own[k + 1] ?? ""));
      const word = folded[index]!;
      return {
        forge: interpretPrompt(words.slice(from, to).join(" "), kits.filter((k) => k.id === kit))?.spec ?? { kit },
        word,
        count: amount >= 0 ? Math.min(6, Math.max(1, numberOf(own[amount])!)) : undefined,
        plural: language === "tr" ? /l[ae]r/.test(word) : word.endsWith("s"),
      };
    });
    const power = folded.find((w) => /^(power|electric|generator|elektri|jenerator|guc(u|unu)?$|enerji)/.test(w));
    if (power && (activate || collect) && !hits.some((h) => h.kit === "power_terminal")) {
      mentions.push({ forge: { kit: "power_terminal" }, word: power, count: undefined, plural: false });
    }
    clauses.push({ text, join: fold(parts[i - 1] ?? "."), collect, activate, mentions });
  }
  // "Collect two crates and three barrels" / "iki sandığı ve üç varili topla": one verb for both.
  clauses.forEach((clause, i) => {
    if (clause.collect || clause.activate || !clause.mentions.some((m) => m.count)) return;
    const next = clauses[i + 1];
    const donor =
      language === "tr" && next?.join === "ve" ? next : /^(and|ve|,)$/.test(clause.join) ? clauses[i - 1] : undefined;
    clause.collect = donor?.collect ?? false;
    clause.activate = donor?.activate ?? false;
  });
  return clauses;
}

function goalAction(kit: string, clause: Clause, word: string): Action | undefined {
  if (kit === "power_terminal") return "activate";
  if (kit === "access_keycard") return "collect";
  if (kit === "valve_pipe") return clause.activate || /^(valve|vana)/.test(word) ? "activate" : undefined;
  if (kit === "bulkhead_light") return clause.activate ? "activate" : undefined;
  if (clause.collect) return "collect";
  return kit === "supply_crate" && clause.activate ? "activate" : undefined;
}

const TITLE = /(?:called|titled|named|adı|ismi|adlı)\s+((?:\p{Lu}[\p{L}\d'’]*\s?){1,6})/u;
const QUOTED = /["“”«]([^"“”«»]{2,60})["“”»]/u;

/**
 * Reads a brief, English or Turkish, into a plan by rules: no model, no network, the same answer
 * every time. It knows the prop kits, colors, counts, places, room sizes and time limits, and says
 * what it had to assume or leave out.
 */
export function draftPlan(brief: string, kits: ForgeKit[], projectName: string): Draft {
  const folded = fold(brief);
  const language: Language =
    /[ğşıİçöü]/i.test(brief.replace(/i/gi, "")) || /\b(bir|ve|oyun|oyuncu|oda|kapi)\b/.test(folded) ? "tr" : "en";
  const notes: string[] = [];
  const missing = MISSING.filter(([rule]) => rule.test(folded)).map(([, label]) => label);
  const setting = SETTINGS.find(({ match }) => match.test(folded));
  const colors = { ...(setting?.colors ?? DEFAULT_COLORS) };

  let door: ForgeSpec = { kit: "security_door" };
  const goals: Array<{ forge: ForgeSpec; action: Action; count: number }> = [];
  const props: Array<{ forge: ForgeSpec; count: number }> = [];
  for (const clause of readClauses(brief, kits, language)) {
    if (clause.mentions.length === 0) {
      const glow = interpretPrompt(`door ${clause.text}`, kits)?.spec.glow;
      if (glow) colors.accent = glow;
    }
    for (const { forge, word, count, plural } of clause.mentions) {
      const plain = Object.keys(forge).length === 1;
      if (forge.kit === "security_door") {
        door = { ...door, ...forge, size_m: undefined };
        continue;
      }
      if (forge.kit === "wall_panel") {
        if (forge.paint) colors.wall = forge.paint;
        continue;
      }
      const action = goalAction(forge.kit, clause, word);
      const amount = count ?? (plural ? 2 : 1);
      if (action) {
        const same = goals.find((g) => g.forge.kit === forge.kit && g.action === action);
        if (same && (plain || Object.keys(same.forge).length === 1)) {
          same.count = Math.max(same.count, amount);
          if (!plain) same.forge = forge;
        } else {
          goals.push({ forge, action, count: amount });
        }
      } else if (forge.kit !== "bulkhead_light" && !(plain && !count && goals.some((g) => g.forge.kit === forge.kit))) {
        props.push({ forge, count: amount });
      }
    }
  }

  if (goals.length === 0) {
    goals.push(
      { forge: { kit: "power_terminal" }, action: "activate", count: 1 },
      { forge: { kit: "access_keycard" }, action: "collect", count: 1 },
    );
    notes.push("The brief names no goal, so the plan uses a power terminal and a keycard.");
  }
  if (goals.length > 5) notes.push("Only the first five goals are used.");
  if (props.length === 0) {
    for (const [kit, count] of [["fuel_barrel", 2], ["supply_crate", 1], ["valve_pipe", 1]] as const) {
      if (!goals.some((g) => g.forge.kit === kit)) props.push({ forge: { kit }, count });
    }
    notes.push("The brief names no other objects, so a few crates, barrels and pipes fill the room.");
  }

  // The first one with a number: "terminal" and "the second valve" are not times.
  const time = [...folded.matchAll(/\b(\d+|[a-z]+(?=\s))\s*(min(?:ute|s?\b)|dakika|dk|sec|saniye|sn)/g)].find((m) => numberOf(m[1]));
  const amount = numberOf(time?.[1]);
  const time_limit_s = amount ? Math.min(1800, Math.max(30, amount * (/^(min|da|dk)/.test(time![2]!) ? 60 : 1))) : 0;

  const snap = (meters: number) => Math.min(14, Math.max(6, Math.round(meters / 2) * 2)) as PlanIdea["room_m"][0];
  const measured = /(\d+)\s*(?:m\s*)?(?:x|by|×)\s*(\d+)/.exec(folded);
  const place = "(\\w+ )?(room|chamber|hall|vault|oda|salon|hangar|bunker|siginak|lab|depo|warehouse|factory|fabrika)";
  const side = setting?.side ?? 8;
  const room_m: PlanIdea["room_m"] = measured
    ? [snap(Number(measured[1])), snap(Number(measured[2]))]
    : new RegExp(`(small|tiny|cramped|narrow|kucuk|dar) ${place}`).test(folded)
      ? [6, 6]
      : new RegExp(`(big|large|huge|wide|buyuk|genis|dev) ${place}`).test(folded)
        ? [12, 12]
        : [side, side];

  const objectives = goals.slice(0, 5).map((goal) => ({
    ...goal,
    ...goalText(goal.forge.kit, goal.action, goal.count, language)!,
  }));
  const premise = brief.split(/(?<=[.!?])\s/)[0]?.trim() ?? "";
  const usable =
    /^.{12,140}[.!?]$/.test(premise) &&
    !fold(premise).match(/\w+/g)?.some((w) => COLLECT.test(w) || ACTIVATE.test(w) || /^(game|oyun|make|build|yap|player)/.test(w));
  const place_en = setting?.en ?? "the room";
  const place_tr = setting?.tr ?? "Odadan";

  const wanted: PlanIdea = {
    title: (QUOTED.exec(brief)?.[1] ?? TITLE.exec(brief)?.[1] ?? projectName).trim().slice(0, 60),
    genre: GENRES.find(([rule]) => rule.test(folded))?.[1] ?? "First-person adventure",
    language,
    colors,
    lighting_kelvin: /\bwarm\b|sicak/.test(folded) ? 3200 : /\bcold\b|\bicy\b|soguk|buzlu/.test(folded) ? 9500 : (setting?.kelvin ?? 7500),
    brightness: /dark|horror|scary|\bdim\b|karanlik|korku|los\b/.test(folded) ? 0.6 : /bright|sunlit|aydinlik|parlak/.test(folded) ? 1.4 : 1,
    ambience: AMBIENCES.find(([rule]) => rule.test(folded))?.[1] ?? setting?.ambience ?? "station",
    room_m,
    time_limit_s,
    intro: usable ? premise : language === "tr" ? "Kapı kilitli. Çıkmanın bir yolunu bul." : "The door is locked. Find a way out.",
    ending: language === "tr" ? `${place_tr} çıkmayı başardın.` : `You made it out of ${place_en}.`,
    door,
    objectives,
    props: props.slice(0, 8),
  };
  const idea = fitRoom(wanted, kits);
  if (String(idea.room_m) !== String(wanted.room_m)) {
    notes.push(`The room is ${idea.room_m.join(" x ")} m, so that everything fits.`);
  }
  return { idea, notes, missing };
}

/** The sample game. `pnpm t2:signal-below` builds it for real. */
export const SIGNAL_BELOW: { brief: string; idea: PlanIdea } = {
  brief:
    "An abandoned underground research room has lost power. Restart the power terminal, take the access keycard and leave through the security door.",
  idea: {
    title: "Signal Below",
    genre: "First-person sci-fi horror",
    language: "en",
    colors: DEFAULT_COLORS,
    lighting_kelvin: 7500,
    brightness: 1,
    ambience: "station",
    room_m: [8, 8],
    time_limit_s: 0,
    intro: "Sector 01 is running on its last battery. The door will not open without power.",
    ending: "Sector 01 cleared. The signal is back.",
    door: { kit: "security_door" },
    objectives: [
      {
        forge: { kit: "power_terminal" },
        action: "activate",
        count: 1,
        label: "Restore backup power",
        done: "Backup power is online.",
      },
      {
        forge: { kit: "access_keycard" },
        action: "collect",
        count: 1,
        label: "Take the access keycard",
        done: "Keycard in hand.",
      },
    ],
    props: [
      { forge: { kit: "fuel_barrel" }, count: 2 },
      { forge: { kit: "supply_crate" }, count: 1 },
      { forge: { kit: "valve_pipe" }, count: 1 },
    ],
  },
};
