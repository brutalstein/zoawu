import type { PlanIdea, Scene, Shot } from "../packages/contracts/src/index.js";
import { SIGNAL_BELOW } from "../packages/core/src/index.js";

const shot = (subject: string, size: Shot["size"], move: Shot["move"], lens_mm: number, why: string, rest: Partial<Shot> = {}): Shot => ({
  ...{ subject, size, move, lens_mm, why },
  focus: size === "wide" ? "deep" : "subject",
  at_least_s: 0,
  ...rest,
});

/** An opening of about a minute. The camera never cuts, and it ends in the player's eyes. */
const LINES: Array<[en: string, tr: string, shot?: Shot]> = [
  ["Sector 01 was built to listen.", "Sektör 01 dinlemek için kuruldu.", shot("room", "wide", "push_in", 20, "A place made for patience, empty now.", { at_least_s: 11 })],
  ["For eleven years it heard nothing but rock.", "On bir yıl boyunca yalnızca kayayı duydu."],
  ["Then, nine days ago, something answered.", "Dokuz gün önce bir şey cevap verdi.", shot("door", "wide", "drift", 28, "What answered is not in here with us.", { at_least_s: 9 })],
  ["The crew went down to meet it.", "Ekip onu karşılamak için aşağı indi.", shot("door", "medium", "push_in", 35, "They left through this door.")],
  ["Nobody has come back up.", "Yukarı dönen olmadı."],
  ["The power went first, then the radio.", "Önce elektrik gitti, sonra telsiz.", shot("room", "wide", "drift", 24, "The room is running out.", { at_least_s: 8 })],
  ["This terminal has one battery left.", "Bu terminalde tek bir batarya kaldı.", shot("goal.g1", "medium", "push_in", 35, "The one thing that still works.", { at_least_s: 6 })],
  ["Start it, and the door will listen to you.", "Onu çalıştır, kapı seni dinler.", shot("goal.g1", "close", "hold", 50, "The player's first job.", { at_least_s: 7 })],
  ["Their keycard is where they left it.", "Kartları bıraktıkları yerde duruyor.", shot("goal.g2", "close", "push_in", 50, "Somebody put this down and meant to come back.", { at_least_s: 9 })],
  ["Take it. They will not need it.", "Al onu. Artık onlara gerekmiyor."],
  ["The way out is behind this door.", "Çıkış bu kapının arkasında.", shot("door", "medium", "pull_out", 35, "The same door, now the only hope.")],
  ["Whatever answered us is still on the line.", "Bize cevap veren her neyse hâlâ hatta."],
];

export function oneTake(): PlanIdea {
  const idea = structuredClone(SIGNAL_BELOW.idea);
  const opening: Scene = idea.script.scenes[0]!;
  opening.purpose = "The player learns what happened here, what to do, and that something is still listening.";
  opening.lines = LINES.map(([en, tr, shot], i) => ({ id: `l${i + 1}`, speaker: "control", text: { en, tr }, ...(shot && { shot }) }));
  return idea;
}
