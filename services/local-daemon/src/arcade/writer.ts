import { ARCADE_READY_SOUNDS, ArcadeDesignSchema, type ArcadeDesign, type Project } from "@zoawu/contracts";
import { misspelt, unknownArt } from "@zoawu/engine-adapters";
import { leaveOut } from "@zoawu/core";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import type { Openness } from "../play/talk.js";
import { recipesFor } from "./recipes.js";
import { skillText, type Skill } from "./skills.js";

export interface ArcadeGame {
  design: ArcadeDesign;
  code: string;
}
const MOST_CODE = 90_000;
const REPAIRS = 2;

const EditSchema = z.object({ find: z.string().min(1), put: z.string() });
export type Edit = z.infer<typeof EditSchema>;
/** The words that old games do without must come from whoever writes: a default would put English into a game of another language. */
const { words } = ArcadeDesignSchema.shape;
const DesignSchema = ArcadeDesignSchema.extend({ words: z.object(Object.fromEntries(Object.entries(words.shape).map(([key, word]) => [key, word instanceof z.ZodDefault ? word.unwrap() : word]))) as unknown as typeof words });
const ChangeSchema = z.object({
  edits: z.array(EditSchema).max(40).describe("Replacements in the script, in order. `find` is copied from it letter by letter and stands in it exactly once."),
  design: DesignSchema.partial().nullable().describe("Only what changes in the design, or null"),
});

export const LIGHT: Openness = {
  of: "this light game",
  can: "The game can be anything in two or simple three dimensions with quick rounds for one player, alone, without a network: hypercasual, arcade, puzzle, platformer, runner, shooter, racing, tower defence, idle, cards, board games, word and quiz games, roguelikes, small strategy. It runs on phones and computers. Pictures are drawn by code; no photographs, no lifelike people, no online play, no purchases or advertisements.",
  about: "what the hand does, how a round is won or lost, upright or lying screen, look and mood, how hard, levels or endless",
};

