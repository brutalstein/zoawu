import type { CutSheet, FilmBeat, FilmRecipe, FilmShot, Genre } from "@zoawu/contracts";

/**
 * The director's desk. From what a scene has to tell and from the kind of game it belongs to follows how it is
 * filmed: whom the picture shows, how close, for how long, and why. The place decides where the camera can stand;
 * that is worked out in the engine, against the real walls and people (`workers/unreal/framing.py`).
 */

/** How a kind of game is filmed. Every number is a tendency that mixes with the others, none is a template. */
export interface Direction {
  /** A picture is not cut away from sooner, in seconds. */
  dwell: number;
  /** After this long the same picture has told what it can. */
  long: number;
  /** Tension from which the camera comes close. Lower: it comes sooner. */
  near: number;
  /** 0 the camera never rests, 1 it stands. */
  still: number;
  /** How much of the place and of others is left out of the first pictures. */
  withhold: number;
  /** -1 looks up at people, 1 looks down on them. */
  height: number;
  /** 1 everything is sharp. */
  deep: number;
  /** The lens of a middle shot, in mm. */
  lens: number;
}

const DIRECTIONS: Record<Genre, Direction> = {
  drama: { dwell: 2.4, long: 7, near: 0.55, still: 0.7, withhold: 0.1, height: 0, deep: 0.2, lens: 50 },
  thriller: { dwell: 2.2, long: 8, near: 0.5, still: 0.5, withhold: 0.6, height: -0.1, deep: 0.3, lens: 65 },
  horror: { dwell: 3.2, long: 11, near: 0.65, still: 0.6, withhold: 0.9, height: 0.3, deep: 0.6, lens: 28 },
  action: { dwell: 1.1, long: 3.5, near: 0.7, still: 0.15, withhold: 0, height: -0.3, deep: 0.6, lens: 32 },
  adventure: { dwell: 2, long: 6, near: 0.6, still: 0.35, withhold: 0.1, height: -0.1, deep: 0.5, lens: 35 },
  comedy: { dwell: 1.8, long: 6, near: 0.85, still: 0.9, withhold: 0, height: 0, deep: 0.7, lens: 35 },
  racing: { dwell: 1.4, long: 4, near: 0.75, still: 0.1, withhold: 0, height: -0.5, deep: 0.8, lens: 28 },
  puzzle: { dwell: 3, long: 10, near: 0.9, still: 0.9, withhold: 0, height: 0.4, deep: 1, lens: 35 },
};

/** The mixture that a scene asks for. A scene that says nothing is a drama. */
export function directionOf(genres: FilmRecipe["genres"]): Direction {
  const parts = Object.entries(genres).filter(([, share]) => share > 0) as Array<[Genre, number]>;
  if (parts.length === 0) return DIRECTIONS.drama;
  const total = parts.reduce((sum, [, share]) => sum + share, 0);
  const mixed = { ...DIRECTIONS.drama };
  for (const key of Object.keys(mixed) as Array<keyof Direction>) mixed[key] = parts.reduce((sum, [genre, share]) => sum + (DIRECTIONS[genre][key] * share) / total, 0);
  return mixed;
}

// ---------------------------------------------------------------- when

const WALK_CM_S = 135;
const WORDS_S = 2.5;
/** The picture is there a moment before the voice. */
export const LEAD_S = 0.35;
const SHORTEST_BEAT_S = 1.2;

export const walkSeconds = (from: readonly number[], to: readonly number[]) => Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!) / WALK_CM_S;

/** When every moment and every shot happens. `voices`: seconds of the recordings there are, by moment. Without one the words are counted. */
export function cutSheet(film: FilmRecipe, voices: ReadonlyMap<string, { file: string; seconds: number }> = new Map()): CutSheet {
  const stands = new Map(film.people.map((p) => [p.who, p.at as readonly number[]]));
  let at = 0;
  const beats = film.beats.map((beat) => {
    const voice = voices.get(beat.id);
    const says = beat.says ? LEAD_S + (voice?.seconds ?? Math.max(0.8, beat.says.split(/\s+/).length / WORDS_S)) : 0;
    const walks = beat.walk ? round(walkSeconds(stands.get(beat.who)!, beat.walk)) : 0;
    if (beat.walk) stands.set(beat.who, beat.walk);
    const laid = { id: beat.id, at: round(at), length: round(Math.max(says, walks, SHORTEST_BEAT_S) + beat.rest), ...(voice && beat.says && { voice: voice.file }), ...(walks > 0 && { walk: walks }) };
    at += laid.length;
    return laid;
  });
  const length = round(at);
  const beginnings = new Map(beats.map((b) => [b.id, b]));
  const begins = film.shots
    .map((shot) => {
      const beat = beginnings.get(shot.beat)!;
      return { id: shot.id, at: round(beat.at + Math.min(shot.after ?? 0, beat.length)) };
    })
    .sort((a, b) => a.at - b.at);
  // The film begins with a picture, whatever the first shot says.
  if (begins[0]) begins[0].at = 0;
  return { length, beats, shots: begins.map((shot, i) => ({ ...shot, length: round((begins[i + 1]?.at ?? length) - shot.at) })) };
}
const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------- what

