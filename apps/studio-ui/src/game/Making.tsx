import { ArrowRight, Check, CircleNotch, Warning } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { makingApi, retryLoad, type MakingState } from "../shared/api";
import { Building } from "../shared/Building";
import type { Step } from "../shared/howfar";
import { nameOfTool, type Mind } from "../shared/words";
import { Loading, Way } from "../shared/Wait";

const LOOK_MS = 1000;
const IS: Record<MakingState["steps"][number]["is"], Step["is"]> = { waits: "later", works: "now", done: "done", failed: "bad", left: "later" };
const ROOMS = { game: "Game", world: "World", cast: "Cast", film: "Film", play: "Play", create: "Create", pipeline: "Pipeline" } as const;
export type MadeIn = keyof typeof ROOMS;

interface MakingProps {
  projectId: string;
  minds: readonly Mind[];
  notify: (message: string) => void;
  /** Goes to where something was made. The plan stays until the person leaves it. */
  open: (room: MadeIn, id: string) => void;
  /** The person has seen how it ended. */
  left: () => unknown;
}

/** The plan that the person agreed to while it is carried out, and what came of it. */
export function Making({ projectId, minds, notify, open, left }: MakingProps) {
  const [state, setState] = useState<MakingState>();
  const [pending, setPending] = useState(false);
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);
  const works = !state || state.now !== null;
  useEffect(() => {
    if (!works) return;
    let end: () => void = () => undefined;
    const look = () => {
      end = retryLoad(() => makingApi.state(projectId), (next) => {
        if (next) setState(next);
        const timer = setTimeout(look, LOOK_MS);
        end = () => clearTimeout(timer);
      }, LOOK_MS);
    };
    look();
    return () => end();
  }, [projectId, works]);
  if (!state) return <Loading what="Looks how far your game is" />;

  const act = async (doing: () => Promise<unknown>) => {
    if (pending) return;
    setPending(true);
    try {
      await doing();
    } catch (error) {
      say(error);
    } finally {
      setPending(false);
    }
  };
  const name = nameOfTool(minds, state.mind), steps = state.steps.filter((s) => s.is !== "left");
  if (state.now) {
    return (
      <div className="page play-first">
        <Way at={2} />
        <Building
          title={state.title}
          by={name}
          steps={[
            ...steps.map((s) => ({ id: s.id, label: s.name, usual: s.usual, is: IS[s.is], after: s.after, note: s.note || s.does, since: s.since })),
            ...(state.now === "looks" ? [{ id: "/look", label: "Looks at the whole", usual: 60, is: "now" as const, note: `${name} looks at what was made, and whether something is missing` }] : []),
          ]}
          lines={state.said}
          stop={() => void act(async () => setState(await makingApi.stop(projectId)))}
        />
      </div>
    );
  }
  return (
    <div className="page play-first">
      <Way at={state.problem ? 2 : 3} />
      <section className="chat-ask made" aria-label="What was made">
        <small>{state.title}</small>
        <h2 role="status">{state.problem ? "It stands still and needs you" : "It is made"}</h2>
        {state.problem && <p className="hint bad" role="alert">{state.problem}</p>}
        {state.said.map((line, i) => <p key={i}>{line}</p>)}
        <ul>
          {state.steps.map((s) => (
            <li key={s.id} data-is={s.is}>
              {s.is === "done" ? <Check aria-hidden weight="bold" /> : <Warning aria-hidden weight="fill" />}
              <span>
                <strong>{s.name}</strong> <small>{s.does}</small>
                {s.note && <small>{s.note}</small>}
                {s.is === "left" && <small>Was left out</small>}
              </span>
              {(s.is === "done" || s.minds) && (
                <button type="button" className="btn" aria-label={`${s.name}: open in ${ROOMS[s.room]}`} onClick={() => void act(async () => {
                  if (s.room === "play" || s.room === "game") await makingApi.leave(projectId), await left();
                  open(s.room, s.made ?? s.of);
                })}>
                  {ROOMS[s.room]} <ArrowRight aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
        <footer>
          {state.problem && (
            <button type="button" className="btn primary" disabled={pending} onClick={() => void act(async () => setState(await makingApi.again(projectId)))}>
              {pending && <CircleNotch className="spin" aria-hidden />} Try again
            </button>
          )}
          <button type="button" className={state.problem ? "btn" : "btn primary"} disabled={pending} onClick={() => void act(async () => (await makingApi.leave(projectId), await left()))}>
            {state.problem ? "Go on without the rest" : "Go to the game"}
          </button>
        </footer>
      </section>
    </div>
  );
}
