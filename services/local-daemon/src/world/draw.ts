import { ScanIdSchema, WorldRecipeSchema, type Project, type WorldFinding, type WorldPiece, type WorldRecipe } from "@zoawu/contracts";
import type { ScanCard } from "@zoawu/providers";
import { z } from "zod";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { scanMeasures, type Library } from "../library/library.js";
import type { OwnModel } from "../library/models.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import { checkPlace, drawSky, settlePlace } from "./place.js";

/** Flat, and every field always there: the strictest of the minds takes no other shape. */
const PieceSchema = z.object({
  id: z.string().describe("short and speaking, a-z 0-9 and -"),
  kind: z.enum(["scan", "asset", "box", "pillar", "ball", "cone", "bulb", "spot", "panel", "start"]),
  scan: z.string().describe("library name for a scan, existing asset piece id for an asset, otherwise empty"),
  surface: z.string().describe("name from the list of surfaces, for box, pillar, ball and cone; else empty"),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  yaw: z.number(),
  pitch: z.number(),
  width: z.number().describe("cm along x before the turn; 0 for a scan keeps its true size"),
  depth: z.number().describe("cm along y"),
  height: z.number().describe("cm along z"),
  lumens: z.number(),
  kelvin: z.number(),
  reach: z.number().describe("light reach in cm; 0 keeps the previous or default reach"),
  source: z.string().describe("id of the visible fixture of a light, or empty"),
  no_shadows: z.boolean().describe("true only for a light that should cast no shadows"),
  loose: z.boolean().describe("falls and can be pushed around"),
  times: z.number().describe("1, or how often it stands there in a row"),
  step_x: z.number(),
  step_y: z.number(),
  step_z: z.number(),
});
const AnswerSchema = z.object({
  say: z.string().describe("one short sentence to the person, in their language: what is new"),
  name: z.string(),
  sky: z.object({
    sun_height: z.number(),
    sun_bearing: z.number(),
    clouds: z.number(),
    fog: z.number(),
    rain: z.number(),
    wet: z.number(),
    wind: z.number(),
    wind_bearing: z.number(),
    exposure: z.number(),
    warmth: z.number(),
  }),
  pieces: z.array(PieceSchema).describe("new pieces, and pieces that change, under their old id"),
  remove: z.array(z.string()).describe("ids of pieces that go"),
  view: z.object({ x: z.number(), y: z.number(), z: z.number(), to_x: z.number(), to_y: z.number(), to_z: z.number() }),
});
type Answer = z.infer<typeof AnswerSchema>;

const RULES = `You build places for a game in Unreal Engine 5, in a studio where the person watches while it is built. What the place is, how large, how full and how dark, the person says; where they say nothing, you decide by what the game needs. The bar is the best of the industry: a place looks true to what it is, has a reason for every thing in it, and light that tells where to look.

Space
- cm. x and y lie flat, z is up, the ground is z = 0. A person is 180 tall, a door 210 x 90, a street 600 or wider, a storey 300 to 350.
- x, y, z of a piece is the middle of its underside. So a thing that stands on the ground has z = 0, one on a table 75 high has z = 75, and a lamp has its own height.
- yaw turns to the left seen from above. A scan with yaw 0 shows its front to +y and is as wide as its first number along x. To lean its back against a wall that lies on the far side at +y, it is turned by 180.
- Things never stand in each other. Work with the sizes in the list, and leave 90 or more where somebody is to walk.

Building
- Walls, floors, stairs, roofs and ledges are boxes with a surface. Walls are 20 to 40 thick. Give rooms and streets walls on the sides that are seen, and something behind every opening, so that nobody looks into nothing.
- Build it as the great studios build a map: from ready scans, the most lifelike there are, put together like a kit. They are the first choice for props, rocks, plants, furniture, vehicles and every part of a building that the list has, unless the person wants another look. Few kinds, each used often, turned and sized a little differently. Boxes are only for walls, floors, stairs, roofs and ledges that no scan gives, and each wears a scanned surface. A large place has a landmark that is seen from almost everywhere, large things stand in groups of three and five, and small ones bind every wall, trunk and rock to the ground. Give each fixture, door and corridor a name that says what it is. Leave actual gaps in walls for doors and make a clear path from the start. Put props together around a use.
- For kind asset, use scan to name the id of an asset piece already in the place. Its mesh and size stay the same.
- For light: the sky first, then lamps where lamps would hang. bulb shines all around, spot shines along its turn (pitch -90 is straight down), panel is a soft face. Street lamp 3000 to 8000 lumens at 2200 to 3000 kelvin, desk lamp 500, office tube 3000 at 4500.
- sun_height: 60 noon, 8 golden hour, -4 dusk, -30 night. clouds, fog, rain and wet go from 0 to 1. A shower needs clouds and wet surfaces. Wet surfaces can remain after the rain. warmth 6500 is neutral. exposure is 0 unless asked for.
- Use each light's source field to name the visible scan that gives the light. Keep light reach local. Reserve shadows for lamps that shape the scene.
- Light of two colours reads best: warm lamps against a cool night, a cool window against a warm room. Not everything lit: dark parts between pools of light give depth. A lamp that is seen stands a little apart from the wall, or the wall burns out.
- The person watches the pieces appear in the order you write them: ground and big walls first, then what stands there, then the lamps, then the small things.
- Exactly one piece of kind start: where the player begins, z = 100, yaw towards what matters first.
- view is where the camera stands first, 160 to 260 high, looking at the best corner.
- Fields that a kind does not need are 0 or empty.`;

