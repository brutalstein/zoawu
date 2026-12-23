import { GenreSchema, type CutSheet, type FilmBeat, type FilmRecipe, type FilmShot, type Genre } from "@zoawu/contracts";
import { otherTake, reframe } from "@zoawu/core/studio";
import {
  ArrowDown,
  ArrowsClockwise,
  ArrowUp,
  FilmSlate,
  Lock,
  LockOpen,
  Microphone,
  PersonSimpleWalk,
  Play,
  Plus,
  Trash,
  VideoCamera,
  Warning,
  X,
} from "@phosphor-icons/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { FilmState } from "../shared/api";
import { Group } from "../cast/CastParts";
import { clamp } from "../shared/eyeline";
import {
  addBeat,
  addPerson,
  changeBeat,
  changeShot,
  clockTime,
  during,
  FEELINGS,
  marks,
  moveBeat,
  nameOf,
  plain,
  removeBeat,
  removePerson,
  showsOf,
  SIZES,
  tenseWord,
  tensionHill,
  type Clock,
  type Names,
} from "./scenes";
import { menu, type Acts } from "../shared/Menu";
import { calm, hold } from "../shared/motion";
import { Slider, Writing } from "../shared/parts";
import { useMoment, type FilmHandle } from "./useFilm";

export type Chosen = { kind: "beat" | "shot"; id: string } | undefined;
/** What does not fit, in words, by shot and by moment. */
export type Problems = Readonly<Record<"shot" | "beat", Readonly<Record<string, readonly string[]>>>>;
export type Stills = Readonly<Record<string, string>>;

export function problemsOf(state: Pick<FilmState, "notes" | "cameras" | "wrong"> | undefined, film: FilmRecipe, names: Names): Problems {
  const found: Record<"shot" | "beat", Record<string, string[]>> = { shot: {}, beat: {} };
  const people = film.people.map((p) => p.who);
  const put = (kind: "shot" | "beat", id: string, says: string) => (found[kind][id] ??= []).push(plain(says, people, names));
  for (const { shot, says } of state?.notes ?? []) put("shot", shot, says);
  for (const [shot, { problems }] of Object.entries(state?.cameras ?? {})) for (const says of problems) put("shot", shot, says);
  for (const { beat, says } of state?.wrong ?? []) if (beat) put("beat", beat, says);
  return found;
}

// ---------------------------------------------------------------- what the hand can do

