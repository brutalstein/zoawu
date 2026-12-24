import { ArrowUp, Check, CircleNotch, Play as PlayIcon, Stop, Warning } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { ArcadeState, PlayState, Said, TokenSum } from "../shared/api";
import { AttachButton, PaperNames, PaperShelf, usePapers } from "../shared/papers";
import { Sign, SignPicker } from "../shared/Sign";
import type { Words } from "../shared/words";
import { time } from "./steps";

type ToolLine = Extract<Said, { who: "tool" }>;
type Answer = { ask: string; answer: string };

/** What a kind of game says of itself in the chat. */
export interface ChatAbout {
  /** The names of its steps. */
  labels: Readonly<Record<string, string>>;
  hello: string;
  examples: ReadonlyArray<readonly [label: string, text: string]>;
  done: string;
  begin: string;
  change: string;
}

/** A place in the game that the person pointed at. */
export interface Mark {
  picture: File;
  /** Where it is and what stands there, for whoever changes the game. */
  where: string;
}

const COMPACT = new Intl.NumberFormat("en", { notation: "compact" });

interface ChatProps {
  mark?: Mark | undefined;
  about: ChatAbout;
  state: PlayState | ArcadeState;
  words: Words;
  tokens: TokenSum;
  /** Before anything was asked for: words to begin with. */
  brief: string | null;
  pending: boolean;
  /** The game can be played by the person. */
  ready: boolean;
  answer: (answers: Answer[]) => void;
  start: () => void;
  stop: () => void;
  again: () => void;
}

/**
 * The talk about a game: what the person wants, what is still open, and every tool at its work while it works.
 * What the tools tell comes from the tools, not from a mind. Only the questions and the plan cost one something.
 */