const SIZES = ["wide", "full", "medium", "close", "detail"] as const;
/** A closer picture is taken with a longer lens: a wide one near a face bends it. */
const LENS: Record<FilmShot["size"], number> = { wide: 0.6, full: 0.8, medium: 1, close: 1.6, detail: 2 };

const meaningOf = (beat: FilmBeat) => beat.meaning || (beat.says ? `What ${beat.who} says.` : `What ${beat.who} does.`);

/** How a picture of this size is taken in this kind of scene. */
function camera(film: Pick<FilmRecipe, "genres" | "gentle">, size: FilmShot["size"]): Pick<FilmShot, "height" | "move" | "lens" | "focus"> {
  const d = directionOf(film.genres);
  const face = size === "close" || size === "detail";
  return {
    height: Math.abs(d.height) < 0.25 || face ? "eye" : d.height < 0 ? "low" : "high",
    move: film.gentle || d.still > 0.5 ? "hold" : "drift",
    lens: Math.round(d.lens * LENS[size]),
    focus: !face && (size === "wide" || d.deep > 0.5) ? "deep" : "subject",
  };
}

/**
 * The shots of a scene. What a person chose (`locked`) stays, and the rest is planned around it.
 * Every shot says why it is there; one without a reason is not made.
 */
export function planShots(film: FilmRecipe, sheet: CutSheet = cutSheet({ ...film, shots: [] })): FilmShot[] {
  const d = directionOf(film.genres);
  const kept = film.shots.filter((s) => s.locked);
  const made: FilmShot[] = [];
  const names = new Set(kept.map((s) => s.id));
  const lengths = new Map(sheet.beats.map((b) => [b.id, b.length]));
  const peak = film.beats.reduce<FilmBeat | undefined>((top, b) => (b.tension > (top?.tension ?? 0) ? b : top), undefined);
  const crowd = film.people.length > 1;
  const long = (b: FilmBeat | undefined) => (b && lengths.get(b.id)) ?? 0;
  /** Where the place is shown at last, when it was held back: at the end of the longest moment that is not the first and not the peak. */
  const reveal = film.beats.slice(1).filter((b) => b !== peak).reduce<FilmBeat | undefined>((top, b) => (long(b) > long(top) ? b : top), undefined);
  /** What the viewer has in front of them at this moment, and for how long already. */
  let now: { shot: FilmShot; seen: number } | undefined;

  const put = (beat: FilmBeat, wish: Pick<FilmShot, "of" | "size" | "why"> & Partial<FilmShot>) => {
    let n = 1;
    while (names.has(`${beat.id.slice(0, 36)}-${n}`)) n++;
    const id = `${beat.id.slice(0, 36)}-${n}`;
    names.add(id);
    const shot: FilmShot = { id, beat: beat.id, ...camera(film, wish.size), ...wish };
    made.push(shot);
    now = { shot, seen: 0 };
  };

  for (const [i, beat] of film.beats.entries()) {
    const seconds = lengths.get(beat.id) ?? SHORTEST_BEAT_S;
    const own = kept.filter((s) => s.beat === beat.id).sort((a, b) => (a.after ?? 0) - (b.after ?? 0));
    const seen = now?.seen ?? 0;
    if (own.length > 0) {
      now = { shot: own.at(-1)!, seen: seconds - (own.at(-1)!.after ?? 0) };
      continue;
    }
    const means = meaningOf(beat);
    const size = beat === peak && peak.tension >= d.near + 0.2 ? "detail" : beat.tension >= d.near ? "close" : "medium";
    const over = crowd && beat.to && beat.to !== beat.who && size === "medium" ? { over: beat.to } : {};
    const first = i === 0;
    let after = 0;

    if (first && d.withhold < 0.5 && (!beat.walk || seconds >= Math.max(d.dwell, 2) + d.dwell)) {
      put(beat, { of: "all", size: "wide", why: "Where we are, and who is here." });
      // The place is read, and then the words count.
      after = Math.max(d.dwell, 2);
    }
    if (beat.walk) {
      put(beat, { of: beat.who, size: "full", move: film.gentle ? "hold" : "follow", why: means, ...(after > 0 && { after }) });
    } else if (after === 0 || seconds - after >= d.dwell) {
      const same = now?.shot.of === beat.who && now.shot.size === size;
      const stale = seen + seconds > d.long;
      if (!same || first) {
        // A picture that has hardly been seen is not left for the same face a little closer.
        const early = after === 0 && now?.shot.of === beat.who && seen < d.dwell;
        if (!early) put(beat, { of: beat.who, size, why: means, ...over, ...(after > 0 && { after }), ...(beat === peak && !film.gentle && { move: "push" }) });
      } else if (stale && size !== "detail") {
        put(beat, { of: beat.who, size: SIZES[SIZES.indexOf(size) + 1]!, why: `Closer: ${means}`.slice(0, 400), ...(!film.gentle && { move: "push" }) });
      }
    }
    // Somebody listens. How they take it is half of what was said.
    const reveals = d.withhold >= 0.5 && crowd && beat === reveal && seconds > d.dwell * 2;
    const turn = Math.max(after + d.dwell, seconds * (reveals ? 0.45 : 0.6));
    if (beat.to && beat.to !== beat.who && beat.says && seconds > d.long * 0.75 && seconds - turn >= d.dwell * (reveals ? 1.8 : 0.8)) {
      put(beat, { of: beat.to, size: size === "medium" ? "medium" : "close", after: round(turn), why: `How ${beat.to} takes it.` });
      now!.seen = seconds - turn;
    } else if (now) now.seen = now.shot.beat === beat.id ? seconds - (now.shot.after ?? 0) : seen + seconds;
    // What was held back is shown once the viewer has asked for it.
    if (reveals) {
      put(beat, { of: "all", size: "wide", after: round(seconds - d.dwell), why: "Only now: where they are, and how far from any help." });
      now!.seen = d.dwell;
    }
  }
  const order = new Map(film.beats.map((b, i) => [b.id, i]));
  return [...kept, ...made].sort((a, b) => order.get(a.beat)! - order.get(b.beat)! || (a.after ?? 0) - (b.after ?? 0));
}