/** Everything that is done to a moment or a shot, the same from its card, its menu and the keyboard. It never changes, so no row is drawn again for it. */
export function useHands(film: FilmHandle, choose: (next: Chosen) => void) {
  const latest = useRef({ film, choose });
  latest.current = { film, choose };
  return useMemo(() => {
    const edit = (change: (now: FilmRecipe) => FilmRecipe, gesture?: string) => {
      const now = latest.current.film.now();
      const next = now && change(now);
      if (next && next !== now) latest.current.film.change(next, gesture);
    };
    const laid = (kind: "beats" | "shots", id: string) => latest.current.film.state?.sheet[kind].find((x) => x.id === id);
    const hands = {
      edit,
      choose: (kind: "beat" | "shot", id: string) => {
        latest.current.choose({ kind, id });
        const at = laid(kind === "beat" ? "beats" : "shots", id)?.at;
        if (at !== undefined) latest.current.film.seek(at);
      },
      beat: (id: string, next: Partial<FilmBeat>, gesture?: string) => edit((now) => changeBeat(now, id, next), gesture && `${gesture} ${id}`),
      add: (behind?: string) => {
        const now = latest.current.film.now();
        const made = now && addBeat(now, behind);
        if (!made) return;
        latest.current.film.change(made.film);
        latest.current.choose({ kind: "beat", id: made.id });
      },
      removeBeat: (id: string) => {
        edit((now) => removeBeat(now, id));
        latest.current.choose(undefined);
      },
      take: (id: string) => edit((now) => changeShot(now, otherTake(now, id))),
      lock: (shot: FilmShot) => edit((now) => changeShot(now, { ...shot, locked: !shot.locked })),
      removeShot: (id: string) => {
        edit((now) => ({ ...now, shots: now.shots.filter((s) => s.id !== id) }));
        latest.current.choose(undefined);
      },
      playFrom: (kind: "beats" | "shots", id: string) => void latest.current.film.play(laid(kind, id)?.at),
      byHand: (id: string) => {
        hands.choose("shot", id);
        void latest.current.film.ask({ free: true });
      },
      beatActs: (id: string): Acts => {
        const beats = latest.current.film.now()?.beats ?? [];
        const at = beats.findIndex((b) => b.id === id);
        return [
          { label: "Play from here", icon: Play, do: () => hands.playFrom("beats", id) },
          { label: "Add a moment after it", icon: Plus, do: () => hands.add(id) },
          { label: "Earlier", icon: ArrowUp, off: at <= 0, do: () => edit((now) => moveBeat(now, id, -1)) },
          { label: "Later", icon: ArrowDown, off: at === beats.length - 1, do: () => edit((now) => moveBeat(now, id, 1)) },
          { label: "Remove", icon: Trash, removes: true, keys: "Del", do: () => hands.removeBeat(id) },
        ];
      },
      shotActs: (id: string): Acts => {
        const { film } = latest.current;
        const shots = film.now()?.shots ?? [];
        const shot = shots.find((s) => s.id === id);
        return [
          { label: "Play from here", icon: Play, do: () => hands.playFrom("shots", id) },
          { label: "Another take", icon: ArrowsClockwise, do: () => hands.take(id) },
          shot && { label: shot.locked ? "Leave it to the director" : "Keep it as it is", icon: shot.locked ? LockOpen : Lock, do: () => hands.lock(shot) },
          { label: "Set the camera by hand", icon: VideoCamera, off: film.state?.status !== "ready", do: () => hands.byHand(id) },
          { label: "Remove", icon: Trash, removes: true, keys: "Del", off: shots.length === 1, do: () => hands.removeShot(id) },
        ];
      },
    };
    return hands;
  }, []);
}
export type Hands = ReturnType<typeof useHands>;

// ---------------------------------------------------------------- the timeline

const place = ({ at, length }: { at: number; length: number }, whole: number) => ({ left: `${(at / whole) * 100}%`, width: `${(length / whole) * 100}%` });

/** The line that goes over the timeline. The browser moves it by itself between two leaps; no script runs for a frame of it. */
function Head({ clock }: { clock: Clock }) {
  const line = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    let leap = -1;
    let going: Animation | undefined;
    const follow = () => {
      const element = line.current;
      if (!element) return;
      if (clock.leap === leap) return clock.playing ? keepInSight(element, clock) : undefined;
      leap = clock.leap;
      going?.cancel();
      const [at, length] = [clock.at(), clock.length || 1];
      const spot = (time: number) => `translateX(${(time / length) * 100}%)`;
      element.style.transform = spot(at);
      const seconds = length - at;
      if (clock.playing && seconds > 0) {
        going = element.animate([{ transform: spot(at) }, { transform: spot(length) }], { duration: seconds * 1000, easing: calm() ? `steps(${Math.ceil(seconds * 2)})` : "linear", fill: "forwards" });
      }
      keepInSight(element, clock);
    };
    follow();
    const leave = clock.subscribe(follow);
    return () => {
      leave();
      going?.cancel();
    };
  }, [clock]);
  return (
    <div className="reel-over" aria-hidden>
      <i ref={line} />
    </div>
  );
}

/** A long scene is wider than its window. The page turns when the line comes to the edge. */
function keepInSight(line: HTMLElement, clock: Clock) {
  const window = line.closest(".reel-scroll");
  if (!window || window.scrollWidth <= window.clientWidth) return;
  const x = (clock.at() / (clock.length || 1)) * window.scrollWidth;
  if (x < window.scrollLeft || x > window.scrollLeft + window.clientWidth - 24) window.scrollTo({ left: x - 40, behavior: calm() ? "auto" : "smooth" });
}

