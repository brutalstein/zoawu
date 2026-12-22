import type { CastShot } from "@zoawu/contracts";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowUUpLeft,
  ArrowUUpRight,
  Camera,
  Drop,
  Eye,
  FilmSlate,
  Lightbulb,
  Microphone,
  PersonArmsSpread,
  Play,
  Plus,
  Power,
  Scissors,
  Smiley,
  Stop,
  Trash,
  VideoCamera,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { castApi, type CastList } from "./api";
import {
  clamp,
  DETAILS,
  eyelineOf,
  firstEyeline,
  FRAMINGS,
  freeName,
  pictureSize,
  pull,
  regionOf,
  sculptBoth,
  spotAt,
  underLight,
  viewOf,
  type Detail,
  type Eyeline,
  type Picture,
  type Region,
} from "./eyeline";
import { BodyPart, EyesPart, FacePart, HairPart, LightPart, SkinPart, VoicePart, type PartProps } from "./CastParts";
import { Segments } from "./parts";
import { useCast, useCastFile, type CastHandle } from "./useCast";

const PARTS = [
  ["face", "Face", Smiley, FacePart],
  ["skin", "Skin", Drop, SkinPart],
  ["eyes", "Eyes", Eye, EyesPart],
  ["hair", "Hair", Scissors, HairPart],
  ["body", "Body", PersonArmsSpread, BodyPart],
  ["light", "Light", Lightbulb, LightPart],
  ["voice", "Voice", Microphone, VoicePart],
] as const;
type PartId = (typeof PARTS)[number][0];

const WORK: Record<string, string> = {
  stage: "Setting up the stage",
  body: "Changing the body",
  face: "Shaping the face",
  head: "Changing the lashes",
  skin: "Changing the skin",
  eyes: "Changing the eyes",
  makeup: "Changing the makeup",
  wear: "Changing the hair",
  rig: "Giving the face its joints. This takes about two minutes",
  textures: "Making the skin in full detail. This takes about half a minute",
};

const LENSES = [24, 35, 50, 85, 100, 135, 200];

