import { CalendarBlank, CircleHalf, Flower, Leaf, Snowflake, Sun, TreeEvergreen, type Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Cue } from "./scenery";
import { calm } from "../shared/motion";
import { freeSky, type Band } from "./ride";
import { chosenSeason, seasonOf, SEASONS, type Choice, type Season } from "./seasons";

const ICONS: Record<string, Icon> = { "new-year": TreeEvergreen, winter: Snowflake, spring: Flower, summer: Sun, autumn: Leaf };
const STORE = "zoawu.season";

export function useSeason() {
  const [choice, setChoice] = useState<Choice>(() => localStorage.getItem(STORE) ?? "auto");
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    // A window that stays open over midnight, or for weeks.
    const timer = setInterval(() => setToday(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const season = chosenSeason(choice, today);
  useLayoutEffect(() => {
    const { style, dataset } = document.documentElement;
    const facts = { "--accent": season?.accent, "--accent-hover": season?.accentHover, "--on-accent": season?.onAccent, "--sky-top": season?.top };
    for (const [name, value] of Object.entries(facts)) value ? style.setProperty(name, value) : style.removeProperty(name);
    dataset.season = season?.id ?? "none";
  }, [season]);
  return {
    choice,
    season,
    today,
    choose: (next: Choice) => {
      localStorage.setItem(STORE, next);
      setChoice(next);
    },
  };
}
export type SeasonHandle = ReturnType<typeof useSeason>;

// ---------------------------------------------------------------- the picker

const date = ([month, day]: readonly [number, number]) => new Date(2024, month - 1, day).toLocaleDateString("en", { day: "numeric", month: "long" });

export function SeasonPicker({ choice, season, today, choose }: SeasonHandle) {
  const Now = season ? ICONS[season.id]! : CircleHalf;
  const next = new Date(today.getFullYear() + 1, 0, 1);
  const days = Math.ceil((next.getTime() - today.getTime()) / 86_400_000);
  const own = seasonOf(today);
  return (
    <>
      <button type="button" className="btn icon" popoverTarget="season" aria-label="Look of the Studio" title="Look of the Studio">
        <Now aria-hidden weight={season ? "fill" : "regular"} />
      </button>
      <div id="season" popover="auto" className="seasons glass" role="group" aria-label="Look of the Studio">
        <div className="switch-row">
          <button type="button" className="switch" role="switch" aria-checked={choice === "auto"} aria-labelledby="by-calendar" onClick={() => choose(choice === "auto" ? (season?.id ?? "none") : "auto")}>
            <i aria-hidden />
          </button>
          <span id="by-calendar">
            Change with the seasons
            <small>
              {own.name} until {date(own.to)}
            </small>
          </span>
        </div>
        <div className="season-cards">
          {SEASONS.map((s) => {
            const Mark = ICONS[s.id]!;
            return (
              <button key={s.id} type="button" aria-pressed={season?.id === s.id} style={{ background: `radial-gradient(120% 90% at 100% 0%, color-mix(in oklab, ${s.accent} 62%, transparent), transparent 74%), ${s.top}`, color: s.accent }} onClick={() => choose(s.id)}>
                <Mark aria-hidden weight="fill" />
                <span>{s.name}</span>
              </button>
            );
          })}
          <button type="button" aria-pressed={!season} className="plain" onClick={() => choose("none")}>
            <CircleHalf aria-hidden weight="fill" />
            <span>Plain</span>
          </button>
        </div>
        {season?.id === "new-year" && days <= 31 && (
          <p>
            <CalendarBlank aria-hidden /> {days === 1 ? "One more day" : `${days} days`} to {next.getFullYear()}
          </p>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- the weather

const CUES = ["flakes", "folk", "ground"] as const;

/**
 * The sky behind the rooms, what falls in it and who lives there, and what lies on the glass of the bar. `still`: a picture is
 * judged in this room, so nothing moves. All of it is drawn by a worker, so it never keeps a hand waiting.
 */
export function Weather({ season, still }: { season: Season | undefined; still: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const skies = useRef<Season[]>([]);
  if (season && skies.current.at(-1) !== season) skies.current = [...skies.current.slice(-1), season];
  useEffect(() => (season ? hang(root.current!, season, still) : undefined), [season, still]);
  return (
    <>
      <div className="sky" aria-hidden>
        {season && skies.current.map((s) => <i key={s.id} style={{ background: s.sky }} />)}
      </div>
      <div ref={root} className="weather" aria-hidden>
        {CUES.map((name) => (
          <i key={name} className={`cue ${name}`} />
        ))}
      </div>
    </>
  );
}

/** From the lower edge of the window to the hat of the snowman. */
const GROUND = 160;

/** Where something to read or to press stands now, from top to bottom. */
function written(): Band[] {
  const all: Band[] = [];
  const add = ({ top, bottom, width }: DOMRect) => width > 0 && bottom > 0 && top < innerHeight && all.push([top - 8, bottom + 8]);
  const app = document.querySelector(".app")!;
  const words = document.createTreeWalker(app, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) if (words.currentNode.nodeValue!.trim()) add(words.currentNode.parentElement!.getBoundingClientRect());
  for (const one of app.querySelectorAll("img, svg, input, textarea, button")) add(one.getBoundingClientRect());
  return all;
}

/** Tells where nobody reads, each time that may have changed: nobody flies or walks through a text. Gives back how to stop. */
function mind(tell: (clear: Extract<Cue, { is: "clear" }>) => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let told = "";
  const say = (sky: Band | undefined, ground: boolean) => {
    const now = JSON.stringify([sky, ground]);
    if (now !== told) tell({ is: "clear", sky, ground });
    told = now;
  };
  const look = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const text = written();
      say(freeSky(text, innerHeight), text.every(([, bottom]) => bottom < innerHeight - GROUND));
    }, 200);
  };
  // What scrolls can be under them before it is measured, so they go at once.
  const away = () => {
    say(undefined, false);
    look();
  };
  const watch = new MutationObserver(look);
  watch.observe(document.querySelector(".app")!, { childList: true, subtree: true, characterData: true });
  document.addEventListener("scroll", away, { capture: true, passive: true });
  addEventListener("resize", away);
  look();
  return () => {
    clearTimeout(timer);
    watch.disconnect();
    document.removeEventListener("scroll", away, { capture: true });
    removeEventListener("resize", away);
  };
}

/** Two canvases, and a worker that draws on them. Gives back how to take them down. */
function hang(root: HTMLElement, season: Season, still: boolean): () => void {
  const canvases = ["air", "on-glass"].map((name) => Object.assign(document.createElement("canvas"), { className: name }));
  root.append(...canvases);
  const [air, glass] = canvases.map((c) => c.transferControlToOffscreen()) as [OffscreenCanvas, OffscreenCanvas];
  const worker = new Worker(new URL("./scenery.worker.ts", import.meta.url), { type: "module" });
  const tell = (cue: Cue, hand: Transferable[] = []) => worker.postMessage(cue, hand);
  tell({ is: "begin", season, still, calm: calm(), air, glass }, [air, glass]);

  const cues = CUES.map((name) => root.querySelector<HTMLElement>(`.${name}`)!);
  const capsules = document.querySelectorAll(".top > .capsule");
  const measure = () => {
    // How much of each is to be seen in this room: the style sheet says it, as a width.
    const [flakes, folk, ground] = cues.map((c) => c.offsetWidth / 100) as [number, number, number];
    const bars = [...capsules].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
    tell({
      is: "room",
      width: innerWidth,
      height: innerHeight,
      sharp: Math.min(2, devicePixelRatio),
      bars: bars.map(({ left, top, width, height }) => ({ left, top, width, height })),
      share: { flakes, folk, ground },
    });
  };
  const watch = new ResizeObserver(measure);
  for (const one of [document.documentElement, ...capsules, ...cues]) watch.observe(one);
  const unmind = season.guests && !still ? mind(tell) : undefined;
  const end = new AbortController();
  const { signal } = end;
  let told = 0;
  addEventListener(
    "pointermove",
    (e) => {
      if (e.timeStamp - told < 15) return;
      told = e.timeStamp;
      tell({ is: "stroke", x: e.clientX, y: e.clientY, at: e.timeStamp });
    },
    { passive: true, signal },
  );
  addEventListener("pointerdown", (e) => tell({ is: "knock", x: e.clientX, y: e.clientY }), { passive: true, signal });
  // Nobody moves a hand for a minute, or works in another window: half as many pictures are enough.
  let away: boolean | undefined;
  let rest: ReturnType<typeof setTimeout>;
  const look = () => {
    clearTimeout(rest);
    rest = setTimeout(() => set(true), 60_000);
    set(!document.hasFocus());
  };
  const set = (next: boolean) => next !== away && tell({ is: "away", away: (away = next) });
  for (const name of ["focus", "blur", "pointermove", "pointerdown", "keydown", "wheel"]) addEventListener(name, look, { passive: true, signal });
  look();
  return () => {
    end.abort();
    unmind?.();
    clearTimeout(rest);
    watch.disconnect();
    worker.terminate();
    for (const canvas of canvases) canvas.remove();
  };
}
