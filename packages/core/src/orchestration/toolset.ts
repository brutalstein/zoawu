import type { GameNeed, GameReading, ToolState, Toolset } from "@zoawu/contracts";
import { fold } from "../plan/brief.js";
import { lacking, type Feature } from "./features.js";

/** What comes with Zoawu itself and is always there. */
export const BUILT_IN = "zoawu";

interface Candidate {
  tool: string;
  /** What it is worth to any game, and what it adds for each point of a need. */
  base: number;
  per?: Partial<Record<GameNeed | "open", number>>;
  /** Only with this engine. */
  engine?: string;
  why: string;
}
interface Craft {
  id: string;
  label: string;
  /** The craft is left out when the game does not ask for it. */
  needs?: GameNeed;
  /** Only games of these engines have use for it. */
  engines?: string[];
  tools: Candidate[];
}

/**
 * Every craft a game needs and what can do it. A new tool is a line here and an entry in
 * `packages/engine-adapters/src/tools.ts`; the choice is worked out from the game and the computer.
 */
export const CRAFTS: Craft[] = [
  {
    id: "engine",
    label: "Engine",
    tools: [
      { tool: "unreal", base: 2, per: { people: 2, realism: 2, film: 2, combat: 1, open: 2 }, why: "Lifelike people, light and film scenes" },
      { tool: "web", base: 1, per: { light: 6 }, why: "Two or simple three dimensions, for phones, browsers and computers" },
      // It builds one closed room, so open country is not for it.
      { tool: "unity", base: 8, per: { film: 1, open: -6 }, why: "Small rooms, built and played in minutes" },
    ],
  },
  {
    id: "people",
    label: "People",
    needs: "people",
    tools: [{ tool: "metahuman", base: 9, engine: "unreal", why: "Faces and bodies that hold up in close-up, and speak" }],
  },
  {
    id: "clothes",
    label: "Clothes",
    needs: "people",
    tools: [{ tool: "fab", base: 8, engine: "unreal", why: "Ready clothes that fit every body, in any colour" }],
  },
  {
    id: "writing",
    label: "Reading and writing",
    tools: [
      { tool: "claude", base: 6, per: { speech: 1 }, why: "Understands a whole brief and writes the script" },
      { tool: "codex", base: 5, per: { speech: 1 }, why: "Understands a whole brief and writes the script" },
      { tool: "ollama", base: 3, why: "Stays on this computer, understands less" },
      { tool: BUILT_IN, base: 1, why: "Finds the known words of a brief, without a model" },
    ],
  },
  {
    id: "props",
    label: "Objects",
    engines: ["unreal", "unity"],
    tools: [
      { tool: "blender", base: 5, why: "Built to size, colored and worn as you say, with light versions" },
      { tool: "polyhaven", base: 2, per: { realism: 2 }, why: "Scanned from real things, free for any use" },
    ],
  },
  {
    id: "light",
    label: "Light and surfaces",
    engines: ["unreal", "unity"],
    tools: [
      { tool: "polyhaven", base: 3, per: { realism: 2, open: 1 }, engine: "unreal", why: "Measured skies and scanned ground" },
      { tool: "ambientcg", base: 2, per: { realism: 2 }, engine: "unreal", why: "Two thousand more scanned surfaces, free for any use" },
      { tool: BUILT_IN, base: 4, why: "Lamps and plain walls" },
    ],
  },
  {
    id: "voice",
    label: "Voices",
    engines: ["unreal", "unity"],
    needs: "speech",
    tools: [
      { tool: "voice", base: 4, per: { speech: 1 }, why: "Natural English voices, made from a description" },
      { tool: BUILT_IN, base: 1, why: "Subtitles only" },
    ],
  },
  {
    id: "music",
    label: "Music",
    tools: [{ tool: "ace-step", base: 4, engine: "unreal", why: "An instrumental score that follows the mission" }],
  },
  {
    id: "film",
    label: "Film",
    engines: ["unreal", "unity"],
    needs: "film",
    tools: [{ tool: "ffmpeg", base: 3, why: "Turns the pictures and the sound of a shot into a film" }],
  },
];