/** The time in numbers, written past React. */
export function Readout({ clock }: { clock: Clock }) {
  const text = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const write = () => void (text.current && (text.current.textContent = clockTime(clock.at())));
    write();
    return clock.subscribe(write);
  }, [clock]);
  return <strong ref={text} className="num" aria-hidden />;
}

/** Where the time is, for a hand, the keys and a screen reader. */
function Ruler({ clock, seek, sheet }: { clock: Clock; seek: (to: number) => void; sheet: CutSheet }) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const write = () => {
      // While it plays nobody wants to hear every tenth of a second.
      if (clock.playing) return;
      bar.current?.setAttribute("aria-valuenow", clock.at().toFixed(1));
      bar.current?.setAttribute("aria-valuetext", `${clock.at().toFixed(1)} seconds`);
    };
    write();
    return clock.subscribe(write);
  }, [clock, sheet]);
  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const element = event.currentTarget;
    const to = (x: number) => {
      const box = element.getBoundingClientRect();
      seek(clamp((x - box.left) / box.width, 0, 1) * sheet.length);
    };
    to(event.clientX);
    hold(event, element, { move: (_dx, _dy, e) => to(e.clientX) }, 0);
  }
  function key(event: KeyboardEvent) {
    const now = clock.at();
    const step = event.shiftKey ? 0.1 : 0.5;
    const to = {
      ArrowLeft: now - step,
      ArrowDown: now - step,
      ArrowRight: now + step,
      ArrowUp: now + step,
      PageUp: sheet.shots.findLast((s) => s.at < now - 0.05)?.at ?? 0,
      PageDown: sheet.shots.find((s) => s.at > now + 0.05)?.at ?? sheet.length,
      Home: 0,
      End: sheet.length,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    seek(clamp(to, 0, sheet.length));
  }
  return (
    <div ref={bar} className="reel-ruler" role="slider" tabIndex={0} aria-label="Moment of the scene" aria-valuemin={0} aria-valuemax={Number(sheet.length.toFixed(1))} onPointerDown={down} onKeyDown={key}>
      {marks(sheet.length).map((second) => (
        <span key={second} style={{ left: `${(second / sheet.length) * 100}%` }} aria-hidden>
          {second}
        </span>
      ))}
    </div>
  );
}

/** Blocks beside each other. Tab comes to the lane, the arrows go through it. */
function Lane(props: { label: string; className: string; children: ReactNode }) {
  function key(event: KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    const all = [...event.currentTarget.querySelectorAll("button")];
    const next = all[all.indexOf(document.activeElement as HTMLButtonElement) + by];
    event.preventDefault();
    next?.focus();
    next?.click();
  }
  return (
    <div className={`reel-lane ${props.className}`} role="group" aria-label={`${props.label}. Arrow keys go through them.`} onKeyDown={key}>
      {props.children}
    </div>
  );
}

