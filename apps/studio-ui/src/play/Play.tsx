import type { SitePlan } from "@zoawu/contracts";
import { ArrowClockwise, Check, Circle, CircleNotch, Play as PlayIcon, Plus, Stop, Warning } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { playApi, retryLoad, type PlayState, type PlayStep } from "../shared/api";
import { missionActs } from "../shared/acts";
import { More } from "../shared/Menu";
import { Sign } from "../shared/Sign";
import { usePicture } from "../shared/useRecipe";
import { nameOfTool, Say, useWords, type Mind } from "../shared/words";
import { Workspace } from "../shared/Workspace";

const STEPS: ReadonlyArray<[PlayStep, string, string]> = [
  ["plan", "Mission", "Who, where, and every way to do it"],
  ["place", "Layout", "Land, houses and rooms are measured out"],
  ["voices", "Voices", "Everybody gets a voice, and every line is checked by ear"],
  ["music", "Music", "An instrumental score follows the mission"],
  ["packs", "Cast and props", "People get dressed, furniture and sounds come in"],
  ["plugin", "Rules of play", "Guards, disguises, traps and weapons"],
  ["world", "World", "Unreal builds the place"],
  ["test", "Play test", "The game plays itself, by every way"],
  ["pack", "Windows build", "A game that runs without Unreal, when you ask for it"],
];
const LOOK_MS = 2000;
const START_COOLDOWN_MS = 750;
const time = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);

const fresh = (missions: ReadonlyArray<{ id: string }>) => {
  let n = missions.length + 1;
  while (missions.some((m) => m.id === `mission-${n}`)) n++;
  return `mission-${n}`;
};

interface PlayProps {
  projectId: string;
  name: string;
  brief: string | null;
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
  /** The mission that another room sent the person to. */
  open: string | undefined;
}

