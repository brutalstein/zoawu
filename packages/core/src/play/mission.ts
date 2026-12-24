import { ITEM_KINDS, type Mission, type MissionProblem, type MusicCue } from "@zoawu/contracts";
import type { Dress } from "../cast/dress.js";
import type { SpokenLine } from "../cast/voices.js";
import { OrchestratorError } from "../orchestration/orchestrator.js";
import { useSound, workSound } from "../sound/things.js";

type Vector = readonly [number, number, number];
const isItem = (kind: string) => (ITEM_KINDS as readonly string[]).includes(kind);

/** What would keep a mission from being played to its end. Whether a way leads there is measured in the place itself. */
export function checkMission(mission: Mission): MissionProblem[] {
  const problems: MissionProblem[] = [];
  const say = (where: string, text: string) => void problems.push({ where, say: text });
  const outfits = new Set(mission.outfits.map((o) => o.id));
  const spots = new Set(mission.spots.map((s) => s.id));
  const people = new Map(mission.people.map((p) => [p.id, p]));
  const things = new Map(mission.things.map((t) => [t.id, t]));
  const items = new Set(mission.things.filter((t) => isItem(t.kind)).map((t) => t.id));
  const startWith = new Set(mission.start_with);
  const obtainable = new Set(startWith);
  for (let before = -1; before !== obtainable.size;) {
    before = obtainable.size;
    for (const t of mission.things) if (items.has(t.id) && (!t.needs || obtainable.has(t.needs))) obtainable.add(t.id);
  }
  const targetSpots = new Set(mission.people.filter((p) => p.role === "target").flatMap((p) => p.route.map((s) => s.spot)));
  const wearable = new Set([
    mission.hero.outfit,
    ...mission.people.map((p) => p.outfit),
    ...mission.things.filter((t) => t.kind === "outfit" && (!t.needs || obtainable.has(t.needs))).map((t) => t.does),
  ]);
  const hasContainer = mission.things.some((t) => t.kind === "container" && (!t.needs || obtainable.has(t.needs)));
  const known = (where: string, what: string, id: string, set: { has(id: string): boolean }) => {
    if (!set.has(id)) say(where, `There is no ${what} called ${id}.`);
  };

  known("hero", "outfit", mission.hero.outfit, outfits);
  for (const id of mission.start_with) known("start", "item", id, items);
  for (const zone of mission.zones) for (const id of zone.allows) known(zone.id, "outfit", id, outfits);
  for (const spot of mission.spots) for (const id of spot.blends) known(spot.id, "outfit", id, outfits);
  for (const person of mission.people) {
    known(person.id, "outfit", person.outfit, outfits);
    for (const id of person.knows) known(person.id, "outfit", id, outfits);
    for (const id of person.carries) known(person.id, "item", id, items);
    for (const stop of person.route) known(person.id, "spot", stop.spot, spots);
    if (person.guards) known(person.id, "person", person.guards, people);
    if (!person.route.length && !person.guards) say(person.id, `${person.name} has nowhere to be.`);
    if (person.guards === person.id) say(person.id, `${person.name} cannot guard themselves.`);
    else if (person.guards) {
      const seen = new Set([person.id]);
      for (let at: string | undefined = person.guards; at; at = people.get(at)?.guards) {
        if (seen.has(at)) {
          say(person.id, `${person.name} is in a guard loop.`);
          break;
        }
        seen.add(at);
      }
    }
  }
  for (const thing of mission.things) {
    if (thing.needs) known(thing.id, "item", thing.needs, items);
    if (thing.needs === thing.id) say(thing.id, `${thing.name} needs itself.`);
    if (thing.kind === "outfit") known(thing.id, "outfit", thing.does, outfits);
    if (thing.kind === "trap") {
      if (!["poison", "crush", "shock", "drown", "blast"].includes(thing.does)) say(thing.id, `${thing.name} does nothing.`);
      if (!thing.spot || !targetSpots.has(thing.spot)) say(thing.id, `No target ever comes to ${thing.name}.`);
    }
  }

  const facts = (where: string, fact: string, required = true) => {
    const [kind = "", of = ""] = fact.split(":");
    if (kind === "has") known(where, "item", of, items);
    if (kind === "wears") known(where, "outfit", of, outfits);
    if (kind === "used") known(where, "thing", of, things);
    if (kind === "dead" || kind === "hid") known(where, "person", of, people);
    if (kind === "near") known(where, "spot", of, spots);
    const thing = things.get(of);
    if (required && thing?.needs && items.has(thing.needs) && (kind === "has" && items.has(of) && !obtainable.has(of) || kind === "used" && !obtainable.has(thing.needs))) {
      say(where, `${thing.name} is locked behind an item that cannot be obtained.`);
    }
    if (required && kind === "wears" && outfits.has(of) && !wearable.has(of)) {
      say(where, `Nobody wears ${of} and it cannot be obtained.`);
    }
    if (required && kind === "hid" && people.has(of) && !hasContainer) {
      say(where, `There is nowhere to hide ${people.get(of)!.name}.`);
    }
    if (required && kind === "used" && startWith.has(of)) {
      say(where, `${thing?.name ?? of} is already carried from the start and cannot be used as a step.`);
    }
  };
  const storyIds = new Set<string>();
  for (const story of mission.stories) {
    if (storyIds.has(story.id)) say(story.id, `Two stories are called ${story.id}.`);
    storyIds.add(story.id);
    for (const step of story.steps) {
      facts(story.id, step.when);
      if (step.then) {
        known(story.id, "person", step.then.person, people);
        known(story.id, "spot", step.then.spot, spots);
      }
    }
  }
  const goalIds = new Set<string>();
  for (const goal of mission.goals) {
    if (goalIds.has(goal.id)) say(goal.id, `Two goals are called ${goal.id}.`);
    goalIds.add(goal.id);
    facts(goal.id, goal.when, !goal.optional);
  }
  for (const person of mission.people) {
    if (person.role === "target" && !mission.goals.some((g) => !g.optional && g.when === `dead:${person.id}`)) say(person.id, `${person.name} is a target, and no goal asks for them.`);
  }
  if (!mission.goals.some((g) => !g.optional && g.when !== "left")) say("goals", "Nothing has to be done.");
  if (!mission.things.some((t) => t.kind === "exit" && !t.needs)) say("things", "There is no way out that is always open.");

  // An outfit is worn by somebody or lies somewhere obtainable. Otherwise nobody can put it on.
  for (const zone of mission.zones) {
    if (zone.rule !== "public" && zone.allows.length && !zone.allows.some((id) => wearable.has(id))) say(zone.id, `Nobody wears what ${zone.name} allows.`);
  }
  return problems;
}