/** A new place comes in goes: each is thought of and written soon, and sees what stands by then. A change is one go. */
const GOES = [
  `This is the first of three goes. Now only the bones: the ground and its surfaces, the walls or buildings that close the place in, the few large things that make it this place and no other, the lights that carry its mood, the start and the view. At most 30 entries in pieces; use times for rows. What leans on walls, stands on tables and lies on the ground comes in the next goes.`,
  `This is the second of three goes. The bones stand. Now what shows what happens here, or what happened: what stands on, under and against what is there, windows and doors where walls are bare, a second and third thing beside each large one. Put right what is wrong with the bones. At most 60 entries.`,
  `This is the last of three goes. Look at the place as the one who lights and films it. Add the lamps, the edges, the marks of use and weather, and what is needed where the player will do things here. Close every gap that opens into nothing. Then choose the view again. At most 50 entries. say tells of the place as a whole.`,
];
const CHANGE = "Answer with only what is new or different in pieces. Leave alone what the person did not ask about. Repeat the sky and the view as they are when they are fine.";
const isNew = (world: WorldRecipe) => world.pieces.every((p) => p.id === "ground" || p.what === "start");

/** A place from words, or a change of one: the answer of the mind as a recipe that the editor can build. */
/** How many of a library whose names say nothing are told of: the best liked, each with what it shows. */
const TOLD = 160;
export function surfacesFor(cards: readonly ScanCard[]): string {
  const fit = cards.filter((c) => !c.tags.some((t) => t === "aerial" || t === "moon"));
  const [mute, speaking] = [fit.filter((c) => c.id.startsWith("acg-")), fit.filter((c) => !c.id.startsWith("acg-"))];
  return [...speaking.map((c) => c.id), ...mute.slice(0, TOLD).map((c) => `${c.id}(${c.tags.slice(0, 4).join(",")})`)].join(" ");
}

