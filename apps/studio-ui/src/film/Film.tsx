import type { Story } from "@zoawu/contracts";
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  DownloadSimple,
  FilmSlate,
  FilmStrip,
  Pause,
  Play,
  Plus,
  Power,
  Stop,
  TextAlignLeft,
  X,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { sceneActs } from "../shared/acts";
import { atWork, castApi, filmApi, storyApi, worldApi, type FilmList, type FilmState } from "../shared/api";
import { freeName, type Vector } from "../shared/eyeline";
import { clockTime, nameOf, timeLeft, type Names } from "./scenes";
import { Light, problemsOf, Readout, Reason, Reel, ScenePart, ScriptPart, ShotsPart, Showing, useHands, type Chosen, type Hands, type Stills } from "./FilmParts";
import { Live } from "../shared/Live";
import { menu, More } from "../shared/Menu";
import { Island, openFrom } from "../shared/parts";
import { Sign } from "../shared/Sign";
import { Tabs } from "../shared/Tabs";
import { useFilm, useMoment, useStills, type FilmHandle } from "./useFilm";
import { usePicture } from "../shared/useRecipe";
import { askOf, nameOfTool, Say, useMind, useWords, type Mind, type Words } from "../shared/words";
import { Workspace } from "../shared/Workspace";
import { drawingWait, Loading, Wait, type Waited } from "../shared/Wait";

const PARTS = [
  ["script", "Script", TextAlignLeft],
  ["shots", "Shots", FilmStrip],
  ["scene", "Scene", FilmSlate],
] as const;
type PartId = (typeof PARTS)[number][0];

interface FilmProps {
  projectId: string;
  minds: readonly Mind[];
  /** The mind of this game's tool set. */
  picked: string | undefined;
  notify: (message: string) => void;
}

/** What a scene is made of: the places and people that are there, and the story they come from. */
interface Around extends FilmList {
  places: Array<{ id: string; name: string }>;
  cast: string[];
  beats: Story["beats"];
  names: Names;
}
async function look(projectId: string): Promise<Around> {
  const [films, { places }, { people }, { story }] = await Promise.all([filmApi.list(projectId), worldApi.list(projectId), castApi.list(projectId), storyApi.read(projectId)]);
  return { ...films, places, cast: people.map((p) => p.id), beats: story?.beats ?? [], names: Object.fromEntries((story?.people ?? []).map((p) => [p.id, p.name])) };
}

