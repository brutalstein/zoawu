import type { CastShot } from "@zoawu/contracts";
import {
  ArrowClockwise,
  ArrowsInSimple,
  ArrowUUpLeft,
  ArrowUUpRight,
  Camera,
  Copy,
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
  TShirt,
  UsersThree,
  VideoCamera,
  X,
} from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { personActs } from "../shared/acts";
import { atWork, castApi, type CastList } from "../shared/api";
import { BodyPart, EyesPart, FacePart, HairPart, LightPart, SkinPart, VoicePart, type PartProps } from "./CastParts";
import {
  clamp,
  DETAILS,
  eyelineOf,
  firstEyeline,
  FRAMINGS,
  freeName,
  idOf,
  pictureSize,
  pull,
  regionOf,
  sculptBoth,
  spotAt,
  viewOf,
  type Detail,
  type Eyeline,
  type Picture,
  type Region,
} from "../shared/eyeline";
import { calm, held, hold, project, Springs } from "../shared/motion";
import { menu, More, type Acts } from "../shared/Menu";
import { Island, openFrom, Segments } from "../shared/parts";
import { useCast, useCastFile, useCastPicture, type CastHandle } from "./useCast";
import { CrowdDialog } from "./Crowd";
import { ClothesPart } from "./Clothes";
import { Missions } from "../play/Missions";
import { Playhead } from "../film/Playhead";
import { Tabs } from "../shared/Tabs";
import { useRoom, Workspace } from "../shared/Workspace";
import { Sign } from "../shared/Sign";
import { askOf, nameOfTool, Say, useMind, useWords, type Mind, type Words } from "../shared/words";
import { drawingWait, Loading, Wait, type Waited } from "../shared/Wait";

const PARTS = [
  ["face", "Face", Smiley, FacePart],
  ["skin", "Skin", Drop, SkinPart],
  ["eyes", "Eyes", Eye, EyesPart],
  ["hair", "Hair", Scissors, HairPart],
  ["body", "Body", PersonArmsSpread, BodyPart],
  ["clothes", "Clothes", TShirt, ClothesPart],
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
  clothes: "Getting dressed",
  rig: "Giving the face its joints, so that it can move. This takes about two minutes",
  textures: "Making the skin in full detail. This takes about half a minute",
};

const LENSES = [24, 35, 50, 85, 100, 135, 200];

interface CastProps {
  projectId: string;
  minds: readonly Mind[];
  /** The mind of this game's tool set. */
  picked: string | undefined;
  notify: (message: string) => void;
}