const worth = (c: Candidate, r: GameReading) =>
  c.base +
  Object.entries(c.per ?? {}).reduce((sum, [need, gain]) => sum + gain * (need === "open" ? (r.space === "open" ? 1 : 0) : (r[need as GameNeed] ?? 0)), 0);

export interface Pick {
  craft: string;
  label: string;
  tool: string;
  why: string;
  state: ToolState;
  /** Would suit this game better, but is not ready. */
  better?: string;
  /** Everything else that can do it, best first. */
  others: Array<{ tool: string; why: string; state: ToolState }>;
}

/**
 * The best tool for each craft of this game that the computer has ready. `wanted` is what the
 * person chose; it holds as long as that tool can do the craft at all. `asked` is what the brief wants
 * in particular: an engine that lacks a hard part of it is no candidate, however well it suits otherwise.
 */
export function chooseTools(reading: GameReading, tools: Array<{ id: string; state: ToolState }>, wanted: Toolset["picks"] = {}, asked: readonly Feature[] = []): Pick[] {
  const hard = asked.filter((f) => f.hard);
  const stateOf = (id: string): ToolState => (id === BUILT_IN ? "ready" : (tools.find((t) => t.id === id)?.state ?? "missing"));
  let engine: string | undefined;
  return CRAFTS.flatMap((craft) => {
    if ((craft.needs && !reading[craft.needs]) || (craft.engines && !craft.engines.includes(engine ?? ""))) return [];
    const ranked = craft.tools
      .filter((c) => !c.engine || c.engine === engine)
      .sort((a, b) => worth(b, reading) - worth(a, reading));
    // Where nothing has all of it, the person hears what is missing instead of getting no engine.
    const able = craft.id === "engine" ? ranked.filter((c) => !lacking(hard, c.tool).length) : ranked;
    const fit = able.length ? able : ranked;
    const best = fit[0];
    if (!best) return [];
    const pick = ranked.find((c) => c.tool === wanted[craft.id]) ?? fit.find((c) => stateOf(c.tool) === "ready") ?? best;
    if (craft.id === "engine") engine = pick.tool;
    return [
      {
        craft: craft.id,
        label: craft.label,
        tool: pick.tool,
        why: pick.why,
        state: stateOf(pick.tool),
        ...(!wanted[craft.id] && best !== pick && { better: best.tool }),
        others: ranked.filter((c) => c !== pick).map((c) => ({ tool: c.tool, why: c.why, state: stateOf(c.tool) })),
      },
    ];
  });
}

type Level = 0 | 1 | 2 | 3;
const has = (text: string, rule: RegExp) => rule.test(text);

/**
 * How a brief asks for its game, by its words, English or Turkish. A connected model reads the same
 * things better; this is what the Studio goes by until then and without one.
 */
