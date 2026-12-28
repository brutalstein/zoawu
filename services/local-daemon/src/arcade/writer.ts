import { ARCADE_READY_SOUNDS, ArcadeDesignSchema, type ArcadeDesign, type ArcadeEngine, type Project } from "@zoawu/contracts";
import { ARCADE_EFFECTS, misspelt, unknownArt } from "@zoawu/engine-adapters";
import { leaveOut } from "@zoawu/core";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import { surfacesFor } from "../world/draw.js";
import type { OwnThing, Stock } from "./models.js";
import { recipesOf } from "./recipes.js";
import { ENGINE_SKILLS, SCANS, skillText, STUDIO_SKILL, type Skill } from "./skills.js";
import { studioIndex, StudioPickSchema, studioText } from "./studio.js";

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

/** What the script has to work with. The shell keeps every promise made here: templates/web-game/shell.js. */
const RULES = `You make games for one player at the level of the best studios. The wish decides what kind of game it is, how long, how hard, how it looks and what is in it; everything below is what you have to make it with. You write one JavaScript file for a shell that is already there.

THE SHELL gives: title screen with a menu, settings, choice of levels, score, level, hearts, pause, end screen with best score and stars, sound button, music, full screen, gamepad (it holds the same keys), and any screen size. Never draw those yourself, and write no words that the shell already shows.
Your file calls Zoawu.game({ gravity, create, update, observe, bot }) once. create(...) runs anew for every round, so set every variable of the round there. At the top of the file stand only plain values and functions: nothing there may touch Z, Phaser, THREE or CANNON. No import, no network, no files, no HTML, no localStorage, no timers of the browser: Z.every and Z.after do that.

Z, for every game:
- Z.W, Z.H: the size of the picture in points. The short side is 720; the long one differs with the screen (1120 to 1600), so place things by Z.W and Z.H, never by fixed numbers. Keep the top 110 points free of what matters: the score stands there.
- Z.colors.back/ink/accent/main/second/good/bad as "#rrggbb"; Z.color("accent") as a number.
- Z.on("tap"|"press"|"release"|"move", (x,y)=>…), Z.on("drag", (dx,dy,x,y)=>…), Z.on("swipe", (dir)=>…) with "left" "right" "up" "down", Z.on("key"|"keyup", (name)=>…). Names of keys: left right up down action other (arrows or WASD, Space, X). Z.keys.left and so on while held. Z.pointer {x,y,down}. Z.pad(["left","right","action"]) shows thumb buttons on phones for them.
  Every game works wholly by finger AND wholly by keys or mouse. Only one that the wish wants for computers alone says "only": "computer" in the design and does without fingers.
- "view": "first" in the design makes a game seen through the eyes of whoever is played. The shell then holds the mouse, turns it into Z.on("look", (yaw, pitch)=>…) and lets it go in its menus: add both to the angles of your camera, in radians, right and down are positive, set camera.rotation.order = "YXZ", and keep the pitch between -1.5 and 1.5. The right stick and strokes of a finger come the same way. Then there are three more keys: run (Shift), low (C, in the Windows app also Ctrl) and use (E). A click is a "tap" in the middle. Walk by Z.keys along the yaw. Eyes stand 1.65 high, camera.fov about 72 (then camera.updateProjectionMatrix()), camera.near 0.05. Never move or turn the camera against the hand except in a blow or a fright.
- Every game has a way in as from a studio, and the shell makes it: out of the dark the name of the studio, then the title, then the menu. You choose its look in the design, so that it belongs to this one game and to no other:
  "front": "poster" lays the title large over the cover, with one great button: for games of a hand, bright ones, those for phones. "cinema" opens as the large games for computers and consoles do: any key, then a menu at the left before the living world, and the name of the level over black at its beginning.
  "cover": what the painted picture behind the title shows, in English: the one moment that makes somebody want to play this, who or what is in it, the place, the light, the colours, the manner of painting. It fits the look of the game itself.
  "letters": those of the title: round (friendly), heavy (loud, sport, action), narrow (film, thriller, war), serif (epic, old, noble), tech (space, machines, racing), hand (painted, warm), worn (horror, ruins), pixel (only with "pixel").
  With "cinema", your game may give front(world, Z, dt) for deep games: it runs while the menu stands, before any hand plays, and moves the camera slowly through the finest view of the first level, with its light and its mood; create has run before. Keep the left third calm.
- Z.add(points), Z.tell({score, level, lives}). Z.win(stars), Z.lose() end the round.
- With "levels": n in the design, the game has n levels: Z.stage says which one is played (1 to n), Z.win(1 to 3 stars) opens the next. Lay out each level from Z.stage by hand or by a rule that never repeats itself: every one can be won, by a good hand in 30 to 90 seconds unless the wish wants long levels: then "levelSeconds" in the design says how many a quick hand needs that knows the level already (up to 600), and each is tried that long. Each brings something the ones before had not. Say in a word at the start what is new. Stars are for skill, never for luck. Z.say(text) shows a short line. Z.best.
- Z.sound(name, pitch): ${ARCADE_READY_SOUNDS.join(" ")}. Z.tone(n) plays the n-th tone of the scale. Sounds and music share one key, so n counting up is a melody that fits. Music grows by itself with the round; Z.heat(0..1) lifts it at once for a big moment. Z.pulse goes from 1 to 0 with each beat: let scenery and pickups breathe with it.
  Optional design.sounds: up to six {id, caption (English), seconds (0.2–3), fallback (a ready name)}. Use Z.sound(id); the fallback plays until its take is made.
- Z.streak() one more in a row: it sounds a tone higher each time, shows ×2, ×3… and answers what a point is worth now; Z.streak(0) breaks it.
- Time of the round: Z.time in seconds, Z.ramp(from, to, seconds) for anything that grows harder and settles, Z.tide (0 to 1) swells and leaves room to breathe: use it for how much comes. Z.every(seconds or a function, work) answers a function that ends it, Z.after(seconds, work).
- Feel: Z.squash(thing, 0.25), Z.freeze(ms) for a blow, Z.slow(to, seconds) for a great moment, Z.flash(color), Z.shake(strength), Z.buzz(ms).
- Z.count(stat, n) for the goals of the design. They last over rounds.
- Z.random(),  Z.between(a,b), Z.pick(list), Z.save(key,value), Z.load(key).
- observe(Z) and bot(look, memory) are the game's own player, and they live apart. observe(Z) runs in the game and returns what a player sees, as plain data (numbers, words, lists, under 20000 letters): return { me: { x: hero.x, y: hero.y }, gaps: gaps.map((g) => ({ x: g.x, y: g.y })) }. It changes nothing.
  bot(look, memory) runs outside the game, where no variable that create or update sets has a value and Z does not exist. It is asked up to twelve times a second and knows only look: { W, H, time, round, stage, score, best, level, lives, goals, keys, pointer, seen }, where seen is the last answer of observe. look is read-only: copy a list before you sort it. memory is an empty object that lasts for one round. It may use functions and fixed values from the top of the file.
  It returns what a hand would do now, and nothing else: {tap:[x,y]}, {press:[x,y]} to hold and move, {press:false} to let go, {move:[x,y]} (the mouse goes there; on a phone a finger lies there), {drag:[x1,y1,x2,y2]}, {swipe:"left"}, {look:[yaw, pitch]} (first person: turns the head by so many radians, at most 1.5 at once), {key:"action"}, {hold:["right"]}, or {}. These become real touches, clicks and keys, so aim inside the picture and not at the buttons of the shell. It must play well enough to get on within ten seconds and to come far in thirty. A game without points, levels or an end tells how far one has come with Z.tell({level}), so that this can be seen. The game is tested with it, and with levels it must win every single one, so teach it whatever a later level brings, and let observe show it.
- The same game is also tried with nobody at it. Whoever does nothing must not win, and must not get nearly as many points as the player.

2d (Phaser 4, arcade physics): create(scene, Z), update(scene, Z, dt), dt in seconds. gravity is the pull downwards for bodies.
- Z.picture(name, w, h, (c,w,h)=>…) paints a texture once with a canvas 2D context; then Z.image(x,y,name) or Z.body(x,y,name) (with physics) places it. They come with a scale of Z.k: for another size use setScale(Z.k * s), and in tweens scale: Z.k * s. Paint with form: rounded shapes, light from above, a darker rim, eyes that look. Never plain rectangles and circles alone.
- The names in "art" of the design are ready, finely drawn pictures, 96 points wide: Z.image(x,y,"fox"). Prefer them for figures, food, animals, vehicles, treasure; paint tiles, ground and what must fit exactly.
- Z.body(x,y,name,{round,still}). With "physics": "solid" (Matter) also {bounce,grip,weight}; there gravity 1000 is that of the earth, and scene.matter gives joints and springs.
- Z.backdrop("hills"|"sky"|"forest"|"desert"|"city"|"space"|"sea"|"cave"|"grid") paints scenery in three depths in the colours of the design; its answer has move(dx,dy) for going along. Z.trail(thing, color) leaves a trail.
- Z.burst(x,y,color,count), Z.popup(x,y,text,color). scene.add, scene.physics.add, scene.tweens are Phaser's. Draw no Graphics anew each frame. No camera zoom.
3d (three.js): create(world, Z), update(world, Z, dt); world = {THREE, scene, camera, sun, sky, renderer}. Sky, sun with shadow and fog are there; set castShadow and receiveShadow, the camera, and scene.background and fog if you want others. Z.light(x,y,z) keeps the shadow with whoever is followed. Z.burst(x,y,z,color,count), Z.screen(x,y,z) gives [x,y] in the picture. Do not render yourself. Z.toy(kind, color, size) gives ready things that stand on the ground (y 0 is their foot, about one unit wide): box ball crate barrel tree pine rock house tower car coin gem ring spike person cloud flag. Z.sprite(name, size) shows a picture of "art" upright. Z.mat(color, shine) is a shared material. Build what is missing from several simple shapes, and use InstancedMesh for many. Where READY ASSETS are listed below, they are finer than both. Take things out with Z.gone(thing).
- With "physics": "solid": Z.solid(thing, {weight, still, bounce, grip, hit:(other, speed)=>…}) gives it a true body and answers it: body.applyImpulse(new CANNON.Vec3(x,y,z)), body.velocity.set(x,y,z), body.angularVelocity. gravity is about 20. Then move the body, not the thing. The ground is a still body too. Under 150 draws a picture.

WHAT MAKES IT GOOD. Serve the game that was wished for: a tense shooter, a slow puzzle, a sad tale and a toy for a child want different things, and none of them wants a habit of another. Take from Z and from what follows only what this one gains from.
- The person understands what to do without a manual, at the pace that this game wants.
- What was wished for is what one feels and does most of the time, and it holds as long as the game lasts: by growing harder, by something new, by a tale that goes on, or by a calm that nothing breaks. Nothing is unfair: what harms can be seen coming and be answered.
- It answers the hand in the same picture, in the measure of the game: sparks and shakes for blows, a soft sound and a slow ease for calm.
- The picture is composed: a background with depth, a clear difference between what helps, what harms and what is only scenery, never by colour alone. Nothing important under a finger or outside the picture.
- Clean work: what left the picture is destroyed or used again; movement by dt, the same at 30 and 240 pictures a second; no endless loops.`;

