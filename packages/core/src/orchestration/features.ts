import type { GameReading } from "@zoawu/contracts";
import { fold } from "../plan/brief.js";

/** Something a person may ask of a game that not every engine route of Zoawu can make. */
export interface Feature {
  id: string;
  /** Stands in "Not possible yet: …". */
  label: string;
  /** The ways of making a game that have it today. Empty: none. */
  engines: readonly string[];
  /** What comes nearest, for the person. */
  instead: string;
  /** Without it, it is another game: only an engine that has it may be chosen, as long as there is one. */
  hard?: true;
  words?: RegExp;
  reads?: (reading: GameReading) => boolean;
}

/**
 * The one list of what can be asked for and which way of making a game has it. Words are matched without accents.
 * Who teaches an engine something new adds the engine here, together with the test that proves it.
 */
export const FEATURES: readonly Feature[] = [
  { id: "phone", label: "running on a phone", engines: ["web"], hard: true, instead: "Light games run on phones", words: /\b(phones?|mobile|android|telefon\w*|mobil)\b(?! (box|booth|call|kulube))/ },
  { id: "browser", label: "running in a browser", engines: ["web"], hard: true, instead: "Light games run in a browser", words: /\b(in|for|on) (a |the )?(web )?browsers?\b|web (game|oyunu)|tarayici/ },
  { id: "lifelike", label: "lifelike people", engines: ["unreal"], hard: true, instead: "A lifelike 3D game has them", reads: (r) => r.people >= 2 && r.realism >= 2 },
  { id: "ios", label: "an iPhone or iPad app", engines: [], instead: "The web page of a light game also opens in Safari", words: /\bios\b|iphone|ipad|app store\b/ },
  { id: "console", label: "a game for consoles", engines: [], instead: "It is made for Windows", words: /playstation|\bps[45]\b|\bxbox|nintendo|\bswitch (game|oyun)|\bkonsol(a|lar)?\b|\bconsoles?\b/ },
  { id: "vr", label: "virtual reality", engines: [], instead: "It is played on a screen", words: /\bvr\b|virtual reality|sanal gerceklik/ },
  { id: "online", label: "playing together", engines: [], instead: "It is made for one player", words: /multi.?player|\bco.?op\b|\bonline\b|\bmmo|split.?screen|two players|cok oyunculu|cevrim ?ici|birlikte oyna|iki kisilik/ },
  { id: "shop", label: "purchases, advertisements or online score lists", engines: [], instead: "The best score is kept on the device", words: /in.?app purchase|microtransaction|leader.?board|\bads\b|advert|uygulama ici satin|reklam|cevrim ?ici siralama/ },
  { id: "drive", label: "vehicles to drive or fly", engines: ["web"], instead: "A light game can be about racing. In a mission, boats and cars stand or leave with the player", words: /\bdrive\b(?! (them|him|her)\b)|\bdriving\b|\bdriveable|car chase|\bracing|fly (a|the) (plane|helicopter|ship)|araba (sur|kullan|yaris)\w*|arac (sur|kullan)\w*|\byaris oyunu|ucak (sur|ucur)\w*|surulebil/ },
  { id: "melee", label: "fist and sword fights as the core of play", engines: ["web"], instead: "A mission has takedowns from behind and a pistol", words: /\bmelee|sword ?fight|fist ?fight|martial art|hack.?and.?slash|souls.?like|kilic (dovus|savas)\w*|yumruk|yakin dovus/ },
  { id: "build", label: "building, crafting and survival", engines: ["web"], instead: "A light game can be about building or surviving", words: /\bcraft(ing)?\b|base.?building|survival (game|craft)|minecraft|\bsandbox building|hayatta kalma|zanaat|us kur/ },
  { id: "levels", label: "levels, skills and an inventory that grow over many hours", engines: ["web"], instead: "A mission is replayed in other ways", words: /\brpg\b|skill tree|level(l)?ing up|level up|yetenek agaci|seviye atla/ },
  { id: "cold", label: "snow, desert, city or forest as a whole land", engines: ["web"], instead: "Missions take place on tropical, northern or Mediterranean land by the sea", words: /\bsnow(y|storm)?\b|\bdesert\b|\b(city|cities|metropolis|town)\b|\bforest\b|\bkar(li|lar)?\b(?! ver)|\bcol(de|un)?\b|\bsehir\w*|\bkasaba\w*|\borman\w*/ },
  { id: "save", label: "saving in the middle of play", engines: ["web"], instead: "A mission is one sitting of ten to thirty minutes", words: /save.?(game|slot|point|anywhere)|checkpoint|kayit noktasi|oyunu kaydet/ },
  { id: "pad", label: "a gamepad", engines: ["unreal"], instead: "Light games are played by finger, mouse and keys", words: /game.?pad|\bcontroller\b|oyun kolu/ },
];

const BEFORE = /\b(no|not|without|never|non|don'?t want|isn'?t)( [\w'-]+){0,2} $/;
const AFTER = /^[\w'-]*( [\w'-]+)? (yok|olmasin|olmayacak|istemiyorum|istemem|degil|olmadan)\b/;

/** What a brief asks for, out of the list. What it rules out is not asked for. */
export function readFeatures(brief: string, reading?: GameReading): Feature[] {
  const text = fold(brief);
  return FEATURES.filter(({ words, reads }) => {
    if (reading && reads?.(reading)) return true;
    if (!words) return false;
    return [...text.matchAll(new RegExp(words.source, "g"))].some((m) => !BEFORE.test(text.slice(0, m.index)) && !AFTER.test(text.slice(m.index + m[0].length)));
  });
}

/** Of these, what a way of making games does not have. */
export const lacking = (asked: readonly Feature[], engine: string): Feature[] => asked.filter((f) => !f.engines.includes(engine));

/** For whoever writes the game: what to leave out, so that nothing in it promises what the player will not get. */
export function leaveOut(brief: string, engine: string): string {
  const gaps = lacking(readFeatures(brief), engine);
  return gaps.length ? `\n\nThis game cannot have: ${gaps.map((f) => f.label).join("; ")}. Neither build on it nor mention it. ${gaps.map((f) => f.instead).join(". ")}.` : "";
}

/** One or two sentences for the person, or nothing when all of it can be made. */
export function tellLacking(gaps: readonly Feature[]): string {
  if (!gaps.length) return "";
  return `Not possible yet: ${gaps.map((f) => f.label).join("; ")}. ${gaps.map((f) => f.instead).join(". ")}.`;
}