/** What the script has to work with. The shell keeps every promise made here: templates/web-game/shell.js. */
const RULES = `You make small games that people cannot put down, at the level of the best studios for light games. You write one JavaScript file for a shell that is already there.

THE SHELL gives: title screen with a menu, settings, choice of levels, score, level, hearts, pause, end screen with best score and stars, sound button, music, full screen, gamepad (it holds the same keys), and any screen size. Never draw those yourself, and write no words that the shell already shows.
Your file calls Zoawu.game({ gravity, create, update, observe, bot }) once. create(...) runs anew for every round, so set every variable of the round there. At the top of the file stand only plain values and functions: nothing there may touch Z, Phaser, THREE or CANNON. No import, no network, no files, no HTML, no localStorage, no timers of the browser: Z.every and Z.after do that.

Z, for every game:
- Z.W, Z.H: the size of the picture in points. The short side is 720; the long one differs with the screen (1120 to 1600), so place things by Z.W and Z.H, never by fixed numbers. Keep the top 110 points free of what matters: the score stands there.
- Z.colors.back/ink/accent/main/second/good/bad as "#rrggbb"; Z.color("accent") as a number.
- Z.on("tap"|"press"|"release"|"move", (x,y)=>…), Z.on("drag", (dx,dy,x,y)=>…), Z.on("swipe", (dir)=>…) with "left" "right" "up" "down", Z.on("key"|"keyup", (name)=>…). Names of keys: left right up down action other (arrows or WASD, Space, X). Z.keys.left and so on while held. Z.pointer {x,y,down}. Z.pad(["left","right","action"]) shows thumb buttons on phones for them.
  EVERY game must work wholly by finger AND wholly by keys or mouse.
- Z.add(points), Z.tell({score, level, lives}). Z.win(stars), Z.lose() end the round.
- With "levels": n in the design, the game has n levels: Z.stage says which one is played (1 to n), Z.win(1 to 3 stars) opens the next. Lay out each level from Z.stage by hand or by a rule that never repeats itself: every one can be won in 30 to 90 seconds, each brings something the ones before had not, the last is the great one. Say in a word at the start what is new. Stars are for skill, never for luck. Z.say(text) shows a short line. Z.best.
- Z.sound(name, pitch): ${ARCADE_READY_SOUNDS.join(" ")}. Z.tone(n) plays the n-th tone of the scale. Sounds and music share one key, so n counting up is a melody that fits. Music grows by itself with the round; Z.heat(0..1) lifts it at once for a big moment. Z.pulse goes from 1 to 0 with each beat: let scenery and pickups breathe with it.
  Optional design.sounds: up to six {id, caption (English), seconds (0.2–3), fallback (a ready name)}. Use Z.sound(id); the fallback plays until its take is made.
- Z.streak() one more in a row: it sounds a tone higher each time, shows ×2, ×3… and answers what a point is worth now; Z.streak(0) breaks it.
- Time of the round: Z.time in seconds, Z.ramp(from, to, seconds) for anything that grows harder and settles, Z.tide (0 to 1) swells and leaves room to breathe: use it for how much comes. Z.every(seconds or a function, work) answers a function that ends it, Z.after(seconds, work).
- Feel: Z.squash(thing, 0.25), Z.freeze(ms) for a blow, Z.slow(to, seconds) for a great moment, Z.flash(color), Z.shake(strength), Z.buzz(ms).
- Z.count(stat, n) for the goals of the design. They last over rounds.
- Z.random(),  Z.between(a,b), Z.pick(list), Z.save(key,value), Z.load(key).
- observe(Z) and bot(look, memory) are the game's own player, and they live apart. observe(Z) runs in the game and returns what a player sees, as plain data (numbers, words, lists, under 20000 letters): return { me: { x: hero.x, y: hero.y }, gaps: gaps.map((g) => ({ x: g.x, y: g.y })) }. It changes nothing.
  bot(look, memory) runs outside the game, where no variable that create or update sets has a value and Z does not exist. It is asked up to twelve times a second and knows only look: { W, H, time, round, stage, score, best, level, lives, goals, keys, pointer, seen }, where seen is the last answer of observe. look is read-only: copy a list before you sort it. memory is an empty object that lasts for one round. It may use functions and fixed values from the top of the file.
  It returns what a hand would do now, and nothing else: {tap:[x,y]}, {press:[x,y]} to hold and move, {press:false} to let go, {move:[x,y]} (the mouse goes there; on a phone a finger lies there), {drag:[x1,y1,x2,y2]}, {swipe:"left"}, {key:"action"}, {hold:["right"]}, or {}. These become real touches, clicks and keys, so aim inside the picture and not at the buttons of the shell. It must play well enough to score within ten seconds and to come far in thirty. The game is tested with it, and with levels it must win every single one, so teach it whatever a later level brings, and let observe show it.
- The same game is also tried with nobody at it. Whoever does nothing must not win, and must not get nearly as many points as the player.

2d (Phaser 4, arcade physics): create(scene, Z), update(scene, Z, dt), dt in seconds. gravity is the pull downwards for bodies.
- Z.picture(name, w, h, (c,w,h)=>…) paints a texture once with a canvas 2D context; then Z.image(x,y,name) or Z.body(x,y,name) (with physics) places it. They come with a scale of Z.k: for another size use setScale(Z.k * s), and in tweens scale: Z.k * s. Paint with form: rounded shapes, light from above, a darker rim, eyes that look. Never plain rectangles and circles alone.
- The names in "art" of the design are ready, finely drawn pictures, 96 points wide: Z.image(x,y,"fox"). Prefer them for figures, food, animals, vehicles, treasure; paint tiles, ground and what must fit exactly.
- Z.body(x,y,name,{round,still}). With "physics": "solid" (Matter) also {bounce,grip,weight}; there gravity 1000 is that of the earth, and scene.matter gives joints and springs.
- Z.backdrop("hills"|"sky"|"forest"|"desert"|"city"|"space"|"sea"|"cave"|"grid") paints scenery in three depths in the colours of the design; its answer has move(dx,dy) for going along. Z.trail(thing, color) leaves a trail.
- Z.burst(x,y,color,count), Z.popup(x,y,text,color). scene.add, scene.physics.add, scene.tweens are Phaser's. Draw no Graphics anew each frame. No camera zoom.
3d (three.js): create(world, Z), update(world, Z, dt); world = {THREE, scene, camera, sun, sky, renderer}. Sky, sun with shadow and fog are there; set castShadow and receiveShadow, the camera, and scene.background and fog if you want others. Z.light(x,y,z) keeps the shadow with whoever is followed. Z.burst(x,y,z,color,count), Z.screen(x,y,z) gives [x,y] in the picture. Do not render yourself. Z.toy(kind, color, size) gives ready things that stand on the ground (y 0 is their foot, about one unit wide): box ball crate barrel tree pine rock house tower car coin gem ring spike person cloud flag. Z.sprite(name, size) shows a picture of "art" upright. Z.mat(color, shine) is a shared material. Build what is missing from several simple shapes; use InstancedMesh for many. Take things out with Z.gone(thing).
- With "physics": "solid": Z.solid(thing, {weight, still, bounce, grip, hit:(other, speed)=>…}) gives it a true body and answers it: body.applyImpulse(new CANNON.Vec3(x,y,z)), body.velocity.set(x,y,z), body.angularVelocity. gravity is about 20. Then move the body, not the thing. The ground is a still body too. Under 150 draws a picture.

WHAT MAKES IT GOOD, and what it is judged by:
- One clear idea that is understood in three seconds without reading. The first point comes within five seconds, and the first ten seconds are easy.
- It grows harder steadily, and something new comes in about every twenty seconds: another kind of enemy, piece, gap or rule. No two rounds are alike, and none is unfair: everything can be seen coming and be answered.
- It answers the hand in the same picture. Everything that happens is felt: squash and stretch, small overshoot, sparks, a short shake, a sound; big moments bigger than small ones.
- Risk pays: a harder way brings more, a streak counts up and can be lost.
- The picture is composed: a background with depth in two or three layers that move or breathe, a clear difference between what helps, what harms and what is only scenery, never by colour alone. Nothing important under a finger or outside the picture.
- Clean work: what left the picture is destroyed or used again; movement by dt, the same at 30 and 240 pictures a second; no endless loops.`;

