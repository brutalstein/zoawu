import type { Story as Tale, StoryBeat, StoryPerson, StoryPlace } from "@zoawu/contracts";
import { ArrowDown, ArrowSquareOut, ArrowUp, ArrowUUpLeft, ArrowUUpRight, GameController, MagicWand, MapPin, Plus, Trash, User } from "@phosphor-icons/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { atWork, castApi, storyApi, trashApi, type Sketch, type StoryAnswer } from "../shared/api";
import { Building } from "../shared/Building";
import { useCover } from "../shared/cover";
import { freeName } from "../shared/eyeline";
import { complain, menu, tell, type Acts } from "../shared/Menu";
import { Island, Writing } from "../shared/parts";
import type { Paper } from "../shared/papers";
import { SignPicker } from "../shared/Sign";
import { usePicture, useRecipe } from "../shared/useRecipe";
import { askOf, nameOfTool, Say, useWords, type Mind } from "../shared/words";
import { Missions } from "../play/Missions";
import { Workspace } from "../shared/Workspace";
import { Loading, Wait } from "../shared/Wait";

interface StoryProps {
  projectId: string;
  name: string;
  brief: string | null;
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
  /** Before there is anything, the game is talked about. */
  talkFirst: (ask: string, mind: ReturnType<typeof askOf>, papers: readonly Paper[]) => Promise<void>;
  /** Goes to the place or the person, where they are made. */
  open: (room: "world" | "cast", id: string) => void;
}

/** What the sheet is about: the game itself, or one thing of it. */
type Chosen = { kind: "game" } | { kind: "people" | "places" | "beats"; id: string };
type State = StoryAnswer & { status: string };
const ROOM = { people: "cast", places: "world" } as const;