type Framing = Pick<FilmShot, "of" | "size" | "over">;
const alike = (a: Framing, b: Framing) => a.of === b.of && a.size === b.size && a.over === b.over;

/** The same shot of somebody else, or from nearer or farther. A person chose it, so it stays. */
export function reframe(film: FilmRecipe, shot: FilmShot, wish: Partial<Framing> & { why?: string }): FilmShot {
  const { eye: _eye, over: _over, ...rest } = shot;
  const { of, size, over } = { of: shot.of, size: shot.size, over: shot.over, ...wish };
  const walks = size === "full" && !film.gentle && film.beats.some((b) => b.id === shot.beat && b.who === of && b.walk);
  // Past a shoulder only one who talks to somebody is seen, from as near as that shoulder is.
  const past = over && over !== of && of !== "all" && size === "medium" ? { over } : {};
  return { ...rest, ...camera(film, size), of, size, ...past, ...(walks && { move: "follow" as const }), why: wish.why ?? shot.why, locked: true };
}

/** Another way to show the same moment. Asked again and again it goes through all of them, and none repeats the picture before or after it. */
export function otherTake(film: FilmRecipe, id: string): FilmShot {
  const at = film.shots.findIndex((s) => s.id === id);
  const shot = film.shots[at]!;
  const beat = film.beats.find((b) => b.id === shot.beat)!;
  const why = meaningOf(beat);
  const ways: Array<Framing & { why: string }> = [
    { of: beat.who, size: "medium", over: beat.to, why },
    { of: beat.who, size: "close", over: undefined, why },
    ...(beat.to ? [{ of: beat.to, size: "close" as const, over: undefined, why: `How ${beat.to} takes it.` }] : []),
    { of: beat.who, size: "full", over: undefined, why },
    { of: "all", size: "wide", over: undefined, why: "Where we are, and who is here." },
  ];
  const now = ways.findIndex((way) => alike(way, shot));
  const beside = [film.shots[at - 1], film.shots[at + 1]].filter((s) => s !== undefined);
  const next = [...ways.slice(now + 1), ...ways.slice(0, Math.max(0, now))].find((way) => !beside.some((s) => alike(way, s)));
  return next ? reframe(film, shot, next) : shot;
}

// ---------------------------------------------------------------- what is wrong

/** What an editor would send back, in words that say what to do. */
export function filmProblems(film: FilmRecipe, sheet: CutSheet): Array<{ shot: string; says: string }> {
  const d = directionOf(film.genres);
  const shots = new Map(film.shots.map((s) => [s.id, s]));
  const found: Array<{ shot: string; says: string }> = [];
  sheet.shots.forEach(({ id, length }, i) => {
    const shot = shots.get(id)!;
    const before = i > 0 ? shots.get(sheet.shots[i - 1]!.id)! : undefined;
    if (length <= 0) found.push({ shot: id, says: "Never seen: another shot begins at the same moment." });
    else if (length < d.dwell * 0.5) found.push({ shot: id, says: `Gone after ${length.toFixed(1)} s, before anybody has read it.` });
    if (before && before.of === shot.of && before.size === shot.size && before.over === shot.over && !shot.eye && !before.eye) {
      found.push({ shot: id, says: "Jumps: the same picture of the same person again. Make it closer, wider, or show who listens." });
    }
    if (shot.size === "detail" && shot.lens < 40) found.push({ shot: id, says: `A ${shot.lens} mm lens this close bends the face. Take 60 mm or more.` });
  });
  return found;
}
