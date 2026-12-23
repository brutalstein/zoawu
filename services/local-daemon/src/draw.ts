import { ScanIdSchema, WorldRecipeSchema, type Project, type WorldPiece, type WorldRecipe } from "@zoawu/contracts";
import type { ScanCard } from "@zoawu/providers";
import { z } from "zod";
import type { LocalRuntimeServices } from "./executor.js";
import type { Library } from "./library.js";
import type { OwnModel } from "./models.js";
import { askJson, type MindChoice } from "./minds.js";

/** Flat, and every field always there: the strictest of the minds takes no other shape. */
const PieceSchema = z.object({
  id: z.string().describe("short and speaking, a-z 0-9 and -"),
  kind: z.enum(["scan", "box", "pillar", "ball", "cone", "bulb", "spot", "panel", "start"]),
  scan: z.string().describe("name from the list of things, for a scan; else empty"),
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

const RULES = `You build places for a game in Unreal Engine 5, in a studio where the person watches while it is built. The bar is the best of the industry: a place looks lived in, has a reason for every thing in it, and light that tells where to look.

Space
- cm. x and y lie flat, z is up, the ground is z = 0. A person is 180 tall, a door 210 x 90, a street 600 or wider, a storey 300 to 350.
- x, y, z of a piece is the middle of its underside. So a thing that stands on the ground has z = 0, one on a table 75 high has z = 75, and a lamp has its own height.
- yaw turns to the left seen from above. A scan with yaw 0 shows its front to +y and is as wide as its first number along x. To lean its back against a wall that lies on the far side at +y, it is turned by 180.
- Things never stand in each other. Work with the sizes in the list, and leave 90 or more where somebody is to walk.

Building
- Walls, floors, stairs, roofs and ledges are boxes with a surface. Walls are 20 to 40 thick. Give rooms and streets walls on the sides that are seen, and something behind every opening, so that nobody looks into nothing.
- Prefer scans for everything a hand could touch. Put things together the way people leave them: groups of three to seven around a use, not a line of single things. Turn them a little, by 3 to 25 degrees.
- For light: the sky first, then lamps where lamps would hang. bulb shines all around, spot shines along its turn (pitch -90 is straight down), panel is a soft face. Street lamp 3000 to 8000 lumens at 2200 to 3000 kelvin, desk lamp 500, office tube 3000 at 4500.
- sun_height: 60 noon, 8 golden hour, -4 dusk, -30 night. clouds, fog, rain and wet go from 0 to 1. wet 0.6 to 0.9 makes the ground shine and is what makes a night street look like film. warmth 6500 is neutral. exposure is 0 unless asked for.
- Light of two colours reads best: warm lamps against a cool night, a cool window against a warm room. Not everything lit: dark parts between pools of light give depth. A lamp that is seen stands a little apart from the wall, or the wall burns out.
- The person watches the pieces appear in the order you write them: ground and big walls first, then what stands there, then the lamps, then the small things.
- Exactly one piece of kind start: where the player begins, z = 100, yaw towards what matters first.
- view is where the camera stands first, 160 to 260 high, looking at the best corner.
- Fields that a kind does not need are 0 or empty.`;

/** A new place comes in goes: each is thought of and written soon, and sees what stands by then. A change is one go. */
const GOES = [
  `This is the first of three goes. Now only the bones: the ground and its surfaces, the walls or buildings that close the place in, the few large things that make it this place and no other, the lights that carry its mood, the start and the view. At most 30 entries in pieces; use times for rows. What leans on walls, stands on tables and lies on the ground comes in the next goes.`,
  `This is the second of three goes. The bones stand. Now what shows that people live and work here: what stands on, under and against what is there, windows and doors where walls are bare, a second and third thing beside each large one. Put right what is wrong with the bones. At most 60 entries.`,
  `This is the last of three goes. Look at the place as the one who lights and films it. Add the lamps, the edges, the wires and pipes, the marks of use and weather, and what is needed where the player will do things here. Close every gap that opens into nothing. Then choose the view again. At most 50 entries. say tells of the place as a whole.`,
];
const CHANGE = "Answer with only what is new or different in pieces. Leave alone what the person did not ask about. Repeat the sky and the view as they are when they are fine.";
const isNew = (world: WorldRecipe) => world.pieces.every((p) => p.id === "ground" || p.what === "start");

/** A place from words, or a change of one: the answer of the mind as a recipe that the editor can build. */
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
  const known = [new Map(things.map((c) => [c.id, c.parts?.length ?? 1])), new Map(surfaces.map((c) => [c.id, c]))] as const;
  const unknown = new Set<string>();
  const goes = isNew(input.world()) ? GOES : [CHANGE];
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
      laid = { pieces: laid.pieces + pieces.length, sky: laid.sky || Boolean(answer.sky) };
      const made = recipeOf(now, next, ...known);
      for (const name of made.unknown) unknown.add(name);
      input.grown(made.recipe);
    };
    const answer = await askJson(services, mind, {
      project: input.project,
      schema: AnswerSchema,
      quick: true,
      signal: input.signal,
      heard: (part) => {
        const answer = part as Partial<Answer>;
        if ((answer.pieces?.length ?? 0) <= laid.pieces) return;
        // The piece that is being written may still lack fields.
        const incomplete = answer.pieces!.findIndex((p) => !PieceSchema.safeParse(p).success);
        const pieces = incomplete < 0 ? answer.pieces! : answer.pieces!.slice(0, incomplete);
        const sky = AnswerSchema.shape.sky.safeParse(answer.sky);
        if (pieces.length > laid.pieces) lay({ ...(answer.name && { name: answer.name }), ...(sky.success && { sky: sky.data }), pieces }, false);
      },
      prompt: `${RULES}

Things you can use, with width x depth x height in cm. Some names hold several things, listed after them: name#1 is the one marked #1. The modular ones are kits: build facades, fences, ducts and pipes from their parts, edge to edge:
${things.map((c) => (c.parts ? `${c.id}: ${c.parts.map((p, i) => `#${i} ${p.name} ${p.size.join("x")}`).join(", ")}` : `${c.id} ${c.size.join("x")}`)).join("\n")}

Surfaces you can use:
${surfaces.filter((c) => !c.tags.some((t) => t === "aerial" || t === "moon")).map((c) => c.id).join(" ")}

The game: ${input.brief ?? input.project.name}

The place now, called "${world.name}":
${JSON.stringify({ sky: world.sky, view: world.view, pieces: world.pieces })}

What the person wants: ${input.ask}

${go} The person watches: do not work it all out beforehand, decide and write it down.`,
    });
    lay(answer, true);
    say = answer.say;
  }
  return { say, unknown: [...unknown] };
}