export const Reel = memo(function Reel(props: {
  clock: Clock;
  seek: (to: number) => void;
  recipe: FilmRecipe;
  sheet: CutSheet;
  stills: Stills;
  problems: Problems;
  names: Names;
  unspoken: readonly string[];
  chosen: Chosen;
  hands: Hands;
}) {
  const { clock, recipe, sheet, stills, problems, names, chosen, hands } = props;
  const shots = useMemo(() => new Map(recipe.shots.map((s) => [s.id, s])), [recipe.shots]);
  const beats = useMemo(() => new Map(recipe.beats.map((b) => [b.id, b])), [recipe.beats]);
  const is = (kind: "beat" | "shot", id: string) => chosen?.kind === kind && chosen.id === id;
  /** The one of a lane that Tab stops at. */
  const stop = (kind: "beat" | "shot", laid: ReadonlyArray<{ id: string }>) => (laid.some(({ id }) => is(kind, id)) ? chosen!.id : laid[0]?.id);
  const lasting = sheet.shots.filter((s) => s.length > 0 && shots.has(s.id));
  const moments = sheet.beats.filter((b) => beats.has(b.id));
  const lines = moments.filter((b) => beats.get(b.id)!.says);
  const [shotStop, lineStop, beatStop] = [stop("shot", lasting), stop("beat", lines), stop("beat", moments)];
  return (
    <div className="reel-scroll">
      <div className="reel-track" style={{ ["--seconds" as string]: sheet.length }}>
        <Ruler clock={clock} seek={props.seek} sheet={sheet} />
        <Lane label="Shots" className="of-shots">
          {lasting.map((laid) => {
            const shot = shots.get(laid.id)!;
            const wrong = problems.shot[laid.id];
            const says = showsOf(shot, names);
            return (
              <button
                key={laid.id}
                type="button"
                style={place(laid, sheet.length)}
                tabIndex={laid.id === shotStop ? 0 : -1}
                aria-pressed={is("shot", laid.id)}
                aria-label={`Shot at ${laid.at.toFixed(1)} seconds: ${says}${shot.locked ? ", locked" : ""}${wrong ? `. ${wrong.join(" ")}` : ""}`}
                title={says}
                onClick={() => hands.choose("shot", laid.id)}
                {...menu(says, () => hands.shotActs(laid.id))}
              >
                {stills[laid.id] ? <img src={stills[laid.id]} alt="" draggable={false} /> : <FilmSlate aria-hidden />}
                {(shot.locked || wrong) && <span className="reel-signs">{wrong ? <Warning aria-hidden weight="fill" className="warn" /> : <Lock aria-hidden weight="fill" />}</span>}
              </button>
            );
          })}
        </Lane>
        <Lane label="Lines" className="of-lines">
          {lines.map((laid) => {
            const beat = beats.get(laid.id)!;
            const unspoken = props.unspoken.includes(laid.id);
            return (
              <button
                key={laid.id}
                type="button"
                style={place({ at: laid.at, length: Math.max(0.4, laid.length - beat.rest) }, sheet.length)}
                tabIndex={laid.id === lineStop ? 0 : -1}
                aria-pressed={is("beat", laid.id)}
                aria-label={`${nameOf(names, beat.who)} at ${laid.at.toFixed(1)} seconds: ${beat.says}${unspoken ? " Not recorded yet." : ""}`}
                title={beat.says}
                data-voice={recipe.people.findIndex((p) => p.who === beat.who) % 2 || undefined}
                data-unspoken={unspoken || undefined}
                onClick={() => hands.choose("beat", laid.id)}
                {...menu(`${nameOf(names, beat.who)}: ${beat.says}`, () => hands.beatActs(laid.id))}
              >
                {beat.says}
              </button>
            );
          })}
        </Lane>
        <Lane label="Moments and their tension" className="of-beats">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            <path d={tensionHill(sheet, recipe.beats)} />
          </svg>
          {moments.map((laid) => {
            const beat = beats.get(laid.id)!;
            const who = nameOf(names, beat.who);
            const says = `${who}: ${tenseWord(beat.tension).toLowerCase()}`;
            return (
              <button
                key={laid.id}
                type="button"
                style={place(laid, sheet.length)}
                tabIndex={laid.id === beatStop ? 0 : -1}
                aria-pressed={is("beat", laid.id)}
                aria-label={`Moment at ${laid.at.toFixed(1)} seconds. ${says}. ${beat.meaning}`}
                title={beat.meaning || says}
                onClick={() => hands.choose("beat", laid.id)}
                {...menu(says, () => hands.beatActs(laid.id))}
              >
                <span>{who}</span>
                {problems.beat[laid.id] && <Warning aria-hidden weight="fill" className="warn" />}
              </button>
            );
          })}
        </Lane>
        <Head clock={clock} />
      </div>
    </div>
  );
});

// ---------------------------------------------------------------- the script

interface PartProps {
  film: FilmHandle;
  recipe: FilmRecipe;
  names: Names;
  problems: Problems;
  chosen: Chosen;
  hands: Hands;
}
/** Who plays in it, as one word: a list would be a new one each time, and every row would be drawn again. */
const peopleKey = (recipe: FilmRecipe) => recipe.people.map((p) => p.who).join(" ");

