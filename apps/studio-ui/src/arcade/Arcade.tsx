import { ArrowClockwise, ArrowsOut, Crosshair, DownloadSimple, FolderOpen, Package, Wrench } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ArcadeDesign } from "@zoawu/contracts";
import { Chat, type ChatAbout, type Mark } from "../play/Chat";
import { time } from "../play/steps";
import { arcadeApi, retryLoad, UNREACHABLE, type ArcadeFileKind, type ArcadeState, type TokenSum } from "../shared/api";
import { settled } from "../shared/Menu";
import { handOver } from "../shared/papers";
import { Segments, Slider } from "../shared/parts";
import { latest, usePicture } from "../shared/useRecipe";
import { askOf, nameOfTool, useWords, type Mind } from "../shared/words";
import { Building } from "../shared/Building";
import type { Step } from "../shared/howfar";
import type { Paper } from "../shared/papers";
import { Workspace } from "../shared/Workspace";
import { Loading } from "../shared/Wait";

const LOOK_MS = 1200;
const STEPS = [["write", "Game"], ["try", "Play test"], ["look", "Polish"], ["export", "Ready"]] as const;
/** Seconds that a step takes as a rule, for how far the whole is. */
const USUAL = { write: 420, try: 60, look: 240, export: 90 } as const;
const DOES = { write: "Writes the game", try: "Plays it by itself", look: "Polishes it", export: "Gets it ready to play" } as const;
const ABOUT: ChatAbout = {
  labels: { ...Object.fromEntries(STEPS), sounds: "Sound effects" },
  hello: "Say it once. I ask what is still open, write the game, play it on a phone and a computer, and put right what I find.",
  examples: [
    ["Stacking tower", "A calm one-tap game: slices of cake swing across, and I stack them as high as I can."],
    ["Neon runner", "A quick 3D runner through a neon city at night. Three lanes, coins, jumps, and it gets faster and faster."],
    ["Fox platformer", "A 2D platformer with a small fox in an autumn forest, eight short levels, secret places in each."],
  ],
  done: "It was played on a phone and a computer and holds. Play it, or tell me what should change.",
  begin: "What does the hand do, how does a round end, how should it feel?",
  change: "Make it faster, add a boss, change the colours",
};
const DEVICES = [["phone", "Phone"], ["computer", "Computer"]] as const;
type Device = (typeof DEVICES)[number][0];
const size = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
const FILES: Record<ArcadeFileKind, readonly [string, string]> = {
  html: ["Web page", "One file for every browser, phone and computer"],
  apk: ["Android app", "For phones and tablets (.apk)"],
  aab: ["Play Store bundle", "For uploading to Google Play (.aab)"],
  exe: ["Windows game", "A program with a window of its own. Double-click to play (.exe, unsigned)"],
};

/** How each file is started by somebody who has never done it. */
const OPENS: Record<string, string> = {
  exe: "Double-click it. If Windows warns of an unknown publisher, choose More info, then Run anyway.",
  apk: "Copy it to an Android phone and tap it there. Allow the installation when the phone asks.",
  html: "Double-click it. It opens in the browser.",
  aab: "For uploading to Google Play. It cannot be opened by itself.",
};

const COLORS = [["back", "Behind"], ["main", "Main"], ["second", "Second"], ["accent", "Accent"], ["good", "Helps"], ["bad", "Harms"], ["ink", "Words"]] as const;
const MOODS = ["happy", "calm", "tense", "epic", "spooky"] as const;
type Tune = Parameters<typeof arcadeApi.tune>[1];
/** A mark is a small picture. Nothing larger comes out of the frame. */
const MOST_MARK = 3_000_000;

interface ArcadeProps {
  projectId: string;
  name: string;
  tokens: TokenSum;
  brief: string | null;
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
  /** Before there is anything, the game is talked about. */
  talkFirst: (ask: string, mind: ReturnType<typeof askOf>, papers: readonly Paper[]) => Promise<void>;
}