export async function drawWorld(
  services: LocalRuntimeServices,
  library: Library,
  mind: MindChoice,
  input: {
    project: Project;
    world: () => WorldRecipe;
    ask: string;
    brief?: string | undefined;
    own: readonly OwnModel[];
    /** Takes the place as far as it is drawn, so that it can be seen growing. `world` gives it back. */
    grown: (recipe: WorldRecipe) => void;
    /** Which go it is, of how many. */
    goes?: (go: number, of: number) => void;
    signal?: AbortSignal | undefined;
  },
): Promise<{ say: string; unknown: string[] }> {
  const [scans, surfaces] = await Promise.all([library.catalog("models"), library.catalog("textures")]);
  const things: Array<Pick<ScanCard, "id" | "size" | "parts">> = [...input.own, ...scans];
  const measures = scanMeasures([...input.own, ...scans]);
  const known = [new Map(things.map((c) => [c.id, c.parts?.length ?? 1])), new Map(surfaces.map((c) => [c.id, c]))] as const;
  const unknown = new Set<string>();
  const goes = isNew(input.world()) ? GOES : [CHANGE];
  const repaired: WorldFinding[] = [];
  const key = (f: WorldFinding) => `${f.code} ${f.pieces.join(" ")}`;
  // What was there before a change is not the business of who asked for the change.
  const old = new Set(goes === GOES ? [] : checkPlace(input.world(), measures).findings.map(key));
  const drawn = new Map<string, string>();
  const make = (world: WorldRecipe, answer: Answer) => {
    const made = recipeOf(world, answer, ...known);
    const before = new Map(world.pieces.map((p) => [p.id, JSON.stringify(p)]));
    for (const p of made.recipe.pieces) {
      const after = JSON.stringify(p);
      if (after !== before.get(p.id)) drawn.set(p.id, after);
    }
    for (const name of made.unknown) unknown.add(name);
    return made;
  };
  const inspect = (world: WorldRecipe) => {
    const changed = new Set(world.pieces.filter((p) => drawn.get(p.id) === JSON.stringify(p)).map((p) => p.id));
    const settled = settlePlace(world, measures, changed);
    repaired.push(...settled.repaired);
    return { ...settled.recipe, review: { ...checkPlace(settled.recipe, measures), repaired: [...repaired] } };
  };
  const prompt = (world: WorldRecipe, go: string) => `${RULES}

Things you can use, with width x depth x height in cm. Some names hold several things, listed after them: name#1 is the one marked #1, and name#whole is all of them as one thing, such as a cooker with its doors and knobs. The modular ones are kits: build facades, fences, ducts and pipes from their parts, edge to edge:
${things.map((c) => (c.parts ? `${c.id}: ${c.parts.map((p, i) => `#${i} ${p.name} ${p.size.join("x")}`).join(", ")}` : `${c.id} ${c.size.join("x")}`)).join("\n")}

Surfaces you can use:
${surfacesFor(surfaces)}

The game: ${input.brief ?? input.project.name}

The place now, called "${world.name}":
${JSON.stringify({ sky: world.sky, view: world.view, pieces: world.pieces })}

What the person wants: ${input.ask}

${go}`;
  const ask = (world: WorldRecipe, go: string, heard?: (part: unknown) => void) => askJson(services, mind, {
    project: input.project, schema: AnswerSchema, quick: true, signal: input.signal, heard, prompt: prompt(world, go),
  });
  let say = "";
  for (const [i, go] of goes.entries()) {
    input.goes?.(i + 1, goes.length);
    const world = input.world();
    /** How much of the answer stands already. The person may have moved those pieces since, so they are not laid again. */
    let laid = { pieces: 0, sky: false };
    // The person may have worked on meanwhile: the answer goes onto the place as it is by now.
    const lay = (answer: Partial<Answer>, whole: boolean) => {
      input.signal?.throwIfAborted();
      const pieces = (answer.pieces ?? []).slice(laid.pieces);
      const now = input.world();
      const v = now.view ?? { at: [0, 0, 0], to: [0, 0, 0] };
      const next = {
        say: "",
        name: now.name,
        view: { x: v.at[0]!, y: v.at[1]!, z: v.at[2]!, to_x: v.to[0]!, to_y: v.to[1]!, to_z: v.to[2]! },
        ...answer,
        remove: whole ? (answer.remove ?? []).filter((id) => world.pieces.some((p) => p.id === id)) : [],
        sky: laid.sky || !answer.sky ? now.sky : answer.sky,
        pieces,
      };
      const recipe = make(now, next).recipe;
      input.grown(recipe);
      laid = { pieces: laid.pieces + pieces.length, sky: laid.sky || Boolean(answer.sky) };
    };
    const answer = await ask(world, `${go} The person watches: do not work it all out beforehand, decide and write it down.`, (part) => {
      try {
        if (!part || typeof part !== "object") return;
        const answer = part as Record<string, unknown>;
        if (!Array.isArray(answer.pieces) || answer.pieces.length <= laid.pieces) return;
        // The piece that is being written may still lack fields.
        const incomplete = answer.pieces.findIndex((p) => !PieceSchema.safeParse(p).success);
        const pieces = (incomplete < 0 ? answer.pieces : answer.pieces.slice(0, incomplete)) as Answer["pieces"];
        const sky = AnswerSchema.shape.sky.safeParse(answer.sky);
        const name = typeof answer.name === "string" && answer.name ? answer.name : undefined;
        if (pieces.length > laid.pieces) lay({ ...(name && { name }), ...(sky.success && { sky: sky.data }), pieces }, false);
      } catch {
        return;
      }
    });
    lay(answer, true);
    say = answer.say;
  }
  let checked = inspect(input.world());
  const fresh = checked.review.findings.filter((f) => !old.has(key(f)));
  if (fresh.length) {
    const sent = checked;
    input.grown({ ...sent, review: undefined });
    const setup = (p: WorldRecipe) => JSON.stringify([p.name, p.pieces, p.sky, p.view]);
    let made: ReturnType<typeof recipeOf> | undefined;
    try {
      const answer = await ask(sent, `${CHANGE} This is one repair pass. Address these findings where you have enough information. Keep the intended place, use the given sources, and leave uncertain measurements for the editor.\n${JSON.stringify(fresh)}`);
      input.signal?.throwIfAborted();
      const now = input.world();
      if (setup(now) === setup(sent)) made = make(now, answer);
      else say = `${say} The place was edited during the repair pass, so the latest drawing was checked again.`;
    } catch {
      input.signal?.throwIfAborted();
      say = `${say} The place kept its first check because the repair answer could not be used.`;
    }
    checked = inspect(made?.recipe ?? input.world());
    say = made?.say || say;
  }
  input.grown(checked);
  const notes = checked.review.findings;
  const remaining = notes.length + checked.review.more;
  if (repaired.length) say = `${say} Lowered ${repaired.length} floating ${repaired.length === 1 ? "piece" : "pieces"} onto solid support.`;
  if (remaining) say = `${say} The place still has ${remaining} ${remaining === 1 ? "finding" : "findings"}. ${notes.slice(0, 3).map((p) => p.say).join(" ")}`;
  return { say, unknown: [...unknown] };
}

