import type { ArcadeEngine } from "@zoawu/contracts";
import type { Tool } from "@zoawu/engine-adapters";

/** What a craft of game making knows, told in the words of the shell of light games. Its owner turns it on and off in the Tools room. */
export interface Skill {
  id: string;
  name: string;
  does: string;
  /** Where whose work it is lives. */
  from: string;
  /** What the Tools room says of it: whose it is, and whether it runs, is read as it is, or was put in our own words. */
  note?: string;
  /** The engine that a deep game may take along while this is on. */
  engine?: ArcadeEngine;
  text: string;
}

const AWESOME = "https://github.com/gamedev-skills/awesome-gamedev-agent-skills";
const CCGS = "https://github.com/Donchitos/Claude-Code-Game-Studios";
export const STUDIO_SKILL = "skill-studio";
/** The ready scans of the libraries, by the name under which a plan takes them along. */
export const SCANS = "scans";

export const SKILLS: readonly Skill[] = [
  {
    id: "skill-game-feel", name: "Game feel", does: "Blows, jumps and pickups that are felt: freezes, shakes, squash and sparks in the right measure.", from: AWESOME,
    text: `Give each event a size and answer it with one function, feel(size, x, y), so that the whole game stays in proportion. Small (step, coin): a tick, up to 4 sparks, no shake. Middle (hit, landing, pickup): Z.freeze(40 to 60), 6 to 12 sparks, Z.shake(0.4). Large (last blow, death, blast): Z.freeze(100 to 150), 20 to 40 sparks, Z.flash, Z.shake(1), a number that pops up. Start with two or three answers to an event and add one only when it does not read.
Show what comes before a great move for 0.1 to 0.2 s. Ease everything: overshoot for what pops up, slowing down for what settles, never a straight line. Squash the picture, never the body that collides, and always come back to the old size. One freeze for one blow, none for steps, and never two that add up. At most three bright flashes in a second.`,
  },
  {
    id: "skill-camera", name: "Camera", does: "A view that leads the player, never jerks and never shows the end of the world.", from: AWESOME,
    text: `Decide first what the view serves: seeing danger early, aiming, or seeing the whole board. A board that fits needs no moving view.
Follow with 1 - Math.exp(-rate * dt), rate 4 to 8, never with a fixed share for each picture. Leave a quiet zone of about a tenth of the picture in which the hero moves and the view does not. Look ahead by a sixth of the picture in the direction of travel, and let that turn over in 0.4 s, so that a quick turn does not whip. Keep the edges of the view inside the level, not its middle. After a fall or a new start, jump there at once instead of gliding.
3d: look at a point a little before the hero, not at the hero. Keep the height steady when they hop. Widen fov by at most 14 with speed. Nothing stands between the view and the hero: raise the view or fade what does.`,
  },
  {
    id: "skill-level-design", name: "Level design", does: "Levels that teach, then test, then surprise, and that can always be won.", from: AWESOME,
    text: `Work out from the numbers of the script how far and how high the hero gets, and build every gap that must be taken at 60 to 80 % of that; 90 % only on a way that brings extra.
Each new thing comes in four steps: seen where it cannot hurt, used alone, used together with an old one, turned round. Never test what was not taught. Tension goes up like a saw: rise, short rest, higher rise. The last level uses everything once.
Lead by light, by coins along the way, and by a landmark, not by walls and text. A key never lies behind its own door, and no step leads to a place without a way back or an end. For each level put its shortest good way in the script as data, and let the bot walk along it: then it is known that the level can be won. Beside the safe way there is always one that is harder and pays more.`,
  },
  {
    id: "skill-visuals", name: "Look and light", does: "A place with air, light and depth, in which the eye still finds what matters.", from: AWESOME,
    note: "Our own words, from Awesome GameDev Agent Skills (Apache-2.0) and from what made our best looking games glow.",
    text: `First build the place, then keep it clear. A flat ground with things on it is unfinished.
Choose where the light comes from: moon, lamp, window, fire. Then lay the picture in five layers. 1 Sky and ground as gradients of three or four colours, never one flat colour, brightest near the light. 2 Far shapes, pale and soft. 3 What the ground is made of: 20 to 40 small marks (glints on water, grass, dust, cracks), smaller and closer together far away, larger near by; let them drift or shine up slowly, each at its own time. 4 What is played with. 5 Air in front: mist, rays, leaves or dust, two sheets that move at different speeds, thin wherever something is played.
Light is added, not painted: a soft picture from createRadialGradient that ends in nothing, shown with setBlendMode(1) in 2d, or as a sprite with THREE.AdditiveBlending in 3d. Every lamp, star and window gets one, and a second, wide and flat, where its light falls on the ground. A beam is brightest at its root, fades to its end and has a core and a soft edge. What the light meets answers: it grows brighter, its edge shines, its shadow points away. Not more than three of these cover more than a quarter of the picture.
Give each thing a light side, a dark side, a thin bright edge towards the light and a soft shadow or foam where it stands. Two or three small things live by themselves: smoke, a lit window, a bird. The place answers the player: it grows warmer or lighter with success.
Clear all the same: far things differ little in brightness, what is played with differs most. The accent colour belongs only to what the player wants or must do. Hero and danger are known by their outline alone, at 40 points in size and in grey. Layers 3 and 5 stay under a third of full strength around the hero, and no fine pattern lies under what moves fast. If the next move is not clear in half a second, make the scenery calmer, not poorer.`,
  },
  {
    id: "skill-3d-materials", name: "3D materials and light", does: "Surfaces that look like wood, metal or glass, with shadows that hold things to the ground.", from: AWESOME,
    text: `For 3d only. Sky light, sun, reflections and tone are set by the shell: add at most two lights of your own, without shadow, and change the mood by world.sun.color, its intensity (1.5 to 3.5) and place, the fog and the background, all from one family of colours.
MeshStandardMaterial says what a thing is by roughness: rubber and cloth 0.9, wood 0.7, plastic and paint 0.4, polished 0.15. metalness is 0 or 1, nothing between. Glass: transparent, opacity 0.3, roughness 0.05. What glows has emissive in its own colour with emissiveIntensity 1 to 2, and a faint light or disc beside it. Not all things may be equally smooth, or everything looks like plastic.
Round the edges that the eye rests on: bevelled ExtrudeGeometry, CapsuleGeometry, spheres with 24 parts. Things of one kind differ by 5 % in size, turn and brightness. Everything that stands casts a shadow; nothing floats without a reason. Share geometry and material between things that are alike.`,
  },
  {
    id: "skill-physics", name: "Physics tuning", does: "Bodies with weight that do not tremble, fall through walls or topple by themselves.", from: AWESOME,
    text: `Tune the body, not the world: weight for who pushes whom, grip for sliding, bounce for landing. Heavier things do not fall faster; if a thing feels light, raise gravity and the push together. Keep weights within 1 to 10 of each other, or stacks burst.
Walls and floors are thicker than the fastest thing moves in a sixtieth of a second; make them thick outwards, where nobody sees it. Limit speed after each push. Push with an impulse once, not in every picture, and never set the place of a moving body, except for a new start: then set its speed and turning to zero too.
Let a stack come to rest before the round begins, and judge whether something fell only when all is slower than 0.1 for half a second, or after 6 s at the latest. What a body does is heard and seen by the speed of the hit: under a small one nothing, so that lying things do not rattle.`,
  },
  {
    id: "skill-game-ai", name: "Enemies that think", does: "Opponents that notice, chase, lose sight and give fair warning.", from: AWESOME,
    text: `Two to six states with a name (rest, notice, chase, search, strike, tired), in one table, each with what it does, when it ends and what is seen of it. Change state in one place only. Give two different borders to starting and to stopping (chase at 300 points, give up at 420), and stay in a state for at least 0.3 s, or it flickers.
Look first at distance, then at the angle, then at what stands between. Whoever loses sight goes to the last place where the hero was and searches there; nobody knows what cannot be seen. A reaction takes 0.2 to 0.4 s, and each blow is shown 0.4 to 0.7 s before. At most two strike at the same time; the others circle.
Ways on a grid: breadth first from the hero over the whole board once every 0.3 s, and all enemies read the same answer. No step across a corner between two walls. Whoever has not come further for 1 s tries another way. Enemies keep apart from each other. Make them harder by new behaviour, not by more health.`,
  },
  {
    id: "skill-procedural", name: "Endless variety", does: "Worlds and rounds made by rules that are different every time and never impossible.", from: AWESOME,
    text: `Build from patterns made by hand (10 to 20, each with a name, a hardness from 1 to 5 and what must come before it) and join them by rule; pure chance looks like noise. Draw from a bag that is emptied before it is filled again, so that nothing comes three times in a row and nothing stays away.
Make plain data first and draw it afterwards. Then check it: can the end be reached from the start, is the start safe for 3 s, is one way always free. If not, make it again, at most 20 times, then take a pattern that is known to be good. Never "until it fits" without an end.
Levels with a number are the same each time: draw them from a small generator of your own that starts with Z.stage, with one generator for the ways and another for the ornaments, so that a new flower does not move a wall. Hills from two or three waves of different length, divided by the sum of their heights.`,
  },
  {
    id: "skill-audio", name: "Sound and music", does: "Sounds that tell what happened, and music that rises with the danger.", from: AWESOME,
    text: `List what happens in the game and give each its own answer: what the hand does, what succeeds, what fails, what threatens. The four must be told apart with closed eyes. Good things go up, bad ones go down; the same kind of thing always sounds the same.
What is heard often is short and changes a little: Z.sound(name, Z.between(0.94, 1.06)). The same sound at most every 60 ms, and at most four things in one picture. The larger the thing, the lower the pitch.
Announce danger by sound 0.5 s before it is seen. Z.heat goes up with what is at stake and not with time alone: 0.2 when calm, 0.5 with enemies near, 0.9 at the last life or the guardian; after a great moment let it fall and leave a second of quiet. Move to the beat only by Z.pulse or Z.time, never by counting pictures. Nothing important is told by sound alone.`,
  },
  {
    id: "skill-readability", name: "Clear to read", does: "Hints, buttons and signs in the game that everybody can see, reach and understand.", from: AWESOME,
    text: `What the shell shows is not drawn twice. What else the player must know stands beside what it speaks of: life above the enemy, power along the throw, time as a ring around the thing. Show it when it changes and let it fade when it does not.
Text in the picture is at least 30 points high, 40 for what counts, on a dark or light edge, and leaves a third more room than it needs, because other languages are longer. What is touched is at least 88 points wide, with 16 between, and never at the outer 24 points of the picture. No meaning by colour alone: add a form, a sign or a movement.
Teach by doing: at the start one hand or arrow shows the first move over the thing itself, and goes away for good once it was made. One new thing at a time, no page of rules. Whoever loses sees in one second what it was.`,
  },
  {
    id: "skill-economy", name: "Balance and rewards", does: "Money, upgrades and hardness that add up, from the first minute to the last.", from: CCGS,
    text: `Write down every place where the player gains something and every place where it goes, and work out for minute 1, 5 and 15 what they hold: never so much that nothing matters, never so little that nothing can be bought. All these numbers stand together at the top of the file, each with a name.
Each formula has a floor and a ceiling. Costs grow by a factor (1.1 to 1.2), what is gained by steps, so that a purchase is always 20 to 60 s away. Look for loops: when who leads gets stronger still, add something that costs more or hits harder for them; who falls behind gets one small help.
Every choice has a case in which it is the best one. If one thing is always right, make it dearer or give it a weakness. Rare things come at the latest after a fixed count of tries. Rewards follow skill and are told before; a surprise comes on top. Hardness and strength grow together, and strength is a step ahead right after a purchase.`,
  },
  {
    id: STUDIO_SKILL, name: "Claude Code Game Studios", does: "Its sheet of the genre, its look book and its specialists go along when a new game is written: 69 genres and 18 specialists, those that fit the wish.", from: CCGS,
    note: "The files of Claude Code Game Studios (MIT), read as they are.", text: "",
  },
  {
    id: "skill-jolt", name: "Jolt Physics", does: "The physics engine of Horizon Forbidden West, in 3D games: bodies that stack, swing and roll, and heroes who walk up steps and slopes.", from: "https://github.com/jrouwe/JoltPhysics", engine: "jolt",
    note: "Jolt Physics 5 by JoltPhysics.js 1.1.2 (MIT), taken along by games that use it.",
    text: `"engines": ["jolt"] in the design. It is the physics of every deep game: whatever falls, rolls, walks, is pushed or bumps into something is a body of it, never sums of your own. It replaces "physics": "solid"; CANNON does not exist then.
- Z.solid(thing, {weight, still, shape, bounce, grip, ghost, fast, hit:(other, speed)=>…}) answers a body: position, velocity and angularVelocity (each x, y, z and set(x,y,z)), push(x,y,z) for a blow (weight times speed), turn(x,y,z). shape: "box" (else), "ball", "capsule", "rod", "hull" for odd things that move, "mesh" for ground, ramps, arches and rooms that stand still. ghost: it is felt by hit, and nothing is held up (coins, goals, zones). fast: for shots. Place the thing in the scene first; then move the body, not the thing.
- Z.walker(thing, {height, radius, slope, step, strength, hit}) for every hero on foot: call go(x, z) in each update with the speed along the ground, jump(speed) when a key falls (answers whether it did), ground tells whether they stand, position.set(…) puts them elsewhere. It climbs steps and slopes, slides along walls, rides on what moves and pushes what is light. Turn the thing yourself to where it goes. Never give it Z.solid too.
- Z.joint(a, b, {kind:"point"|"hinge"|"rope", at:[x,y,z], axis:[x,y,z], length}) holds two bodies together; its end() breaks it: bridges, doors, chains, pendulums. Z.ray(from, way, far) answers {thing, at, far} or null: sight, shots, ground below.
- Everything that stands still needs a body too, the ground above all, at least 0.5 thick. Under 300 bodies that move.`,
  },
  {
    id: "skill-recast", name: "Recast Navigation", does: "The path finding of Unreal, Unity and Godot, in 3D games: enemies and helpers who find the way around walls and make room for one another.", from: "https://github.com/recastnavigation/recastnavigation", engine: "recast",
    note: "Recast Navigation by recast-navigation-js 0.44 (MIT), taken along by games that use it.",
    text: `"engines": ["recast"] in the design. Take it as soon as somebody follows, flees, guards or walks around something in a deep game; never write a search for ways yourself.
- When the ground and the walls stand: Z.ways(things, {radius, height, step, slope, fine}) lays the ways over the named things. With jolt call Z.ways() without names: every still body counts, so walls are walked around by themselves. Call it again when a wall has gone or come, not in every update.
- Z.mover(thing, {speed, quick, radius, height, face, hit}) walks by itself: go(x,y,z) or go([x,y,z]) sends it, also to a hero in every update; there tells that it arrived, stop(), speed can be set, end() lets it stand. It faces where it goes and keeps off the others. With jolt it has a body: it pushes crates, the walker cannot go through it, and hit tells whom it bumped into. Up to 60.
- Z.path(from, to) answers the corners as [x,y,z], [] when there is no way: for a line on the ground that shows it, and for the bot. Z.somewhere(near, far) answers a place on the ways: use it for where things and enemies appear, then nothing stands in a wall.
- Give enemies a mind on top: guard a round of places, see with Z.ray, follow, lose sight, look around, go back.`,
  },
  {
    id: "skill-effekseer", name: "Effekseer", does: "Fire, ice, lightning, shock waves and light from the effect tool of Japanese game studios, in 3D games.", from: "https://github.com/effekseer/Effekseer", engine: "effekseer",
    note: "Effekseer for WebGL 1.70e and its sample effects (MIT), taken along by games that use them.",
    text: `"engines": ["effekseer"] in the design. Take it for a deep game with magic, blows, fire or great moments. Z.effect(name, x, y, z, {size, color, speed, turn:[x,y,z], follow: thing}) plays one and answers {move(x,y,z), stop()}. The name stands in the script as a plain word in quotes: a page holds only the effects that are named.
- At size 1 about two units wide: fire, inferno, ice, lightning, wind, gust, hit, heal, laser. About five: shockwave, splash, pillar (golden light), bolt, holy, blow, slash, thunder (from above). Fills the sky: aurora, streaks, frost. arrow is a volley.
- One effect says one thing: hit for a blow, shockwave for a landing or blast, heal or pillar for what is good, fire for danger. The same effect in another color is another thing. Small events get Z.burst alone; Z.effect belongs to the middle and the great ones. At most 12 at once, never a new one in each update: start one with follow and stop it.
- With jolt play it in hit, sized by the speed of the blow; with recast let it follow the mover.`,
  },
];
export const ENGINE_SKILLS = SKILLS.filter((skill) => skill.engine);