const DESIGN = `The design: colors that fit together with strong contrast between back and the things played with; ink readable on back, onAccent readable on accent. shape portrait for what one thumb plays, landscape for what needs width. words and all texts in the language of the wish. If the wish gives no title, find a short, original one; never the name or the figures of an existing game. art: names from Microsoft's Fluent emoji set in English with hyphens (fox, gem-stone, rocket, red-apple), only those that the script shows. levels: 6 to 30 when the game is one of levels, stages, courses or puzzles, else leave it out; an endless game has none. The first three names in art stand large on the title screen: put the hero first or second. goals: 3 to 6 small aims over many rounds, the first reached in the first round; the script counts them. Keep players by a good game, never by tricks: no fake timers, no guilt, no chance that is sold.`;

/** The script with its replacements, or what does not fit. */
export function edited(code: string, edits: readonly Edit[]): { code: string; wrong: string[] } {
  const wrong: string[] = [];
  for (const { find, put } of edits) {
    const at = code.indexOf(find);
    if (at < 0) wrong.push(`This does not stand in the script: ${find.slice(0, 160)}`);
    else if (code.indexOf(find, at + 1) >= 0) wrong.push(`This stands in the script more than once: ${find.slice(0, 160)}`);
    else code = code.slice(0, at) + put + code.slice(at + find.length);
  }
  return { code, wrong };
}