/** A light game from words: the talk about it, the game itself to play at once, and the files to take along. */
export function Arcade(props: ArcadeProps) {
  const { projectId, notify } = props;
  const [state, setState] = useState<ArcadeState>();
  const [preview, setPreview] = useState<{ projectId: string; version: number; html: string }>();
  const page = preview?.projectId === projectId ? preview.html : undefined;
  const [round, setRound] = useState(0);
  const [device, setDevice] = useState<Device>();
  const [fault, setFault] = useState<string>();
  const [frameReady, setFrameReady] = useState(false);
  const heardAt = useRef(0);
  const [pending, setPending] = useState(false);
  const [marking, setMarking] = useState(false);
  const [mark, setMark] = useState<Mark>();
  /** The person plays: a new version then begins at once. */
  const plays = useRef(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const turn = useRef(0);
  const say = useCallback((error: unknown) => notify(error instanceof Error ? error.message : String(error)), [notify]);

  const now = state?.now;
  useEffect(() => {
    let stopped = false;
    let offline = false;
    let loading = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      if (loading) return;
      if (document.hidden && now) return void (timer = setTimeout(look, LOOK_MS));
      loading = true;
      const at = turn.current;
      void arcadeApi.state(projectId).then(
        (next) => {
          loading = false;
          if (stopped) return;
          if (offline) { offline = false; settled(UNREACHABLE); }
          if (turn.current === at) setState(next);
          if (next.now || turn.current !== at) timer = setTimeout(look, LOOK_MS);
        },
        (error: unknown) => {
          loading = false;
          if (stopped) return;
          const unreachable = error instanceof Error && error.message === UNREACHABLE;
          if (!unreachable || !offline) say(error);
          if (unreachable) offline = true;
          timer = setTimeout(look, LOOK_MS);
        },
      );
    };
    const visible = () => { if (!document.hidden) { clearTimeout(timer); look(); } };
    document.addEventListener("visibilitychange", visible);
    look();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [projectId, now, say]);

  const design = state?.design;
  const version = design && state.version;
  useEffect(() => {
    if (version === undefined) return;
    return retryLoad(() => arcadeApi.page(projectId), (html) => setPreview({ projectId, version, html }), LOOK_MS);
  }, [projectId, version]);

  const shown = design ? (design.only ?? device ?? (design.shape === "portrait" ? "phone" : "computer")) : undefined;
  useEffect(() => {
    setFault(undefined);
    setFrameReady(false);
    setMarking(false);
    heardAt.current = performance.now();
  }, [preview, round, shown]);

  useEffect(() => {
    if (!page || fault) return;
    const visible = () => { heardAt.current = performance.now(); };
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (performance.now() - heardAt.current >= 6000) setFault("The game did not start or froze.");
      else frame.current?.contentWindow?.postMessage({ zoawu: "ping" }, "*");
    }, 1500);
    document.addEventListener("visibilitychange", visible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [page, fault, round, shown]);

  useEffect(() => {
    if (!marking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      frame.current?.contentWindow?.postMessage({ zoawu: "mark", on: false }, "*");
      setMarking(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [marking]);

  // The game runs in a closed frame. All that comes out of it is what went wrong, and where the person points.
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      const said = event.data as { zoawu?: string; text?: unknown; on?: unknown; ready?: unknown } | null;
      if (event.source !== frame.current?.contentWindow || event.origin !== "null" || !said) return; // a closed frame has no origin
      if (said.zoawu === "ready" || said.zoawu === "play" || (said.zoawu === "pong" && said.ready === true)) {
        heardAt.current = performance.now();
        setFrameReady(true);
      }
      if (said.zoawu === "play") plays.current = true;
      if (said.zoawu === "fault" && typeof said.text === "string") setFault(said.text.slice(0, 1200));
      if (said.zoawu === "mark") {
        setMarking(false);
        if (said.on !== false) void markOf(event.data).then((next) => next && setMark(next), () => undefined); // a broken picture is no mark
      }
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, []);

  const take = (next: ArcadeState) => {
    turn.current++;
    setState(next);
  };
  const act = async (doing: () => Promise<ArcadeState>) => {
    if (pending) return;
    setPending(true);
    try {
      take(await doing());
    } catch (error) {
      say(error);
    } finally {
      setPending(false);
    }
  };
  const words = useWords({
    ...props,
    work: async (ask, mind, papers) => {
      if (!design && !now) return props.talkFirst(ask, mind, papers);
      const names = await handOver((name, data) => arcadeApi.bring(projectId, name, data), papers);
      take(await arcadeApi.wish(projectId, { ask, ...mind, ...(names.length > 0 && { papers: names }) }));
    },
  });

  const shot = state?.pictures.find((name) => /^phone-[234]-play/.test(name)) ?? state?.pictures[0];
  const picture = usePicture(useCallback((name: string) => arcadeApi.picture(projectId, name), [projectId]), `arcade/${version}`, page ? undefined : shot);

  if (!state) return <Loading what="Opens your game" />;
  const holds = !now && !state.problem && state.went.some((w) => w.step === "try");
  const at = STEPS.findIndex(([step]) => step === now), card = state.talk?.findLast((s) => s.who === "tool");
  const steps: Step[] = now === "sounds" ? [{ id: now, label: "Makes the sounds of the game", usual: 120, is: "now", since: card?.at }] : STEPS.map(([id], i) => ({ id, label: DOES[id], usual: USUAL[id], is: i < at ? "done" : i === at ? "now" : "later", since: card?.at }));
  const chat = (
    <Chat
      about={ABOUT}
      mark={mark}
      state={state}
      words={words}
      tokens={props.tokens}
      brief={state.wish ? null : props.brief}
      steps={design ? steps : undefined}
      pending={pending}
      ready={holds}
      start={() => { frame.current?.focus(); frame.current?.contentWindow?.focus(); }}
      stop={() => void act(() => arcadeApi.stop(projectId))}
      again={() => void act(() => arcadeApi.make(projectId, {}))}
    />
  );
  if (!design || !shown) {
    return (
      <div className="page play-first">
        {at >= 0 && (
          <Building
            title={props.name}
            by={nameOfTool(props.minds, state.wish?.mind.tool ?? "")}
            steps={steps}
            lines={card?.lines ?? []}
            stop={() => void act(() => arcadeApi.stop(projectId))}
          />
        )}
        {chat}
      </div>
    );
  }
  const save = async (kind: ArcadeFileKind, name: string) => {
    try {
      const url = URL.createObjectURL(await arcadeApi.file(projectId, kind, name));
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      say(error);
    }
  };
  const sheet = (
    <div className="play-steps arcade-about">
      <header>
        <h1>{design.title}</h1>
        <p>{design.tagline}</p>
        <p className="hint">{design.controls}</p>
      </header>
      <section>
        <h2>{state.packed ? "Your game is packed" : "Finished?"}</h2>
        {state.packed ? (
          <div className="arcade-packed">
            <p>To play, open <strong>{state.packed.names[0]}</strong></p>
            <p className="hint">{OPENS[state.packed.names[0]!.split(".").at(-1)!]}</p>
            <code>{state.packed.folder}</code>
            <button type="button" className="btn primary" disabled={pending} onClick={() => void act(() => arcadeApi.show(projectId))}><FolderOpen aria-hidden /> Open the folder</button>
            {state.packed.names.length > 1 && <p className="hint">Also there: {state.packed.names.slice(1).join(", ")}</p>}
          </div>
        ) : !now && state.went.some((w) => w.step === "try") && (
          <div className="arcade-packed">
            <p className="hint">Play it, and ask for changes as long as you like. When you are content, pack it: then it is a {design.only ? "Windows program" : design.shape === "portrait" ? "phone app and a Windows program" : "Windows program and a phone app"} of its own, and you see its folder and the file to open.</p>
            <button type="button" className="btn primary" disabled={pending} onClick={() => void act(() => arcadeApi.make(projectId, { from: "export" }))}><Package aria-hidden /> Pack the game</button>
          </div>
        )}
        {state.files.length > 0 && <h3>Download</h3>}
        {state.files.map((f) => (
          <button type="button" key={f.kind} className="btn arcade-file" onClick={() => void save(f.kind, f.name)}>
            <DownloadSimple aria-hidden />
            <span>
              <strong>{FILES[f.kind][0]}</strong>
              <small>{FILES[f.kind][1]}</small>
            </span>
            <small>{size(f.bytes)}</small>
          </button>
        ))}
        {state.outdated.length > 0 && <p className="hint">The files that were packed before are of an earlier version and are kept back. Pack it again: whoever has it keeps what they reached.</p>}
        {!state.files.length && !state.outdated.length && <p className="hint">The files come when the game holds.</p>}
      </section>
      <Look key={projectId} design={design} disabled={Boolean(now)} tune={async (change) => take(await arcadeApi.tune(projectId, change))} failed={say}>
        {design.sounds?.length && state.sounds && (
          <Sounds sounds={design.sounds} status={state.sounds} disabled={Boolean(now) || pending}
            play={(id) => arcadeApi.sound(projectId, id)} again={() => void act(() => arcadeApi.soundsAgain(projectId))} failed={say} />
        )}
      </Look>
      {design.goals.length > 0 && (
        <section>
          <h2>Goals over many rounds</h2>
          <ul>
            {design.goals.map((g) => (
              <li key={g.stat + g.count}>{g.say}</li>
            ))}
          </ul>
        </section>
      )}
      {state.went.length > 0 && (
        <section>
          <h2>How it was made</h2>
          <ul className="arcade-went">
            {state.went.map((w) => (
              <li key={w.step}>
                <span>{STEPS.find(([s]) => s === w.step)?.[1]}</span>
                <small>{w.said}</small>
                <small>{time(w.seconds)}</small>
              </li>
            ))}
          </ul>
          {Boolean(state.skills?.length) && <p className="hint">With these skills: {state.skills!.join(", ")}. Turn them on and off under Tools.</p>}
        </section>
      )}
    </div>
  );

  return (
    <Workspace name="arcade" sheets={[{ id: "chat", label: "Chat", side: "left", width: 384, children: chat }, { id: "about", label: "Game", side: "right", width: 320, children: sheet }]}>
      <section className="stage dark arcade" aria-label="The game">
        <div className="arcade-bar glass" role="toolbar" aria-label="Game preview">
          {!design.only && <Segments label="Shown on" options={DEVICES} value={shown} onChange={setDevice} />}
          <button type="button" className="btn" aria-pressed={marking} disabled={!frameReady} title="Point at a place and say what should change there" onClick={() => (frame.current?.contentWindow?.postMessage({ zoawu: "mark", on: !marking }, "*"), setMarking(!marking))}>
            <Crosshair aria-hidden /> {marking ? "Press on the place" : "Point"}
          </button>
          <button type="button" className="btn icon" aria-label="Start it anew" title="Start it anew" onClick={() => (setFault(undefined), setMarking(false), setRound(round + 1))}>
            <ArrowClockwise aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Whole screen" title="Whole screen" onClick={() => void frame.current?.requestFullscreen().then(() => { frame.current?.focus(); frame.current?.contentWindow?.focus(); }, say)}>
            <ArrowsOut aria-hidden />
          </button>
        </div>
        <div className="arcade-fit">
          <div className="arcade-device" data-on={shown} data-shape={design.shape}>
            {page ? (
              <iframe key={`${preview?.version}-${round}-${shown}`} ref={frame} name={`zoawu:${[shown === "phone" && "touch", plays.current && "go"].filter(Boolean).join()}`} title={design.title} sandbox={design.view ? "allow-scripts allow-pointer-lock" : "allow-scripts"} allow="autoplay; fullscreen; gamepad" srcDoc={page} />
            ) : (
              <>
                <span className="only-heard" role="status">Loading game preview</span>
                {picture && <img src={picture.url} alt="" />}
              </>
            )}
          </div>
        </div>
        {fault && (
          <div className="arcade-fault glass" role="alert">
            <p>The game stumbled: {fault.split("\n")[0]}</p>
            <button type="button" className="btn" disabled={words.busy || !words.mind} onClick={() => (setFault(undefined), void words.say(`While I played, this fault came up. Find its cause and put it right:\n${fault}`))}>
              <Wrench aria-hidden /> Put it right
            </button>
          </div>
        )}
      </section>
    </Workspace>
  );
}

/** What came out of the frame, once it is what it says it is. */
async function markOf(data: { x?: unknown; y?: unknown; near?: unknown; picture?: unknown }): Promise<Mark | undefined> {
  const { x, y, near, picture } = data;
  if (typeof x !== "number" || typeof y !== "number" || typeof picture !== "string" || !picture.startsWith("data:image/jpeg;base64,") || picture.length > MOST_MARK) return undefined;
  const there = Array.isArray(near) ? near.filter((n): n is string => typeof n === "string").map((n) => n.slice(0, 40)).join(", ") : "";
  const at = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 100);
  return {
    picture: new File([await (await fetch(picture)).blob()], `here-${Date.now() % 100_000}.jpg`, { type: "image/jpeg" }),
    where: `I pointed at the ring in the picture, ${at(x)} % from the left and ${at(y)} % from the top${there && `. There stands: ${there}`}`,
  };
}

/** Colours and music by hand. The game shows them at once, and no mind is asked. */
function Look({ design, disabled, tune, failed, children }: { design: ArcadeDesign; disabled: boolean; tune: (change: Tune) => Promise<void>; failed: (error: unknown) => void; children?: React.ReactNode }) {
  const [own, setOwn] = useState<{ colors: Partial<ArcadeDesign["colors"]>; music: Partial<ArcadeDesign["music"]> }>({ colors: {}, music: {} });
  const work = useRef({ tune, failed });
  work.current = { tune, failed };
  const [send] = useState(() => latest((change: Tune) => work.current.tune(change).catch((error: unknown) => work.current.failed(error))));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const change = (next: typeof own) => {
    if (disabled) return;
    setOwn(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(next).then(() => setOwn((now) => (now === next ? { colors: {}, music: {} } : now))), 250);
  };
  const colors = { ...design.colors, ...own.colors }, music = { ...design.music, ...own.music };
  return (
    <section>
      <h2>Look and sound</h2>
      <fieldset disabled={disabled} className="arcade-look">
        <legend className="only-heard">Look and sound</legend>
        <div className="arcade-colors">
          {COLORS.map(([key, label]) => (
            <label key={key}>
              <input type="color" value={colors[key]} onChange={(e) => change({ ...own, colors: { ...own.colors, [key]: e.target.value } })} />
              <small>{label}</small>
            </label>
          ))}
        </div>
        <select name="mood" aria-label="Music" value={music.mood} onChange={(e) => change({ ...own, music: { ...own.music, mood: MOODS.find((m) => m === e.target.value)! } })}>
          {MOODS.map((m) => (
            <option key={m} value={m}>
              {m[0]!.toUpperCase() + m.slice(1)}
            </option>
          ))}
        </select>
        <Slider label="Tempo" shown={`${music.bpm}`} value={music.bpm} min={60} max={180} step={2} onChange={(bpm) => change({ ...own, music: { ...own.music, bpm } })} />
      </fieldset>
      {children}
    </section>
  );
}

function Sounds({ sounds, status, disabled, play, again, failed }: {
  sounds: NonNullable<ArcadeDesign["sounds"]>;
  status: NonNullable<ArcadeState["sounds"]>;
  disabled: boolean;
  play: (id: string) => Promise<Blob>;
  again: () => void;
  failed: (error: unknown) => void;
}) {
  const [picked, pick] = useState<string>();
  const active = useRef<{ audio: HTMLAudioElement; free: () => void }>(undefined);
  const listening = useRef(0);
  const stop = () => {
    if (!active.current) return;
    active.current.audio.pause();
    active.current.free();
    active.current = undefined;
  };
  useEffect(() => () => { listening.current++; stop(); }, []);
  const sound = sounds.find(({ id }) => id === picked) ?? sounds[0]!;
  const listen = async () => {
    const request = ++listening.current;
    stop();
    const blob = await play(sound.id).catch((error: unknown) => { if (request === listening.current) throw error; });
    if (!blob || request !== listening.current) return;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url), free = () => URL.revokeObjectURL(url);
    active.current = { audio, free };
    audio.onended = () => { if (active.current?.audio === audio) active.current = undefined; free(); };
    audio.onerror = () => { if (active.current?.audio === audio) active.current = undefined; free(); };
    await audio.play().catch((error: unknown) => { if (active.current?.audio === audio) { stop(); throw error; } });
  };
  return (
    <>
      <div className="arcade-sounds">
        <select aria-label="Own sounds" value={sound.id} onChange={(event) => pick(event.target.value)} title={sound.caption}>
          {sounds.map(({ id }) => <option key={id} value={id}>{id}</option>)}
        </select>
        <button type="button" className="btn" aria-label={`Play ${sound.id}`} disabled={!status.made.includes(sound.id)} onClick={() => void listen().catch(failed)}>Play</button>
        {status.kit && <button type="button" className="btn" disabled={disabled} onClick={again}>Make them again</button>}
      </div>
      {!status.kit && <p className="hint">Install Sound effects in the Tools room to make these sounds.</p>}
    </>
  );
}
