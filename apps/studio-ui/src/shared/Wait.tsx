import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Sketch } from "./api";
import { clock, howFar, sayLeft, type Step } from "./howfar";

export function useSeconds(): number {
  const [at, setAt] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return at;
}

export interface Waited {
  what: string;
  /** What comes of it, or what the person can do meanwhile. */
  note?: string | undefined;
  /** When it began. Unknown, it counts from when it was first seen. */
  since?: number | undefined;
  usual?: number | undefined;
  /** What was counted: so many of so many. */
  of?: readonly [done: number, all: number] | undefined;
}

/** What one waits for, wherever there is little room: what is done, how far it is, how long it takes already and how long still. */
export function Wait({ what, note, since, usual, of }: Waited) {
  const at = useSeconds(), first = useRef({ what, at });
  if (first.current.what !== what) first.current = { what, at };
  const began = since ?? first.current.at;
  const step: Step = { id: "", label: what, is: "now", since: began, usual: usual ?? 0, part: of && (of[1] ? of[0] / of[1] : 0) };
  const known = usual !== undefined || of !== undefined;
  // A count alone has no weight of its own.
  const steps = [{ ...step, usual: usual ?? 1 }];
  const percent = known ? howFar(steps, at) : undefined;
  const left = known && !(usual === undefined && (step.part ?? 0) <= 0.05) ? sayLeft(steps, at) : undefined;
  return <Bar what={what} note={note} percent={percent} guessed={of === undefined} told={[clock(Math.max(0, (at - began) / 1000)), left]} />;
}

/** The same for work of several steps. */
export function WaitSteps({ steps }: { steps: readonly Step[] }) {
  const at = useSeconds(), now = steps.filter((s) => s.is === "now"), [first] = now;
  const n = steps.findIndex((s) => s === first) + 1, next = steps.find((s) => s.is === "later");
  return (
    <Bar
      what={first?.label ?? "Gets ready"}
      note={first?.note ?? (next && `Then: ${next.label}`)}
      percent={howFar(steps, at)}
      guessed
      told={[n > 0 && `step ${n} of ${steps.length}`, first?.since !== undefined && clock(Math.max(0, (at - first.since) / 1000)), sayLeft(steps, at)]}
    />
  );
}

function Bar({ what, note, percent, guessed, told }: { what: string; note?: string | undefined; percent: number | undefined; guessed: boolean; told: ReadonlyArray<string | false | undefined> }) {
  return (
    <div className="wait" style={{ "--percent": percent ?? 0 } as CSSProperties}>
      <span key={what} className="wait-what">{what}</span>
      {note && <small>{note}</small>}
      <div className="wait-bar" role="progressbar" aria-label={what} aria-valuenow={percent} aria-valuetext={percent === undefined ? "At work" : `${guessed ? "About " : ""}${percent} percent`}>
        <i data-open={percent === undefined || undefined} />
      </div>
      {/* It changes each second, so it is not read aloud. */}
      <small className="wait-told" aria-hidden>
        {percent !== undefined && <b>{guessed && "about "}{percent}%</b>}
        {told.filter(Boolean).map((t, i) => <span key={i}>{t}</span>)}
      </small>
    </div>
  );
}

/** What somebody at the easel does, for a wait. */
export const drawingWait = (sketch: Sketch, what: string): Waited => ({ what, since: sketch.since, ...(!sketch.waits && { usual: sketch.usual }), note: sketch.waits ? "Two are drawn at a time. This one follows by itself" : sketch.go && sketch.go[1] > 1 ? `Round ${sketch.go[0]} of ${sketch.go[1]}. You can go on meanwhile` : "You can go on meanwhile" });

const LONG_MS = 6000;

/** A page or a list that is on its way. What comes at once shows nothing, so that nothing flickers. */
export function Loading({ what, small }: { what: string; small?: boolean }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className={small ? "loading small" : "loading"} role="status">
      <span className="loading-ring" aria-hidden />
      <span>{what}</span>
      {long && <small>It takes longer than usual. Zoawu keeps trying by itself.</small>}
    </div>
  );
}

const WAY = ["We talk", "You say yes", "It is made", "You play"];
/** The way from a wish to a game, and where one stands on it. */
export function Way({ at }: { at: 0 | 1 | 2 | 3 }) {
  return (
    <ol className="way" aria-label="The way to your game">
      {WAY.map((name, i) => (
        <li key={name} data-is={i < at ? "done" : i === at ? "now" : "later"} aria-current={i === at ? "step" : undefined}>{name}</li>
      ))}
    </ol>
  );
}
