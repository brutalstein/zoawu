import type { Tool } from "@zoawu/engine-adapters";

/** What a craft of game making knows, told in the words of the shell of light games. Its owner turns it on and off in the Tools room. */
export interface Skill {
  id: string;
  name: string;
  does: string;
  /** Whose work it is drawn from. The text here is our own: theirs speaks of Godot, Unity and Roblox. */
  from: string;
  text: string;
}

const AWESOME = "https://github.com/gamedev-skills/awesome-gamedev-agent-skills";
const CCGS = "https://github.com/Donchitos/Claude-Code-Game-Studios";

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
    id: "skill-visuals", name: "Look and light", does: "One light, one bright accent and clear depth, so that the eye finds what matters.", from: AWESOME,
    text: `Choose first where the light comes from and what the eye finds first, and keep to both everywhere. Three steps of brightness: far things pale and close to each other, the ground in the middle, what is played with darkest or brightest. The accent colour belongs only to what the player wants or must do; use it for nothing else.
Hero and danger are known by their outline alone, at 40 points in size and in grey. A shine belongs to a surface, to the air or to a deed: one of them, not all. Glow needs light around it too: a soft disc of the same colour on the ground below. Keep fine patterns away from what moves fast.
Living scenery is slow (3 to 8 s for one breath) and small. When everything is loud nothing is: take away effects until the next move is clear in half a second.`,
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
];

/** As the Tools room lists them, beside the programs. */
export const skillTools = (): Tool[] =>
  SKILLS.map(({ id, name, does, from }) => ({ id, name, does, group: "skill", get: from, probe: async () => ({ state: "ready", note: `Drawn from ${from === CCGS ? "Claude Code Game Studios (MIT)" : "Awesome GameDev Agent Skills (Apache-2.0)"}.` }) }));

/** For whoever writes or changes a light game: what the skills that are on have to say. */
export const skillText = (on: readonly Skill[]): string => (on.length ? `\n\nCRAFTS that the owner turned on. Follow them where they bear on this game; where they differ from THE SHELL or from the wish, those win:\n${on.map(({ name, text }) => `# ${name}\n${text}`).join("\n")}` : "");