export function ScriptPart(props: PartProps & { sheet: CutSheet; unspoken: readonly string[]; voice: boolean }) {
  const { film, recipe, sheet, chosen, hands } = props;
  const people = peopleKey(recipe);
  return (
    <div className="moments">
      <ol>
        {recipe.beats.map((beat) => (
          <Moment
            key={beat.id}
            beat={beat}
            laid={sheet.beats.find((b) => b.id === beat.id)}
            clock={film.clock}
            open={chosen?.kind === "beat" && chosen.id === beat.id}
            people={people}
            names={props.names}
            unspoken={props.voice && props.unspoken.includes(beat.id)}
            wrong={props.problems.beat[beat.id]?.join(" ")}
            hands={hands}
          />
        ))}
      </ol>
      {recipe.people.length > 0 ? (
        <button type="button" className="btn" onClick={() => hands.add()}>
          <Plus aria-hidden /> Add a moment
        </button>
      ) : (
        <p className="hint">Nobody is in this scene yet. Choose who plays under Scene, or say below what happens.</p>
      )}
    </div>
  );
}

const Moment = memo(function Moment(props: {
  beat: FilmBeat;
  laid: CutSheet["beats"][number] | undefined;
  clock: Clock;
  open: boolean;
  people: string;
  names: Names;
  unspoken: boolean;
  wrong: string | undefined;
  hands: Hands;
}) {
  const { beat, laid, open, names, hands } = props;
  const row = useRef<HTMLLIElement>(null);
  const now = useMoment(props.clock, (time) => laid !== undefined && laid.at <= time && time < laid.at + laid.length);
  useEffect(() => {
    if (open || (now && props.clock.playing)) row.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [open, now, props.clock]);
  const who = nameOf(names, beat.who);
  const people = props.people.split(" ").filter(Boolean);
  const set = (next: Partial<FilmBeat>, gesture?: string) => hands.beat(beat.id, next, gesture);
  return (
    <li ref={row} className="moment" data-now={now || undefined} data-open={open || undefined} {...menu(who, () => hands.beatActs(beat.id))}>
      <button type="button" className="moment-head" aria-expanded={open} onClick={() => hands.choose("beat", beat.id)}>
        <span>
          <strong>{who}</strong>
          {beat.to && ` to ${nameOf(names, beat.to)}`}
        </span>
        {props.unspoken && <Microphone aria-label="Not recorded yet" />}
        {props.wrong && <Warning aria-hidden weight="fill" className="warn" />}
        <time>{laid ? clockTime(laid.at) : ""}</time>
        {!open && <span className={beat.says ? "said" : "said silent"}>{beat.says ?? (beat.meaning || (beat.walk ? "Walks" : "Says nothing"))}</span>}
      </button>
      {open && (
        <div className="moment-body">
          <Says value={beat.says ?? ""} who={who} onDone={(says) => set({ says })} />
          <div className="pair-fields">
            <label className="field">
              <span>Who</span>
              <select name="who" value={beat.who} onChange={(e) => set({ who: e.target.value })}>
                {people.map((id) => (
                  <option key={id} value={id}>
                    {nameOf(names, id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>To whom</span>
              <select name="to" value={beat.to ?? ""} onChange={(e) => set({ to: e.target.value || undefined })}>
                <option value="">Nobody</option>
                {people
                  .filter((id) => id !== beat.who)
                  .map((id) => (
                    <option key={id} value={id}>
                      {nameOf(names, id)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="chips" role="group" aria-label="Feeling">
            {FEELINGS.map(([feeling, label]) => (
              <button key={feeling} type="button" className="btn" aria-pressed={beat.feeling === feeling} onClick={() => set({ feeling })}>
                {label}
              </button>
            ))}
          </div>
          <Slider label="Tension" min={0} max={1} step={0.05} value={beat.tension} shown={tenseWord(beat.tension)} onChange={(tension) => set({ tension }, "tension")} />
          <Slider label="Silence after it" min={0} max={Math.max(5, beat.rest)} step={0.1} value={beat.rest} shown={`${beat.rest.toFixed(1)} s`} onChange={(rest) => set({ rest }, "rest")} />
          <label className="field">
            <span>What the viewer understands</span>
            <Writing name="meaning" value={beat.meaning} rows={2} max={400} onDone={(meaning) => set({ meaning })} />
          </label>
          {beat.walk && (
            <button type="button" className="btn" onClick={() => set({ walk: undefined })}>
              <PersonSimpleWalk aria-hidden /> {who} walks here. Let them stay <X aria-hidden />
            </button>
          )}
          {props.wrong && <p className="hint warn">{props.wrong}</p>}
        </div>
      )}
    </li>
  );
});

/** The words of a moment. Enter is the end of them, and nothing at all is silence. */
function Says(props: { value: string; who: string; onDone: (value: string) => void }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  return (
    <textarea
      name="says"
      rows={2}
      maxLength={400}
      aria-label={`What ${props.who} says, in English`}
      placeholder={`${props.who} says nothing. Write what they say, in English.`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft.trim() !== props.value && props.onDone(draft.trim())}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}

// ---------------------------------------------------------------- the shots

export function ShotsPart(props: PartProps & { sheet: CutSheet; stills: Stills; canHand: boolean }) {
  const { film, recipe, sheet, chosen, hands } = props;
  const people = peopleKey(recipe);
  return (
    <div className="moments">
      <ol>
        {recipe.shots.map((shot) => (
          <Shot
            key={shot.id}
            shot={shot}
            laid={sheet.shots.find((s) => s.id === shot.id)}
            clock={film.clock}
            still={props.stills[shot.id]}
            open={chosen?.kind === "shot" && chosen.id === shot.id}
            people={people}
            names={props.names}
            wrong={props.problems.shot[shot.id]?.join(" ")}
            hands={hands}
            canHand={props.canHand}
          />
        ))}
      </ol>
      {recipe.shots.length > 0 ? (
        <>
          <button type="button" className="btn" onClick={() => void film.plan()}>
            <ArrowsClockwise aria-hidden /> Let the director choose again
          </button>
          <p className="hint">What is locked stays as it is.</p>
        </>
      ) : (
        <p className="hint">The director chooses the shots as soon as something happens in the scene.</p>
      )}
    </div>
  );
}

const Shot = memo(function Shot(props: {
  shot: FilmShot;
  laid: CutSheet["shots"][number] | undefined;
  clock: Clock;
  still: string | undefined;
  open: boolean;
  people: string;
  names: Names;
  wrong: string | undefined;
  hands: Hands;
  canHand: boolean;
}) {
  const { shot, laid, open, names, hands } = props;
  const row = useRef<HTMLLIElement>(null);
  const now = useMoment(props.clock, (time) => laid !== undefined && laid.at <= time && time < laid.at + laid.length);
  useEffect(() => {
    if (open || (now && props.clock.playing)) row.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [open, now, props.clock]);
  const people = props.people.split(" ").filter(Boolean);
  const shows = showsOf(shot, names);
  const wish = (next: Parameters<typeof reframe>[2]) => hands.edit((film) => changeShot(film, reframe(film, shot, next)));
  return (
    <li ref={row} className="moment shot-row" data-now={now || undefined} data-open={open || undefined} {...menu(shows, () => hands.shotActs(shot.id))}>
      <button type="button" className="moment-head" aria-expanded={open} onClick={() => hands.choose("shot", shot.id)}>
        {props.still ? (
          <img src={props.still} alt="" />
        ) : (
          <span className="thumb-empty">
            <FilmSlate aria-hidden />
          </span>
        )}
        <span className="why">
          {plain(shot.why, people, names) || shows}
          <small>
            {shows}
            {laid && `. ${laid.length.toFixed(1)} s`}
          </small>
        </span>
      </button>
      <button type="button" className="btn icon lock" aria-pressed={Boolean(shot.locked)} aria-label={`Keep this shot as it is: ${shows}`} title={shot.locked ? "Locked. The director leaves it alone" : "Keep this shot as it is"} onClick={() => hands.lock(shot)}>
        {shot.locked ? <Lock aria-hidden weight="fill" /> : <LockOpen aria-hidden />}
      </button>
      {props.wrong && (
        <p className="hint warn">
          <Warning aria-hidden weight="fill" /> {props.wrong}
        </p>
      )}
      {open && (
        <div className="moment-body">
          <div className="row">
            <button type="button" className="btn" onClick={() => hands.take(shot.id)}>
              <ArrowsClockwise aria-hidden /> Another take
            </button>
            <button type="button" className="btn" disabled={!props.canHand} title={props.canHand ? undefined : "Open the scene first"} onClick={() => hands.byHand(shot.id)}>
              <VideoCamera aria-hidden /> By hand
            </button>
          </div>
          <div className="pair-fields">
            <label className="field">
              <span>Whom it shows</span>
              <select name="of" value={shot.of} onChange={(e) => wish(e.target.value === "all" ? { of: "all", size: "wide" } : { of: e.target.value, size: shot.of === "all" ? "medium" : shot.size })}>
                <option value="all">Everybody</option>
                {people.map((id) => (
                  <option key={id} value={id}>
                    {nameOf(names, id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>How much of them</span>
              <select name="size" value={shot.size} disabled={shot.of === "all"} onChange={(e) => wish({ size: e.target.value as FilmShot["size"] })}>
                {SIZES.map(([size, label]) => (
                  <option key={size} value={size}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {shot.eye && <p className="hint">You set up this camera by hand.</p>}
        </div>
      )}
    </li>
  );
});

// ---------------------------------------------------------------- the scene as a whole

const GENRES = GenreSchema.options;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export function ScenePart(props: {
  film: FilmHandle;
  recipe: FilmRecipe;
  names: Names;
  hands: Hands;
  places: ReadonlyArray<{ id: string; name: string }>;
  cast: readonly string[];
  state: FilmState;
  voice: { name: string; license: string } | null;
  /** Where the player starts in the place: free floor, that is known to be there. */
  start: () => Promise<[number, number, number] | undefined>;
}) {
  const { recipe, names, hands, state, voice } = props;
  const set = (next: Partial<FilmRecipe>, gesture?: string) => hands.edit((now) => ({ ...now, ...next }), gesture);
  const plays = new Set(recipe.people.map((p) => p.who));
  const chosen = GENRES.filter((g) => (recipe.genres[g] ?? 0) > 0);
  const toggle = (genre: Genre) => {
    const { [genre]: had, ...rest } = recipe.genres;
    set({ genres: had ? rest : { ...recipe.genres, [genre]: 1 } });
  };
  const wrong = (state.wrong ?? []).filter((w) => !w.beat);
  return (
    <>
      <Group title="Name">
        <Writing name="name" value={recipe.name} rows={1} max={60} onDone={(name) => set({ name })} />
      </Group>
      <Group title="Where it happens">
        <select name="place" aria-label="Place" className="whole" value={recipe.place} onChange={(e) => set({ place: e.target.value })}>
          {props.places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Group>
      <Group title="Who plays">
        <div className="chips">
          {props.cast.map((who) => (
            <button
              key={who}
              type="button"
              className="btn"
              aria-pressed={plays.has(who)}
              disabled={!plays.has(who) && plays.size >= 6}
              onClick={async () => {
                if (plays.has(who)) return hands.edit((now) => removePerson(now, who));
                const start = plays.size === 0 ? await props.start() : undefined;
                hands.edit((now) => addPerson(now, who, start));
              }}
            >
              {nameOf(names, who)}
            </button>
          ))}
        </div>
        {recipe.people.map(({ who }) => {
          const face = state.people?.[who]?.face;
          return face && face !== "there" ? (
            <p key={who} className={face === "missing" ? "hint warn" : "hint"}>
              {face === "coming" ? `The face of ${nameOf(names, who)} gets its joints, so that it can move. This takes about two minutes.` : `The face of ${nameOf(names, who)} cannot move. Open them in Cast once, and look what is missing.`}
            </p>
          ) : null;
        })}
        {wrong.map((w) => (
          <p key={`${w.who} ${w.says}`} className="hint warn">
            {plain(w.says, [...plays], names)}
          </p>
        ))}
      </Group>
      <Group title="What kind of scene">
        <div className="chips">
          {GENRES.map((genre) => (
            <button key={genre} type="button" className="btn" aria-pressed={chosen.includes(genre)} onClick={() => toggle(genre)}>
              {capital(genre)}
            </button>
          ))}
        </div>
        {chosen.length > 1 &&
          chosen.map((genre) => (
            <Slider key={genre} label={capital(genre)} min={0.05} max={1} step={0.05} value={recipe.genres[genre]!} shown={`${Math.round(recipe.genres[genre]! * 100)}%`} onChange={(share) => set({ genres: { ...recipe.genres, [genre]: share } }, `genre ${genre}`)} />
          ))}
        <p className="hint">It decides how the scene is filmed: how near, how long, how still.</p>
      </Group>
      <div className="switch-row">
        <button type="button" className="switch" role="switch" aria-checked={Boolean(recipe.gentle)} aria-labelledby="gentle" onClick={() => set({ gentle: !recipe.gentle })}>
          <i aria-hidden />
        </button>
        <span id="gentle">
          Calm camera
          <small>It does not move, for those whom that makes ill.</small>
        </span>
      </div>
      <Group title="Voices">
        {voice ? (
          <>
            {state.unspoken.length > 0 && (
              <button type="button" className="btn" disabled={state.recording} onClick={() => void props.film.run("record")}>
                <Microphone aria-hidden /> Record {state.unspoken.length === 1 ? "one line" : `${state.unspoken.length} lines`}
              </button>
            )}
            <p className="hint">
              {state.unspoken.length === 0 && recipe.beats.some((b) => b.says) && "Every line is recorded. "}
              {voice.license === "commercial" ? `Spoken by ${voice.name}.` : `${voice.name} may not be used commercially. It is fine for trying things out; a game that you sell needs another voice.`}
            </p>
          </>
        ) : (
          <p className="hint">There is no voice program on this computer yet. Until then the words are shown, and counted to know how long they take.</p>
        )}
      </Group>
    </>
  );
}

/** The shot that is on, and the words that are said, as the picture shows them. */
export function Showing(props: { clock: Clock; sheet: CutSheet; recipe: FilmRecipe; stills: Stills; names: Names }) {
  const { clock, sheet, recipe, names } = props;
  const shot = useMoment(clock, (time) => during(sheet.shots, time)?.id);
  const url = shot && props.stills[shot];
  return (
    <>
      {url && <img key={url} src={url} alt="" draggable={false} />}
      <Spoken clock={clock} sheet={sheet} recipe={recipe} names={names} />
    </>
  );
}

/** What the picture that is on throws into the dark around it: the picture itself, tiny and out of focus. It stands still until the next cut. */
export function Light({ clock, sheet, stills }: { clock: Clock; sheet: CutSheet; stills: Stills }) {
  const shot = useMoment(clock, (time) => during(sheet.shots, time)?.id);
  const url = shot && stills[shot];
  return url ? <img className="film-light" src={url} alt="" /> : null;
}

function Spoken({ clock, sheet, recipe, names }: { clock: Clock; sheet: CutSheet; recipe: FilmRecipe; names: Names }) {
  const id = useMoment(clock, (time) => {
    const laid = during(sheet.beats, time);
    const beat = laid && recipe.beats.find((b) => b.id === laid.id);
    return laid && beat?.says && time < laid.at + laid.length - beat.rest + 0.2 ? beat.id : undefined;
  });
  const beat = id && recipe.beats.find((b) => b.id === id);
  return beat ? (
    <p className="film-words">
      <strong>{nameOf(names, beat.who)}</strong> {beat.says}
    </p>
  ) : null;
}

/** Why the picture that is on is there. */
export function Reason({ clock, sheet, recipe, names }: { clock: Clock; sheet: CutSheet; recipe: FilmRecipe; names: Names }) {
  const id = useMoment(clock, (time) => during(sheet.shots, time)?.id);
  const shot = recipe.shots.find((s) => s.id === id);
  return <span className="reason">{shot ? plain(shot.why, recipe.people.map((p) => p.who), names) || showsOf(shot, names) : ""}</span>;
}
