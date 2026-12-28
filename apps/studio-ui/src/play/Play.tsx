import type { SitePlan } from "@zoawu/contracts";
import { ArrowClockwise, ArrowCounterClockwise, Check, Circle, CircleNotch, Play as PlayIcon, Plus, Warning } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { playApi, retryLoad, type PlayState, type PlayStep, type TokenSum } from "../shared/api";
import { missionActs } from "../shared/acts";
import { More } from "../shared/Menu";
import { handOver, type Paper } from "../shared/papers";
import { usePicture } from "../shared/useRecipe";
import { nameOfTool, useWords, type askOf, type Mind } from "../shared/words";
import { Building } from "../shared/Building";
import { Workspace } from "../shared/Workspace";
import { Chat, type ChatAbout } from "./Chat";
import { STEPS, time, USUAL } from "./steps";

const MISSION: ChatAbout = {
  labels: Object.fromEntries(STEPS.map(([step, label]) => [step, label])),
  hello: "Tell me what you want to play. We talk it over, and I make it when you say yes.",
  examples: [
    ["Private island", "One target on a private island in the Maldives. He leaves at sunset. Many ways to get to him, and nobody may know I was there."],
    ["Diving station", "A smuggler hides behind a diving school on a small reef. Tonight he sells his last secret. I arrive as one of the divers."],
    ["Beach wedding", "The bride's father is the target, at sunset, in front of all the guests. It has to look like an accident."],
  ],
  done: "It was played to its end by every way. Play it, or tell me what should change.",
  begin: "Where are we, who is the target, how should it feel?",
  change: "Add a story at the pool, make it night",
};
const LOOK_MS = 1200;
const START_COOLDOWN_MS = 750;

const fresh = (missions: ReadonlyArray<{ id: string }>) => {
  let n = missions.length + 1;
  while (missions.some((m) => m.id === `mission-${n}`)) n++;
  return `mission-${n}`;
};

interface PlayProps {
  projectId: string;
  name: string;
  tokens: TokenSum;
  brief: string | null;
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
  /** A new mission is talked about before anything is made. */
  talkFirst: (ask: string, mind: ReturnType<typeof askOf>, papers: readonly Paper[]) => Promise<void>;
  /** The mission that another room sent the person to. */
  open: string | undefined;
}