const DESIGN = `The design: colors that fit together with strong contrast between back and the things played with; ink readable on back, onAccent readable on accent. shape portrait for what one thumb plays, landscape for what needs width. front, cover and letters for every game. view, only and levelSeconds only where the wish asks for first person, for computers alone, or for long levels. words and all texts in the language of the wish. If the wish gives no title, find a short, original one; never the name or the figures of an existing game. art: names from Microsoft's Fluent emoji set in English with hyphens (fox, gem-stone, rocket, red-apple), only those that the script shows. levels: as many as this game needs when it is one of levels, stages, courses, chapters or puzzles (2 to 60), else leave it out. The first three names in art stand large on the title screen. goals: aims over many rounds where they suit the game, up to nine, else none; the script counts them. Keep players by a good game, never by tricks: no fake timers, no guilt, no chance that is sold.`;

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
    ...engineProblems(design, code),
    ...modelProblems(design, code),
  ];
}

/** What of Z only an engine brings. */
const BRINGS: Record<ArcadeEngine, RegExp> = { jolt: /\bZ\s*\.\s*(walker|joint|ray)\b/, recast: /\bZ\s*\.\s*(ways|path|mover|somewhere)\b/, effekseer: /\bZ\s*\.\s*effect\b/ };
function engineProblems({ depth, engines = [] }: ArcadeDesign, code: string): string[] {
  if (depth === "2d") return engines.length ? [`"engines" are for deep games. A flat game leaves them out.`] : [];
  return [
    ...(Object.entries(BRINGS) as Array<[ArcadeEngine, RegExp]>).flatMap(([engine, words]) => { const used = words.exec(code); return used && !engines.includes(engine) ? [`${used[0]} needs "${engine}" in the "engines" of the design.`] : []; }),
    ...(engines.includes("jolt") && /\bCANNON\b/.test(code) ? ["With jolt there is no CANNON: give plain numbers instead."] : []),
    ...[...code.matchAll(/\bZ\s*\.\s*effect\s*\(\s*["'`]([^"'`]*)["'`]/g)].filter(([, name]) => !ARCADE_EFFECTS.includes(name!)).map(([, name]) => `There is no effect "${name}", only ${ARCADE_EFFECTS.join(", ")}.`),
  ];
}

function modelProblems({ depth, models = [] }: ArcadeDesign, code: string): string[] {
  if (depth === "2d") return models.length ? [`"models" are for deep games. A flat game leaves them out.`] : [];
  return [
    ...models.filter((id) => !code.includes(id)).map((id) => `"${id}" is in the models of the design, but the script never shows it.`),
    ...[...new Set(code.match(/\bown_[a-z0-9-]+/g) ?? [])].filter((id) => !models.includes(id)).map((id) => `"${id}" is not in the "models" of the design.`),
  ];
}

export interface ArcadeAsk {
  project: Project;
  signal: AbortSignal;
  tell: (said: string) => void;
  /** The crafts that go along with this question. */
  skills?: readonly Skill[];
  /** What the owner made in Create, that a deep game can take. */
  models?: readonly OwnThing[];
  /** The ready scans that a deep game is built of. */
  stock?: Stock | undefined;
  /** What the plan takes along, by id. Without one, everything is offered and nothing is asked for. */
  takes?: readonly string[] | undefined;
}
const ownText = (models: readonly OwnThing[]) => models.length ? `\n\nTHE OWNER'S OWN MODELS, made in Create. A deep game ("depth": "3d") shows them wherever the wish fits one: whoever made a fox wants to see that fox and not another. Those that the script shows stand by their id in "models" of the design, and only those, at most twelve; a flat game has none.
- Z.model(id, height) gives a new THREE.Group with its foot at its place, looking along +z, height units high (without height: as many units as metres below). Use it like a Z.toy: scene.add, Z.solid, Z.walker, Z.mover, Z.gone. Turn it with rotation.y = Math.atan2(vx, vz) where nothing else turns it.
- One with moves stands, walks, runs, falls and flies by itself, read from how fast it is moved: never play these. thing.play("attack") does another of its moves once and answers whether it has it, thing.play("sit", { hold: true }) does it until thing.play(null). "death" stays lying. One without moves is stiff: hop, tilt and squash it when it goes.
${models.map(({ id, name, size: [w, h, d], moves }) => `- ${id}: ${JSON.stringify(name)}, ${w} wide, ${h} high, ${d} deep${moves.length ? `, moves: ${moves.join(" ")}` : ", no moves"}`).join("\n")}` : "";
const metres = ([w = 0, d = 0, h = 0]: readonly number[]) => [w, h, d].map((cm) => Math.round(cm / 5) / 20).join("x");
const HOURS = ["clear", "partly cloudy", "overcast", "midday", "morning-afternoon", "sunrise-sunset", "night", "indoor", "urban", "nature"];
/** So many skies with nothing below them, and so many with a land around. */
const SKIES = 60;
export function stockText({ things, surfaces, skies }: Stock): string {
  const pure = (card: Stock["skies"][number]) => card.tags.includes("pure skies"), sky = (card: Stock["skies"][number]) => `${card.id}(${HOURS.filter((h) => card.tags.includes(h)).join(",")})`;
  return `\n\nREADY ASSETS for deep games ("depth": "3d"). They are how the studios work whose games fill seventy gigabytes and still run smoothly: ground, walls, rocks, plants, buildings, furniture, vehicles, tools, food and weapons are photographed and measured in the world, and maps are put together from them. Whenever the game shall look real, they are the first choice for all that they have, and a shape of your own or a Z.toy is for what no list has: marks of play, moving parts of a machine, a person or an animal. A game that shall look drawn, toy-like or abstract does without them. "assets" of the design names what the game takes along: {"things": [up to 24 names], "surfaces": [up to 6 names], "sky": one name}, only what the script shows, each letter by letter as in the lists.
What they give, all in metres (one unit is one metre; a person is 1.8 high):
- Z.model("name", height) one thing with its foot at its place, as it was measured; give height only to make it larger or smaller than it truly is. "name#2" is the third thing of a set. Scale by at most a third: a scan is true to size.
- Z.scatter("name", [[x, y, z, turn, size], …], {height, until}) many of one kind at once: grass, stones, trees, fence posts, crates. It is one thing for scene.add, Z.gone and Z.solid(it, {still: true}). Take it for everything that stands there more than three times, and turn and size (0.8 to 1.25) each one differently. It draws the near ones fully, the far ones with a tenth, and those out of sight not at all; until is how many metres away it ends, by its size when you leave it out.
- Z.land("surface", {size: [w, d], height: (x, z) => y, over: "surface", mix: (x, z) => 0 to 1}) the ground, with its middle at 0, 0. over with mix lays a second surface where paths, shores and slopes are. Write one function for the height and ask it for everything that you set down, so that nothing floats or sinks.
- Z.block("surface", w, h, d) a wall, floor, step, kerb or platform on its foot. Z.surface("surface", across, up) the same as a material for a shape of your own. world.sun, sky, fog and what shines come from the photographed sky by themselves: change them only a little. Z.light(x, y, z) keeps the shadows with the hero.
- Bodies and ways are made of these by themselves: Z.solid(thing, {still: true}), then Z.ways(). Leaves are passed through.
How a large map is made, as far as this game has one:
1. A plan before any beauty: where it begins, where it leads, the ways between, places that differ, and a landmark that is seen from almost everywhere. Lengths come from the walk: a person runs 5 metres a second, so 100 metres are twenty seconds.
2. The land: height in large calm shapes, edges closed by what would close them in the world (cliffs, walls, water, thick wood), never by an invisible wall or the end of the ground.
3. The large things, few kinds, each used often: turned, sunk a little into the ground, leaning together in groups of three and five. From one kit build walls and houses edge to edge.
4. The middle things tell what happens here: who lives, works or fought there, and why each thing lies where it lies. Thick near the ways and the places, thin between. Nothing in a grid, nothing evenly spread.
5. The small ones bind it to the ground: stones, grass and leaves where walls, trunks and rocks meet the earth, along paths and in corners. A thing on bare ground looks laid on.
6. The view: something near at the edge of the picture, the matter in the middle, the landmark behind. Light leads to the way. What is played with stands out by light and calm around it, not by loud colours.
What keeps it smooth: at most 24 kinds and 6 surfaces; 40 to 400 spots in one Z.scatter, 2500 in all; at most 60 separate Z.model; nothing made or loaded in update; far things through fog, not cut off.

Things, with width x height x depth:
${things.map((c) => (c.parts ? `${c.id}: ${c.parts.slice(0, 24).map((p, i) => `#${i} ${metres(p.size)}`).join(", ")}` : `${c.id} ${metres(c.size)}`)).join("\n")}

Surfaces:
${surfacesFor(surfaces)}

Skies with nothing below: ${skies.filter(pure).slice(0, SKIES).map(sky).join(" ")}
Skies with a land or a room around, for a game that is played there: ${skies.filter((c) => !pure(c)).slice(0, SKIES).map(sky).join(" ")}`;
}
/** What is wrong with the ready things of a deep game. `must`: the plan that the person agreed to builds it of them. */
export function stockProblems({ design: { depth, assets }, code }: ArcadeGame, stock: Stock | undefined, must: boolean): string[] {
  if (depth === "2d") return assets ? [`"assets" are for deep games. A flat game leaves them out.`] : [];
  if (!assets) return must && stock ? [`It was agreed that this game is built of ready scans, and it is built of shapes. Name things, surfaces and the sky in "assets" of the design, and make its ground, walls and what stands there of the READY ASSETS.`] : [];
  const names = [...assets.things, ...assets.surfaces], toys = [...new Set([...code.matchAll(/\bZ\s*\.\s*toy\s*\(\s*["'`](crate|barrel|tree|pine|rock|house|tower|car|cloud)["'`]/g)].map(([, kind]) => kind))];
  return [
    ...(must && toys.length ? [`Z.toy shows ${toys.join(", ")}: take ready things for these.`] : []),
    ...names.filter((id) => !code.includes(id)).map((id) => `"${id}" is in the assets of the design, but the script never shows it.`),
    ...[...code.matchAll(/\bZ\s*\.\s*(model|scatter|surface|block|land)\s*\(\s*["'`]([^"'`]+)["'`]/g)].filter(([, , id]) => !id!.startsWith("own_") && !names.includes(id!)).map(([, how, id]) => `Z.${how} shows "${id}", which is not in the "assets" of the design.`),
    ...(stock ? [
      ...assets.things.filter((id) => { const [scan, part] = id.split("#"), card = stock.things.find((c) => c.id === scan); return !card || Number(part ?? 0) >= (card.parts?.length ?? 1); }).map((id) => `There is no ready thing "${id}".${near(id, stock.things)}`),
      ...assets.surfaces.filter((id) => !stock.surfaces.some((c) => c.id === id)).map((id) => `There is no ready surface "${id}".${near(id, stock.surfaces)}`),
      ...(stock.skies.some((c) => c.id === assets.sky) ? [] : [`There is no ready sky "${assets.sky}".${near(assets.sky, stock.skies)}`]),
    ] : []),
  ];
}
function near(id: string, cards: Stock["things"]): string {
  const words = id.toLowerCase().split(/[_#-]/).filter((w) => w.length > 2), found = cards.map((c) => [c.id, words.filter((w) => c.id.toLowerCase().includes(w)).length] as const).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
  return found.length ? ` Near it: ${found.join(", ")}.` : "";
}
type Ask = <S extends z.ZodType>(schema: S, prompt: string, told: string, pictures?: readonly Buffer[]) => Promise<z.infer<S>>;
const asker = (services: LocalRuntimeServices, mind: MindChoice, { project, signal, tell, skills = [], models = [], stock }: ArcadeAsk, has?: readonly ArcadeEngine[]): Ask => (schema, prompt, told, pictures) => {
  tell(`${told}: thinks it through`);
  return askJson(services, mind, { project, schema, signal, prompt: `${RULES}${skillText(skills, has)}${stock ? stockText(stock) : ""}${ownText(models)}\n\n${prompt}`, ...(pictures?.length && { pictures }), heard: (part) => {
    const code = (part as { code?: unknown } | undefined)?.code;
    tell(typeof code === "string" ? `${told}: ${code.split("\n").length} lines` : told);
  } });
};
const shown = ({ design, code }: ArcadeGame) => `The design:\n${JSON.stringify(design)}\n\nThe script:\n${code}`;

/** A whole new game from a wish. */
export async function writeArcade(services: LocalRuntimeServices, mind: MindChoice, wish: string, input: ArcadeAsk): Promise<ArcadeGame> {
  const ask = asker(services, mind, input);
  const known = recipesOf(input.takes), sheets = input.skills?.some(({ id }) => id === STUDIO_SKILL) ? await studio(services, mind, wish, input) : "";
  const game = await ask(z.object({ design: DesignSchema, code: z.string().min(200) }), `${DESIGN}\n\nThe wish:\n${wish}${leaveOut(wish, "web")}${known.length ? `\n\nWhat is known to work in such games. Take what fits the wish; its numbers are a start and no law:\n${known.map((r) => `- ${r.kind}: ${r.how}`).join("\n")}` : ""}${sheets}\n\nThink first about what makes exactly this game a pleasure, then write the design and the whole script.`, "Writes the game");
  // What a flat game cannot take is not read once more with every repair.
  return sound(game.design.depth === "2d" ? asker(services, mind, { ...input, stock: undefined, models: [] }) : ask, game, input);
}

/** What Claude Code Game Studios knows of such a game. The game is written without it when nobody could say what fits. */
async function studio(services: LocalRuntimeServices, mind: MindChoice, wish: string, { project, signal, tell }: ArcadeAsk): Promise<string> {
  tell("Asks the game studio");
  try {
    const pick = await askJson(services, mind, { project, schema: StudioPickSchema, signal, prompt: `Somebody wishes for a small game. Pick what of this studio fits it.\n\n${studioIndex()}\n\nThe wish:\n${wish}` });
    return `\n\nWhat a studio of specialists says about such games. The shell and the wish win where they differ, and what it says of asking people, files and other engines does not count here:\n${studioText(pick)}`;
  } catch (error) {
    if (signal.aborted) throw error;
    return "";
  }
}

/** A change of the game there is: what the person wants, what the trial found, or what the pictures show. */
export async function changeArcade(services: LocalRuntimeServices, mind: MindChoice, game: ArcadeGame, why: string, input: ArcadeAsk, pictures?: readonly Buffer[]): Promise<ArcadeGame> {
  const ask = asker(services, mind, input, game.design.engines);
  const { edits, design } = await ask(ChangeSchema, `${DESIGN}\n\n${shown(game)}\n\n${why}`, pictures?.length ? "Looks at the pictures" : "Changes the game", pictures);
  return sound(ask, applied(game, edits, design), input, game.design);
}

const applied = (game: ArcadeGame, edits: readonly Edit[], design: Partial<ArcadeDesign> | null): ArcadeGame & { wrong: string[] } => ({
  ...edited(game.code, edits),
  // Its name on the disk stays, so that the best score does.
  design: ArcadeDesignSchema.parse({ ...game.design, ...design, id: game.design.id }),
});

/** Has what cannot even be read put right by whoever wrote it. */
async function sound(ask: Ask, game: ArcadeGame & { wrong?: string[] }, input: ArcadeAsk, { depth: was, engines: has = [], models: had = [], assets }: Partial<ArcadeDesign> = {}): Promise<ArcadeGame> {
  let now = game;
  const off = ENGINE_SKILLS.filter((skill) => !input.skills?.includes(skill) && !has.includes(skill.engine!));
  // A deep game from before keeps the physics that it was written for.
  const jolt = was !== "3d" && input.skills?.some(({ id, engine }) => engine === "jolt" && input.takes?.includes(id));
  for (let i = 0; ; i++) {
    const wrong = [...(now.wrong ?? []), ...(await codeProblems(now)), ...stockProblems(now, input.stock, Boolean(assets) || (was !== "3d" && Boolean(input.takes?.includes(SCANS)))), ...off.filter(({ engine }) => now.design.engines?.includes(engine!)).map(({ name, engine }) => `${name} is turned off, or the plan does without it. Do without "${engine}" in the "engines" of the design and without what it brings.`),
      ...(jolt && now.design.depth === "3d" && !now.design.engines?.includes("jolt") ? [`It was agreed that this game moves with Jolt: name "jolt" in the "engines" of the design and give what moves and what it stands on its bodies.`] : []),
      ...(now.design.models ?? []).filter((id) => !had.includes(id) && !input.models?.some((own) => own.id === id)).map((id) => `The owner has no model "${id}".`)];
    if (!wrong.length) return { design: now.design, code: now.code };
    if (i === REPAIRS) throw new Error(`The script of the game does not hold together:\n${wrong.slice(0, 4).join("\n")}`);
    input.tell(`Puts ${wrong.length} ${wrong.length === 1 ? "thing" : "things"} right`);
    const { edits, design } = await ask(ChangeSchema, `${shown(now)}\n\nThis is wrong:\n${wrong.map((w) => `- ${w}`).join("\n")}\n\nPut it right. What was replaced already stands in the script above.`, "Puts it right");
    now = applied(now, edits, design);
  }
}

export const FAULTS = (faults: readonly string[]) => `The game was played by its own player. This was found:\n${faults.map((f) => `- ${f}`).join("\n")}\n\nFind the cause of each and put it right there. Change nothing else.`;
export const LOOK = (names: readonly string[]) => `These pictures were taken while the game played itself, in this order: ${names.join(", ")}. Look at them as somebody who just downloaded it and gives it ten seconds. Is it the game that was wished for, in its look and mood? What looks unfinished, unclear, cut off, too small, or hard to tell apart? Put right what changes most, with edits that fit the script exactly. If it already is as good as the best of its kind, send no edits.`;