/** As the Tools room lists them, beside the programs. */
export const skillTools = (): Tool[] =>
  SKILLS.map(({ id, name, does, from, note }) => ({ id, name, does, group: "skill", get: from, probe: async () => ({ state: "ready", note: note ?? `Our own words, drawn from ${from === CCGS ? "Claude Code Game Studios (MIT)" : "Awesome GameDev Agent Skills (Apache-2.0)"}.` }) }));

/** For whoever writes or changes a light game: what the skills that are on have to say, and the engines that the game has already. */
export function skillText(on: readonly Skill[], has: readonly ArcadeEngine[] = []): string {
  const crafts = on.filter(({ engine, text }) => !engine && text), engines = ENGINE_SKILLS.filter((skill) => on.includes(skill) || has.includes(skill.engine!));
  const told = (skills: readonly Skill[]) => skills.map(({ name, text }) => `# ${name}\n${text}`).join("\n");
  return `${crafts.length ? `\n\nCRAFTS. Take from them what this game gains from; where they differ from THE SHELL or from the wish, those win:\n${told(crafts)}` : ""}${engines.length ? `\n\nENGINES for deep games ("depth": "3d"), beside what Z has. They share one world. Name in "engines" of the design those that the game uses and no others, since each makes the page larger:\n${told(engines)}` : ""}`;
}