export function Cast(props: CastProps) {
  const { mind } = useMind(props.minds, props.picked);
  const [list, setList] = useState<CastList>();
  const [chosen, setChosen] = useState(() => localStorage.getItem(`zoawu.cast.${props.projectId}`));
  const dialog = useRef<HTMLDialogElement>(null);
  const crowds = useRef<HTMLDialogElement>(null);
  const [crowding, setCrowding] = useState(false);
  const toCrowds = (from: Element) => {
    setCrowding(true);
    openFrom(crowds.current, from);
  };
  const load = () => castApi.list(props.projectId).then(setList, (error: Error) => props.notify(error.message));
  useEffect(() => void load(), [props.projectId]);

  if (!list) return <Loading what="Opens the people of your game" />;
  const id = (list.people.find((p) => p.id === chosen) ?? list.people.find((p) => p.open) ?? list.people[0])?.id;
  const choose = (next: string) => {
    localStorage.setItem(`zoawu.cast.${props.projectId}`, next);
    setChosen(next);
  };
  const ofPerson = (): Acts =>
    id
      ? [
          {
            label: "Make another like this",
            icon: Copy,
            do: async () => {
              const next = freeName(list.people.map((p) => p.id), id, true);
              await castApi.create(props.projectId, next, id).then(load, (error: Error) => props.notify(error.message));
              choose(next);
            },
          },
          ...personActs(props.projectId, id, { after: load }),
        ]
      : [];
  const people = (
    <div className="capsule glass" {...menu(id ?? "Cast", ofPerson)}>
      {id && (
        <select name="person" aria-label="Person" value={id} onChange={(e) => choose(e.target.value)}>
          {list.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn icon" aria-label="New person" title="New person" onClick={(e) => openFrom(dialog.current, e.currentTarget)}>
        <Plus aria-hidden />
      </button>
      <button type="button" className="btn icon" aria-label="Ready crowds" title="Ready crowds" onClick={(e) => toCrowds(e.currentTarget)}>
        <UsersThree aria-hidden />
      </button>
      {id && <More title={id} acts={ofPerson} />}
    </div>
  );
  return (
    <>
      {!list.stage ? (
        <div className="page">
          <div className="empty">
            <Sign of="unreal" />
            <h1>The cast needs an Unreal project</h1>
            <p>People are made in Unreal Engine on this computer. Choose or add a project whose folder holds a .uproject file.</p>
            <a className="btn primary" href="#/new">
              New game with Unreal
            </a>
          </div>
        </div>
      ) : !id ? (
        <div className="page">
          <div className="empty">
            <h1>Nobody is in the cast yet</h1>
            <p>Start with a plain person and change everything about them while you watch.</p>
            <button type="button" className="btn primary" onClick={(e) => openFrom(dialog.current, e.currentTarget)}>
              New person
            </button>
            <button type="button" className="btn" onClick={(e) => toCrowds(e.currentTarget)}>
              <UsersThree aria-hidden /> Take a ready crowd
            </button>
          </div>
          <Missions projectId={props.projectId} />
        </div>
      ) : (
        <Person key={id} {...props} id={id} voice={list.voice} people={people} />
      )}
      <CrowdDialog dialog={crowds} open={crowding} projectId={props.projectId} people={list.people} onClose={() => setCrowding(false)} onAdded={load} />
      <NewPerson
        dialog={dialog}
        list={list}
        words={props.minds.length > 0}
        create={async (name, from, ask) => {
          await castApi.create(props.projectId, name, from, ask && mind ? { ask, ...askOf(mind) } : undefined);
          await load();
          choose(name);
        }}
      />
    </>
  );
}

function Person(props: CastProps & {
  id: string;
  voice: CastList["voice"];
  people: ReactNode;
}) {
  const cast = useCast(props.projectId, props.id, props.notify);
  const { recipe, state } = cast;
  const words = useWords({
    ...props,
    work: async (ask, mind) => {
      await cast.after(() => castApi.draw(props.projectId, props.id, ask, mind));
    },
  });
  // Somebody who is being drawn comes to the stage alone, to be seen while they take shape.
  const drawn = atWork(state?.drawing);
  useEffect(() => {
    if (drawn && state?.status === "closed") void cast.run("open");
  }, [drawn]);
  const store = `zoawu.cast.${props.projectId}.${props.id}`;
  const [part, setPart] = useState<PartId>("face");
  const [eyeline, setEyeline] = useState<Eyeline>();
  const [detail, setDetail] = useState<Detail>("high");
  const [stage, setStage] = useState({ width: 0, height: 0, free: 0 });
  const [spot, setSpot] = useState<number | null>(null);
  const [region, setRegion] = useState<Region>("cheeks");
  const [both, setBoth] = useState(true);
  const [take, setTake] = useState<string>();
  /** The card that a shot was opened from, and goes back to. */
  const [card, setCard] = useState<DOMRect>();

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

  if (!recipe || !eyeline) return <Loading what="Opens this person" />;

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
    cast.change({ ...recipe, shots: [...recipe.shots, { ...viewOf(recipe, eyeline, pictureSize({ width: stage.free, height: stage.height }, 2)), name, settle: 60 }] });
    setTake(name);
    void cast.order({ make: name });
  }

  const sheet = (
    <>
      <Tabs name="part" label="Part" tabs={PARTS} value={part} onChange={showPart} />
      <div className="scroll part" role="tabpanel" id="part" aria-labelledby={`part-${part}`} key={part}>
        <Part {...partProps} />
      </div>
    </>
  );
  return (
    <Workspace
      name="cast"
      sheets={[{ id: "person", label: "Person", side: "right", width: 364, children: sheet }]}
      shelf={
        <Shots
          cast={cast}
          projectId={props.projectId}
          id={props.id}
          chosen={take}
          onChoose={(name, from) => {
            setCard(from);
            setTake(name);
          }}
          onKeep={keepView}
          onRemove={(name) => {
            cast.change({ ...recipe, shots: recipe.shots.filter((s) => s.name !== name) });
            if (take === name) setTake(undefined);
          }}
          canKeep={state?.status === "ready"}
        />
      }
    >
      <Stage
        {...{ cast, words, eyeline, setEyeline, detail, setDetail, setStage, spot, setSpot, both, part, card }}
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
    </Workspace>
  );
}

// ---------------------------------------------------------------- the stage

type Lens = "bearing" | "height" | "tall" | "aim";
const TALL = [5, 260] as const;

/** The camera as a thing with weight: it follows the hand, glides on when it is let go, and travels instead of cutting. */
function useCamera(eyeline: Eyeline, setEyeline: (next: Eyeline) => void) {
  const now = useRef({ eyeline, setEyeline });
  now.current = { eyeline, setEyeline };
  const springs = useRef<Springs<Lens>>(undefined);
  springs.current ??= new Springs({ bearing: 0, height: 0, tall: 40, aim: 0 }, (v) => {
    now.current.setEyeline({ ...now.current.eyeline, ...v, bearing: ((((v.bearing + 180) % 360) + 360) % 360) - 180 });
  });
  useEffect(() => () => springs.current?.stop(), []);
  const s = springs.current;
  /** Where it stands on screen, also when it is on its way. */
  const take = () => {
    s.stop();
    const { bearing, height, tall, aim } = now.current.eyeline;
    s.value = { bearing, height, tall, aim };
    return s.value;
  };
  return {
    take,
    at: () => s.value,
    set: (v: Partial<Record<Lens, number>>) => s.set(v),
    glide: (v: Partial<Record<Lens, number>>, feel?: Parameters<typeof s.to>[1]) => s.to(v, feel),
    /** The short way around. */
    travel(to: Partial<Record<Lens, number>>, response = 0.6) {
      const from = take();
      const turn = to.bearing === undefined ? {} : { bearing: from.bearing + ((((to.bearing - from.bearing + 180) % 360) + 360) % 360) - 180 };
      s.to({ ...to, ...turn }, { response });
    },
    zoom: (() => {
      let goal = 0;
      let at = 0;
      return (delta: number) => {
        const time = performance.now();
        if (time - at > 250) goal = take().tall;
        at = time;
        goal = clamp(goal * Math.exp(delta * 0.0012), ...TALL);
        s.to({ tall: goal }, { response: 0.22 });
      };
    })(),
  };
}

function Stage(props: {
  cast: CastHandle;
  words: Words;
  projectId: string;
  id: string;
  people: ReactNode;
  eyeline: Eyeline;
  setEyeline: (next: Eyeline) => void;
  detail: Detail;
  setDetail: (next: Detail) => void;
  setStage: (size: { width: number; height: number; free: number }) => void;
  part: PartId;
  spot: number | null;
  setSpot: (spot: number | null) => void;
  both: boolean;
  onPick: (spot: number) => void;
  take: CastShot | undefined;
  card: DOMRect | undefined;
  backToLive: () => void;
  lookFrom: (shot: CastShot) => void;
}) {
  const { cast, words, eyeline, take } = props;
  const { state, recipe } = cast;
  const box = useRef<HTMLDivElement>(null);
  const covered = useRoom();
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [pulling, setPulling] = useState<{ dx: number; dy: number; spot: number }>();
  const [hover, setHover] = useState<number | null>(null);
  /** The framing that the camera is on its way to. */
  const [heading, setHeading] = useState<string>();
  const camera = useRef<ReturnType<typeof useCamera>>(undefined);
  camera.current = useCamera(eyeline, props.setEyeline);
  const status = state?.status ?? "closed";
  const open = status !== "closed" && status !== "opening" && status !== "closing";

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const free = Math.max(200, room.width - Math.abs(covered.left - covered.right) - covered.left - covered.right);
  useEffect(() => {
    if (room.width) props.setStage({ ...room, free });
  }, [room, free]);

  // A wheel listener of React cannot keep the page from scrolling.
  const latest = useRef({ open, take });
  latest.current = { open, take };
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const zoom = (event: WheelEvent) => {
      if (latest.current.take || !latest.current.open) return;
      event.preventDefault();
      setHeading(undefined);
      camera.current?.zoom(event.deltaY);
    };
    element.addEventListener("wheel", zoom, { passive: false });
    return () => element.removeEventListener("wheel", zoom);
  }, []);

  // While a film is made, its newest picture is the live picture. When closed, the last shot stands in.
  const live = open ? state?.picture : undefined;
  const standIn = recipe?.shots.find((s) => !s.film && state?.takes[`${s.name}.png`]);
  const file = live?.file ?? (standIn && `${standIn.name}.png`);
  const shown = useCastPicture(props.projectId, props.id, file, live ? "" : state?.takes[file ?? ""]);
  // What is known about a picture arrives before the picture itself.
  const known = useRef(new Map<string, Picture>()).current;
  if (live && known.get(live.file) !== live) {
    known.set(live.file, live);
    if (known.size > 40) known.delete(known.keys().next().value!);
  }
  const about = open ? known.get(shown?.name ?? "") : undefined;
  const map = about?.spots ? about : undefined;
  const making = status === "working" && live?.quality === "film";

  // Nearer, farther, higher and lower are shown at once by moving the last picture. The next one then fits onto it.
  const was = about?.view && about.quality !== "film" ? eyelineOf({ ...about.view, name: "" } as CastShot) : undefined;
  const early = was && `translateY(${(((eyeline.aim - was.aim) / eyeline.tall) * 100).toFixed(3)}%) scale(${(was.tall / eyeline.tall).toFixed(4)})`;

  const shaping = props.part === "face" || props.part === "skin";
  const nearest = (event: PointerEvent) => {
    const plate = box.current?.querySelector(".plate")?.getBoundingClientRect();
    if (!map || !shaping || !plate) return null;
    return spotAt(map, (event.clientX - plate.left) / plate.width, (event.clientY - plate.top) / plate.height);
  };

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!open || take || event.button !== 0) return;
    const element = event.currentTarget;
    const spot = nearest(event);
    if (spot !== null) {
      props.setSpot(spot);
      props.onPick(spot);
    }
    const from = { ...camera.current!.take() };
    setHeading(undefined);
    if (spot !== null && map && props.part === "face") {
      element.dataset.held = "pull";
      let last = { dx: 0, dy: 0, spot };
      setPulling(last);
      hold(event, element, {
        move: (dx, dy) => setPulling((last = { dx, dy, spot })),
        end: () => {
          const by = pull(map, last.dx / room.width, last.dy / room.height);
          const now = cast.recipe;
          if (now) cast.change({ ...now, face: { ...now.face, sculpt: sculptBoth(now.face?.sculpt ?? [], state?.landmarks ?? [], spot, { by }, props.both) } });
        },
        over: () => {
          delete element.dataset.held;
          setPulling(undefined);
        },
      });
      return;
    }
    element.dataset.held = "orbit";
    const top = from.tall * 1.5;
    hold(event, element, {
      move: (dx, dy) => camera.current!.set({ bearing: from.bearing - dx * 0.35, height: held(from.height + dy * from.tall * 0.004, -top, top, from.tall * 0.4) }),
      end: ({ x, y }) => {
        const speed = { bearing: -x * 0.35, height: y * from.tall * 0.004 };
        const { bearing, height } = camera.current!.at();
        camera.current!.glide(
          { bearing: bearing + project(speed.bearing, 0.994), height: clamp(height + project(speed.height), -top, top) },
          { velocity: speed, response: 0.7 },
        );
      },
      over: () => delete element.dataset.held,
    });
  }
  function key(event: KeyboardEvent) {
    const turn = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[event.key];
    if (!turn || take || !open) return;
    event.preventDefault();
    const { bearing, height, tall } = eyeline;
    camera.current!.travel({ bearing: bearing + turn[0]!, height: clamp(height + turn[1]! * tall, -tall * 1.5, tall * 1.5) }, 0.3);
  }

  const drawing = atWork(state?.drawing);
  const said = state?.drawing?.said;
  const hush = () => cast.after(() => castApi.hush(props.projectId, props.id));
  const says: Waited | undefined =
    drawing ? drawingWait(state!.drawing!, `${nameOfTool(words.minds, state!.drawing!.by)} works on ${props.id}`)
    : state?.recording ? (state.recording_waits ? { what: "The recording waits its turn", note: "The computer does something else first" } : { what: "Records the line", usual: 30 })
    : status === "opening" ? { what: "Opens Unreal in the background", usual: 60, note: `Then ${props.id} comes to the stage` }
    : status === "closing" ? { what: `Puts ${props.id} away`, usual: 10 }
    : status === "working" ? (live?.of && making ? { what: `Films ${state?.part}`, of: live.of, note: `Picture ${live.of[0]} of ${live.of[1]}` } : { what: WORK[state?.part ?? ""] ?? `Photographs ${state?.part ?? ""}`, usual: 30 })
    : state?.coming?.length ? { what: "Finer skin is on its way", note: "You can go on meanwhile" }
    : undefined;
  const failure = status === "failed" ? state?.log?.at(-1)?.trim().split("\n").at(-1) : (state?.problem ?? state?.drawing?.problem);
  const framing = FRAMINGS.find(([, , f]) => Math.abs(f.tall - eyeline.tall) < 0.5 && Math.abs(f.aim - eyeline.aim) < 0.5)?.[0] ?? heading ?? "";

  return (
    <section className="stage dark" aria-label="Stage">
      <div
        ref={box}
        className="backdrop picture"
        data-over={hover !== null && props.part === "face" ? "spot" : undefined}
        data-idle={!about || undefined}
        tabIndex={open && !take ? 0 : -1}
        role="application"
        aria-label={`Live picture of ${props.id}. Arrow keys turn the camera.`}
        onPointerDown={down}
        onPointerMove={(e) => e.buttons === 0 && setHover(nearest(e))}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={() => props.setSpot(null)}
        onKeyDown={key}
      >
        {shown && (
          <div className="plate" style={{ transform: early }}>
            <img src={shown.url} alt="" draggable={false} />
            {map && !take && props.part === "face" && <Spots map={map} room={room} hover={hover} chosen={props.spot} drag={pulling} />}
          </div>
        )}
      </div>

      <div className="stage-left">
        {props.people}
        <div className="capsule glass">
          <button type="button" className="btn icon" aria-label="Undo" title="Undo" disabled={!cast.undo} onClick={cast.undo}>
            <ArrowUUpLeft aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Redo" title="Redo" disabled={!cast.redo} onClick={cast.redo}>
            <ArrowUUpRight aria-hidden />
          </button>
          {status !== "closed" && status !== "closing" && (
            <button type="button" className="btn icon" aria-label="Close the editor" title="Close the editor" onClick={() => void cast.run("close")}>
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
            {!drawing && making && (
              <button type="button" className="btn" onClick={() => void cast.order({ stop: state?.part ?? "" })}>
                <Stop aria-hidden weight="fill" /> Stop
              </button>
            )}
            {!drawing && !making && state?.recording && (
              <button type="button" className="btn" onClick={() => void cast.run("hush")}>
                <Stop aria-hidden weight="fill" /> Stop
              </button>
            )}
            {!says && status === "failed" && cast.undo && (
              <button type="button" className="btn" onClick={cast.undo}>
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

      {status === "closed" && !take && (
        <div className="stage-ask">
          <button type="button" className="btn primary big" onClick={() => void cast.run("open")}>
            Bring {props.id} to the stage
          </button>
          <p>
            <Sign of="unreal" /> Unreal opens in the background, without a window.
          </p>
        </div>
      )}

      {open && !take && (
        <div className="stage-bar glass say upper">
          <Say words={words} what={props.id} hint="Say what should change: ten years older, heavier, grey at the temples" />
        </div>
      )}
      {open && !take && (
        <div className="stage-bar glass">
          <Segments
            label="Framing"
            options={FRAMINGS.map(([f, label]) => [f, label] as const)}
            value={framing as (typeof FRAMINGS)[number][0]}
            onChange={(f) => {
              setHeading(f);
              camera.current!.travel({ height: 0, ...FRAMINGS.find(([x]) => x === f)![2] });
            }}
          />
          <button type="button" className="btn icon" aria-label="Camera to the front" title="Camera to the front" onClick={() => camera.current!.travel({ bearing: 0, height: 0 })}>
            <ArrowsInSimple aria-hidden />
          </button>
          <select name="lens" aria-label="Lens" value={eyeline.lens} onChange={(e) => props.setEyeline({ ...eyeline, lens: Number(e.target.value) })}>
            {[...new Set([...LENSES, eyeline.lens])].sort((a, b) => a - b).map((l) => (
              <option key={l} value={l}>
                {l} mm
              </option>
            ))}
          </select>
          <Segments label="Detail" options={DETAILS.map(([d, label]) => [d, label] as const)} value={props.detail} onChange={props.setDetail} />
        </div>
      )}

      {take && (
        <Take
          key={take.name}
          shot={take}
          projectId={props.projectId}
          id={props.id}
          made={state?.takes[`${take.name}.${take.film ? "mp4" : "png"}`]}
          newest={making && state?.part === take.name ? shown?.url : undefined}
          from={props.card}
          onClose={props.backToLive}
          tools={
            <>
              <button type="button" className="btn" onClick={() => props.lookFrom(take)}>
                <VideoCamera aria-hidden /> Look from here
              </button>
              <button type="button" className="btn" disabled={status !== "ready"} onClick={() => void cast.order({ make: take.name })}>
                <ArrowClockwise aria-hidden /> Make again
              </button>
              <button
                type="button"
                className="btn icon"
                aria-label={`Remove ${take.name}`}
                title="Remove"
                onClick={() => {
                  if (recipe) cast.change({ ...recipe, shots: recipe.shots.filter((s) => s.name !== take.name) });
                  props.backToLive();
                }}
              >
                <Trash aria-hidden />
              </button>
            </>
          }
        />
      )}
    </section>
  );
}

/** A shot grows out of its card and goes back into it. It can be taken and thrown away at any moment of that. */
function Take(props: {
  shot: CastShot;
  projectId: string;
  id: string;
  made: number | undefined;
  newest: string | undefined;
  from: DOMRect | undefined;
  onClose: () => void;
  tools: ReactNode;
}) {
  const { shot, made } = props;
  const url = useCastFile(props.projectId, props.id, made ? `${shot.name}.${shot.film ? "mp4" : "png"}` : undefined, made);
  const layer = useRef<HTMLDivElement>(null);
  const plate = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const close = useRef(props.onClose);
  close.current = props.onClose;

  const springs = useRef<Springs<"open" | "x" | "y">>(undefined);
  springs.current ??= new Springs({ open: 0, x: 0, y: 0 }, ({ open, x, y }, resting) => {
    const element = plate.current;
    if (!element || !layer.current) return;
    const { offsetWidth: w, offsetHeight: h } = element;
    const home = layer.current.getBoundingClientRect();
    const from = props.from ?? new DOMRect(home.left + home.width / 2, home.top + home.height, 90, 60);
    const small = from.width / w;
    const dx = from.left + from.width / 2 - (home.left + element.offsetLeft + w / 2);
    const dy = from.top + from.height / 2 - (home.top + element.offsetTop + h / 2);
    const away = 1 - Math.min(0.35, Math.hypot(x, y) / 1400);
    const scale = (small + (1 - small) * open) * away;
    element.style.transform = `translate(${dx * (1 - open) + x}px, ${dy * (1 - open) + y}px) scale(${scale})`;
    element.style.opacity = String(clamp(open * 3, 0, 1));
    layer.current.style.setProperty("--dim", String(clamp(open, 0, 1) * (away * 2 - 1)));
    if (resting && open < 0.01) close.current();
  }, { open: 0.004, x: 0.5, y: 0.5 });
  const s = springs.current;
  useLayoutEffect(() => {
    s.set({ open: 0 });
    s.to({ open: 1 }, { response: 0.42 });
    return () => s.stop();
  }, []);
  const back = (velocity: { x: number; y: number } = { x: 0, y: 0 }) => {
    if (calm()) return close.current();
    s.to({ open: 0, x: 0, y: 0 }, { velocity, response: 0.38, damping: velocity.x || velocity.y ? 0.9 : 1 });
  };
  useEffect(() => {
    const leave = (event: globalThis.KeyboardEvent) => event.key === "Escape" && back();
    addEventListener("keydown", leave);
    return () => removeEventListener("keydown", leave);
  }, []);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    s.stop();
    const { x, y } = s.value;
    hold(event, event.currentTarget, {
      move: (dx, dy) => s.set({ x: x + dx, y: y + dy }),
      end: (speed) => {
        const reach = Math.hypot(s.value.x + project(speed.x), s.value.y + project(speed.y));
        if (reach > 170) back(speed);
        else s.to({ open: 1, x: 0, y: 0 }, { velocity: speed, damping: 0.82, response: 0.36 });
      },
      tap: () => {
        s.to({ open: 1, x: 0, y: 0 });
        if (video.current) void (video.current.paused ? video.current.play() : video.current.pause());
      },
    }, 6);
  }
  const seconds = shot.film?.seconds ?? 0;
  return (
    <div ref={layer} className="take" role="dialog" aria-label={shot.name}>
      <div ref={plate} className="take-plate" style={{ ["--aspect" as string]: shot.size[0] / shot.size[1] }} onPointerDown={down}>
        {props.newest ? (
          <img src={props.newest} alt="" draggable={false} />
        ) : !url ? (
          <span className="thumb-empty">{shot.film ? <FilmSlate aria-hidden /> : <Camera aria-hidden />}</span>
        ) : shot.film ? (
          <video
            ref={video}
            src={url}
            autoPlay
            loop
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          />
        ) : (
          <img src={url} alt="" draggable={false} />
        )}
      </div>
      <div className="stage-bar glass">
        <strong>{shot.name}</strong>
        {shot.film && url && !props.newest && (
          <Playhead
            playing={playing}
            onPlay={() => void (video.current?.paused ? video.current.play() : video.current?.pause())}
            time={time}
            seconds={seconds}
            onSeek={(t) => {
              if (video.current) video.current.currentTime = t;
              setTime(t);
            }}
          />
        )}
        {props.tools}
        <button type="button" className="btn icon" aria-label="Back to live" title="Back to live" onClick={() => back()}>
          <X aria-hidden />
        </button>
      </div>
    </div>
  );
}

function Spots(props: {
  map: Picture;
  room: { width: number; height: number };
  hover: number | null;
  chosen: number | null;
  drag: { dx: number; dy: number; spot: number } | undefined;
}) {
  const { width, height } = props.room;
  const spots = props.map.spots ?? [];
  const depths = spots.flatMap((s) => (s ? [s[2]] : [])).sort((a, b) => a - b);
  const middle = depths[Math.floor(depths.length / 2)] ?? 0;
  return (
    <svg className="spots" viewBox={`0 0 ${width} ${height}`} aria-hidden>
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

function Shots(props: {
  cast: CastHandle;
  projectId: string;
  id: string;
  chosen: string | undefined;
  onChoose: (name: string, from: DOMRect) => void;
  onKeep: () => void;
  onRemove: (name: string) => void;
  canKeep: boolean;
}) {
  const { recipe, state } = props.cast;
  return (
    <section className="shots" aria-label="Shots">
      <button type="button" className="keep glass" disabled={!props.canKeep} title="Keep this view as a shot" onClick={props.onKeep}>
        <Camera aria-hidden weight="fill" />
        Keep view
      </button>
      <ul>
        {recipe?.shots.toReversed().map((shot) => (
          <li
            key={shot.name}
            {...menu(shot.name, () => [
              { label: "Make again", icon: ArrowClockwise, off: state?.status !== "ready", do: () => void props.cast.order({ make: shot.name }) },
              { label: "Remove", icon: Trash, removes: true, do: () => props.onRemove(shot.name) },
            ])}
          >
            <button type="button" aria-pressed={props.chosen === shot.name} onClick={(e) => props.onChoose(shot.name, e.currentTarget.getBoundingClientRect())}>
              <Still projectId={props.projectId} id={props.id} shot={shot} made={state?.takes[`${shot.name}.${shot.film ? "mp4" : "png"}`]} />
              <span>
                {shot.film && <Play aria-hidden weight="fill" />}
                {shot.name}
              </span>
            </button>
            <button type="button" className="btn icon off" aria-label={`Remove ${shot.name}`} title="Remove" onClick={() => props.onRemove(shot.name)}>
              <X aria-hidden />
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
  /** Is there somebody who can make a person from words? */
  words: boolean;
  create: (name: string, from?: string, ask?: string) => Promise<void>;
}) {
  const [error, setError] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = idOf(String(values.get("name")));
    try {
      await props.create(name, String(values.get("from")) || undefined, String(values.get("ask") ?? "").trim());
      form.reset();
      setError(undefined);
      props.dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <dialog ref={props.dialog} className="glass" aria-labelledby="new-person">
      <form onSubmit={(e) => void submit(e)}>
        <h2 id="new-person">New person</h2>
        <label className="field">
          <span>Name</span>
          <input name="name" required maxLength={40} autoComplete="off" placeholder="night-guard" />
        </label>
        {props.words && (
          <label className="field">
            <span>Who they are</span>
            <textarea name="ask" rows={3} maxLength={2000} placeholder="A dock worker in her fifties, from Turkey, sunburnt, broad shoulders, grey streaks in black hair." />
            <small>Leave it empty to start with a plain person.</small>
          </label>
        )}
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