export function Chat({ about, mark, state, words, tokens, brief, pending, ready, answer, start, stop, again }: ChatProps) {
  const { now, asks, problem, talk = [] } = state;
  const labelOf = (step: ToolLine["step"]) => (step === "ask" ? "Questions" : step === "papers" ? "Your files" : (about.labels[step] ?? step));
  const list = useRef<HTMLDivElement>(null);
  const low = useRef(true);
  const wasTop = useRef(0);
  const last = talk.at(-1);
  const grown = `${talk.length} ${last?.who === "tool" ? last.lines.join() : ""} ${asks?.length ?? 0} ${now} ${problem}`;
  const toBottom = () => {
    const at = list.current;
    if (!at) return;
    at.scrollTop = at.scrollHeight;
    wasTop.current = at.scrollTop;
  };
  // It follows what comes, unless the person has gone back up to read.
  useLayoutEffect(() => {
    if (low.current) toBottom();
  }, [grown]);
  useEffect(() => {
    const at = list.current!;
    const sized = new ResizeObserver(() => low.current && toBottom());
    sized.observe(at);
    return () => sized.disconnect();
  }, []);
  const asking = Boolean(asks && !now);
  const wasAsking = useRef(asking);
  useEffect(() => {
    if (wasAsking.current && !asking && (!document.activeElement || document.activeElement === document.body)) {
      list.current?.focus({ preventScroll: true });
    }
    wasAsking.current = asking;
  }, [asking]);
  const fresh = !talk.length && !now;
  const mode = now ? "works" : asks ? "asks" : problem ? "bad" : ready ? "ready" : "rests";
  const work = talk.findLast((s) => s.who === "tool");
  const status = { works: now && (work?.step === "papers" && work.ok === undefined ? "Reads your files" : now === "ask" ? "Thinks of questions" : `${labelOf(now)} on its way`), asks: "Waits for your answer", bad: "Needs you", ready: "Ready to play", rests: "Tell me what you want" }[mode];
  const seen = new Map<string, number>();
  const keyOf = (said: Said) => {
    const base = `${said.at}-${said.who}-${said.who === "tool" ? said.step : said.text}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}-${n}`;
  };

  return (
    <div className="chat" data-fresh={fresh || undefined}>
      <header>
        <span className="chat-pulse" data-is={mode} aria-hidden />
        <strong role="status">{status}</strong>
        {now && (
          <button type="button" className="btn icon" aria-label="Stop" title="Stop" disabled={pending} onClick={stop}>
            <Stop aria-hidden weight="fill" />
          </button>
        )}
      </header>
      <div
        ref={list}
        className="chat-log"
        role="log"
        aria-label="Chat"
        tabIndex={0}
        onScroll={({ currentTarget: at }) => {
          const gap = at.scrollHeight - at.scrollTop - at.clientHeight;
          low.current = at.scrollTop < wasTop.current ? false : gap < 24;
          wasTop.current = at.scrollTop;
        }}
      >
        {fresh && (
          <div className="chat-hello">
            <h1>What do you want to play?</h1>
            <p>{about.hello}</p>
            {words.mind && (
              <div className="chips">
                {about.examples.map(([label, text]) => (
                  <button type="button" className="btn" key={label} disabled={words.busy} onClick={() => void words.say(text)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {talk.map((said, i) =>
          said.who === "tool" ? (
            <Work key={keyOf(said)} label={labelOf(said.step)} card={said} live={Boolean(now) && i === talk.findLastIndex((s) => s.who === "tool")} />
          ) : (
            <p key={keyOf(said)} className="chat-said" data-who={said.who}>
              <span className="only-heard">{said.who === "you" ? "You: " : "Zoawu: "}</span>
              {said.text}
              {said.papers && <PaperNames names={said.papers} />}
            </p>
          ),
        )}
        {asks && !now && <Questions key={asks.map((q) => q.ask).join()} asks={asks} pending={pending} answer={answer} />}
        {mode === "ready" && talk.length > 0 && (
          <div className="chat-end">
            <p>{about.done}</p>
            <button type="button" className="btn primary" disabled={pending} onClick={start}>
              <PlayIcon aria-hidden weight="fill" /> Play the game
            </button>
          </div>
        )}
        {mode === "bad" && (state.went.length > 0 || state.wish) && (
          <div className="chat-end">
            <p>{problem === "Stopped." ? "I stopped. Nothing that was done is lost." : problem === "It was stopped before it was done." ? "It was stopped before it was done. Nothing that was saved is lost; I can go on from where it left off." : "This is where it got stuck. I can go on from there, or you tell me what to change."}</p>
            {problem && problem !== "Stopped." && problem !== "It was stopped before it was done." && work?.ok !== false && <p className="hint bad">{problem}</p>}
            <button type="button" className="btn" disabled={pending} onClick={again}>
              Go on
            </button>
          </div>
        )}
      </div>
      <Composer words={words} tokens={tokens} first={fresh ? (brief ?? "") : ""} hint={fresh ? about.begin : now ? "Goes in as soon as this is done" : about.change} asked={Boolean(asks)} mark={mark} />
    </div>
  );
}

/** One tool at work: what runs, how long already, what it said last. All that it said opens below. */
function Work({ label, card, live }: { label: string; card: ToolLine; live: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  const is = live ? "works" : card.ok ? "done" : "bad";
  const seconds = card.seconds ?? (live ? Math.max(0, Math.round((now - card.at) / 1000)) : undefined);
  const said = card.lines.at(-1) ?? (live ? "Begins" : "Did not finish");
  const seen = new Map<string, number>();
  const lineKey = (line: string) => {
    const n = seen.get(line) ?? 0;
    seen.set(line, n + 1);
    return `${line}-${n}`;
  };
  return (
    <details className="chat-work" data-is={is}>
      <summary>
        <Sign of={card.tool} />
        <span>
          <strong>{label}</strong>
          {card.command && <code>{card.command}</code>}
        </span>
        {seconds !== undefined && <time aria-live="off">{time(seconds)}</time>}
        {live ? <CircleNotch className="spin" role="img" aria-label="Working" /> : card.ok ? <Check weight="bold" role="img" aria-label="Done" /> : <Warning weight="fill" role="img" aria-label="Failed" />}
        <em>{said}</em>
      </summary>
      {card.lines.length > 1 && (
        <ol>
          {card.lines.slice(0, -1).map((line) => (
            <li key={lineKey(line)}>{line}</li>
          ))}
        </ol>
      )}
    </details>
  );
}

/** One question after the other. An option answers with one press, other words with the keyboard. */
function Questions({ asks, pending, answer }: { asks: NonNullable<PlayState["asks"]>; pending: boolean; answer: (answers: Answer[]) => void }) {
  const [given, setGiven] = useState<Array<Answer | undefined>>([]);
  const [own, setOwn] = useState("");
  const sent = useRef(false);
  const askRef = useRef<HTMLElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const at = given.length;
  const prevAt = useRef(at);
  const question = asks[at];
  useEffect(() => {
    if (!pending) sent.current = false;
  }, [pending]);
  useEffect(() => {
    if (prevAt.current === at) return;
    prevAt.current = at;
    (question ? askRef.current : retryRef.current)?.focus({ preventScroll: true });
  }, [at, question]);
  const sure = (all: typeof given) => all.filter((a): a is Answer => Boolean(a));
  const send = (all: Answer[]) => {
    if (pending || sent.current) return;
    sent.current = true;
    answer(all);
  };
  const give = (text: string | undefined) => {
    if (pending || sent.current || !question) return;
    const next = [...given, text ? { ask: question.ask, answer: text } : undefined];
    setOwn("");
    setGiven(next);
    if (next.length === asks.length) send(sure(next));
  };
  function submit(event: FormEvent) {
    event.preventDefault();
    if (own.trim()) give(own.trim());
  }
  return (
    <>
      {sure(given).map((a) => (
        <div key={a.ask} className="chat-pair">
          <p className="chat-said" data-who="zoawu">
            <span className="only-heard">Zoawu: </span>
            {a.ask}
          </p>
          <p className="chat-said" data-who="you">
            <span className="only-heard">You: </span>
            {a.answer}
          </p>
        </div>
      ))}
      {question ? (
        <section ref={askRef} tabIndex={-1} className="chat-ask" aria-label={`Question ${at + 1} of ${asks.length}: ${question.ask}`}>
          <small>
            Question {at + 1} of {asks.length}
          </small>
          <h2>{question.ask}</h2>
          <div className="chat-options">
            {question.options.map((option) => (
              <button type="button" key={option} disabled={pending} onClick={() => give(option)}>
                {option}
              </button>
            ))}
          </div>
          <form onSubmit={submit}>
            <input name="own" aria-label="Your own answer" placeholder="Or say it in your words" autoComplete="off" maxLength={400} disabled={pending} value={own} onChange={(e) => setOwn(e.target.value)} />
            {own.trim() && (
              <button type="submit" className="btn icon" aria-label="Answer" title="Answer" disabled={pending}>
                <ArrowUp aria-hidden weight="bold" />
              </button>
            )}
          </form>
          <footer>
            {at > 0 && (
              <button type="button" className="btn" disabled={pending} onClick={() => setGiven(given.slice(0, -1))}>
                Back
              </button>
            )}
            <button type="button" className="btn" disabled={pending} onClick={() => give(undefined)}>
              You decide
            </button>
            <button type="button" className="btn" disabled={pending} onClick={() => send(sure(given))}>
              Begin now
            </button>
          </footer>
        </section>
      ) : (
        !pending && (
          <div className="chat-end">
            <button ref={retryRef} type="button" className="btn primary" disabled={pending} onClick={() => send(sure(given))}>
              Make the game
            </button>
          </div>
        )
      )}
    </>
  );
}

function Composer({ words, tokens, first, hint, asked, mark }: { words: Words; tokens: TokenSum; first: string; hint: string; asked: boolean; mark: Mark | undefined }) {
  const [text, setText] = useState(first);
  const papers = usePapers();
  const field = useRef<HTMLTextAreaElement>(null);
  const { add } = papers;
  useEffect(() => {
    if (!mark) return;
    void add([mark.picture]);
    field.current?.focus();
  }, [mark, add]);
  const pointed = mark && papers.papers.some((p) => p.name.startsWith(mark.picture.name.replace(/\.\w+$/, "")));
  if (!words.mind) {
    return (
      <p className="chat-write hint">
        <span>
          Turn on a writer in <a href="#/tools">Tools</a> first.
        </span>
      </p>
    );
  }
  async function send() {
    const ask = text.trim();
    if (ask.length < 3 || words.busy || asked || papers.reading) return;
    if (await words.say(pointed ? `${ask}\n\n(${mark.where})` : ask, papers.papers)) {
      setText("");
      papers.clear();
    }
  }
  return (
    <form
      className="chat-write"
      {...(!asked && papers.takes)}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <PaperShelf from={papers} />
      <textarea
        ref={field}
        name="ask"
        rows={1}
        aria-label="Your words"
        maxLength={4000}
        disabled={asked}
        placeholder={asked ? "Answer the question above first" : pointed ? "What should change there?" : hint}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
      <div>
        <AttachButton from={papers} disabled={asked} />
        {words.minds.length > 1 && <SignPicker bare label="Who writes" options={words.minds.map(([id, name]) => ({ id, name }))} value={words.mind[0]} onChange={words.setMind} />}
        <small title={tokens.asked ? `${tokens.asked} questions to a writer: ${tokens.input.toLocaleString("en")} tokens read, ${tokens.cached.toLocaleString("en")} of them from its cache, and ${tokens.output.toLocaleString("en")} written.${tokens.untold ? ` ${tokens.untold} did not say how much they took.` : ""} Live lines cost none.` : undefined}>
          {tokens.input + tokens.output > 0 ? `${COMPACT.format(tokens.input + tokens.output)} tokens for this game` : "Live lines cost no tokens"}
        </small>
        <button type="submit" className="chat-send" aria-label="Send" title="Send" disabled={asked || words.busy || papers.reading || text.trim().length < 3}>
          <ArrowUp aria-hidden weight="bold" />
        </button>
      </div>
    </form>
  );
}
