import { ArrowUp, Check, CircleNotch, Stop, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { retryLoad, talkApi, type TalkExample, type TalkState } from "../shared/api";
import { PaperNames } from "../shared/papers";
import { usePicture } from "../shared/useRecipe";
import { nameOfTool, type Mind } from "../shared/words";
import { Loading, Wait, Way } from "../shared/Wait";

const LOOK_MS = 1000;
type Given = Array<string | undefined>;

type Goes = Awaited<ReturnType<typeof talkApi.yes>>["goes"];

interface TalkProps {
  projectId: string;
  minds: readonly Mind[];
  notify: (message: string) => void;
  /** The person said yes, and the work has begun: in one room, or in several. */
  agreed: (goes: Goes) => unknown;
  /** Back to the game as it is. */
  left: () => unknown;
}

/** The talk before a game: it asks, says how it understood the wish, and makes nothing before the yes. */
export function Talk({ projectId, minds, notify, agreed, left }: TalkProps) {
  const [state, setState] = useState<TalkState>();
  const [given, setGiven] = useState<Given>([]);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const turn = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);

  const waits = !state || state.now !== null || [...state.asks.flatMap((q) => q.options), state.understood].some((o) => o?.example && o.example.n === undefined && !o.example.failed);
  useEffect(() => {
    if (!waits) return;
    let end: () => void = () => undefined;
    const look = () => {
      const at = turn.current;
      end = retryLoad(() => talkApi.state(projectId), (next) => {
        if (next && turn.current === at) setState(next);
        const timer = setTimeout(look, LOOK_MS);
        end = () => clearTimeout(timer);
      }, LOOK_MS);
    };
    look();
    return () => end();
  }, [projectId, waits]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [state?.said.length, state?.now, state?.asks.length, state?.understood, given.length]);

  const act = async (doing: () => Promise<TalkState>) => {
    if (pending) return;
    setPending(true);
    try {
      const next = await doing();
      turn.current++;
      setState(next);
      setGiven([]);
      setText("");
    } catch (error) {
      say(error);
    } finally {
      setPending(false);
    }
  };
  if (!state) return <Loading what="Opens the talk" />;

  const { now, asks, understood, problem, said } = state;
  const name = nameOfTool(minds, state.wish.mind.tool);
  const question = now ? undefined : asks[given.length];
  const answers = (all: Given) => all.flatMap((answer, i) => (answer ? [{ ask: asks[i]!.ask, answer }] : []));
  const give = (answer: string | undefined) => {
    const next = [...given, answer];
    setText("");
    setGiven(next);
    if (next.length === asks.length) void act(() => talkApi.say(projectId, { answers: answers(next) }));
  };
  const enough = () => void act(() => talkApi.say(projectId, { answers: answers(given), ...(text.trim() && { text: text.trim() }), enough: true }));
  function send(event: FormEvent) {
    event.preventDefault();
    const words = text.trim();
    if (!words || now || pending) return;
    if (question) give(words);
    else void act(() => talkApi.say(projectId, { text: words }));
  }
  const yes = async () => {
    if (pending) return;
    setPending(true);
    try {
      const { goes } = await talkApi.yes(projectId);
      await agreed(goes);
    } catch (error) {
      say(error);
      setPending(false);
    }
  };
  const leave = async () => {
    try {
      await talkApi.leave(projectId);
      await left();
    } catch (error) {
      say(error);
    }
  };
  const status = now ? `${name} ${now === "reads" ? "reads your files" : "thinks about what you said"}` : problem ? "Needs you" : understood ? "Waits for your yes" : "Waits for your answer";

  return (
    <div className="page play-first">
      <div className="chat talk">
        <header>
          <span className="chat-pulse" data-is={now ? "works" : problem ? "bad" : "asks"} aria-hidden />
          <strong role="status">{status}</strong>
          <small>Nothing is made before you say yes</small>
          {now && (
            <button type="button" className="btn icon" aria-label="Stop" title="Stop" onClick={() => void talkApi.stop(projectId).then(setState, say)}>
              <Stop aria-hidden weight="fill" />
            </button>
          )}
          <button type="button" className="btn icon" aria-label="Leave the talk" title="Leave the talk. Nothing is made" onClick={() => void leave()}>
            <X aria-hidden />
          </button>
        </header>
        <Way at={understood && !now ? 1 : 0} />
        <div ref={list} className="chat-log" role="log" aria-label="Chat" tabIndex={0}>
          {said.map((line, i) => (
            <p key={i} className="chat-said" data-who={line.who}>
              <span className="only-heard">{line.who === "you" ? "You: " : `${name}: `}</span>
              {line.text}
              {line.papers && <PaperNames names={line.papers} />}
            </p>
          ))}
          {answers(given).map((a) => (
            <div key={a.ask} className="chat-pair">
              <p className="chat-said" data-who="zoawu">{a.ask}</p>
              <p className="chat-said" data-who="you">{a.answer}</p>
            </div>
          ))}
          {(now || (pending && !understood)) && (
            <div className="talk-thinks">
              <Wait
                key={state.since}
                what={now === "reads" ? `${name} reads your files` : state.enough ? `${name} writes down how it understood you, and its plan` : `${name} thinks about what you said`}
                since={now ? state.since : undefined}
                usual={state.enough || now === "reads" ? 40 : 20}
                note={now === "reads" ? "Then it asks what is still open" : state.enough ? "Then you read it, and say yes or what should differ" : "Then it asks what is open, or shows how it understood you"}
              />
            </div>
          )}
          {question && !pending && (
            <section className="chat-ask" aria-label={`Question ${given.length + 1} of ${asks.length}: ${question.ask}`}>
              {asks.length > 1 && <small>Question {given.length + 1} of {asks.length}</small>}
              <h2>{question.ask}</h2>
              <div className="chat-options" data-pictures={question.options.some((o) => o.example && !o.example.failed) || undefined}>
                {question.options.map((option) => (
                  <button type="button" key={option.text} onClick={() => give(option.text)}>
                    {option.example && !option.example.failed && <Example projectId={projectId} of={option.example} />}
                    {option.text}
                  </button>
                ))}
              </div>
              <footer>
                {given.length > 0 && (
                  <button type="button" className="btn" onClick={() => setGiven(given.slice(0, -1))}>
                    Back
                  </button>
                )}
                <button type="button" className="btn" onClick={() => give("You decide.")}>
                  You decide
                </button>
                <button type="button" className="btn" onClick={enough}>
                  Enough questions
                </button>
              </footer>
            </section>
          )}
          {understood && !now && (
            <section className="chat-ask talk-understood" aria-label="How your game was understood">
              <small>This is how I understood you</small>
              <h2>{understood.title}</h2>
              {understood.example && !understood.example.failed && (
                <figure>
                  <Example projectId={projectId} of={understood.example} />
                  <figcaption>An example of the look. The game itself will differ.</figcaption>
                </figure>
              )}
              <p>{understood.summary}</p>
              {understood.points.length > 0 && <ul>{understood.points.map((p) => <li key={p}>{p}</li>)}</ul>}
              {understood.mine.length > 0 && (
                <>
                  <h3>You left this open. I would do it so:</h3>
                  <ul>{understood.mine.map((p) => <li key={p}>{p}</li>)}</ul>
                </>
              )}
              <h3>My plan, and what I take for it:</h3>
              <ol className="talk-plan">
                {understood.steps.map((s) => (
                  <li key={s.id}>
                    <strong>{s.name}</strong> <small>{s.does}</small>
                    <span>{s.why}</span>
                  </li>
                ))}
              </ol>
              <button type="button" className="btn primary big" disabled={pending} onClick={() => void yes()}>
                {pending ? <CircleNotch className="spin" aria-hidden /> : <Check aria-hidden weight="bold" />} Yes, make it like this
              </button>
              <small>Something is off? Write below what should be different.</small>
            </section>
          )}
          {problem && !now && (
            <div className="chat-end">
              <p className="hint bad" role="alert">{problem}</p>
              <button type="button" className="btn" disabled={pending} onClick={() => void act(() => talkApi.again(projectId))}>
                Try again
              </button>
            </div>
          )}
        </div>
        <form className="chat-write" onSubmit={send}>
          <textarea
            name="answer"
            rows={1}
            aria-label={question ? "Your own answer" : "Your words"}
            maxLength={question ? 400 : 2000}
            placeholder={question ? "Or answer in your own words" : understood ? "What should be different?" : ""}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              send(e);
            }}
          />
          <div>
            <small>{name} asks and listens. Shift+Enter for a new line</small>
            <button type="submit" className="chat-send" aria-label="Send" title="Send" disabled={!text.trim() || Boolean(now) || pending}>
              <ArrowUp aria-hidden weight="bold" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** A picture that shows what is meant. Until it is drawn, its place is held. */
function Example({ projectId, of }: { projectId: string; of: TalkExample }) {
  const shown = usePicture(useCallback((n: string) => talkApi.picture(projectId, n), [projectId]), `talk/${projectId}`, of.n === undefined ? undefined : String(of.n));
  return <span className="talk-example">{shown ? <img src={shown.url} alt="" /> : <><span className="loading-ring" aria-hidden /><small>Draws an example. You can answer already</small></>}</span>;
}
