import type { AssetRevision, WorldPiece, WorldRecipe } from "@zoawu/contracts";
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  Camera,
  CloudSun,
  Copy,
  Crosshair,
  Play,
  Plus,
  Power,
  SelectionAll,
  Stop,
  Trash,
  Tree,
  X,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react";
import { placeActs } from "../shared/acts";
import { atWork, worldApi, type OwnModel, type WorldList, type WorldState } from "../shared/api";
import { dropCover } from "../shared/cover";
import { freeName } from "../shared/eyeline";
import { Live, type LivePress } from "../shared/Live";
import { menu, More, openMenu, type Acts } from "../shared/Menu";
import { Island, openFrom } from "../shared/parts";
import { OwnShelf, useModels } from "../create/Models";
import { useWorld, useWorldPicture, type WorldHandle } from "./useWorld";
import { AddPart, ahead, SkyPart, ThingsPart } from "./WorldParts";
import { Workspace } from "../shared/Workspace";
import { Tabs } from "../shared/Tabs";
import { Sign } from "../shared/Sign";
import { askOf, nameOfTool, Say, useMind, useWords, type Mind, type Words } from "../shared/words";
import { drawingWait, Loading, Wait, type Waited } from "../shared/Wait";

const PARTS = [
  ["things", "Things", Tree],
  ["add", "Add", Plus],
  ["sky", "Sky", CloudSun],
] as const;
type PartId = (typeof PARTS)[number][0];

const SAME_PLACE_CM = 40;

interface WorldProps {
  projectId: string;
  minds: readonly Mind[];
  /** The mind of this game's tool set. */
  picked: string | undefined;
  brief: string | null;
  /** What was made in Create. */
  made: readonly AssetRevision[];
  notify: (message: string) => void;
}

export function World(props: WorldProps) {
  const [list, setList] = useState<WorldList>();
  const [chosen, setChosen] = useState(() => localStorage.getItem(`zoawu.world.${props.projectId}`));
  const { mind } = useMind(props.minds, props.picked);
  const dialog = useRef<HTMLDialogElement>(null);
  const load = () => worldApi.list(props.projectId).then(setList, (error: Error) => props.notify(error.message));
  useEffect(() => void load(), [props.projectId]);

  if (!list) return <Loading what="Opens your places" />;
  if (!list.stage) {
    return (
      <div className="page">
        <div className="empty">
          <Sign of="unreal" />
          <h1>The world needs an Unreal project</h1>
          <p>Places are built live in Unreal Engine on this computer. Start a new game with Unreal, or add a folder that holds a .uproject file.</p>
          <a className="btn primary" href="#/new">
            New game with Unreal
          </a>
        </div>
      </div>
    );
  }
  const id = (list.places.find((p) => p.id === chosen) ?? list.places.find((p) => p.open) ?? list.places[0])?.id;
  const choose = (next: string) => {
    localStorage.setItem(`zoawu.world.${props.projectId}`, next);
    setChosen(next);
  };
  const create = async (ask: string) => {
    const next = freeName(list.places.map((p) => p.id), "place");
    await dropCover(`${props.projectId}/${next}`);
    await worldApi.create(props.projectId, next, `Place ${list.places.length + 1}`, ask && mind ? { ask, ...askOf(mind) } : undefined);
    await load();
    choose(next);
  };
  const form = (cancel?: () => void) => <NewPlace minds={props.minds} brief={props.brief} create={create} cancel={cancel} />;
  if (!id) {
    return (
      <div className="page">
        <div className="empty wide">
          <h1>Where does it happen?</h1>
          <p>Say it in your own words. The place is built in Unreal while you watch, and everything in it can be moved and changed.</p>
          {form()}
        </div>
      </div>
    );
  }
  const place = list.places.find((p) => p.id === id)!;
  const ofPlace = () => placeActs(props.projectId, place, { after: load });
  const places = (
    <div className="capsule glass" {...menu(place.name, ofPlace)}>
      <select name="place" aria-label="Place" value={id} onChange={(e) => choose(e.target.value)}>
        {list.places.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <button type="button" className="btn icon" aria-label="New place" title="New place" onClick={(e) => openFrom(dialog.current, e.currentTarget)}>
        <Plus aria-hidden />
      </button>
      <More title={place.name} acts={ofPlace} />
    </div>
  );
  return (
    <>
      <Place key={id} {...props} id={id} places={places} named={() => void load()} />
      <dialog ref={dialog} className="glass" aria-label="New place">
        {form(() => dialog.current?.close())}
      </dialog>
    </>
  );
}

function NewPlace(props: { minds: readonly Mind[]; brief: string | null; create: (ask: string) => Promise<void>; cancel: (() => void) | undefined }) {
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      await props.create(String(values.get("ask") ?? "").trim());
      form.reset();
      setError(undefined);
      props.cancel?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      {props.cancel && <h2>New place</h2>}
      {props.minds.length > 0 ? (
        <label className="field">
          <span>What it is like</span>
          <textarea
            name="ask"
            rows={4}
            maxLength={2000}
            defaultValue={props.brief && !props.cancel ? "The first place that the player sees in this game." : ""}
            placeholder="A narrow alley behind a hotel at night, after rain. One warm lamp over the kitchen door, crates and bins along the wall."
          />
          <small>Leave it empty to start with bare ground.</small>
        </label>
      ) : (
        <p className="hint">
          Turn on a writer in <a href="#/tools">Tools</a>, and it builds the place from your words. Without one you start with bare ground.
        </p>
      )}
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
          Build it
        </button>
      </div>
    </form>
  );
}