/** What a mission needs from the engine: bodies, clips and sounds, by the names that the mission uses. */
/** How an act is done. `upper`: the legs go on with what they do. `seat`: on whatever there is to sit on. `back`: from its end to its beginning. `or`: clips that will do as well, so that not everybody does the same. `hold`: in the right hand, `up` from its foot (0) to its top (1). */
interface ActHow {
  loop?: boolean;
  upper?: boolean;
  seat?: boolean;
  back?: boolean;
  or?: string[];
  hold?: { mesh: string; up?: number; scale?: number; turn?: { pitch: number; yaw: number; roll: number } };
}

export interface Staging {
  /** Asset of whoever wears what: `person` first, then `outfit`. */
  bodies: Partial<Record<string, string>>;
  /** The hero in an outfit. */
  hero: Partial<Record<string, string>>;
  /** Who is put together from the parts of a wardrobe, by person; `hero <outfit>` for the hero. */
  dress?: Record<string, Dress>;
  moves: {
    /** `idle`: ways to stand still, the first is the plainest. `breaks`: what is done between them now and then. `grips`: both hands are on what is held. */
    ways: Record<string, { idle: string[]; walk: string[]; jog: string[]; breaks?: string[]; grips?: boolean }>;
    acts: Record<string, { clip: string } & ActHow>;
  };
  sounds: ReturnType<typeof chooseSounds>;
  /** What people say, and the recording where there is one: a file next to the mission. */
  lines?: Array<SpokenLine & { file?: string }>;
  /** Music files next to the mission, by the state that calls for them. */
  music?: Partial<Record<MusicCue["id"], string>>;
  /** Sounds that things have of their own, by `useSound` and `workSound`: files next to the mission. */
  things?: Partial<Record<string, string>>;
}

/** The clips there are to choose from: for each act the best one first. */
export interface MoveBook {
  ways: Staging["moves"]["ways"];
  acts: Record<string, { clips: string[] } & ActHow>;
}