/** From one wish to a mission that was won: what is done, what is seen of it, and the game itself. */
export function Play(props: PlayProps) {
  const { projectId, notify } = props;
  const [id, setId] = useState<string>();
  const [missions, setMissions] = useState<Array<{ id: string; title: string; people: number }>>([]);
  const [listVersion, setListVersion] = useState(0);
  const [state, setState] = useState<PlayState>();
  const [plan, setPlan] = useState<SitePlan>();
  const [earlier, setEarlier] = useState(false);
  const [pending, setPending] = useState(false);
  const acting = useRef(false);
  const stateVersion = useRef(0);
  const selected = useRef(id);
  selected.current = id;
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);

  useEffect(() =>
    retryLoad(
      () => playApi.list(projectId),
      (all) => {
        setMissions(all);
        const asking = (m: (typeof all)[number]) => "asks" in m && Array.isArray(m.asks) && m.asks.length > 0;
        setId((all.find((m) => m.id === props.open) ?? all.find((m) => m.now || asking(m)) ?? all[0])?.id ?? "mission");
      },
      LOOK_MS,
      say,
    ), [projectId, props.open, listVersion, say]);

  const now = state?.now;
  useEffect(() => {
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const at = stateVersion.current;
      void playApi.state(projectId, id).then(
        (next) => {
          if (stopped) return;
          if (stateVersion.current === at) setState(next);
          if (next.now || stateVersion.current !== at) timer = setTimeout(tick, LOOK_MS);
        },
        (error: unknown) => {
          if (stopped) return;
          say(error);
          timer = setTimeout(tick, LOOK_MS);
        },
      );
    };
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
      ({ plan, earlier }) => {
        setPlan(plan);
        setEarlier(Boolean(earlier));
        setMissions((all) => [...all.filter((m) => m.id !== id), { id, title: plan.title, people: plan.people.length }].sort((a, b) => a.id.localeCompare(b.id)));
      },
      LOOK_MS,
    );
  }, [projectId, id, planned, now === "plan" || now === "place"]);

  const hasPlan = planned || Boolean(plan) || missions.some((m) => m.id === id && m.people > 0);
  const words = useWords({ ...props, work: async (ask, mind, papers) => {
    // A change of one that is there says what it wants.
    if (!hasPlan && !now && !state?.wish) return props.talkFirst(missions.length ? `One more mission for this game: ${ask}` : ask, mind, papers);
    const names = await handOver((name, data) => playApi.bring(projectId, id!, name, data), papers);
    const next = await playApi.make(projectId, id!, { ask, ...mind, ...(names.length > 0 && { papers: names }) });
    if (selected.current === id) {
      stateVersion.current++;
      setState((old) => ({ ...next, pictures: old?.pictures ?? [] }));
    }
  } });
  const choose = (next: string) => {
    stateVersion.current++;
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
      if (selected.current === id) {
        stateVersion.current++;
        setState((old) => ({ ...next, pictures: old?.pictures ?? [] }));
      }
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
  const chat = (
    <Chat
      key={id}
      about={MISSION}
      state={state}
      words={words}
      tokens={props.tokens}
      brief={missions.length ? null : props.brief}
      pending={pending}
      ready={won}
      answer={(answers) => void act(() => playApi.make(projectId, id, { answers }))}
      start={() => void act(() => playApi.start(projectId, id), START_COOLDOWN_MS)}
      stop={() => void act(() => playApi.stop(projectId, id))}
      again={() => void act(() => {
        const lastTool = state.talk?.findLast((s) => s.who === "tool");
        if (!planned && state.wish && (lastTool?.step === "ask" || lastTool?.step === "papers") && lastTool.ok !== true) return playApi.askAgain(projectId, id);
        const stuck = STEPS.find(([s]) => !state.went.some((w) => w.step === s) && (s !== "plan" || state.wish))?.[0];
        return playApi.make(projectId, id, { from: stuck ?? "place" });
      })}
    />
  );

  const at = STEPS.findIndex(([step]) => step === now), card = state.talk?.findLast((s) => s.who === "tool");
  // The build for others is only made when somebody asks for it.
  const building = at >= 0 && !shown && (
    <Building
      title={plan?.title ?? props.name}
      by={now === "plan" ? nameOfTool(props.minds, state.wish?.mind.tool ?? "") : undefined}
      steps={STEPS.filter(([step]) => step !== "pack" || now === "pack").map(([id, label]) => ({ id, label, usual: USUAL[id], is: id === now ? "now" : state.went.some((w) => w.step === id) ? "done" : "later", note: id === now ? state.doing : undefined, since: card?.at }))}
      lines={card?.lines ?? []}
      stop={() => void act(() => playApi.stop(projectId, id))}
    />
  );

  const other = missions.find((m) => m.id !== id && m.people > 0) ?? missions.find((m) => m.id !== id);
  if (!hasPlan && now !== "place") {
    return (
      <div className="page play-first">
        {building}
        {chat}
        {other && !begun && !state.asks && (
          <button type="button" className="btn" onClick={() => choose(other.id)}>
            Back to {other.title}
          </button>
        )}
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
        {!now && plan && earlier && (
          <button type="button" className="btn" disabled={pending} onClick={() => void act(() => playApi.back(projectId, id))}>
            <ArrowCounterClockwise aria-hidden /> Back to the plan before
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
    <Workspace name="play" sheets={[{ id: "chat", label: "Chat", side: "left", width: 384, children: chat }, { id: "steps", label: "Making of", side: "right", width: 372, children: sheet }]}>
      <section className="stage dark play" aria-label="The game">
        {picture && <img src={picture.url} alt="What the play test sees" />}
        {building}
        <h1 className="only-heard">{plan?.title ?? props.name}</h1>
        {pictures.length > 1 && <Reel pictures={pictures} shown={shown} hold={(name) => setHeld(name === pictures.at(-1) ? undefined : name)} />}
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
