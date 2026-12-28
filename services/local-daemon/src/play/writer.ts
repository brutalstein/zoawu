import { SitePlanSchema, type Project, type SitePlan } from "@zoawu/contracts";
import { buildSite, checkMission, checkSite, leaveOut, type Goods, type SiteLook } from "@zoawu/core";
import { playBook } from "@zoawu/engine-adapters";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import { z } from "zod";

const RULES = `You are the lead mission designer of a studio whose missions stand beside the best sandboxes of assassination there are: one place, one target or a few, and a dozen ways to get there. You write the plan of one mission. It is measured out, built in Unreal Engine 5 and played afterwards exactly as you wrote it. You give no coordinates.

The place
- Somewhere that would be there without the mission: people arrive, work, eat, sleep and get rid of rubbish there. Seven to ten buildings on the land and in the water, six to ten grounds between them. The target's own house is the largest, with two storeys. One building is for guests, one for staff, one keeps the place running.
- Every building has a side the guests see and one the staff use. Rooms have the size they have in life. Rooms on storey 1 need rooms on storey 0 below them.
- Rules climb the nearer the player comes: public, private, hostile. Everything private or hostile allows at least one outfit, and somebody wears it.
- Use what is typical for the place in the brief: villas on stilts, docks, a spa, a beach bar.

The people
- As many as the brief says. If it says nothing: as many as this place needs to be believable, and no more. One target unless the brief says more. Names come from the brief. Somebody whom it does not name is called by what they do, such as "Dock guard" or "Night cook". Each has a look: sex, age, origin, face, hair, build. Nobody under 18, no real people.
- A target has a round of five to seven stops through at least three buildings or grounds, so that each story can catch them somewhere else. At one stop or more they are alone. What they say shows who they are.
- One guard guards the target and has an empty round. All others have a round of two to four stops.
- A few people say something. Short, spoken English, as people talk at work: funny, tired, worried. Never an explanation of the mission.

The ways to do it
- Four to six stories, each a different idea with a different outfit, item and place: a poisoned drink, a machine that fails, a meal, an accident at the water. Each step follows from the one before it, and the player hears or reads why.
- A story has the form: find an item (has:x), wear an outfit (wears:x), use a trap (used:x), and at last dead:target. The step that uses the trap sends the target there: who, in and act name a stop that is on their round, with the act that the trap waits for.
- Each trap has "by": the act of the target in that room or ground that sets it off, "needs": the item, and "does". Each needed item lies somewhere the player can come to without that same story.
- Outfits lie as things of kind outfit (does: the id of the outfit) or are taken from people.
- Two or more ways out. One needs nothing.
- A container in six rooms or more. Keys for one or two rooms, carried by a guard or lying in a room of the staff. Three or more clues with something worth reading.
- The player starts with a silenced pistol, a fibre wire and coins. These are things as well, on the ground where the player starts, and named in start_with. Kinds: pistol, wire, coin.
- Goals: dead:target, one or two optional ones, and left as the last.

Form
- ids are short and speaking: a-z, 0-9 and -. No two things, rooms, grounds, buildings or people share one. An id that is named anywhere exists.
- The briefing is read while the first steps are taken: at most 300 characters.
- English everywhere. Plain, exact words.`;

const REPAIRS = 3;

const LISTS = ["buildings", "grounds", "outfits", "people", "things", "stories", "goals"] as const;
const { title, briefing, land, hero, ...lists } = SitePlanSchema.shape;
const only = <T extends z.ZodType>(list: z.ZodArray<T>) => z.array(list.element).describe("only what is new or different, each one whole; else empty");
/** What is different in a plan. A whole one is as long as a book chapter, and takes as long to write. */
const PlanChangeSchema = z.object({
  title, briefing, land, hero,
  buildings: only(lists.buildings),
  grounds: only(lists.grounds),
  outfits: only(lists.outfits),
  people: only(lists.people),
  things: only(lists.things),
  stories: only(lists.stories),
  goals: only(lists.goals),
  gone: z.array(z.object({ of: z.enum(LISTS), id: z.string() })).max(100).describe("what is taken out"),
});
const CHANGE = "Answer with what is different. A list holds only what is new or changed, each one whole and under its id. What you leave out stays as it is.";