export function Film(props: FilmProps) {
  const { projectId } = props;
  const store = `zoawu.film.${projectId}`;
  const [around, setAround] = useState<Around>();
  const [chosen, setChosen] = useState(() => localStorage.getItem(store));
  const { mind } = useMind(props.minds, props.picked);
  const dialog = useRef<HTMLDialogElement>(null);
  const load = () => look(projectId).then(setAround, (error: Error) => props.notify(error.message));
  useEffect(() => void load(), [projectId]);

  if (!around) return <Loading what="Opens your scenes" />;
  if (!around.stage) {
    return (
      <Empty title="Film needs an Unreal project">
        <Sign of="unreal" />
        <p>Scenes are played live in Unreal Engine on this computer. Start a new game with Unreal, or add a folder that holds a .uproject file.</p>
      </Empty>
    );
  }
  const { scenes } = around;
  const scene = scenes.find((s) => s.id === chosen) ?? scenes.find((s) => s.open) ?? scenes[0];
  const choose = (next: string) => {
    localStorage.setItem(store, next);
    setChosen(next);
  };
  const create = async ({ ask, name, ...start }: { ask: string; name?: string | undefined; place: string; story?: string | undefined }) => {
    const id = freeName(scenes.map((s) => s.id), "scene");
    await filmApi.create(projectId, { id, name: name ?? `Scene ${scenes.length + 1}`, ...start }, ask && mind ? { ask, ...askOf(mind) } : undefined);
    await load();
    choose(id);
  };
  const form = (cancel?: () => void) => <NewScene around={around} minds={props.minds} create={create} cancel={cancel} />;
  if (!scene) {
    if (around.places.length === 0 || around.cast.length === 0) {
      const [what, where] = around.places.length === 0 ? (["a place", "world"] as const) : (["people", "cast"] as const);
      return (
        <Empty title={`A scene needs ${what}`}>
          <p>Scenes are filmed in the places of World, with the people of Cast. Make {what} first, then come back.</p>
          <a className="btn primary" href={`#/${where}`}>
            Go to {where === "world" ? "World" : "Cast"}
          </a>
        </Empty>
      );
    }
    return (
      <Empty title="What happens?" wide>
        <p>Say it in one sentence. The scene is written, spoken and filmed with the people and places of this game, and you can change every part of it.</p>
        {form()}
      </Empty>
    );
  }
  const ofScene = (s: FilmList["scenes"][number]) => () => sceneActs(projectId, s, { after: load });
  const add = (from: Element) => openFrom(dialog.current, from);
  const bar = (
    <div className="capsule glass" {...menu(scene.name, ofScene(scene))}>
      <select name="scene" aria-label="Scene" value={scene.id} onChange={(e) => choose(e.target.value)}>
        {scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button type="button" className="btn icon" aria-label="New scene" title="New scene" onClick={(e) => add(e.currentTarget)}>
        <Plus aria-hidden />
      </button>
      <More title={scene.name} acts={ofScene(scene)} />
    </div>
  );
  const shelf = (
    <section className="shots" aria-label="Scenes">
      <button type="button" className="keep glass" onClick={(e) => add(e.currentTarget)}>
        <Plus aria-hidden weight="bold" />
        New scene
      </button>
      <ul>
        {scenes.map((s) => (
          <li key={s.id} {...menu(s.name, ofScene(s))}>
            <button type="button" aria-pressed={s.id === scene.id} title={s.name} onClick={() => choose(s.id)}>
              <Cover projectId={projectId} scene={s} />
              <span>{s.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <>
      <Scene key={scene.id} {...props} id={scene.id} around={around} bar={bar} shelf={shelf} renewed={() => void load()} />
      <dialog ref={dialog} className="glass" aria-label="New scene">
        {form(() => dialog.current?.close())}
      </dialog>
    </>
  );
}

function Empty(props: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="page">
      <div className={props.wide ? "empty wide" : "empty"}>
        <h1>{props.title}</h1>
        {props.children}
      </div>
    </div>
  );
}

function Cover({ projectId, scene }: { projectId: string; scene: FilmList["scenes"][number] }) {
  const { picture } = scene;
  const shown = usePicture((file) => filmApi.file(projectId, scene.id, file), `${projectId}/${scene.id}`, picture?.file, picture?.made);
  return shown ? (
    <img src={shown.url} alt="" />
  ) : (
    <span className="thumb-empty">
      <FilmSlate aria-hidden />
    </span>
  );
}

function NewScene(props: {
  around: Around;
  minds: readonly Mind[];
  create: (scene: { ask: string; name?: string | undefined; place: string; story?: string | undefined }) => Promise<void>;
  cancel: (() => void) | undefined;
}) {
  const { places, beats, scenes } = props.around;
  const told = new Set(scenes.map((s) => s.story));
  // A part of the story can be filmed when its place is built.
  const parts = beats.filter((b) => !told.has(b.id) && places.some((p) => p.id === b.place));
  const [part, setPart] = useState("");
  const [place, setPlace] = useState(places[0]?.id ?? "");
  const [error, setError] = useState<string>();
  const beat = parts.find((b) => b.id === part);
  const writes = props.minds.length > 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const ask = String(new FormData(form).get("ask") ?? "").trim();
    try {
      await props.create({ ask: ask || (beat && writes ? "Write the scene that tells this part of the story." : ""), place, name: beat?.name, story: beat?.id });
      form.reset();
      setPart("");
      setError(undefined);
      props.cancel?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      {props.cancel && <h2>New scene</h2>}
      {parts.length > 0 && (
        <label className="field">
          <span>Part of the story</span>
          <select
            name="story"
            value={part}
            onChange={(e) => {
              setPart(e.target.value);
              const at = parts.find((b) => b.id === e.target.value)?.place;
              if (at) setPlace(at);
            }}
          >
            <option value="">Something new</option>
            {parts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {writes ? (
        <label className="field">
          <span>What happens</span>
          <textarea name="ask" rows={3} maxLength={2000} placeholder={beat ? "Leave it empty, and it is written from the story." : "Two old friends meet again. One of them has sold the other, and does not say it."} />
          {!beat && <small>Leave it empty to start with an empty scene.</small>}
        </label>
      ) : (
        <p className="hint">
          Turn on a writer in <a href="#/tools">Tools</a>, and it writes the scene from one sentence. Without one you start with an empty scene.
        </p>
      )}
      <label className="field">
        <span>Where</span>
        <select name="place" required value={place} onChange={(e) => setPlace(e.target.value)}>
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p className="hint bad" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {props.cancel && (
          <button type="button" className="btn" onClick={props.cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn primary">
          {writes ? "Write it" : "Start it"}
        </button>
      </div>
    </form>
  );
}

const SETTLED_MS = 1200;

function Scene(props: FilmProps & { id: string; around: Around; bar: ReactNode; shelf: ReactNode; renewed: () => void }) {
  const { projectId, id, around } = props;
  const { names, voice } = around;
  const film = useFilm(projectId, id, props.notify);
  const { recipe, state, open, clock } = film;
  const [part, setPart] = useState<PartId>("script");
  const [chosen, setChosen] = useState<Chosen>();
  /** The finished film is on instead of the scene. */
  const [watching, setWatching] = useState(false);
  /** The camera is in the hand of the person, for this shot. */
  const [hand, setHand] = useState<string>();
  const hands = useHands(film, (next) => {
    setChosen(next);
    setWatching(false);
    if (next) setPart(next.kind === "shot" ? "shots" : "script");
  });
  const stills = useStills(projectId, id, state?.takes);
  const words = useWords({
    ...props,
    work: async (ask, mind) => {
      await film.after(async () => film.settle(await filmApi.draw(projectId, id, ask, mind)));
    },
  });

  // A scene that is being written opens by itself, so that it is seen as soon as it is there.
  const drawn = atWork(state?.drawing);
  useEffect(() => {
    if (drawn && state?.status === "closed") void film.run("open");
  }, [drawn]);

  // The list shows its name and its first picture.
  const first = recipe && Object.keys(state?.takes ?? {}).find((file) => file.endsWith(".png"));
  const face = recipe && `${recipe.name} ${first} ${first && state?.takes[first]}`;
  useEffect(() => void (face && props.renewed()), [face]);

  // Lines that change while somebody is here are recorded by themselves, once the hand rests. Only looking at a scene starts nothing.
  const spoken = recipe && JSON.stringify(recipe.beats.flatMap((b) => (b.says ? [[b.id, b.who, b.says, b.feeling, b.tension]] : [])));
  const heard = useRef<string>(undefined);
  heard.current ??= spoken;
  const silent = state?.unspoken.join(" ");
  const free = Boolean(voice) && !drawn && state?.recording === false;
  useEffect(() => {
    if (!free || !silent || heard.current === spoken) return;
    const timer = setTimeout(() => {
      heard.current = spoken; // what could not be recorded is not tried again and again
      void film.run("record");
    }, SETTLED_MS);
    return () => clearTimeout(timer);
  }, [free, silent, spoken]);

  const byHand = hand !== undefined && open;
  const handed = useRef<Hands>(undefined);
  handed.current ??= { ...hands, byHand: (shot: string) => (setHand(shot), hands.byHand(shot)) };
  const release = () => {
    setHand(undefined);
    void film.ask({ free: false });
  };
  // Whoever leaves the room gives the camera back.
  const held = useRef(false);
  held.current = byHand;
  useEffect(() => () => void (held.current && filmApi.ask(projectId, id, { free: false }).catch(() => undefined)), []);

  const problems = useMemo(() => (recipe ? problemsOf(state, recipe, names) : { shot: {}, beat: {} }), [state?.notes, state?.cameras, state?.wrong, recipe, names]);

  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(undefined);
  keys.current = (event) => {
    const target = event.target as Element;
    if (event.defaultPrevented || target.closest?.("input:not([type=range]), textarea, select, dialog, video, [role=menu]")) return;
    const command = event.ctrlKey || event.metaKey;
    const act =
      command && event.key.toLowerCase() === "z" ? (event.shiftKey ? film.redo : film.undo)
      : command && event.key.toLowerCase() === "y" ? film.redo
      : event.key === " " && !byHand && !target.closest("button, a, summary") ? () => (clock.playing ? film.pause() : void film.play())
      : event.key === "Delete" && chosen ? () => (chosen.kind === "beat" ? hands.removeBeat(chosen.id) : recipe!.shots.length > 1 && hands.removeShot(chosen.id))
      : event.key === "Escape" ? (watching ? () => setWatching(false) : byHand ? release : () => setChosen(undefined))
      : undefined;
    if (!act) return;
    event.preventDefault();
    act();
  };
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => keys.current?.(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  if (!recipe || !state) return <Loading what="Opens the scene" />;
  const { sheet } = state;
  const partProps = { film, recipe, sheet, names, problems, chosen, hands: handed.current, unspoken: state.unspoken };
  const start = async () => (await worldApi.read(projectId, recipe.place).catch(() => undefined))?.recipe.pieces.find((p) => p.what === "start")?.at as Vector | undefined;
  const panel = (
    <>
      <Tabs name="film-part" label="Part" tabs={PARTS} value={part} onChange={setPart} />
      <div className="scroll part" role="tabpanel" id="film-part" aria-labelledby={`film-part-${part}`} key={part}>
        {part === "script" ? (
          <ScriptPart {...partProps} voice={Boolean(voice)} />
        ) : part === "shots" ? (
          <ShotsPart {...partProps} stills={stills} canHand={state.status === "ready"} />
        ) : (
          <ScenePart {...partProps} places={around.places} cast={around.cast} state={state} voice={voice} start={start} />
        )}
      </div>
    </>
  );
  return (
    <Workspace name="film" sheets={[{ id: "scene", label: "Scene", side: "right", width: 372, children: panel }]} shelf={props.shelf}>
      <section className="stage dark" aria-label="Stage">
        <Screen film={film} recipe={recipe} state={state} stills={stills} names={names} projectId={projectId} id={id} watching={watching} byHand={byHand} />
        <div className="stage-left">
          {props.bar}
          <div className="capsule glass">
            <button type="button" className="btn icon" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!film.undo} onClick={film.undo}>
              <ArrowUUpLeft aria-hidden />
            </button>
            <button type="button" className="btn icon" aria-label="Redo" title="Redo (Ctrl Y)" disabled={!film.redo} onClick={film.redo}>
              <ArrowUUpRight aria-hidden />
            </button>
            {state.status !== "closed" && state.status !== "closing" && (
              <button type="button" className="btn icon" aria-label="Close the editor" title="Close the editor" onClick={() => void film.run("close")}>
                <Power aria-hidden />
              </button>
            )}
          </div>
        </div>
        <News film={film} state={state} name={recipe.name} names={names} words={words} hush={() => film.after(async () => film.settle(await filmApi.hush(projectId, id)))} />

        <div className="film-desk">
          <div className="glass say film-say">
            {byHand ? (
              <>
                <p>Hold the right button in the picture to look around, with W, A, S and D to fly.</p>
                <button type="button" className="btn" onClick={release}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!state.view}
                  onClick={() => {
                    const { view } = state;
                    if (view) hands.edit((now) => ({ ...now, shots: now.shots.map((s) => (s.id === hand ? { ...s, eye: view, locked: true } : s)) }));
                    release();
                  }}
                >
                  Use this view
                </button>
              </>
            ) : watching ? (
              <>
                <p>This is the finished film.</p>
                <button type="button" className="btn" onClick={() => setWatching(false)}>
                  <X aria-hidden /> Back to the scene
                </button>
              </>
            ) : (
              <Say words={words} what="the scene" hint="Say what should change: he lies to her, she leaves earlier, more silence" />
            )}
          </div>
          <section className="glass reel" aria-label="Timeline">
            <header>
              <PlayButton film={film} off={sheet.length === 0 || state.part === "film" || byHand} />
              <Readout clock={clock} />
              <span className="num whole">of {clockTime(sheet.length)}</span>
              <Reason clock={clock} sheet={sheet} recipe={recipe} names={names} />
              <Making film={film} state={state} name={recipe.name} projectId={projectId} id={id} canMake={recipe.shots.length > 0} watching={watching} watch={() => (film.pause(), setWatching(true))} />
            </header>
            {sheet.length > 0 ? (
              <Reel clock={clock} seek={film.seek} recipe={recipe} sheet={sheet} stills={stills} problems={problems} names={names} unspoken={voice ? state.unspoken : NOBODY} chosen={chosen} hands={handed.current} />
            ) : (
              <p className="hint">{drawn ? "The scene appears here as soon as it is written." : "Nothing happens yet. Say above what the scene is about, or add a moment under Script."}</p>
            )}
          </section>
        </div>
      </section>
    </Workspace>
  );
}
const NOBODY: readonly string[] = [];

function PlayButton({ film, off }: { film: FilmHandle; off: boolean }) {
  const playing = useMoment(film.clock, () => film.clock.playing);
  return (
    <button type="button" className="btn icon play" aria-label={playing ? "Pause" : "Play"} title={`${playing ? "Pause" : "Play"} (Space)`} disabled={off} onClick={() => (playing ? film.pause() : void film.play())}>
      {playing ? <Pause aria-hidden weight="fill" /> : <Play aria-hidden weight="fill" />}
    </button>
  );
}

// ---------------------------------------------------------------- the picture

/** One picture of the right shape, whole, in a dark room that takes a little of its light. */
function Screen(props: {
  film: FilmHandle;
  recipe: NonNullable<FilmHandle["recipe"]>;
  state: FilmState;
  stills: Stills;
  names: Names;
  projectId: string;
  id: string;
  watching: boolean;
  byHand: boolean;
}) {
  const { film, recipe, state, watching } = props;
  const { clock, open } = film;
  const still = Object.keys(props.stills).length > 0;
  const nothing = () => undefined;
  return (
    <div className="film-room">
      {!watching && <Light clock={clock} sheet={state.sheet} stills={props.stills} />}
      <div className="film-frame live-room">
        {watching ? (
          <Finished projectId={props.projectId} id={props.id} made={state.filmed} name={recipe.name} />
        ) : (
          <>
            <Showing clock={clock} sheet={state.sheet} recipe={recipe} stills={props.stills} names={props.names} />
            <Live on={open} playing={false} label={`${recipe.name}, live. Hold the right button to look around, with W, A, S and D to fly.`} onDown={nothing} onMove={nothing} onUp={nothing} onMenu={nothing} onWheel={() => false} />
            {/* The camera belongs to the shot, so the picture is only looked at. A press plays it. */}
            {!props.byHand && <div className="film-shield" aria-hidden onClick={() => state.part !== "film" && (clock.playing ? film.pause() : void film.play())} />}
            {state.status === "closed" && (
              <div className="film-ask" data-still={still || undefined}>
                <button type="button" className={still ? "btn glass" : "btn primary big"} onClick={() => void film.run("open")}>
                  {still ? "Open it live" : `Open ${recipe.name}`}
                </button>
                {!still && (
                  <p>
                    <Sign of="unreal" /> Unreal opens in the background, and the scene plays here with its real people.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const useFinished = (projectId: string, id: string, made: number | null) =>
  usePicture((file) => filmApi.file(projectId, id, file), `${projectId}/${id}`, made ? "film.mp4" : undefined, made ?? "")?.url;

function Finished(props: { projectId: string; id: string; made: number | null; name: string }) {
  const url = useFinished(props.projectId, props.id, props.made);
  return url ? (
    <>
      <video src={url} controls autoPlay aria-label={`${props.name}, the finished film`} />
      <a className="btn glass film-save" href={url} download={`${props.name}.mp4`}>
        <DownloadSimple aria-hidden /> Save
      </a>
    </>
  ) : (
    <Loading what="Loads the film" />
  );
}

// ---------------------------------------------------------------- what is going on

function News(props: { film: FilmHandle; state: FilmState; name: string; names: Names; words: Words; hush: () => unknown }) {
  const { film, state, names, words } = props;
  const drawing = atWork(state.drawing);
  const says: Waited | undefined = drawing
    ? drawingWait(state.drawing!, `${nameOfTool(words.minds, state.drawing!.by)} writes the scene`)
    : (working(state, film, props.name, names) ?? (state.recording ? (state.recording_waits ? { what: "The recording waits its turn", note: "The computer does something else first" } : { what: "Records the voices", usual: 240, note: "You can go on meanwhile" }) : undefined));
  const failure = state.status === "failed" ? state.log?.at(-1)?.trim().split("\n").at(-1) : (state.problem ?? state.drawing?.problem);
  const said = state.drawing?.said;
  return (
    <Island busy={says !== undefined} tone={failure && !says ? "bad" : undefined}>
      {(says || failure || said) && (
        <>
          {says ? <Wait {...says} /> : <span>{failure ?? said}</span>}
          {drawing && (
            <button type="button" className="btn" onClick={() => void props.hush()}>
              <Stop aria-hidden weight="fill" /> Stop
            </button>
          )}
          {!drawing && state.recording && (
            <button type="button" className="btn" onClick={() => void film.run("hush")}>
              <Stop aria-hidden weight="fill" /> Stop
            </button>
          )}
          {!says && state.status === "failed" && film.undo && (
            <button type="button" className="btn" onClick={film.undo}>
              Undo the last change
            </button>
          )}
          {!says && state.status === "failed" && !film.undo && (
            <button type="button" className="btn" onClick={() => void film.run("close")}>
              Close and start again
            </button>
          )}
          {!says && state.status !== "failed" && state.problem && state.unspoken.length > 0 && !state.recording && state.status !== "closed" && (
            <button type="button" className="btn" onClick={() => void film.run("record")}>
              Record again
            </button>
          )}
          {!says && (!failure || state.drawing?.problem === failure) && (
            <button type="button" className="btn icon" aria-label="Dismiss" onClick={() => void props.hush()}>
              <X aria-hidden />
            </button>
          )}
        </>
      )}
    </Island>
  );
}

function working(state: FilmState, film: FilmHandle, name: string, names: Names): Waited | undefined {
  switch (state.status) {
    case "opening":
      return { what: "Opens Unreal in the background", usual: 60, note: "Then the scene is laid out" };
    case "closing":
      return { what: `Puts ${name} away`, usual: 10 };
    case "working": {
      const part = state.part ?? "";
      if (part === "film") return undefined; // the timeline says how far it is
      if (part === "stage") return { what: "Sets up the stage", usual: 15 };
      if (part === "place") return state.built ? { what: "Builds the place", of: state.built, note: `${state.built[0]} of ${state.built[1]} things stand` } : { what: "Builds the place" };
      if (film.recipe?.people.some((p) => p.who === part)) return { what: `${nameOf(names, part)} comes to the set`, usual: 30 };
      if (film.recipe?.beats.some((b) => b.id === part)) return { what: "Gives the lines their faces", usual: 60 };
      return { what: "Lays out the scene", usual: 30 };
    }
  }
  return undefined;
}

/** The scene as a film: the order, how far it is, and the way to watch it. */
function Making(props: { film: FilmHandle; state: FilmState; name: string; projectId: string; id: string; canMake: boolean; watching: boolean; watch: () => void }) {
  const { film, state } = props;
  const { filmed } = state;
  /** Ordered here, and not begun yet: the editor opens first, or the scene is still laid out. */
  const [ordered, setOrdered] = useState<"sending" | "sent">();
  const making = state.status === "working" && state.part === "film" ? (state.film ?? undefined) : undefined;
  const waits = Boolean(state.waits);
  const began = useRef<{ at: number; done: number }>(undefined);
  if (!making) began.current = undefined;
  else began.current ??= { at: performance.now(), done: making[0] };

  const was = useRef(false);
  useEffect(() => {
    // Begun, or not to come any more.
    if (making || state.status === "failed" || state.problem || (ordered === "sent" && state.status === "closed")) setOrdered(undefined);
    if (was.current && !making && filmed && Date.now() - filmed < 15_000) props.watch();
    was.current = Boolean(making);
  }, [Boolean(making), state.status, state.problem, filmed, ordered]);

  const stop = () => {
    setOrdered(undefined);
    was.current = false;
    void film.ask({ make: false });
  };
  if (making || waits || ordered) {
    const [done, total] = making ?? [0, 0];
    const left = making && timeLeft(done - began.current!.done, total - began.current!.done, (performance.now() - began.current!.at) / 1000);
    return (
      <div className="making" role="status">
        <span>
          {making ? `Filming picture ${done} of ${total}` : waits ? "Filming begins when their faces can move" : "Filming begins when the scene stands"}
          {left && <small>{left}</small>}
        </span>
        {making && (
          <i aria-hidden>
            <b style={{ transform: `scaleX(${done / total})` }} />
          </i>
        )}
        <button type="button" className="btn" onClick={stop}>
          <Stop aria-hidden weight="fill" /> Stop
        </button>
      </div>
    );
  }
  const old = filmed !== null && filmed < state.changed;
  const order = () => {
    setOrdered("sending");
    void film.make().then((ok) => setOrdered((current) => current === "sending" && ok ? "sent" : undefined));
  };
  return (
    <div className="making">
      {filmed && !props.watching && (
        <button type="button" className={old ? "btn" : "btn primary"} title={old ? "It was made before the last change" : undefined} onClick={props.watch}>
          <Play aria-hidden weight="fill" /> {old ? "Watch the old film" : "Watch the film"}
        </button>
      )}
      <button type="button" className={filmed && !old ? "btn" : "btn primary"} disabled={!props.canMake || state.status === "closing"} onClick={order}>
        <FilmSlate aria-hidden weight="fill" /> {filmed ? "Make it again" : "Make the film"}
      </button>
    </div>
  );
}