function Place(props: WorldProps & { id: string; places: ReactNode; named: () => void }) {
  const world = useWorld(props.projectId, props.id, props.notify);
  const { recipe, state } = world;
  const [part, setPart] = useState<PartId>("things");
  const [chosen, setChosen] = useState<string[]>([]);
  const words = useWords({
    ...props,
    work: async (ask, mind) => {
      await world.after(() => worldApi.draw(props.projectId, props.id, ask, mind));
    },
  });
  const status = state?.status ?? "closed";
  const open = status === "ready" || status === "working" || status === "failed";
  const playing = open && Boolean(state?.playing);

  // What is picked in the picture is chosen here too.
  const picked = JSON.stringify(state?.picked ?? []);
  useEffect(() => setChosen(JSON.parse(picked) as string[]), [picked]);
  const choose = (ids: string[]) => {
    setChosen(ids);
    if (open) void world.select(ids);
  };

  // The game can end by itself: then the desk has to hear of it, or the next Play would be no news there.
  const played = useRef(false);
  useEffect(() => {
    if (played.current && !playing) void world.play(false);
    played.current = playing;
  }, [playing]);

  const name = recipe?.name;
  useEffect(() => void (name && props.named()), [name]);

  // A place that is being drawn opens by itself, so that it is seen while it comes.
  const drawn = atWork(state?.drawing);
  useEffect(() => {
    if (drawn && status === "closed") void world.run("open");
  }, [drawn]);
  // A new best corner of the place: the camera goes there, unless the person has flown somewhere else.
  const view = recipe?.view;
  const corner = useRef(view);
  useEffect(() => {
    const [before, eye] = [corner.current, world.state?.view];
    corner.current = view;
    if (before && view && eye && open && Math.hypot(...before.at.map((n, i) => n - eye.at[i]!)) < SAME_PLACE_CM) void world.look(view);
  }, [JSON.stringify(view)]);

  const acts = {
    add(piece: WorldPiece) {
      const now = world.now();
      if (!now) return;
      const next = { ...piece, id: freeName(now.pieces.map((p) => p.id), piece.id, true) } as WorldPiece;
      world.change({ ...now, pieces: [...now.pieces.filter((p) => next.what !== "start" || p.what !== "start"), next] });
      choose([next.id]);
      setPart("things");
    },
    remove(ids: readonly string[]) {
      const now = world.now();
      if (!now || ids.length === 0) return;
      world.change({ ...now, pieces: now.pieces.filter((p) => !ids.includes(p.id)) });
      choose([]);
    },
    copy(ids: readonly string[]) {
      const now = world.now();
      if (!now) return;
      const names = now.pieces.map((p) => p.id);
      const copies = now.pieces
        .filter((p) => ids.includes(p.id) && p.what !== "start")
        .map((p) => {
          const name = freeName(names, p.id.replace(/-\d+$/, ""), true);
          names.push(name);
          const wide = p.what === "shape" ? p.size[0] : 80;
          return { ...p, id: name, at: [p.at[0] + wide + 5, p.at[1], p.at[2]] } as WorldPiece;
        });
      if (copies.length === 0) return;
      world.change({ ...now, pieces: [...now.pieces, ...copies] });
      choose(copies.map((p) => p.id));
    },
  };

  /** What the right button offers on things that stand here, or on the ground. */
  const actsOf = (ids: readonly string[]): Acts => {
    const first = recipe?.pieces.find((p) => p.id === ids[0]);
    const alike = first?.what === "scan" ? recipe!.pieces.filter((p) => p.what === "scan" && p.scan === first.scan).map((p) => p.id) : [];
    return first
      ? [
          { label: "Look at", icon: Crosshair, keys: "F", off: !open, do: () => void world.look({ piece: first.id }) },
          first.what !== "start" && { label: "Copy", icon: Copy, keys: "Ctrl D", do: () => acts.copy(ids) },
          alike.length > ids.length && { label: `Choose all ${alike.length} of these`, icon: SelectionAll, do: () => choose(alike) },
          { label: ids.length > 1 ? `Remove ${ids.length} things` : "Remove", icon: Trash, keys: "Del", removes: true, do: () => acts.remove(ids) },
        ]
      : [
          { label: "Add something", icon: Plus, do: () => setPart("add") },
          { label: "Play from the start", icon: Play, off: status !== "ready", do: () => void world.play(true) },
          { label: "Close the editor", icon: Power, do: () => void world.run("close") },
        ];
  };

  const models = useModels(props.projectId, props.notify);
  const addModel = ({ id, name }: OwnModel) =>
    acts.add({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "model", what: "scan", scan: id, at: ahead(state) });
  const [over, setOver] = useState(false);
  const drop = async (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (!file) return;
    if (!/\.glb$/i.test(file.name)) return props.notify("Bring a .glb file. Every model tool can save one.");
    const model = await models.bring(file.name, file.arrayBuffer());
    if (model) addModel(model);
  };

  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(undefined);
  keys.current = (event) => {
    if (playing || (event.target as Element).closest?.("input:not([type=range]), textarea, select, dialog")) return;
    const command = event.ctrlKey || event.metaKey;
    const act =
      command && event.key.toLowerCase() === "z" ? (event.shiftKey ? world.redo : world.undo)
      : command && event.key.toLowerCase() === "y" ? world.redo
      : command && event.key.toLowerCase() === "d" ? () => acts.copy(chosen)
      : event.key === "Delete" || event.key === "Backspace" ? () => acts.remove(chosen)
      : event.key.toLowerCase() === "f" && !command && chosen[0] ? () => void world.look({ piece: chosen[0]! })
      : event.key === "Escape" ? () => choose([])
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

  if (!recipe) return <Loading what="Opens the place" />;
  const partProps = { world, recipe, state, chosen, choose, open, actsOf, ...acts };
  const sheet = (
    <>
      <Tabs name="world-part" label="Part" tabs={PARTS} value={part} onChange={setPart} />
      <div className={part === "things" ? "part split" : "scroll part"} role="tabpanel" id="world-part" aria-labelledby={`world-part-${part}`} key={part}>
        {part === "things" ? <ThingsPart {...partProps} toAdd={() => setPart("add")} /> : part === "add" ? <AddPart {...partProps} own={<OwnShelf projectId={props.projectId} models={models} made={props.made} onPick={addModel} notify={props.notify} />} /> : <SkyPart {...partProps} />}
      </div>
    </>
  );
  return (
    <div
      className="drop-room"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)}
      onDrop={(e) => void drop(e)}
    >
    <Workspace
      name="world"
      sheets={[{ id: "place", label: "Place", side: "right", width: 348, children: sheet }]}
      shelf={<Shots world={world} recipe={recipe} projectId={props.projectId} id={props.id} canKeep={status === "ready" && !playing} />}
    >
      <Stage world={world} recipe={recipe} words={words} places={props.places} open={open} playing={playing} status={status} name={recipe.name} projectId={props.projectId} id={props.id} taking={models.busy} chosen={chosen} acts={actsOf} />
    </Workspace>
      {over && (
        <div className="drop-here glass" role="status">
          Drop the model into {recipe.name}
        </div>
      )}
    </div>
  );
}