/** What of the book this game can play. A way that lacks a step is left out whole, or feet would stop in mid-air. */
export function chooseMoves(book: MoveBook, has: (asset: string) => boolean): Staging["moves"] {
  const ok = (asset: string) => Boolean(asset) && has(asset);
  return {
    ways: Object.fromEntries(Object.entries(book.ways).flatMap(([name, w]) => {
      const idle = (w.idle ?? []).filter(ok);
      const walk = w.walk ?? [], jog = w.jog ?? [];
      return idle.length && walk.length && walk.every(ok) && jog.every(ok) ? [[name, { ...w, idle, walk, jog, ...(w.breaks && { breaks: w.breaks.filter(ok) }) }]] : [];
    })),
    acts: Object.fromEntries(Object.entries(book.acts).flatMap(([name, { clips, hold, or, ...how }]) => {
      const rest = (or ?? []).filter(ok);
      const clip = (clips ?? []).find(ok) ?? rest.shift();
      return clip ? [[name, { clip, ...how, ...(or && { or: rest.filter((c) => c !== clip) }), ...(hold && ok(hold.mesh) && { hold }) }]] : [];
    })),
  };
}

/** One part of a sound: any of these recordings, `after` some seconds, not heard further than `far` centimetres away. */
export interface SoundLayer {
  /** `{1-8}` in a name stands for each of these numbers. */
  of: string[];
  volume?: number;
  pitch?: number;
  after?: number;
  far?: number;
}

/** What there is to hear, and what is held in the hand while it is heard. */
export interface SoundBook {
  sounds: Record<string, SoundLayer[]>;
  /** How it sounds to walk on something, by words in the name of its material; the first that fits counts. */
  ground: Array<{ on: string[]; as: string }>;
  /** What is heard all the time, by the kind of place. */
  around: Record<string, Array<{ of: string[]; volume: number; inside: number }>>;
  guns: string[];
}

const each = (name: string): string[] => {
  const span = /\{(\d+)-(\d+)\}/.exec(name);
  return span ? Array.from({ length: Number(span[2]) - Number(span[1]) + 1 }, (_, i) => name.replace(span[0], String(Number(span[1]) + i))) : [name];
};

/** The sounds of a book that are here. What is not here stays silent. */
export function chooseSounds(book: SoundBook, place: string, has: (asset: string) => boolean) {
  const there = <T extends { of: string[] }>(layers: T[]) => layers.map((l) => ({ ...l, of: l.of.flatMap(each).filter(has) })).filter((l) => l.of.length);
  return {
    named: Object.fromEntries(Object.entries(book.sounds).map(([name, layers]) => [name, there(layers)] as const).filter(([, layers]) => layers.length)),
    ground: book.ground,
    around: there(book.around[place] ?? []),
    gun: book.guns.find(has),
  };
}

const dressed = (dress: Dress | undefined) =>
  dress && { Collection: dress.collection, Actor: dress.actor, Pieces: dress.pieces.map((p) => ({ Slot: p.slot, Item: p.item, Dyes: Object.fromEntries(Object.entries(p.dyes ?? {}).map(([k, hex]) => [k, colour(hex)])), Numbers: p.numbers ?? {} })) };
const vector = ([x, y, z]: Vector) => ({ X: x, Y: y, Z: z });
const colour = (hex: string) => {
  const part = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return { R: part(1), G: part(3), B: part(5), A: 1 };
};