export function recipeOf(world: WorldRecipe, answer: Answer, /** How many things each name holds. */
  things: ReadonlyMap<string, number>, surfaces: ReadonlyMap<string, ScanCard>) {
  const unknown = new Set<string>();
  const pieces = new Map(world.pieces.map((p) => [p.id, p]));
  const assets = new Map(world.pieces.flatMap((p) => p.what === "asset" ? [[p.id, p] as const] : []));
  for (const id of answer.remove) pieces.delete(id);
  for (const p of answer.pieces) {
    const times = Math.min(200, Math.max(1, Math.round(p.times)));
    const name = slug(p.id);
    if (times > 1) pieces.delete(name);
    for (let i = 0; i < times; i++) {
      const id = times > 1 ? `${name.slice(0, 36)}-${i + 1}` : name;
      const made = pieceOf(p, id, i, things, surfaces, unknown, pieces.get(id), assets.get(p.scan));
      if (made?.what === "start") for (const [old, { what }] of pieces) if (what === "start") pieces.delete(old);
      if (made) pieces.set(id, made);
    }
  }
  const { view: v, sky } = answer;
  const { review: _review, ...place } = world;
  const recipe = WorldRecipeSchema.parse({
    ...place,
    name: answer.name.trim().slice(0, 60) || world.name,
    sky: drawSky({ ...world.sky, ...sky }),
    pieces: [...pieces.values()],
    view: { at: [v.x, v.y, v.z], to: [v.to_x, v.to_y, v.to_z] },
  });
  return { say: answer.say, recipe, unknown: [...unknown] };
}

type Answered = Answer["pieces"][number];
function pieceOf(p: Answered, id: string, i: number, /** How many things each name holds. */
  things: ReadonlyMap<string, number>, surfaces: ReadonlyMap<string, ScanCard>, unknown: Set<string>, old: WorldPiece | undefined,
  asset: Extract<WorldPiece, { what: "asset" }> | undefined): WorldPiece | undefined {
  const base = { id, at: [p.x + i * p.step_x, p.y + i * p.step_y, p.z + i * p.step_z], turn: [p.pitch, p.yaw, 0] } as Pick<WorldPiece, "id" | "at"> & { turn: [number, number, number] };
  const body = { ...(old && "solid" in old && { solid: old.solid }), ...(p.loose && { loose: true }) };
  switch (p.kind) {
    case "scan": {
      const [name = "", part = "0"] = p.scan.split("#");
      if (!ScanIdSchema.safeParse(p.scan).success || !((part === "whole" ? 0 : Number(part)) < (things.get(name) ?? 0))) return void unknown.add(p.scan || id);
      // How large somebody made it stays, as long as it is the same thing.
      const size = old?.what === "scan" && old.scan === p.scan && old.size !== undefined ? { size: old.size } : {};
      return { ...base, ...body, ...size, what: "scan", scan: p.scan };
    }
    case "asset":
      if (!asset) return void unknown.add(p.scan || id);
      return { ...asset, ...base, loose: p.loose };
    case "start":
      return { ...base, what: "start" };
    case "bulb":
    case "spot":
    case "panel": {
      const lamp = old?.what === "light" ? old : undefined;
      return { ...lamp, ...base, what: "light", light: p.kind, lumens: Math.max(0, p.lumens), kelvin: Math.min(15_000, Math.max(1000, p.kelvin || 3000)),
        ...(p.source && { source: slug(p.source) }), ...(p.reach && { reach: Math.min(50_000, Math.max(10, p.reach)) }),
        ...(p.no_shadows && { set: { ...lamp?.set, cast_shadows: false } }),
        ...(p.kind === "panel" && { wide: p.width || 100, tall: p.height || p.depth || 30 }) };
    }
    default: {
      const known = surfaces.get(p.surface);
      if (p.surface && !known) unknown.add(p.surface);
      return { ...base, ...body, what: "shape", shape: p.kind, size: [Math.max(1, p.width), Math.max(1, p.depth), Math.max(1, p.height)], ...(known && { surface: known.id, tile: Math.max(50, known.size[0] || 200) }) };
    }
  }
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "piece";