/** Neither side is sure to have its shape: a mind wrote both. */
export function changePlan(plan: unknown, change: unknown): Record<string, unknown> {
  const obj = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? x : {}) as Record<string, unknown>;
  const [old, next] = [obj(plan), obj(change)];
  const list = (of: Record<string, unknown>, key: string) => (Array.isArray(of[key]) ? (of[key] as Array<Record<string, unknown> | null | undefined>) : []);
  const hasId = (item: unknown): item is { id: string } => Boolean(item && typeof item === "object" && !Array.isArray(item) && typeof (item as { id?: unknown }).id === "string" && (item as { id: string }).id.length > 0);
  const gone = new Set(list(next, "gone").flatMap((g) => (g && typeof g === "object" && typeof g.of === "string" && typeof g.id === "string" ? [`${g.of}/${g.id}`] : [])));
  const merged = LISTS.map((key) => {
    const fresh = new Map<string, unknown>();
    for (const item of list(next, key)) if (hasId(item)) fresh.set(item.id, item);
    const replaced = new Set<string>();
    const dropBroken = Array.isArray(next[key]);
    const kept: unknown[] = [];
    for (const item of list(old, key)) {
      if (!hasId(item)) {
        if (!dropBroken) kept.push(item);
        continue;
      }
      if (gone.has(`${key}/${item.id}`) || replaced.has(item.id)) continue;
      if (fresh.has(item.id)) {
        kept.push(fresh.get(item.id));
        fresh.delete(item.id);
        replaced.add(item.id);
      } else {
        kept.push(item);
      }
    }
    return [key, [...kept, ...fresh.values()]] as const;
  });
  return Object.fromEntries([...["title", "briefing", "land", "hero"].map((key) => [key, next[key] ?? old[key]] as const), ...merged]);
}

/** What keeps a plan from being built and played, in words that whoever wrote it can work with. */
export function planProblems(answer: unknown): string[] {
  const read = SitePlanSchema.safeParse(answer);
  if (!read.success) return read.error.issues.slice(0, 30).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  const plan = read.data;
  const wrong = checkSite(plan);
  if (wrong.length) return wrong;
  try {
    const look = (playBook("looks") as Record<string, SiteLook>)[plan.land.look]!;
    return checkMission(buildSite(plan, "draft", look, playBook("goods") as Goods).mission).map((p) => `${p.where}: ${p.say}`);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** What there is of a plan while it is written. */
function soFar(part: unknown): string {
  const plan = (part ?? {}) as Record<string, unknown>;
  const count = (key: string, one: string, many: string) => {
    const n = Array.isArray(plan[key]) ? plan[key].length : 0;
    return n ? [`${n} ${n === 1 ? one : many}`] : [];
  };
  const parts = [...count("buildings", "building", "buildings"), ...count("grounds", "ground", "grounds"), ...count("people", "person", "people"), ...count("things", "thing", "things"), ...count("stories", "story", "stories")];
  return [typeof plan.title === "string" ? plan.title : "", parts.join(", ")].filter(Boolean).join(": ");
}

/** The plan of a mission from a brief, or a change of the one there is. What does not hang together goes back to whoever wrote it. */
export async function writePlan(
  services: LocalRuntimeServices,
  mind: MindChoice,
  input: { project: Project; ask: string; plan?: SitePlan | undefined; signal?: AbortSignal | undefined; tell?: ((said: string) => void) | undefined },
): Promise<SitePlan> {
  const question = `${RULES}\n\nThe brief: ${input.ask}${leaveOut(input.ask, "unreal")}`;
  const ask = (schema: z.ZodType, more: string, told = "") => askJson(services, mind, { project: input.project, schema, raw: true, signal: input.signal, heard: input.tell && ((part) => { const text = soFar(part); if (text) input.tell!(told + text); }), prompt: `${question}\n\n${more}` });
  let plan: unknown = input.plan
    ? changePlan(input.plan, await ask(PlanChangeSchema, `The mission as it is now:\n${JSON.stringify(input.plan)}\n\nChange what the brief asks for, and what follows from that. ${CHANGE}`, "Changes "))
    : await ask(SitePlanSchema, "Write the whole plan.");
  for (let i = 0; ; i++) {
    const wrong = planProblems(plan);
    if (!wrong.length) return SitePlanSchema.parse(plan);
    if (i === REPAIRS) throw new Error(`The plan does not hang together:\n${wrong.slice(0, 5).join("\n")}`);
    input.tell?.(`Puts ${wrong.length} ${wrong.length === 1 ? "thing" : "things"} right`);
    plan = changePlan(plan, await ask(PlanChangeSchema, `Your plan:\n${JSON.stringify(plan)}\n\nIt cannot be built, because:\n${wrong.map((w) => `- ${w}`).join("\n")}\n\nPut these right. ${CHANGE}`, "Puts right "));
  }
}