function working(state: WorldState | undefined, recipe: WorldRecipe): Waited | undefined {
  switch (state?.status) {
    case "opening":
      return { what: "Opens Unreal in the background", usual: 60, note: "Then the place is built" };
    case "closing":
      return { what: `Puts ${recipe.name} away`, usual: 10 };
    case "working":
      if (recipe.shots?.some((s) => s.name === state.part)) return { what: `Photographs ${state.part}`, usual: 20 };
      return state.built ? { what: "Builds the place", of: state.built, note: `${state.built[0]} of ${state.built[1]} things stand` } : { what: "Sets up the stage", usual: 15 };
    case "ready":
      if (state.coming.length) return { what: "Fetches from the library", note: state.coming.length === 1 ? state.coming[0]!.replaceAll("_", " ") : `${state.coming.length} things are still to come` };
  }
  return undefined;
}

function Stage(props: {
  world: WorldHandle;
  recipe: WorldRecipe;
  words: Words;
  places: ReactNode;
  open: boolean;
  playing: boolean;
  status: string;
  name: string;
  projectId: string;
  id: string;
  /** A model that is being taken in. */
  taking: string | undefined;
  chosen: readonly string[];
  acts: (ids: readonly string[]) => Acts;
}) {
  const { world, recipe, words, open, playing, status } = props;
  const { state } = world;
  const finger = useRef({ held: false, x: 0, y: 0, turn: 0, lift: 0 }).current;
  const send = (phase: "down" | "move" | "up", at: LivePress) => {
    Object.assign(finger, at);
    void world.touch({ phase, ...at, turn: finger.turn, lift: finger.lift });
  };
  const drawing = atWork(state?.drawing);
  // A short press of the right button picks what is there, and asks what to do with it.
  const latest = useRef(props);
  latest.current = props;
  const offer = async (at: LivePress, x: number, y: number) => {
    await world.pick(at).catch(() => undefined);
    await new Promise(requestAnimationFrame); // what is picked reaches the page
    const { chosen, acts, recipe } = latest.current;
    openMenu(chosen.length > 1 ? `${chosen.length} things` : (chosen[0]?.replaceAll("-", " ") ?? recipe.name), acts(chosen), x, y);
  };
  const says: Waited | undefined = drawing
    ? drawingWait(state!.drawing!, `${nameOfTool(words.minds, state!.drawing!.by)} draws the place${(state!.drawing!.go?.[1] ?? 1) > 1 ? `: ${["the bones first", "what stands in it", "light and detail"][state!.drawing!.go![0] - 1]}` : ""}`)
    : props.taking ? { what: `Takes in ${props.taking}` } : working(state, recipe);
  const said = state?.drawing?.said;
  const hush = () => world.after(() => worldApi.hush(props.projectId, props.id));
  const failure = status === "failed" ? state?.log?.at(-1)?.trim().split("\n").at(-1) : (state?.problem ?? state?.drawing?.problem);

  return (
    <section className="stage dark" aria-label="Stage">
      <div className="backdrop picture live-room">
        <Live
          on={open}
          place={`${props.projectId}/${props.id}`}
          playing={playing}
          label={`${props.name}, live. Drag things with the left button. Hold the right button to look around, with W, A, S and D to fly.`}
          onDown={(at) => {
            Object.assign(finger, { held: true, turn: 0, lift: 0 });
            send("down", at);
          }}
          onMove={(at) => send("move", at)}
          onMenu={(at, x, y) => void offer(at, x, y)}
          onUp={(at) => {
            finger.held = false;
            send("up", at);
          }}
          onWheel={(delta, shift) => {
            if (!finger.held) return false;
            if (shift) finger.lift -= Math.sign(delta) * 10;
            else finger.turn += Math.sign(delta) * 15;
            send("move", finger);
            return true;
          }}
        />
      </div>

      <div className="stage-left">
        {props.places}
        <div className="capsule glass">
          <button type="button" className="btn icon" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!world.undo} onClick={world.undo}>
            <ArrowUUpLeft aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Redo" title="Redo (Ctrl Y)" disabled={!world.redo} onClick={world.redo}>
            <ArrowUUpRight aria-hidden />
          </button>
          {status !== "closed" && status !== "closing" && (
            <button type="button" className="btn icon" aria-label="Close the editor" title="Close the editor" onClick={() => void world.run("close")}>
              <Power aria-hidden />
            </button>
          )}
        </div>
      </div>

      <Island busy={says !== undefined} tone={failure && !says ? "bad" : undefined}>
        {(says || failure || said) && (
          <>
            {says ? <Wait {...says} /> : <span>{failure ?? said}</span>}
            {drawing && (
              <button type="button" className="btn" onClick={() => void hush()}>
                <Stop aria-hidden weight="fill" /> Stop
              </button>
            )}
            {!says && status === "failed" && world.undo && (
              <button type="button" className="btn" onClick={world.undo}>
                Undo the last change
              </button>
            )}
            {!says && (!failure || state?.drawing?.problem === failure) && (
              <button type="button" className="btn icon" aria-label="Dismiss" onClick={() => void hush()}>
                <X aria-hidden />
              </button>
            )}
          </>
        )}
      </Island>

      {status === "closed" && (
        <div className="stage-ask">
          <button type="button" className="btn primary big" onClick={() => void world.run("open")}>
            Open {props.name}
          </button>
          <p>
            <Sign of="unreal" /> Unreal opens in the background, and you see it live here.
          </p>
        </div>
      )}

      {open && (
        <div className="stage-bar glass say">
          {playing ? (
            <>
              <p>You are in the game. Click into it to look around, Esc gives the mouse back.</p>
              <button type="button" className="btn primary" onClick={() => void world.play(false)}>
                <Stop aria-hidden weight="fill" /> Stop
              </button>
            </>
          ) : (
            <>
              <Say words={words} what="the place" hint="Say what should change: rain, a parked van, more light at the door" />
              <button type="button" className="btn primary" disabled={status !== "ready"} onClick={() => void world.play(true)}>
                <Play aria-hidden weight="fill" /> Play
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Shots(props: { world: WorldHandle; recipe: WorldRecipe; projectId: string; id: string; canKeep: boolean }) {
  const { world, recipe } = props;
  const shots = recipe.shots ?? [];
  function keep() {
    const view = world.state?.view;
    if (!view) return;
    const name = freeName(shots.map((s) => s.name), "shot");
    world.change({ ...recipe, shots: [...shots, { ...view, name }] });
    void world.shoot(name);
  }
  const remove = (name: string) => world.change({ ...recipe, shots: shots.filter((s) => s.name !== name) });
  return (
    <section className="shots" aria-label="Shots">
      <button type="button" className="keep glass" disabled={!props.canKeep || !world.state?.view} title="Keep this view as a shot" onClick={keep}>
        <Camera aria-hidden weight="fill" />
        Keep view
      </button>
      <ul>
        {shots.toReversed().map((shot) => (
          <li
            key={shot.name}
            {...menu(shot.name, () => [
              { label: "Look from here", icon: Crosshair, off: !props.canKeep, do: () => void world.look(shot) },
              { label: "Take it again", icon: Camera, off: !props.canKeep, do: () => void world.shoot(shot.name) },
              { label: "Remove", icon: Trash, removes: true, do: () => remove(shot.name) },
            ])}
          >
            <button type="button" title={`Look from ${shot.name}`} onClick={() => void world.look(shot)}>
              <Still projectId={props.projectId} id={props.id} name={shot.name} made={world.state?.takes[shot.name]} />
              <span>{shot.name}</span>
            </button>
            <button
              type="button"
              className="btn icon off"
              aria-label={`Remove ${shot.name}`}
              title="Remove"
              onClick={() => remove(shot.name)}
            >
              <X aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Still(props: { projectId: string; id: string; name: string; made: number | undefined }) {
  const url = useWorldPicture(props.projectId, props.id, props.name, props.made);
  return url ? <img src={url} alt="" /> : <span className="thumb-empty"><Camera aria-hidden /></span>;
}