/** What keeps a game from being tried at all. */
export async function codeProblems({ code, design }: ArcadeGame): Promise<string[]> {
  if (code.length > MOST_CODE) return [`The script has ${code.length} characters, more than ${MOST_CODE}.`];
  const wrong = await misspelt(code);
  if (wrong) return [`It cannot be read. ${wrong}`];
  return [
    ...(/\bZoawu\s*\.\s*game\s*\(/.test(code) ? [] : ["Zoawu.game is never called."]),
    ...(/\bbot\b/.test(code) ? [] : ["There is no bot(look, memory), so the game cannot be tried."]),
    // Games from before the player lived apart have a bot(Z) that reads the game itself. It cannot do that any more.
    ...(/\bobserve\b/.test(code) ? [] : ["There is no observe(Z). The bot runs outside the game and knows only what observe(Z) returns: write observe(Z), and let bot(look, memory) play from look.seen instead of Z and the variables of the game."]),
    ...unknownArt(design.art),
    ...design.art.filter((name) => !code.includes(name)).map((name) => `"${name}" is in the art of the design, but the script never shows it.`),
    ...design.goals.filter(({ stat }) => !new RegExp(`Z\\.count\\(\\s*["'\`]${stat}["'\`]`).test(code)).map(({ stat }) => `The goal "${stat}" is never counted with Z.count("${stat}").`),
    ...(design.levels && !/\bZ\s*\.\s*stage\b/.test(code) ? ["The design has levels, but the script never asks Z.stage which one is played."] : []),
    ...(/\bupdate\b/.test(code) ? [] : ["There is no update."]),
  ];
}

export interface ArcadeAsk {
  project: Project;
  signal: AbortSignal;
  tell: (said: string) => void;
  /** The crafts that go along with this question. */
  skills?: readonly Skill[];
}
type Ask = <S extends z.ZodType>(schema: S, prompt: string, told: string, pictures?: readonly Buffer[]) => Promise<z.infer<S>>;
const asker = (services: LocalRuntimeServices, mind: MindChoice, { project, signal, tell, skills = [] }: ArcadeAsk): Ask => (schema, prompt, told, pictures) =>
  askJson(services, mind, { project, schema, signal, prompt: `${RULES}${skillText(skills)}\n\n${prompt}`, ...(pictures?.length && { pictures }), heard: (part) => {
    const code = (part as { code?: unknown } | undefined)?.code;
    tell(typeof code === "string" ? `${told}: ${code.split("\n").length} lines` : told);
  } });
const shown = ({ design, code }: ArcadeGame) => `The design:\n${JSON.stringify(design)}\n\nThe script:\n${code}`;

/** A whole new game from a wish. */
export async function writeArcade(services: LocalRuntimeServices, mind: MindChoice, wish: string, input: ArcadeAsk): Promise<ArcadeGame> {
  const ask = asker(services, mind, input);
  const known = recipesFor(wish);
  const game = await ask(z.object({ design: DesignSchema, code: z.string().min(200) }), `${DESIGN}\n\nThe wish:\n${wish}${leaveOut(wish, "web")}${known.length ? `\n\nWhat is known to work in such games. Take what fits the wish, and add one idea of your own that nobody has seen:\n${known.map((r) => `- ${r.kind}: ${r.how}`).join("\n")}` : ""}\n\nThink first about what makes exactly this game a pleasure, then write the design and the whole script.`, "Writes the game");
  return sound(ask, game, input);
}

/** A change of the game there is: what the person wants, what the trial found, or what the pictures show. */
export async function changeArcade(services: LocalRuntimeServices, mind: MindChoice, game: ArcadeGame, why: string, input: ArcadeAsk, pictures?: readonly Buffer[]): Promise<ArcadeGame> {
  const ask = asker(services, mind, input);
  const { edits, design } = await ask(ChangeSchema, `${DESIGN}\n\n${shown(game)}\n\n${why}`, pictures?.length ? "Looks at the pictures" : "Changes the game", pictures);
  return sound(ask, applied(game, edits, design), input);
}

const applied = (game: ArcadeGame, edits: readonly Edit[], design: Partial<ArcadeDesign> | null): ArcadeGame & { wrong: string[] } => ({
  ...edited(game.code, edits),
  // Its name on the disk stays, so that the best score does.
  design: ArcadeDesignSchema.parse({ ...game.design, ...design, id: game.design.id }),
});

/** Has what cannot even be read put right by whoever wrote it. */
async function sound(ask: Ask, game: ArcadeGame & { wrong?: string[] }, input: ArcadeAsk): Promise<ArcadeGame> {
  let now = game;
  for (let i = 0; ; i++) {
    const wrong = [...(now.wrong ?? []), ...(await codeProblems(now))];
    if (!wrong.length) return { design: now.design, code: now.code };
    if (i === REPAIRS) throw new Error(`The script of the game does not hold together:\n${wrong.slice(0, 4).join("\n")}`);
    input.tell(`Puts ${wrong.length} ${wrong.length === 1 ? "thing" : "things"} right`);
    const { edits, design } = await ask(ChangeSchema, `${shown(now)}\n\nThis is wrong:\n${wrong.map((w) => `- ${w}`).join("\n")}\n\nPut it right. What was replaced already stands in the script above.`, "Puts it right");
    now = applied(now, edits, design);
  }
}

export const FAULTS = (faults: readonly string[]) => `The game was played by its own player on a phone and on a computer. This was found:\n${faults.map((f) => `- ${f}`).join("\n")}\n\nFind the cause of each and put it right there. Change nothing else.`;
export const LOOK = (names: readonly string[]) => `These pictures were taken while the game played itself, in this order: ${names.join(", ")}. Look at them as somebody who just downloaded it and gives it ten seconds. What looks unfinished, empty, unclear, cut off, too small, or hard to tell apart? What would make them keep playing? Put right the few things that change most, at most five, with edits that fit the script exactly. If it already is as good as the best of its kind, send no edits.`;