export function recipeOf(world: WorldRecipe, answer: Answer, /** How many things each name holds. */
  things: ReadonlyMap<string, number>, surfaces: ReadonlyMap<string, ScanCard>) {
  const unknown = new Set<string>();
  const pieces = new Map(world.pieces.map((p) => [p.id, p]));
  for (const id of answer.remove) pieces.delete(id);
  for (const p of answer.pieces) {
    const times = Math.min(200, Math.max(1, Math.round(p.times)));
    const name = slug(p.id);
    if (times > 1) pieces.delete(name);
    for (let i = 0; i < times; i++) {
      const id = times > 1 ? `${name.slice(0, 36)}-${i + 1}` : name;
      const made = pieceOf(p, id, i, things, surfaces, unknown, pieces.get(id));
      if (made?.what === "start") for (const [old, { what }] of pieces) if (what === "start") pieces.delete(old);
      if (made) pieces.set(id, made);
    }
  }
  const { view: v, sky } = answer;
  const part = (n: number) => Math.min(1, Math.max(0, n));
  const recipe = WorldRecipeSchema.parse({
    ...world,
    name: answer.name.trim().slice(0, 60) || world.name,
    sky: { ...world.sky, ...sky, clouds: part(sky.clouds), fog: part(sky.fog), rain: part(sky.rain), wet: part(sky.wet) },
    pieces: [...pieces.values()],
    view: { at: [v.x, v.y, v.z], to: [v.to_x, v.to_y, v.to_z] },
  });
  return { say: answer.say, recipe, unknown: [...unknown] };
}

type Answered = Answer["pieces"][number];
function pieceOf(p: Answered, id: string, i: number, /** How many things each name holds. */
  things: ReadonlyMap<string, number>, surfaces: ReadonlyMap<string, ScanCard>, unknown: Set<string>, old: WorldPiece | undefined): WorldPiece | undefined {
  const base = { id, at: [p.x + i * p.step_x, p.y + i * p.step_y, p.z + i * p.step_z], turn: [p.pitch, p.yaw, 0] } as Pick<WorldPiece, "id" | "at"> & { turn: [number, number, number] };
  const loose = p.loose ? { loose: true } : {};
  switch (p.kind) {
    case "scan": {
      const [name = "", part = "0"] = p.scan.split("#");
      if (!ScanIdSchema.safeParse(p.scan).success || !(Number(part) < (things.get(name) ?? 0))) return void unknown.add(p.scan || id);
      // How large somebody made it stays, as long as it is the same thing.
      const size = old?.what === "scan" && old.scan === p.scan && old.size !== undefined ? { size: old.size } : {};
      return { ...base, ...loose, ...size, what: "scan", scan: p.scan };
    }
    case "start":
      return { ...base, what: "start" };
    case "bulb":
    case "spot":
    case "panel":
      return { ...base, what: "light", light: p.kind, lumens: p.lumens || 1500, kelvin: Math.min(15_000, Math.max(1000, p.kelvin || 3000)), ...(p.kind === "panel" && { wide: p.width || 100, tall: p.height || p.depth || 30 }) };
    default: {
      const known = surfaces.get(p.surface);
      if (p.surface && !known) unknown.add(p.surface);
      return { ...base, ...loose, what: "shape", shape: p.kind, size: [Math.max(1, p.width), Math.max(1, p.depth), Math.max(1, p.height)], ...(known && { surface: known.id, tile: Math.max(50, known.size[0] || 200) }) };
    }
  }
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "piece";
