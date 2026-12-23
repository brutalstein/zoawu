import type { SitePlan } from "@zoawu/contracts";
import { ArrowClockwise, Check, Circle, CircleNotch, Play as PlayIcon, Stop, Warning } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { playApi, type PlayState, type PlayStep } from "../shared/api";
import { Sign } from "../shared/Sign";
import { usePicture } from "../shared/useRecipe";
import { nameOfTool, Say, useWords, type Mind } from "../shared/words";
import { Workspace } from "../shared/Workspace";

const STEPS: ReadonlyArray<[PlayStep, string, string]> = [
  ["plan", "Mission", "Who, where, and every way to do it"],
  ["place", "Layout", "Land, houses and rooms are measured out"],
  ["packs", "Cast and props", "People get dressed, furniture and sounds come in"],
  ["plugin", "Rules of play", "Guards, disguises, traps and weapons"],
  ["world", "World", "Unreal builds the place"],
  ["test", "Play test", "The game plays itself, by every way"],
];
const LOOK_MS = 2000;
const time = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);

interface PlayProps {
  projectId: string;
  name: string;
  brief: string | null;
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
}

/** From one wish to a mission that was won: what is done, what is seen of it, and the game itself. */
export function Play(props: PlayProps) {
  const { projectId, notify } = props;
  const [id, setId] = useState<string>();
  const [title, setTitle] = useState<string>();
  const [state, setState] = useState<PlayState>();
  const [plan, setPlan] = useState<SitePlan>();
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);

  useEffect(() => {
    void playApi.list(projectId).then(([first]) => {
      setTitle(first?.title);
      setId(first?.id ?? "mission");
    }, say);
  }, [projectId]);

  const look = useCallback(() => (id ? playApi.state(projectId, id).then(setState, say) : undefined), [projectId, id]);
  const now = state?.now;
  useEffect(() => {
    void look();
    if (!now) return;
    const timer = setInterval(() => !document.hidden && void look(), LOOK_MS);
    return () => clearInterval(timer);
  }, [look, now]);

  const planned = state?.went.some((w) => w.step === "plan" || w.step === "place");
  useEffect(() => {
    if (!id || !planned) return;
    void playApi.read(projectId, id).then((r) => {
      setPlan(r.plan);
      setTitle(r.plan.title);
    }, () => undefined); // it is still being written
  }, [projectId, id, planned, now === "plan"]);

  const words = useWords({ ...props, work: async (ask, mind) => setState({ ...(await playApi.make(projectId, id!, { ask, ...mind })), pictures: state?.pictures ?? [] }) });
  const act = (doing: Promise<unknown>) => void doing.then(look, say);

  // The newest picture, unless the person holds on to one.
  const [held, setHeld] = useState<string>();
  const pictures = state?.pictures ?? [];
  const shown = held && pictures.includes(held) ? held : pictures.at(-1);
  const picture = usePicture(useCallback((name: string) => playApi.picture(projectId, id!, name), [projectId, id]), `play/${id}`, shown);

  if (!id || !state) return <div className="loading" role="status" aria-label="Loading" />;
  const won = !now && !state.problem && state.went.some((w) => w.step === "test");
  const begun = Boolean(now || state.went.length || state.problem);

  if (!begun && !title) {
    return (
      <div className="page">
        <div className="empty wide play-begin">
          <h1>What do you want to play?</h1>
          <p>Say it once. The mission is written, built in Unreal, and played to the end before you get it.</p>
          <Wish words={words} brief={props.brief} />
        </div>
      </div>
    );
  }

  const sheet = (
    <div className="play-steps">
      {plan && (
        <header>
          <p>{plan.briefing}</p>
          <p className="hint">
            {plan.buildings.length} buildings, {plan.people.length} people, {plan.stories.length} stories
          </p>
        </header>
      )}
      <ol>
        {STEPS.map(([step, label, what]) => {
          const went = state.went.find((w) => w.step === step);
          const failed = !now && Boolean(state.problem) && !went && STEPS.find(([s]) => !state.went.some((w) => w.step === s) && (s !== "plan" || state.wish))?.[0] === step;
          return (
            <li key={step} data-is={now === step ? "now" : went ? "done" : failed ? "bad" : "later"} aria-current={now === step ? "step" : undefined}>
              {now === step ? <CircleNotch aria-hidden className="spin" /> : went ? <Check aria-hidden weight="bold" /> : failed ? <Warning aria-hidden /> : <Circle aria-hidden />}
              <div>
                <strong>{label}</strong>
                <span>{failed ? state.problem : (went?.said ?? (now === step && step === "plan" ? `${nameOfTool(props.minds, state.wish?.mind.tool ?? "")} is writing` : what))}</span>
              </div>
              {went && went.seconds > 0 && <small>{time(went.seconds)}</small>}
              {!now && (went || failed) && (step !== "plan" || state.wish) && (
                <button type="button" className="btn icon" aria-label={`Go on from ${label}`} title="Go on from here" onClick={() => act(playApi.make(projectId, id, { from: step }))}>
                  <ArrowClockwise aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {plan && (
        <section>
          <h2>Ways to do it</h2>
          <ul className="play-ways">
            {plan.stories.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                <span>{s.steps.map((step) => step.say).join(", then ")}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );

  return (
    <Workspace name="play" sheets={[{ id: "steps", label: "Making of", side: "right", width: 372, children: sheet }]}>
      <section className="stage dark play" aria-label="The game">
        {picture && <img src={picture.url} alt="What the play test sees" />}
        <div className="stage-title">
          <h1>{title ?? props.name}</h1>
        </div>
        {!now && (won || pictures.length > 0) && (
          <button type="button" className="btn primary big play-start" onClick={() => act(playApi.start(projectId, id))}>
            <PlayIcon aria-hidden weight="fill" /> Play
          </button>
        )}
        {pictures.length > 1 && <Reel pictures={pictures} shown={shown} hold={(name) => setHeld(name === pictures.at(-1) ? undefined : name)} />}
        <div className="stage-bar glass say">
          {now ? (
            <>
              <p>
                <Sign of="unreal" /> {STEPS.find(([s]) => s === now)![1]} is on its way. You can leave this page.
              </p>
              <button type="button" className="btn icon" aria-label="Stop" title="Stop" onClick={() => act(playApi.stop(projectId, id))}>
                <Stop aria-hidden weight="fill" />
              </button>
            </>
          ) : (
            <Say words={words} what="the mission" hint="Add a story at the pool, make it night" />
          )}
        </div>
      </section>
    </Workspace>
  );
}

/** Goes through what the self-player saw, like a hand over a strip of film. */
function Reel({ pictures, shown, hold }: { pictures: readonly string[]; shown: string | undefined; hold: (name: string) => void }) {
  const at = Math.max(0, pictures.indexOf(shown ?? ""));
  return (
    <label className="play-reel glass">
      <span>{shown?.split("/")[0] === "plain" ? "Straight to the target" : shown?.split("/")[0]?.replaceAll("-", " ")}</span>
      <input type="range" aria-label="Pictures of the play test" min={0} max={pictures.length - 1} value={at} onChange={(e) => hold(pictures[Number(e.target.value)]!)} />
    </label>
  );
}

function Wish({ words, brief }: { words: ReturnType<typeof useWords>; brief: string | null }) {
  const field = useRef<HTMLTextAreaElement>(null);
  if (!words.mind) {
    return (
      <p className="hint">
        Turn on a writer in <a href="#/tools">Tools</a> first.
      </p>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const ask = field.current!.value.trim();
        if (ask) void words.say(ask);
      }}
    >
      <label className="field">
        <span>The mission</span>
        <textarea ref={field} name="ask" rows={5} maxLength={4000} defaultValue={brief ?? ""} placeholder="One target on a private island in the Maldives. He leaves at sunset. Many ways to get to him, and nobody may know I was there." />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary" disabled={words.busy}>
          Make the game
        </button>
      </div>
    </form>
  );
}