/** What the game is about: who is in it, where it happens, what is played. Everything here can be made with one press. */
export function Story(props: StoryProps) {
  const { projectId } = props;
  const answer = async (from: Promise<StoryAnswer>): Promise<State> => {
    const now = await from;
    const working = [now.telling, ...Object.values(now.places).map((p) => p.drawing), ...Object.values(now.people).map((p) => p.drawing)].some(atWork);
    return { ...now, status: working ? "busy" : "ready" };
  };
  const desk = useRecipe<Tale | null, State>(
    {
      read: async () => {
        const { story, revision } = await storyApi.read(projectId);
        return { recipe: story, revision };
      },
      save: (revision, story) => storyApi.save(projectId, revision, story!),
      state: () => answer(storyApi.read(projectId)),
    },
    props.notify,
  );
  const { recipe: story, state } = desk;
  const [chosen, setChosen] = useState<Chosen>({ kind: "game" });
  const words = useWords({
    ...props,
    work: async (ask, mind) => {
      if (!story) return props.talkFirst([props.brief, ask].filter(Boolean).join("\n\n"), mind, []);
      await desk.after(() => answer(storyApi.tell(projectId, mind, ask)));
      return undefined;
    },
  });
  if (!state) return <Loading what="Opens the story" />;

  const telling = atWork(state.telling);
  const teller = nameOfTool(props.minds, state.telling?.by ?? "");
  if (!story) {
    return (
      <Begin
        {...props}
        words={words}
        telling={telling ? teller : undefined}
        since={state.telling?.since}
        stop={() => void desk.after(() => answer(storyApi.hush(projectId)))}
        problem={state.telling?.problem}
        blank={(brief) => void storyApi.save(projectId, state.revision, blank(props.name, brief)).catch((e: Error) => props.notify(e.message))}
      />
    );
  }

  const change = (next: Partial<Tale>) => desk.change({ ...story, ...next });
  const make = (ids: string[]) => words.mind && void desk.after(() => answer(storyApi.make(projectId, askOf(words.mind!), ids)));
  const [people, places] = [state.people, state.places];
  const stepOf = (made: { drawing: Sketch | null } | undefined) => ({ is: atWork(made?.drawing) && !made!.drawing!.waits ? ("now" as const) : made?.drawing?.problem ? ("bad" as const) : made && !atWork(made.drawing) ? ("done" as const) : ("later" as const), since: made?.drawing?.since });
  const working = [...Object.values(places), ...Object.values(people)].some((made) => atWork(made.drawing));
  const making = [
    { id: "story", label: "What the game is", is: telling ? ("now" as const) : ("done" as const), since: state.telling?.since, usual: 90 },
    ...story.people.map((p) => ({ id: `cast/${p.id}`, label: p.name, usual: 150, ...stepOf(people[p.id]) })),
    ...story.places.map((p) => ({ id: `world/${p.id}`, label: p.name, usual: 420, ...stepOf(places[p.id]) })),
  ];
  const missing = [...story.places.filter((p) => !places[p.id]).map((p) => `world/${p.id}`), ...story.people.filter((p) => !people[p.id]).map((p) => `cast/${p.id}`)];
  /** Somebody new is played at once when nobody was there. */
  const add = {
    people: () => {
      const id = freeName(story.people.map((p) => p.id), "person", true);
      change({ people: [...story.people, { id, name: "Somebody new", role: "", look: "" }], ...(!story.hero && { hero: id }) });
      setChosen({ kind: "people", id });
    },
    places: () => {
      const id = freeName(story.places.map((p) => p.id), "place", true);
      change({ places: [...story.places, { id, name: "New place", look: "" }] });
      setChosen({ kind: "places", id });
    },
    beats: () => {
      const id = freeName(story.beats.map((b) => b.id), "scene", true);
      change({ beats: [...story.beats, { id, name: "New scene", place: story.places[0]?.id ?? "", people: story.hero ? [story.hero] : [], play: "", turn: "" }] });
      setChosen({ kind: "beats", id });
    },
  };
  /** Takes it out of the story, and with it what was made of it. Both come back together. */
  const remove = async (kind: "people" | "places" | "beats", id: string) => {
    const at = story[kind].findIndex((x) => x.id === id);
    const item = story[kind][at];
    if (!item) return;
    const { hero } = story;
    const thing = kind !== "beats" && state[kind][id] ? { what: kind === "people" ? ("person" as const) : ("place" as const), of: id } : undefined;
    try {
      const gone = thing && (await trashApi.put(projectId, thing)).removed;
      change({ [kind]: story[kind].filter((x) => x.id !== id), ...(id === hero && { hero: story.people.find((p) => p.id !== id)?.id ?? "" }) });
      setChosen({ kind: "game" });
      tell({
        text: `${item.name} is removed.`,
        undo: async () => {
          if (gone) await trashApi.back(projectId, gone.id);
          const now = desk.now();
          if (now && !now[kind].some((x) => x.id === id)) desk.change({ ...now, hero, [kind]: now[kind].toSpliced(at, 0, item as never) });
        },
      });
    } catch (error) {
      complain(error);
    }
  };
  const actsOf = (kind: "people" | "places" | "beats", id: string): Acts => {
    const removal = { label: "Remove", icon: Trash, removes: true, off: kind === "places" && story.places.length === 1, do: () => remove(kind, id) };
    if (kind === "beats") return [removal];
    const made = state[kind][id];
    const busy = atWork(made?.drawing);
    return [
      made && { label: busy ? "Watch it being made" : "Go there", icon: ArrowSquareOut, do: () => props.open(ROOM[kind], id) },
      words.mind && !busy && { label: made ? "Make again from its words" : "Make it", icon: MagicWand, do: () => make([`${ROOM[kind]}/${id}`]) },
      kind === "people" && id !== story.hero && { label: "Play as them", icon: GameController, do: () => change({ hero: id }) },
      removal,
    ];
  };
  const card = (kind: "people" | "places" | "beats", id: string) => ({
    "aria-pressed": chosen.kind === kind && chosen.id === id,
    onClick: () => setChosen({ kind, id }),
    ...menu(story[kind].find((x) => x.id === id)?.name ?? id, () => actsOf(kind, id)),
  });

  return (
    <Workspace
      name="story"
      sheets={[{ id: "detail", label: "Details", side: "right", width: 380, children: <Detail {...{ story, state, chosen, setChosen, change, make, remove, minds: props.minds, open: props.open, canMake: Boolean(words.mind) }} /> }]}
    >
      <section className="stage quiet" aria-label="The game">
        <div className="reading tale">
          <button type="button" className="tale-head" aria-pressed={chosen.kind === "game"} onClick={() => setChosen({ kind: "game" })}>
            <h1>{story.title}</h1>
            <p>{story.pitch}</p>
            <p className="hint">{story.mood}</p>
          </button>

          {working && <Building title={story.title} by={teller} steps={making} />}

          <Part title="People" add={add.people} what="a person">
            {story.people.length === 0 && <p className="hint">Nobody is in this game.</p>}
            <ul className="faces">
              {story.people.map((p) => (
                <li key={p.id}>
                  <button type="button" {...card("people", p.id)}>
                    <Face projectId={projectId} person={people[p.id]} />
                    <span className="label">
                      <strong>{p.name}</strong>
                      <span>{p.id === story.hero ? "The player" : p.role}</span>
                      <Progress of={people[p.id]?.drawing} made={Boolean(people[p.id])} minds={props.minds} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Part>

          <Part title="Places" add={add.places} what="a place">
            <ul className="scenes">
              {story.places.map((p) => (
                <li key={p.id}>
                  <button type="button" {...card("places", p.id)}>
                    <Cover place={`${projectId}/${p.id}`} />
                    <span className="label">
                      <strong>{p.name}</strong>
                      <Progress of={places[p.id]?.drawing} made={Boolean(places[p.id])} minds={props.minds} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Part>

          <Part title="What happens" add={add.beats} what="a scene">
            <ol className="beats">
              {story.beats.map((b, i) => (
                <li key={b.id}>
                  <button type="button" {...card("beats", b.id)}>
                    <span className="num" aria-hidden>
                      {i + 1}
                    </span>
                    <span>
                      <strong>{b.name}</strong>
                      <small>{[story.places.find((p) => p.id === b.place)?.name, ...b.people.map((id) => story.people.find((p) => p.id === id)?.name)].filter(Boolean).join(", ")}</small>
                      <span className="play">{b.play}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </Part>
        </div>

        <div className="stage-left">
          <div className="capsule glass">
            <button type="button" className="btn icon" aria-label="Undo" title="Undo" disabled={!desk.undo} onClick={desk.undo}>
              <ArrowUUpLeft aria-hidden />
            </button>
            <button type="button" className="btn icon" aria-label="Redo" title="Redo" disabled={!desk.redo} onClick={desk.redo}>
              <ArrowUUpRight aria-hidden />
            </button>
          </div>
        </div>
        <Island busy={Boolean(telling)} tone={state.telling?.problem ? "bad" : undefined}>
          {(telling || state.telling?.problem) && (
            <>
              {telling ? <Wait what={`${teller} writes the story`} since={state.telling?.since} usual={state.telling?.usual} note="You can go on meanwhile" /> : <span>{state.telling?.problem}</span>}
              <button type="button" className="btn" onClick={() => void desk.after(() => answer(storyApi.hush(projectId)))}>
                {telling ? "Stop" : "Dismiss"}
              </button>
            </>
          )}
        </Island>
        <div className="stage-bar glass say">
          <Say words={{ ...words, busy: words.busy || telling }} what="the game" hint="Say what should change: a second way out, a rival, a quieter ending" />
          {missing.length > 0 && words.mind && (
            <button type="button" className="btn primary" onClick={() => make(missing)}>
              Make {missing.length === story.places.length + story.people.length ? "everything" : `the other ${missing.length}`}
            </button>
          )}
        </div>
      </section>
    </Workspace>
  );
}

const blank = (title: string, brief: string): Tale => ({
  title: title.slice(0, 60),
  pitch: brief.slice(0, 1200),
  mood: "",
  hero: "player",
  people: [{ id: "player", name: "The player", role: "", look: "" }],
  places: [{ id: "first-place", name: "First place", look: "" }],
  beats: [],
});

function Begin(props: StoryProps & { words: ReturnType<typeof useWords>; telling: string | undefined; since: number | undefined; stop: () => void; problem: string | undefined; blank: (brief: string) => void }) {
  const { words, telling } = props;
  const [ask, setAsk] = useState("");
  const send = (event: FormEvent) => {
    event.preventDefault();
    void words.say(ask.trim());
  };
  return (
    <div className="page">
      <div className="empty wide">
        <h1>{telling ? `${telling} is writing the game` : props.name}</h1>
        <p>{telling ? "Exactly what you agreed to. After that its places, and its people if there are any, are made. It goes on when you look at something else." : (props.brief ?? "What is the game about?")}</p>
        {telling ? (
          <Building
            title={props.name}
            by={telling}
            stop={props.stop}
            steps={[
              { id: "story", label: "What the game is", is: "now", since: props.since, usual: 90 },
              { id: "people", label: "People, if you want any", is: "later", usual: 150 },
              { id: "places", label: "Places", is: "later", usual: 840 },
            ]}
          />
        ) : (
          <form onSubmit={send}>
            {words.mind && (
              <>
                <label className="field">
                  <span>{props.brief ? "Anything to add?" : "Describe it"}</span>
                  <textarea name="ask" rows={4} maxLength={2000} required={!props.brief} value={ask} onChange={(e) => setAsk(e.target.value)} />
                </label>
                {words.minds.length > 1 && <SignPicker label="Who writes" options={words.minds.map(([id, name]) => ({ id, name }))} value={words.mind[0]} onChange={words.setMind} />}
              </>
            )}
            {props.problem && (
              <p className="hint bad" role="alert">
                {props.problem}
              </p>
            )}
            <div className="actions">
              <button type="button" className="btn" onClick={() => props.blank(props.brief ?? "")}>
                Write it myself
              </button>
              {words.mind ? (
                <button type="submit" className="btn primary" disabled={words.busy}>
                  Talk it over
                </button>
              ) : (
                <a className="btn primary" href="#/tools">
                  Turn on a writer
                </a>
              )}
            </div>
          </form>
        )}
      </div>
      <Missions projectId={props.projectId} />
    </div>
  );
}

function Part(props: { title: string; what: string; add: () => void; children: ReactNode }) {
  return (
    <section>
      <header>
        <h2>{props.title}</h2>
        <button type="button" className="btn icon" aria-label={`Add ${props.what}`} title={`Add ${props.what}`} onClick={props.add}>
          <Plus aria-hidden />
        </button>
      </header>
      {props.children}
    </section>
  );
}

function Progress(props: { of: Sketch | null | undefined; made: boolean; minds: readonly Mind[] }) {
  const { of } = props;
  if (of?.problem) return <small className="bad">Stopped. Press for more</small>;
  if (of && atWork(of)) {
    return (
      <small>
        {!of.waits && <span className="pulse" aria-hidden />} {of.waits ? "Waits for its turn" : `${nameOfTool(props.minds, of.by)} is at work`}
      </small>
    );
  }
  return props.made ? null : <small>Not made yet</small>;
}

export function Face({ projectId, person }: { projectId: string; person: Omit<StoryAnswer["people"][string], "drawing"> & { drawing?: Sketch | null } | undefined }) {
  // Before somebody was on the stage, the face that leads in theirs stands in.
  const file = person?.picture?.file ?? (person?.face && !atWork(person.drawing) ? `library/${person.face}.png` : undefined);
  const shown = usePicture((name) => castApi.file(projectId, person!.id, name), `${projectId}/${person?.id}`, file, person?.picture?.made);
  return shown ? <img src={shown.url} alt="" data-stand-in={!person?.picture || undefined} /> : <span className="thumb-empty"><User aria-hidden /></span>;
}

export function Cover({ place }: { place: string }) {
  const url = useCover(place);
  return url ? <img src={url} alt="" /> : <span className="thumb-empty"><MapPin aria-hidden /></span>;
}

function Detail(props: {
  story: Tale;
  state: State;
  chosen: Chosen;
  setChosen: (next: Chosen) => void;
  change: (next: Partial<Tale>) => void;
  make: (ids: string[]) => void;
  remove: (kind: "people" | "places" | "beats", id: string) => void;
  minds: readonly Mind[];
  canMake: boolean;
  open: StoryProps["open"];
}) {
  const { story, state, chosen, change } = props;
  const line = (label: string, value: string, max: number, rows: number, onDone: (value: string) => void) => (
    <label className="field">
      <span>{label}</span>
      <Writing name={label} value={value} max={max} rows={rows} onDone={onDone} />
    </label>
  );
  if (chosen.kind === "beats") {
    const at = story.beats.findIndex((b) => b.id === chosen.id);
    const beat = story.beats[at];
    if (!beat) return <Gone />;
    const set = (next: Partial<StoryBeat>) => change({ beats: story.beats.map((b) => (b.id === beat.id ? { ...b, ...next } : b)) });
    const move = (by: number) => {
      const beats = story.beats.filter((b) => b.id !== beat.id);
      beats.splice(at + by, 0, beat);
      change({ beats });
    };
    return (
      <>
        <div className="scroll group" key={beat.id}>
          {line("Name", beat.name, 60, 1, (name) => set({ name }))}
          <label className="field">
            <span>Where</span>
            <select name="where" value={beat.place} onChange={(e) => set({ place: e.target.value })}>
              {story.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="field">
            <legend>Who is there</legend>
            <div className="chips">
              {story.people.map((p) => (
                <button key={p.id} type="button" className="btn" aria-pressed={beat.people.includes(p.id)} onClick={() => set({ people: beat.people.includes(p.id) ? beat.people.filter((id) => id !== p.id) : [...beat.people, p.id] })}>
                  {p.name}
                </button>
              ))}
            </div>
          </fieldset>
          {line("What the player does", beat.play, 1200, 9, (play) => set({ play }))}
          {line("What is different afterwards", beat.turn, 1200, 5, (turn) => set({ turn }))}
        </div>
        <div className="sheet-foot row">
          <button type="button" className="btn icon" aria-label="Earlier" title="Earlier" disabled={at === 0} onClick={() => move(-1)}>
            <ArrowUp aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Later" title="Later" disabled={at === story.beats.length - 1} onClick={() => move(1)}>
            <ArrowDown aria-hidden />
          </button>
          <Remove onClick={() => props.remove("beats", beat.id)} />
        </div>
      </>
    );
  }
  if (chosen.kind === "people" || chosen.kind === "places") {
    const { kind, id } = chosen;
    const item: (StoryPlace & Partial<StoryPerson>) | undefined = story[kind].find((p) => p.id === id);
    if (!item) return <Gone />;
    const made = state[kind][id];
    const drawing = made?.drawing;
    const busy = atWork(drawing);
    const set = (next: Partial<StoryPerson>) => change({ [kind]: story[kind].map((p) => (p.id === id ? { ...p, ...next } : p)) });
    const person = kind === "people";
    const last = !person && story.places.length === 1;
    return (
      <>
        <div className="scroll group" key={id}>
          {line("Name", item.name, 60, 1, (name) => set({ name }))}
          {person && line("Who they are", item.role ?? "", 120, 2, (role) => set({ role }))}
          {line(person ? "What they look like" : "What it is like", item.look, 1200, 14, (look) => set({ look }))}
          {person && id !== story.hero && (
            <button type="button" className="btn" onClick={() => change({ hero: id })}>
              Play as {item.name}
            </button>
          )}
          {!last && <Remove onClick={() => props.remove(kind, id)} />}
        </div>
        <div className="sheet-foot">
          {drawing?.problem && (
            <p className="hint bad" role="alert">
              {drawing.problem}
            </p>
          )}
          {made && (
            <button type="button" className="btn primary big" onClick={() => props.open(ROOM[kind], id)}>
              {busy ? "Watch it being made" : `Go to ${item.name}`}
            </button>
          )}
          {props.canMake && !busy && (
            <button type="button" className={`btn${made ? "" : " primary big"}`} onClick={() => props.make([`${ROOM[kind]}/${id}`])}>
              {made && !drawing?.problem ? "Make again from these words" : `Make ${item.name}`}
            </button>
          )}
          {!made && !props.canMake && (
            <p className="hint">
              Turn on a writer in <a href="#/tools">Tools</a>, and it makes {item.name} from these words.
            </p>
          )}
        </div>
      </>
    );
  }
  return (
    <div className="scroll group" key="game">
      {line("Title", story.title, 60, 1, (title) => change({ title }))}
      {line("What it is about", story.pitch, 1200, 9, (pitch) => change({ pitch }))}
      {line("How it looks, sounds and feels", story.mood, 400, 7, (mood) => change({ mood }))}
      <label className="field">
        <span>The player is</span>
        <select name="hero" value={story.hero} onChange={(e) => change({ hero: e.target.value })}>
          {!story.hero && <option value="">Nobody in particular</option>}
          {story.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const Gone = () => (
  <div className="scroll">
    <p className="hint">Choose something to change it.</p>
  </div>
);

const Remove = (props: { onClick: () => void }) => (
  <button type="button" className="btn" onClick={props.onClick}>
    <Trash aria-hidden /> Remove
  </button>
);