/** From one wish to a mission that was won: what is done, what is seen of it, and the game itself. */
export function Play(props: PlayProps) {
  const { projectId, notify } = props;
  const [id, setId] = useState<string>();
  const [missions, setMissions] = useState<Array<{ id: string; title: string }>>([]);
  const [listVersion, setListVersion] = useState(0);
  const [state, setState] = useState<PlayState>();
  const [plan, setPlan] = useState<SitePlan>();
  const [pending, setPending] = useState(false);
  const acting = useRef(false);
  const selected = useRef(id);
  selected.current = id;
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);

  useEffect(() =>
    retryLoad(
      () => playApi.list(projectId),
      (all) => {
        setMissions(all);
        setId((all.find((m) => m.id === props.open) ?? all.find((m) => m.now) ?? all[0])?.id ?? "mission");
      },
      LOOK_MS,
      say,
    ), [projectId, props.open, listVersion, say]);

  const now = state?.now;
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => void playApi.state(projectId, id).then(
      (next) => {
        if (stopped) return;
        setState(next);
        if (next.now) timer = setTimeout(tick, LOOK_MS);
      },
      (error: unknown) => {
        if (stopped) return;
        say(error);
        timer = setTimeout(tick, LOOK_MS);
      },
    );
    const tick = () => {
      if (document.hidden && now) timer = setTimeout(tick, LOOK_MS);
      else look();
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [projectId, id, now, listVersion, say]);

  const planned = state?.went.some((w) => w.step === "plan" || w.step === "place");
  useEffect(() => {
    if (!id || !planned) return;
    return retryLoad(
      () => playApi.read(projectId, id),
      ({ plan }) => {
        setPlan(plan);
        setMissions((all) => [...all.filter((m) => m.id !== id), { id, title: plan.title }].sort((a, b) => a.id.localeCompare(b.id)));
      },
      LOOK_MS,
    );
  }, [projectId, id, planned, now === "plan"]);

  const words = useWords({ ...props, work: async (ask, mind) => setState({ ...(await playApi.make(projectId, id!, { ask, ...mind })), pictures: state?.pictures ?? [] }) });
  const choose = (next: string) => {
    setState(undefined);
    setPlan(undefined);
    setHeld(undefined);
    setId(next);
  };
  const act = async (doing: () => Promise<PlayState>, cooldown = 0) => {
    if (acting.current) return;
    acting.current = true;
    setPending(true);
    try {
      const next = await doing();
      if (selected.current === id) setState((old) => ({ ...next, pictures: old?.pictures ?? [] }));
      if (cooldown) await new Promise((resolve) => setTimeout(resolve, cooldown));
    } catch (error) {
      say(error);
    } finally {
      acting.current = false;
      setPending(false);
    }
  };

  // The newest picture, unless the person holds on to one.
  const [held, setHeld] = useState<string>();
  const pictures = state?.pictures ?? [];
  const shown = held && pictures.includes(held) ? held : pictures.at(-1);
  const picture = usePicture(useCallback((name: string) => playApi.picture(projectId, id!, name), [projectId, id]), `play/${id}`, shown);

  if (!id || !state) return <div className="loading" role="status" aria-label="Loading" />;
  const won = !now && !state.problem && state.went.some((w) => w.step === "test");
  const begun = Boolean(now || state.went.length || state.problem);

  if (!begun && !missions.some((m) => m.id === id)) {
    return (
      <div className="page">
        <div className="empty wide play-begin">
          <h1>What do you want to play?</h1>
          <p>Say it once. The mission is written, built in Unreal, and played to the end before you get it.</p>
          <Wish words={words} brief={missions.length ? null : props.brief} back={missions[0] && (() => choose(missions[0]!.id))} />
        </div>
      </div>
    );
  }

  const sheet = (
    <div className="play-steps">
      <header>
        <div className="capsule">
          <select name="mission" aria-label="Mission" value={id} onChange={(e) => choose(e.target.value)}>
            {!missions.some((m) => m.id === id) && <option value={id}>New mission</option>}
            {missions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
          <button type="button" className="btn icon" aria-label="New mission" title="New mission" onClick={() => choose(fresh(missions))}>
            <Plus aria-hidden />
          </button>
          {plan && <More title={plan.title} acts={() => missionActs(projectId, { id, title: plan.title }, { after: () => (setState(undefined), setPlan(undefined), setListVersion((n) => n + 1)) })} />}
        </div>
        {plan && <p>{plan.briefing}</p>}
        {plan && (
          <p className="hint">
            {plan.buildings.length} buildings, {plan.people.length} people, {plan.stories.length} stories
          </p>
        )}
        {!now && (won || pictures.length > 0) && (
          <button type="button" className="btn primary big" disabled={pending} onClick={() => void act(() => playApi.start(projectId, id), START_COOLDOWN_MS)}>
            <PlayIcon aria-hidden weight="fill" /> Play
          </button>
        )}
      </header>
      <ol>
        {STEPS.map(([step, label, what]) => {
          const went = state.went.find((w) => w.step === step);
          const failed = !now && Boolean(state.problem) && !went && STEPS.find(([s]) => !state.went.some((w) => w.step === s) && (s !== "plan" || state.wish))?.[0] === step;
          return (
            <li key={step} data-is={now === step ? "now" : went ? "done" : failed ? "bad" : "later"} aria-current={now === step ? "step" : undefined}>
              {now === step ? <CircleNotch aria-hidden className="spin" /> : went ? <Check aria-hidden weight="bold" /> : failed ? <Warning aria-hidden /> : <Circle aria-hidden />}
              <div>
                <strong>{label}</strong>
                <span>{failed ? state.problem : (went?.said ?? (now === step && state.doing ? state.doing : now === step && step === "plan" ? `${nameOfTool(props.minds, state.wish?.mind.tool ?? "")} is writing` : what))}</span>
              </div>
              {went && went.seconds > 0 && <small>{time(went.seconds)}</small>}
              {!now && (went || failed || (step === "pack" && won)) && (step !== "plan" || state.wish) && (
                <button type="button" className="btn icon" aria-label={`Go on from ${label}`} title="Go on from here" disabled={pending} onClick={() => void act(() => playApi.make(projectId, id, { from: step }))}>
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
                <ol>
                  {s.steps.map((step) => (
                    <li key={step.say}>{step.say}</li>
                  ))}
                </ol>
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
        {now && !shown && <p className="play-wait">The first pictures come when the game plays itself.</p>}
        <h1 className="only-heard">{plan?.title ?? props.name}</h1>
        {pictures.length > 1 && <Reel pictures={pictures} shown={shown} hold={(name) => setHeld(name === pictures.at(-1) ? undefined : name)} />}
        <div className="stage-bar glass say">
          {now ? (
            <>
              <p>
                <Sign of="unreal" /> {STEPS.find(([s]) => s === now)![1]} is on its way. You can leave this page.
              </p>
              <button type="button" className="btn icon" aria-label="Stop" title="Stop" disabled={pending} onClick={() => void act(() => playApi.stop(projectId, id))}>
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

function Wish({ words, brief, back }: { words: ReturnType<typeof useWords>; brief: string | null; back: (() => void) | undefined }) {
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
        {back && (
          <button type="button" className="btn" onClick={back}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn primary" disabled={words.busy}>
          Make the game
        </button>
      </div>
    </form>
  );
}