export function Cast(props: { projectId: string; notify: (message: string) => void }) {
  const [list, setList] = useState<CastList>();
  const [chosen, setChosen] = useState(() => localStorage.getItem(`zoawu.cast.${props.projectId}`));
  const dialog = useRef<HTMLDialogElement>(null);
  const load = () => castApi.list(props.projectId).then(setList, (error: Error) => props.notify(error.message));
  useEffect(() => void load(), [props.projectId]);

  if (!list) return <div className="loading" role="status" aria-label="Loading" />;
  const id = (list.people.find((p) => p.id === chosen) ?? list.people.find((p) => p.open) ?? list.people[0])?.id;
  const choose = (next: string) => {
    localStorage.setItem(`zoawu.cast.${props.projectId}`, next);
    setChosen(next);
  };
  const people = (
    <div className="cast-who">
      {id && (
        <select name="person" aria-label="Person" value={id} onChange={(e) => choose(e.target.value)}>
          {list.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn icon" aria-label="New person" title="New person" onClick={() => dialog.current?.showModal()}>
        <Plus aria-hidden />
      </button>
    </div>
  );
  return (
    <>
      {!list.stage ? (
        <div className="page">
          <div className="empty">
            <h1>The cast needs an Unreal project</h1>
            <p>People are made in Unreal Engine on this computer. Choose or add a project whose folder holds a .uproject file.</p>
          </div>
        </div>
      ) : !id ? (
        <div className="page">
          <div className="empty">
            <h1>Nobody is in the cast yet</h1>
            <p>Start with a plain person and change everything about them while you watch.</p>
            <button type="button" className="btn primary" onClick={() => dialog.current?.showModal()}>
              New person
            </button>
          </div>
        </div>
      ) : (
        <Person key={id} id={id} projectId={props.projectId} notify={props.notify} voice={list.voice} people={people} />
      )}
      <NewPerson
        dialog={dialog}
        list={list}
        create={async (name, from) => {
          await castApi.create(props.projectId, name, from);
          await load();
          choose(name);
        }}
      />
    </>
  );
}

function Person(props: {
  id: string;
  projectId: string;
  notify: (message: string) => void;
  voice: CastList["voice"];
  people: React.ReactNode;
}) {
  const cast = useCast(props.projectId, props.id, props.notify);
  const { recipe, state } = cast;
  const store = `zoawu.cast.${props.projectId}.${props.id}`;
  const [part, setPart] = useState<PartId>("face");
  const [eyeline, setEyeline] = useState<Eyeline>();
  const [detail, setDetail] = useState<Detail>("high");
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [spot, setSpot] = useState<number | null>(null);
  const [region, setRegion] = useState<Region>("cheeks");
  const [both, setBoth] = useState(true);
  const [take, setTake] = useState<string>();

  useEffect(() => {
    if (!recipe || eyeline) return;
    const kept = JSON.parse(localStorage.getItem(store) ?? "null") as Eyeline | null;
    setEyeline(kept && recipe.looks[kept.look] ? { ...kept, motion: undefined } : firstEyeline(recipe));
  }, [recipe, eyeline, store]);

  // The editor photographs exactly what the stage has room for.
  const live = state?.status === "ready" || state?.status === "working" || state?.status === "failed";
  const wanted =
    recipe && eyeline && recipe.looks[eyeline.look] && stage.width > 0
      ? JSON.stringify(viewOf(recipe, eyeline, pictureSize(stage, DETAILS.find(([d]) => d === detail)?.[2] ?? 1)))
      : undefined;
  useEffect(() => {
    if (eyeline) localStorage.setItem(store, JSON.stringify(eyeline));
    if (live && wanted) void cast.look?.(JSON.parse(wanted));
  }, [live, wanted]);

  if (!recipe || !eyeline) return <div className="loading" role="status" aria-label="Loading" />;

  const shot = recipe.shots.find((s) => s.name === take);
  const showPart = (next: PartId) => {
    setPart(next);
    setTake(undefined);
  };
  const Part = PARTS.find(([p]) => p === part)?.[3] ?? FacePart;
  const partProps: PartProps = {
    cast,
    recipe,
    projectId: props.projectId,
    id: props.id,
    eyeline,
    setEyeline: (next) => {
      setTake(undefined);
      setEyeline(next);
    },
    spot,
    setSpot,
    region,
    setRegion,
    both,
    setBoth,
    voice: props.voice,
    film: (motion, seconds) => {
      const name = freeName(recipe.shots.map((s) => s.name), `${motion}-film`);
      const film: CastShot = {
        ...viewOf(recipe, eyeline, [1920, 1080]),
        name,
        motion,
        at: 0,
        film: { seconds: Number(seconds.toFixed(2)) },
      };
      cast.change({ ...recipe, shots: [...recipe.shots, film] });
      setTake(name);
      void cast.order({ make: name });
    },
  };

  function keepView() {
    if (!recipe || !eyeline) return;
    const name = freeName(recipe.shots.map((s) => s.name), "shot");
    cast.change({ ...recipe, shots: [...recipe.shots, { ...viewOf(recipe, eyeline, pictureSize(stage, 2)), name, settle: 60 }] });
    setTake(name);
    void cast.order({ make: name });
  }

  return (
    <div className="cast">
      <Stage
        {...{ cast, eyeline, setEyeline, detail, setDetail, setStage, spot, setSpot, both, part }}
        projectId={props.projectId}
        id={props.id}
        people={props.people}
        take={shot}
        backToLive={() => setTake(undefined)}
        lookFrom={(s) => {
          setEyeline(eyelineOf(s));
          setTake(undefined);
        }}
        onPick={(index) => {
          const [at, eyes] = [state?.landmarks?.[index], state?.eyes];
          if (at && eyes) setRegion(regionOf(at, eyes));
        }}
      />
      <aside className="panel cast-panel" aria-label="Person">
        <div className="cast-tabs" role="tablist" aria-label="Part">
          {PARTS.map(([p, label, Icon]) => (
            <button key={p} type="button" role="tab" id={`part-${p}`} aria-selected={part === p} aria-controls="part" onClick={() => showPart(p)}>
              <Icon aria-hidden weight={part === p ? "fill" : "regular"} />
              {label}
            </button>
          ))}
        </div>
        <div className="scroll" role="tabpanel" id="part" aria-labelledby={`part-${part}`}>
          <Part key={part} {...partProps} />
        </div>
      </aside>
      <Reel cast={cast} projectId={props.projectId} id={props.id} chosen={take} onChoose={setTake} onKeep={keepView} canKeep={state?.status === "ready"} />
    </div>
  );
}

// ---------------------------------------------------------------- the stage

function Stage(props: {
  cast: CastHandle;
  projectId: string;
  id: string;
  people: React.ReactNode;
  eyeline: Eyeline;
  setEyeline: (next: Eyeline) => void;
  detail: Detail;
  setDetail: (next: Detail) => void;
  setStage: (size: { width: number; height: number }) => void;
  part: PartId;
  spot: number | null;
  setSpot: (spot: number | null) => void;
  both: boolean;
  onPick: (spot: number) => void;
  take: CastShot | undefined;
  backToLive: () => void;
  lookFrom: (shot: CastShot) => void;
}) {
  const { cast, eyeline, take } = props;
  const { state, recipe } = cast;
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<{ kind: "orbit" | "pull"; x: number; y: number; dx: number; dy: number; spot: number | null }>();
  const [hover, setHover] = useState<number | null>(null);
  const status = state?.status ?? "closed";
  const open = status !== "closed" && status !== "opening";

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(() => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      setRoom(size);
      props.setStage(size);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  // A wheel listener of React cannot keep the page from scrolling.
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const zoom = (event: WheelEvent) => {
      if (latest.current.take) return;
      event.preventDefault();
      const { eyeline: now, setEyeline } = latest.current;
      setEyeline({ ...now, tall: clamp(now.tall * Math.exp(event.deltaY * 0.0012), 5, 260) });
    };
    element.addEventListener("wheel", zoom, { passive: false });
    return () => element.removeEventListener("wheel", zoom);
  }, []);

  // While a film is made, its newest picture is the live picture. When closed, the last shot stands in.
  const live = open ? state?.picture : undefined;
  const standIn = recipe?.shots.find((s) => !s.film && state?.takes[`${s.name}.png`]);
  const file = live?.file ?? (standIn && `${standIn.name}.png`);
  const picture = useCastFile(props.projectId, props.id, file, live ? "" : state?.takes[file ?? ""]);
  const shownFor = useRef<Picture>(undefined);
  if (live?.spots) shownFor.current = live;
  const map = live?.spots ? live : undefined;

  const takeFile = take && `${take.name}.${take.film ? "mp4" : "png"}`;
  const takeStamp = takeFile ? state?.takes[takeFile] : undefined;
  const takeUrl = useCastFile(props.projectId, props.id, takeStamp ? takeFile : undefined, takeStamp);
  const making = status === "working" && live?.quality === "film";

  const shaping = props.part === "face" || props.part === "skin";
  const place = (event: PointerEvent) => {
    const rect = box.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };
  const nearest = (event: PointerEvent) => {
    if (!map || !shaping) return null;
    const { x, y } = place(event);
    return spotAt(map, x, y);
  };

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!open || take || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const spot = nearest(event);
    setDrag({ kind: spot !== null && props.part === "face" ? "pull" : "orbit", x: event.clientX, y: event.clientY, dx: 0, dy: 0, spot });
    if (spot !== null) {
      props.setSpot(spot);
      props.onPick(spot);
    }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return setHover(nearest(event));
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
    if (drag.kind === "orbit") {
      props.setEyeline({
        ...eyeline,
        bearing: ((eyeline.bearing - (dx - drag.dx) * 0.35 + 540) % 360) - 180,
        height: clamp(eyeline.height + (dy - drag.dy) * eyeline.tall * 0.004, -eyeline.tall * 1.5, eyeline.tall * 1.5),
      });
    }
    setDrag({ ...drag, dx, dy });
  }
  function up() {
    if (drag?.kind === "pull" && drag.spot !== null && map && recipe && Math.hypot(drag.dx, drag.dy) > 3) {
      const by = pull(map, drag.dx / room.width, drag.dy / room.height);
      cast.change({
        ...recipe,
        face: { ...recipe.face, sculpt: sculptBoth(recipe.face?.sculpt ?? [], state?.landmarks ?? [], drag.spot, { by }, props.both) },
      });
    }
    setDrag(undefined);
  }
  function key(event: KeyboardEvent) {
    const turn = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 0.06], ArrowDown: [0, -0.06] }[event.key];
    if (!turn || take) return;
    event.preventDefault();
    props.setEyeline({ ...eyeline, bearing: eyeline.bearing + turn[0]!, height: eyeline.height + turn[1]! * eyeline.tall });
  }

  const says =
    state?.recording ? "Recording the line"
    : status === "opening" ? "Opening Unreal in the background. This takes about a minute"
    : status === "working" ? (live?.of && making ? `Filming ${state?.part}: picture ${live.of[0]} of ${live.of[1]}` : (WORK[state?.part ?? ""] ?? `Photographing ${state?.part ?? ""}`))
    : undefined;
  const failure = status === "failed" ? state?.log?.at(-1)?.trim().split("\n").at(-1) : state?.problem;
  const framing = FRAMINGS.find(([, , f]) => Math.abs(f.tall - eyeline.tall) < 0.5 && Math.abs(f.aim - eyeline.aim) < 0.5)?.[0] ?? "";

  return (
    <section className="cast-stage" aria-label="Stage">
      <div
        ref={box}
        className="cast-picture"
        data-drag={drag?.kind}
        data-over={hover !== null && props.part === "face" ? "spot" : undefined}
        data-idle={!open || undefined}
        tabIndex={open && !take ? 0 : -1}
        role="application"
        aria-label={`Live picture of ${props.id}. Arrow keys turn the camera.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(undefined)}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={() => props.setSpot(null)}
        onKeyDown={key}
      >
        {take ? (
          take.film && takeUrl && !making ? (
            <video key={takeUrl} src={takeUrl} controls autoPlay loop />
          ) : (
            <img src={making ? picture : takeUrl} alt="" />
          )
        ) : (
          picture && <img src={picture} alt="" draggable={false} />
        )}
        {map && !take && shaping && props.part === "face" && (
          <Spots map={map} room={room} hover={hover} chosen={props.spot} drag={drag?.kind === "pull" ? drag : undefined} />
        )}
      </div>

      <div className="cast-top">
        {props.people}
        <div className="cast-tools">
          <button type="button" className="btn icon" aria-label="Undo" title="Undo" disabled={!cast.undo} onClick={cast.undo}>
            <ArrowUUpLeft aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Redo" title="Redo" disabled={!cast.redo} onClick={cast.redo}>
            <ArrowUUpRight aria-hidden />
          </button>
          {status !== "closed" && (
            <button type="button" className="btn icon" aria-label="Close the editor" title="Close the editor" onClick={() => void cast.run("close")}>
              <Power aria-hidden />
            </button>
          )}
        </div>
      </div>

      {status === "closed" && (
        <div className="cast-open">
          <button type="button" className="btn primary big" onClick={() => void cast.run("open")}>
            Bring {props.id} to the stage
          </button>
          <p>Unreal opens in the background, without a window.</p>
        </div>
      )}

      {(says || failure) && (
        <div className="cast-says" role="status">
          {says && <span className="cast-pulse" aria-hidden />}
          <span className={failure && !says ? "bad" : undefined}>{says ?? failure}</span>
          {making && (
            <button type="button" className="btn" onClick={() => void cast.order({ stop: state?.part ?? "" })}>
              <Stop aria-hidden weight="fill" /> Stop
            </button>
          )}
          {!says && status === "failed" && cast.undo && (
            <button type="button" className="btn" onClick={cast.undo}>
              Undo the last change
            </button>
          )}
        </div>
      )}

      {take ? (
        <div className="cast-bar">
          <strong>{take.name}</strong>
          <button type="button" className="btn" onClick={() => props.lookFrom(take)}>
            <VideoCamera aria-hidden /> Look from here
          </button>
          <button type="button" className="btn" disabled={status !== "ready"} onClick={() => void cast.order({ make: take.name })}>
            <ArrowClockwise aria-hidden /> Make again
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (recipe) cast.change({ ...recipe, shots: recipe.shots.filter((s) => s.name !== take.name) });
              props.backToLive();
            }}
          >
            <Trash aria-hidden /> Remove
          </button>
          <button type="button" className="btn primary" onClick={props.backToLive}>
            Back to live
          </button>
        </div>
      ) : (
        open && (
          <div className="cast-bar">
            <Segments
              label="Framing"
              options={FRAMINGS.map(([f, label]) => [f, label] as const)}
              value={framing as (typeof FRAMINGS)[number][0]}
              onChange={(f) => props.setEyeline({ ...eyeline, height: 0, ...FRAMINGS.find(([x]) => x === f)![2] })}
            />
            <button
              type="button"
              className="btn icon"
              aria-label="Camera to the front"
              title="Camera to the front"
              onClick={() => props.setEyeline({ ...eyeline, bearing: 0, height: 0 })}
            >
              <ArrowCounterClockwise aria-hidden />
            </button>
            <label className="cast-lens">
              <span>Lens</span>
              <select name="lens" value={eyeline.lens} onChange={(e) => props.setEyeline({ ...eyeline, lens: Number(e.target.value) })}>
                {[...new Set([...LENSES, eyeline.lens])].sort((a, b) => a - b).map((l) => (
                  <option key={l} value={l}>
                    {l} mm
                  </option>
                ))}
              </select>
            </label>
            <Segments label="Detail" options={DETAILS.map(([d, label]) => [d, label] as const)} value={props.detail} onChange={props.setDetail} />
          </div>
        )
      )}
    </section>
  );
}

function Spots(props: {
  map: Picture;
  room: { width: number; height: number };
  hover: number | null;
  chosen: number | null;
  drag: { dx: number; dy: number; spot: number | null } | undefined;
}) {
  const { width, height } = props.room;
  const spots = props.map.spots ?? [];
  const depths = spots.flatMap((s) => (s ? [s[2]] : [])).sort((a, b) => a - b);
  const middle = depths[Math.floor(depths.length / 2)] ?? 0;
  return (
    <svg className="cast-spots" viewBox={`0 0 ${width} ${height}`} aria-hidden>
      {spots.map((s, i) => {
        if (!s || s[2] > middle + 6) return null;
        const [x, y] = [s[0] * width, s[1] * height];
        const pulled = props.drag?.spot === i ? props.drag : undefined;
        const kind = i === props.chosen ? "chosen" : i === props.hover ? "hover" : undefined;
        return (
          <g key={i} data-kind={kind}>
            {pulled && <line x1={x} y1={y} x2={x + pulled.dx} y2={y + pulled.dy} />}
            <circle cx={x + (pulled?.dx ?? 0)} cy={y + (pulled?.dy ?? 0)} r={kind ? 6 : 2.5} />
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------- the shots

function Reel(props: {
  cast: CastHandle;
  projectId: string;
  id: string;
  chosen: string | undefined;
  onChoose: (name: string) => void;
  onKeep: () => void;
  canKeep: boolean;
}) {
  const { recipe, state } = props.cast;
  return (
    <section className="cast-reel" aria-label="Shots">
      <button type="button" className="cast-keep" disabled={!props.canKeep} onClick={props.onKeep}>
        <Camera aria-hidden />
        Keep this view
      </button>
      <ul>
        {recipe?.shots.map((shot) => (
          <li key={shot.name}>
            <button type="button" aria-pressed={props.chosen === shot.name} onClick={() => props.onChoose(shot.name)}>
              <Still projectId={props.projectId} id={props.id} shot={shot} made={state?.takes[`${shot.name}.${shot.film ? "mp4" : "png"}`]} />
              <span>
                {shot.film && <Play aria-hidden weight="fill" />}
                {shot.name}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Still(props: { projectId: string; id: string; shot: CastShot; made: number | undefined }) {
  const { shot, made } = props;
  // A second in, a film shows more than its first picture does.
  const file = shot.film ? `${shot.name}/${String(Math.min(30, Math.floor(shot.film.seconds * (shot.film.rate ?? 30)) - 1)).padStart(4, "0")}.png` : `${shot.name}.png`;
  const url = useCastFile(props.projectId, props.id, made ? file : undefined, made);
  return url ? <img src={url} alt="" /> : <span className="thumb-empty">{shot.film ? <FilmSlate aria-hidden /> : <Camera aria-hidden />}</span>;
}

function NewPerson(props: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  list: CastList;
  create: (name: string, from?: string) => Promise<void>;
}) {
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get("name")).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    try {
      await props.create(name, String(values.get("from")) || undefined);
      form.reset();
      setError(undefined);
      props.dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <dialog ref={props.dialog} aria-labelledby="new-person">
      <form onSubmit={(e) => void submit(e)}>
        <h2 id="new-person">New person</h2>
        <label className="field">
          <span>Name</span>
          <input name="name" required maxLength={40} autoComplete="off" placeholder="night-guard" />
        </label>
        <label className="field">
          <span>Start from</span>
          <select name="from" defaultValue="">
            <option value="">A plain person</option>
            {props.list.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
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
          <button type="button" className="btn" onClick={() => props.dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Add to the cast
          </button>
        </div>
      </form>
    </dialog>
  );
}