/** The mission in the words of the ZoawuPlay plugin. A mission with a hole in it is not staged. */
export function stageMission(mission: Mission, staging: Staging) {
  const [problem] = checkMission(mission);
  if (problem) throw new OrchestratorError("MISSION_BROKEN", `${problem.where}: ${problem.say}`);
  const spokenByKey = new Map<string, string>();
  const barksByPerson = new Map<string, Array<{ Of: string; Says: string; Voice: string }>>();
  for (const line of staging.lines ?? []) {
    if (line.of) {
      const list = barksByPerson.get(line.person) ?? [];
      list.push({ Of: line.of, Says: line.says, Voice: line.file ?? "" });
      barksByPerson.set(line.person, list);
    } else {
      const key = `${line.person}\0${line.says}`;
      if (!spokenByKey.has(key)) spokenByKey.set(key, line.file ?? "");
    }
  }
  const spoken = (person: string, says: string) => spokenByKey.get(`${person}\0${says}`) ?? "";
  const bodyOf = (id: string, outfit: string) => staging.bodies[id] ?? staging.bodies[outfit] ?? "";
  return {
    Title: mission.title,
    Place: mission.title,
    Briefing: mission.briefing,
    Hero: { Id: mission.hero.person, Name: mission.hero.name, Outfit: mission.hero.outfit, Body: staging.hero[mission.hero.outfit] ?? "" },
    Start: vector(mission.start.at),
    StartYaw: mission.start.yaw,
    StartWith: mission.start_with,
    Outfits: mission.outfits.map((o) => ({ Id: o.id, Name: o.name, Colour: colour(o.colour), HeroBody: staging.hero[o.id] ?? "", HeroDress: dressed(staging.dress?.[`hero ${o.id}`]) })),
    Zones: mission.zones.map((z) => ({ Id: z.id, Name: z.name, At: vector(z.at), Size: vector(z.size), Yaw: z.yaw, Rule: z.rule, Allows: z.allows })),
    Spots: mission.spots.map((s) => ({ Id: s.id, At: vector(s.at), Yaw: s.yaw, Act: s.act, Seat: s.seat, Blends: s.blends })),
    People: mission.people.map((p) => ({
      Id: p.id, Name: p.name, Role: p.role, Outfit: p.outfit, Body: bodyOf(p.id, p.outfit), Dress: dressed(staging.dress?.[p.id]), Armed: p.armed, Knows: p.knows, Carries: p.carries,
      ...(p.guards && { Guards: p.guards }),
      Route: p.route.map((s) => ({ Spot: s.spot, Seconds: s.seconds, Says: s.says, Voice: spoken(p.id, s.says) })),
      Barks: barksByPerson.get(p.id) ?? [],
    })),
    Things: mission.things.map((t) => ({
      Id: t.id, Name: t.name, Kind: t.kind, At: vector(t.at), Yaw: t.yaw, Mesh: t.mesh ?? "", Scale: t.scale, Does: t.does, Illegal: t.illegal, Count: t.count, Silenced: t.silenced, Says: t.says,
      UseSound: staging.things?.[useSound(t.id)] ?? "", WorkSound: staging.things?.[workSound(t.id)] ?? "",
      ...(t.needs && { Needs: t.needs }), ...(t.spot && { Spot: t.spot }), ...(t.size && { Size: vector(t.size) }),
    })),
    Stories: mission.stories.map((s) => ({ Id: s.id, Name: s.name, Steps: s.steps.map((step) => ({ Say: step.say, When: step.when, Then: step.then ? `${step.then.person}>${step.then.spot}` : "" })) })),
    Paths: mission.paths.map((p) => ({ A: vector(p.a), B: vector(p.b), Wide: p.wide })),
    Goals: mission.goals.map((g) => ({ Id: g.id, Say: g.say, When: g.when, Optional: g.optional })),
    Moves: {
      Ways: Object.fromEntries(Object.entries(staging.moves.ways).map(([name, w]) => [name, { Idle: w.idle ?? [], Breaks: w.breaks ?? [], Walk: w.walk ?? [], Jog: w.jog ?? [], Grips: w.grips ?? false }])),
      Acts: Object.fromEntries(Object.entries(staging.moves.acts).map(([name, a]) => [name, { Clip: a.clip, Loop: a.loop ?? false, Upper: a.upper ?? false, Seat: a.seat ?? false, Back: a.back ?? false, Or: a.or ?? [],
        ...(a.hold && { Hold: { Mesh: a.hold.mesh, Up: a.hold.up ?? 0.5, Scale: a.hold.scale ?? 1, ...(a.hold.turn && { Turn: { Pitch: a.hold.turn.pitch, Yaw: a.hold.turn.yaw, Roll: a.hold.turn.roll } }) } }) }])),
    },
    Sounds: Object.fromEntries(Object.entries(staging.sounds.named).map(([name, layers]) => [name, { Layers: layers.map((l) => ({ Of: l.of, Volume: l.volume ?? 1, Pitch: l.pitch ?? 1, After: l.after ?? 0, Far: l.far ?? 2000 })) }])),
    Ground: staging.sounds.ground.map((g) => ({ On: g.on, As: g.as })),
    Around: staging.sounds.around.map((a) => ({ Of: a.of, Volume: a.volume, Inside: a.inside })),
    Pistol: staging.sounds.gun ?? "",
    Music: staging.music ?? {},
  };
}