export function readGame(brief: string): GameReading {
  const text = fold(brief);
  const named = /\b(gta|first light|007|james bond|red dead|rdr|last of us|cyberpunk|uncharted|hitman|metal gear|call of duty|witcher|assassin)/.test(text);
  const flat = has(text, /\b2d\b|two.?dimension|iki boyut|side.?scroll|yandan|platformer|platform oyun|pixel|piksel|retro|8.?bit|16.?bit/);
  const casual = has(text, /hyper.?casual|hiper.?(casual|kejual)|\bcasual|match.?3|uclu esles|eslestirme|(phone|mobile|telefon|mobil) (game|oyun)|(for|on) (phones?|mobile)|telefon(lar)? icin|endless runner|sonsuz kosu|\brunner\b|kosu oyunu|\bcards? game|kart oyunu|board game|masa oyunu|\bquiz|bilgi yarisma|kelime oyunu|word game|tower.?defen[cs]e|kule savunma|idle game|clicker|yilan oyunu|snake game|tetris|flappy|breakout|pinball|\bchess|satranc|sudoku|solitaire|(mobile?|phone|telefon|android)\w* (game|oyun)|(for|on) (mobile|phones?|android)\b|one.?tap|tek dokun|shoot.?.?em.?up|bullet.?hell|arcade game|arcade oyun/);
  // These words also stand in tales of people and places. There they say nothing about the kind of game.
  const hint = has(text, /arcade|puzzle|bulmaca|endless|sonsuz|mobile|mobil|roguelike|\bidle\b|\bcards?\b/) && !has(text, /realist|gercekc|cinematic|sinematik|(first|third).?person|sahis|agent|ajan|suikast|assassin|\broom\b|\boda|escape|submarine/);
  const light: Level = !named && (flat || casual || hint) ? 3 : 0;
  if (light) {
    const view = has(text, /top.?down|isometric|izometrik|kusbakisi|tower.?defen|kule savunma/) ? "top" : flat ? "side" : "fixed";
    return { kind: `${flat ? "2D" : "Light"} ${has(text, /puzzle|bulmaca|match.?3|esles|sudoku|kelime|word/) ? "puzzle" : has(text, /platform/) ? "platformer" : has(text, /runner|kosu|endless|sonsuz/) ? "runner" : "arcade game"}`, view, space: "room", people: 0, realism: 0, speech: 0, film: 0, combat: has(text, /shoot|ates|bullet|silah|gun\b/) ? 2 : 0, light };
  }
  const real = named || has(text, /realist|gercekc|photoreal|lifelike|cinematic|sinematik|aaa\b|next.?gen/);
  const simple = has(text, /low.?poly|cartoon|pixel|stylized|cizgi film|minimal/);
  const combat: Level = has(text, /shoot|gun|pistol|rifle|weapon|combat|fight|silah|tabanca|tufek|ates et|dovus|savas/) || named ? 3 : has(text, /stealth|sneak|infiltrat|assassinat|\btarget\b|\bkill|gizli|suikast|hedef|sizma|enemy|enemies|dusman|guard|koruma/) ? 2 : 0;
  const somebody = has(text, /\b(agent|detective|soldier|hero|guard|woman|man|people|person|character|spy|cowboy|knight|assassin|smuggler|judge|boss)|ajan|suikast|hedef|kacakci|dedektif|asker|kahraman|kadin|adam|insan|karakter|kovboy|sovalye/);
  const film: Level = has(text, /cinematic|sinematik|cutscene|film|movie|acted|oyunculuk/) || named ? 3 : has(text, /intro|ending|scene|sahne/) ? 1 : 0;
  const speech: Level = has(text, /dialog|diyalog|voice|acted|seslendirme|konus|speaks?\b|talks?\b/) || named ? 3 : has(text, /radio|telsiz|says/) ? 1 : film ? 1 : 0;
  const view = has(text, /third.?person|ucuncu sahis|over.the.shoulder|omuz/) || (named && !has(text, /call of duty|cyberpunk/)) ? "third" : has(text, /top.?down|isometric|izometrik|side.?scroll|kusbakisi/) ? "fixed" : "first";
  const space = has(text, /open.?world|acik dunya|city|sehir|town|kasaba|forest|orman|desert|col\b|mountain|dag\b|street|sokak|island|ada\b|road|harbou?r|liman/) || has(text, /\b(gta|red dead|rdr|witcher)/) ? "open" : has(text, /building|bina|mansion|konak|station|istasyon|casino|kumarhane|factory|fabrika|hotel|otel|castle|kale/) ? "building" : "room";
  return {
    kind: `${{ first: "First-person", third: "Third-person", fixed: "Fixed-view" }[view]} ${combat === 3 ? "action" : combat === 2 ? "stealth" : "adventure"}`,
    view,
    space,
    people: somebody || named ? (real || film === 3 ? 3 : 2) : view === "third" ? 2 : 0,
    realism: simple ? 0 : real ? 3 : somebody ? 2 : 1,
    speech,
    film,
    combat,
    light,
  };
}
