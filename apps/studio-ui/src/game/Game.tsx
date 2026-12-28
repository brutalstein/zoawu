import { LANGUAGE_NAMES, type ForgeKit, type GamePlan, type PlanIdea } from "@zoawu/contracts";
import {
  ambienceFile,
  assemblePlan,
  addGoal,
  cameraProblems,
  draftPlan,
  filmScene,
  follow,
  GOAL_KINDS,
  goalText,
  ideaOf,
  languagesOf,
  layOut,
  LANGUAGES,
  planSteps,
  removeGoal,
  sceneTiming,
  scriptProblems,
  SIGNAL_BELOW,
  withScript,
  type Draft,
} from "@zoawu/core/studio";
import { MapTrifold, Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { studioApi, type GddItem } from "../shared/api";
import { clamp } from "../shared/eyeline";
import { menu } from "../shared/Menu";
import { hold, Springs } from "../shared/motion";
import { Segments, Slider, WARMTH } from "../shared/parts";
import { ScriptEditor, ScriptPanel, type Selected } from "./Script";
import { Workspace } from "../shared/Workspace";
import { SignPicker } from "../shared/Sign";
import { Wait } from "../shared/Wait";

const SIDES = [6, 8, 10, 12, 14] as const;
const PROP_KITS = ["supply_crate", "fuel_barrel", "valve_pipe", "power_terminal", "bulkhead_light"];
const COLORS = { wall: "Walls", accent: "Lamps", signal: "Done light", background: "Darkness" } as const;
const AMBIENCES: Array<[PlanIdea["ambience"], string]> = [
  ["station", "Ventilation hum"],
  ["machines", "Heavy machines"],
  ["water", "Water and hull"],
  ["wind", "Wind"],
  ["none", "None"],
];
const FIELDS: Partial<Record<keyof PlanIdea, string>> = {
  title: "title",
  genre: "genre",
  language: "language",
  objectives: "goals",
  props: "other objects",
  door: "door",
  room_m: "room size",
  time_limit_s: "time limit",
  colors: "colors",
  brightness: "brightness",
  lighting_kelvin: "light warmth",
  ambience: "background sound",
  script: "script",
};

interface Work extends Draft {
  brief: string;
  /** The plan as it was read, with translations that match. */
  drafted?: PlanIdea;
}

const VIEWS = [
  ["room", "Room"],
  ["script", "Script"],
] as const;

/** The unapproved draft survives a reload or a visit to another screen. */
const draftKey = (projectId: string) => `zoawu.draft.${projectId}`;
function startingWork(projectId: string, gdd: GddItem | null): Work | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey(projectId)) ?? "null") as Work | null;
    if (saved?.idea) return { ...saved, idea: withScript(saved.idea) as PlanIdea };
  } catch {
    // unreadable, start over
  }
  return gdd?.plan ? { brief: gdd.brief ?? "", idea: ideaOf(gdd.plan), notes: [], missing: [] } : undefined;
}

const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
  );
const looks = (plan: GamePlan) =>
  new Map([plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props].map((a) => [a.asset_id, sorted(a.forge)]));

export function Game(props: {
  projectId: string;
  projectName: string;
  gdd: GddItem | null;
  /** What the person wrote when the game was begun. */
  startBrief: string | null;
  minds: ReadonlyArray<readonly [id: string, name: string]>;
  /** The reader of this game's tool set. */
  picked: string | undefined;
  kits: ForgeKit[];
  onApproved: () => Promise<void>;
}) {
  const { projectId, gdd, kits } = props;
  const [work, setWork] = useState(() => startingWork(projectId, gdd));
  const [brief, setBrief] = useState(work?.brief ?? props.startBrief ?? "");
  /** Everybody who can read a brief right now: `zoawu`, `claude`, or `ollama/<model>`. */
  const readers = [...props.minds, ["zoawu", "Built-in rules"] as const];
  const [asked, setReader] = useState<string>();
  const reader = readers.find(([id]) => id === asked)?.[0] ?? readers.find(([id]) => id.split("/")[0] === props.picked)?.[0] ?? "zoawu";
  const [busy, setBusy] = useState<"reading" | "saving">();
  const [error, setError] = useState<string>();
  const [view, setView] = useState<"room" | "script">("room");
  const [selected, setSelected] = useState<Selected>({ scene: "intro", line: "l1" });
  const idea = work?.idea;

  function update(next: Work) {
    setWork(next);
    localStorage.setItem(draftKey(projectId), JSON.stringify(next));
  }

  const built = useMemo(() => {
    if (!idea) return undefined;
    const plan = assemblePlan(idea, kits);
    const { level, problems } = layOut(plan, kits);
    const camera = idea.script.scenes.flatMap((scene) => {
      const path = problems.length ? undefined : filmScene(scene, sceneTiming(scene, languagesOf(idea), level), level);
      return path ? cameraProblems(level, path) : [];
    });
    return { plan, level, problems: [...problems, ...scriptProblems(idea), ...camera] };
  }, [idea, kits]);

  const approved = gdd?.plan;
  const changed =
    built && approved
      ? (Object.keys(FIELDS) as Array<keyof PlanIdea>)
          .filter((key) => sorted(ideaOf(built.plan)[key]) !== sorted(ideaOf(approved)[key]))
          .map((key) => FIELDS[key])
      : [];
  const newLooks = built ? looks(built.plan) : new Map<string, string>();
  const oldLooks = approved ? looks(approved) : new Map<string, string>();
  const kept = [...newLooks].filter(([id, look]) => oldLooks.get(id) === look).length;

  const edit = (change: (idea: PlanIdea) => PlanIdea) => work && update({ ...work, idea: change(work.idea) });
  /** Standard lines of the script follow the goals and the time limit. */
  const patch = (change: Partial<PlanIdea>) => edit((now) => follow(now, { ...now, ...change }));

  async function read(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setBusy("reading");
    try {
      const [tool = "", model] = reader.split(/\/(.*)/);
      const draft = tool === "zoawu" ? draftPlan(brief, kits, props.projectName) : await studioApi.draftPlan(projectId, brief, { tool, model });
      update({ brief, ...draft, drafted: draft.idea });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(undefined);
    }
  }

  async function approve(event: FormEvent) {
    event.preventDefault();
    if (!work) return;
    setError(undefined);
    setBusy("saving");
    try {
      await studioApi.approvePlan(projectId, work.brief || work.idea.title, work.idea);
      localStorage.removeItem(draftKey(projectId));
      await props.onApproved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(undefined);
    }
  }

  const briefSheet = (
    <>
        <form id="brief" className="scroll" onSubmit={(e) => void read(e)}>
          <label className="field">
            <strong>What is the game?</strong>
            <textarea
              name="brief"
              required
              minLength={3}
              maxLength={4000}
              rows={9}
              value={brief}
              placeholder="A flooded submarine has lost power. Turn two valves, restart the power and escape through the rusty red door within 3 minutes…"
              onChange={(e) => setBrief(e.target.value)}
            />
            <small>English or Turkish. The place, goals, objects, colors, room size and time limit are read from it.</small>
          </label>
          {readers.length > 1 && (
            <div className="field">
              <span>Read it with</span>
              <SignPicker label="Read it with" options={readers.map(([id, name]) => ({ id, name }))} value={reader} onChange={setReader} />
              <small>{reader === "zoawu" ? "Works offline and gives the same plan every time." : "Takes about half a minute."}</small>
            </div>
          )}
          {work && work.missing.length > 0 && (
            <div className="found">
              <h2>Not in this game</h2>
              <p className="hint">The brief asks for these, and Zoawu cannot build them yet:</p>
              <ul>
                {work.missing.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {work && work.notes.length > 0 && (
            <div className="found">
              <h2>Assumed</h2>
              <ul>
                {work.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
          {!work && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setBrief(SIGNAL_BELOW.brief);
                update({ ...SIGNAL_BELOW, drafted: SIGNAL_BELOW.idea, notes: [], missing: [] });
              }}
            >
              Use the sample, Signal Below
            </button>
          )}
        </form>
        <div className="sheet-foot">
          <button type="submit" form="brief" className={`btn big${idea ? "" : " primary"}`} disabled={busy !== undefined}>
            {busy === "reading" ? "Reading…" : idea ? "Plan again" : "Make a plan"}
          </button>
          {busy === "reading" ? <Wait what="Reads your brief and writes the plan" usual={60} note="Then you see the plan and can change it" /> : idea && <p className="hint">Replaces your edits to the plan.</p>}
        </div>
    </>
  );
  const planSheet = (
    <>
        {idea && built ? (
          <>
            <form id="plan" className="scroll" onSubmit={(e) => void approve(e)}>
              {view === "room" ? (
                <PlanFields idea={idea} kits={kits} patch={patch} edit={edit} />
              ) : (
                <ScriptPanel
                  idea={idea}
                  built={built}
                  kits={kits}
                  selected={selected}
                  onChange={(script) => patch({ script })}
                  onLanguage={(language) => patch({ language })}
                />
              )}
            </form>
            <div className="sheet-foot">
              {[...built.problems, ...(error ? [error] : [])].map((problem) => (
                <p key={problem} className="hint bad" role="alert">
                  {problem}
                </p>
              ))}
              <button
                type="submit"
                form={view === "script" ? "script" : "plan"}
                className="btn primary big"
                disabled={busy !== undefined || built.problems.length > 0 || (approved !== undefined && changed.length === 0)}
              >
                {busy === "saving" ? "Saving…" : approved ? "Approve changes" : "Approve plan"}
              </button>
              <p className="hint">
                {!approved
                  ? `Adds ${planSteps(built.plan, kits).length} steps to the pipeline. Nothing runs yet.`
                  : changed.length === 0
                    ? `This is the approved plan, revision ${gdd?.gdd_revision}.`
                    : `Changed: ${changed.join(", ")}. ${kept} of ${newLooks.size} props stay as they are.`}
              </p>
            </div>
          </>
        ) : (
          <div className="scroll">
            <p className="hint">{error ?? "Write a brief and make a plan. You can change every part of it before anything is built."}</p>
          </div>
        )}
    </>
  );
  return (
    <Workspace
      name="game"
      sheets={[
        { id: "brief", label: "Brief", side: "left", width: 332, children: briefSheet },
        { id: "plan", label: view === "room" ? "Plan" : "Voices", side: "right", width: 372, children: planSheet },
      ]}
    >
      <section className="stage quiet" aria-label={view === "room" ? "Floor plan" : "Script"}>
        {idea && (
          <div className="view-switch">
            <Segments label="Show" options={VIEWS} value={view} onChange={setView} />
          </div>
        )}
        {idea && built && view === "script" ? (
          <form id="script" className="reading" onSubmit={(e) => void approve(e)}>
            <ScriptEditor
              idea={idea}
              level={built.level}
              base={approved ? ideaOf(approved) : work.drafted}
              onChange={(script) => patch({ script })}
              selected={selected}
              onSelect={setSelected}
            />
          </form>
        ) : built && idea ? (
          <>
            <div className="stage-title">
              <h1>{idea.title}</h1>
              <p>
                {idea.genre}, {idea.room_m.join(" × ")} m
                {idea.time_limit_s > 0 && `, ${Math.floor(idea.time_limit_s / 60)}:${String(idea.time_limit_s % 60).padStart(2, "0")} to escape`}
              </p>
            </div>
            <FloorPlan plan={built.plan} level={built.level} kits={kits} resize={(room_m) => patch({ room_m })} />
          </>
        ) : (
          <div className="stage-empty free">
            <MapTrifold aria-hidden />
            <p>Your floor plan appears here, with the path the player has to walk.</p>
          </div>
        )}
      </section>
    </Workspace>
  );
}

function PlanFields({
  idea,
  kits,
  patch,
  edit,
}: {
  idea: PlanIdea;
  kits: ForgeKit[];
  patch: (change: Partial<PlanIdea>) => void;
  edit: (change: (idea: PlanIdea) => PlanIdea) => void;
}) {
  type Goal = PlanIdea["objectives"][number];
  type Prop = PlanIdea["props"][number];
  const kitOf = (id: string) => kits.find((k) => k.id === id);

  const setGoal = (index: number, change: Partial<Goal>) =>
    patch({ objectives: idea.objectives.map((g, i) => (i === index ? { ...g, ...change } : g)) });
  const addAnother = () => {
    const kind = GOAL_KINDS.find((k) => !idea.objectives.some((g) => g.forge.kit === k.kit)) ?? GOAL_KINDS[0]!;
    edit((now) => addGoal(now, kind.kit, kind.action));
  };
  const setProp = (index: number, change: Partial<Prop>) =>
    patch({ props: idea.props.map((p, i) => (i === index ? { ...p, ...change } : p)) });

  return (
    <>
      <fieldset>
        <label className="field">
          <span>Title</span>
          <input name="title" required maxLength={60} autoComplete="off" value={idea.title} onChange={(e) => patch({ title: e.target.value })} />
        </label>
        <label className="field">
          <span>Genre</span>
          <input name="genre" required maxLength={80} autoComplete="off" value={idea.genre} onChange={(e) => patch({ genre: e.target.value })} />
        </label>
      </fieldset>

      <fieldset>
        <legend>Goals that open the door</legend>
        {idea.objectives.map((goal, i) => (
          <div
            key={i}
            className="item"
            {...menu(`Goal ${i + 1}`, () => [{ label: "Remove", icon: Trash, removes: true, off: idea.objectives.length === 1, do: () => edit((now) => removeGoal(now, goal.id)) }])}
          >
            <span className="item-number" aria-hidden>
              {i + 1}
            </span>
            <select
              aria-label={`Goal ${i + 1}, what to do`}
              value={`${goal.forge.kit}:${goal.action}`}
              onChange={(e) => {
                const [kit, action] = e.target.value.split(":") as [string, Goal["action"]];
                setGoal(i, { action, forge: kit === goal.forge.kit ? goal.forge : { kit } });
              }}
            >
              {GOAL_KINDS.map(({ kit, action }) => (
                <option key={`${kit}:${action}`} value={`${kit}:${action}`}>
                  {goalText(kit, action, 1)?.label.en}
                </option>
              ))}
            </select>
            <ItemTools
              name={`goal ${i + 1}`}
              kit={kitOf(goal.forge.kit)}
              item={goal}
              onChange={(change) => setGoal(i, change)}
              onRemove={idea.objectives.length > 1 ? () => edit((now) => removeGoal(now, goal.id)) : undefined}
            />
            {[idea.language, ...LANGUAGES.filter((l) => l !== idea.language)].map((language) => (
              <label key={language} className="field wide">
                <span>On-screen goal, {LANGUAGE_NAMES[language]}</span>
                <input
                  required={language === idea.language}
                  maxLength={60}
                  autoComplete="off"
                  lang={language}
                  value={goal.label[language] ?? ""}
                  onChange={(e) => setGoal(i, { label: { ...goal.label, [language]: e.target.value.trim() ? e.target.value : undefined } })}
                />
              </label>
            ))}
          </div>
        ))}
        {idea.objectives.length < 5 && (
          <button type="button" className="btn" onClick={addAnother}>
            <Plus aria-hidden /> Add a goal
          </button>
        )}
      </fieldset>

      <fieldset>
        <legend>Other objects</legend>
        {idea.props.map((prop, i) => (
          <div key={i} className="item" {...menu(kitOf(prop.forge.kit)?.label ?? `Object ${i + 1}`, () => [{ label: "Remove", icon: Trash, removes: true, do: () => patch({ props: idea.props.filter((_, n) => n !== i) }) }])}>
            <select aria-label={`Object ${i + 1}`} value={prop.forge.kit} onChange={(e) => setProp(i, { forge: { kit: e.target.value } })}>
              {PROP_KITS.map((id) => (
                <option key={id} value={id}>
                  {kitOf(id)?.label ?? id}
                </option>
              ))}
            </select>
            <ItemTools
              name={`object ${i + 1}`}
              kit={kitOf(prop.forge.kit)}
              item={prop}
              onChange={(change) => setProp(i, change)}
              onRemove={() => patch({ props: idea.props.filter((_, n) => n !== i) })}
            />
          </div>
        ))}
        {idea.props.length < 8 && (
          <button type="button" className="btn" onClick={() => patch({ props: [...idea.props, { forge: { kit: "supply_crate" }, count: 1 }] })}>
            <Plus aria-hidden /> Add an object
          </button>
        )}
      </fieldset>

      <fieldset>
        <legend>Room</legend>
        <div className="pair">
          {(["Width", "Depth"] as const).map((name, axis) => (
            <label key={name} className="field">
              <span>{name}</span>
              <select
                value={idea.room_m[axis]}
                onChange={(e) => {
                  const room_m = [...idea.room_m] as PlanIdea["room_m"];
                  room_m[axis] = Number(e.target.value) as (typeof SIDES)[number];
                  patch({ room_m });
                }}
              >
                {SIDES.map((side) => (
                  <option key={side} value={side}>
                    {side} m
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <label className="field">
          <span>Time limit</span>
          <select value={idea.time_limit_s} onChange={(e) => patch({ time_limit_s: Number(e.target.value) })}>
            {[...new Set([0, 60, 120, 180, 300, 600, idea.time_limit_s])]
              .sort((a, b) => a - b)
              .map((s) => (
                <option key={s} value={s}>
                  {s === 0 ? "None" : s % 60 === 0 ? `${s / 60} min` : `${s} s`}
                </option>
              ))}
          </select>
        </label>
        <div className="item">
          <label className="field sound">
            <span>Background sound</span>
            <select value={idea.ambience} onChange={(e) => patch({ ambience: e.target.value as PlanIdea["ambience"] })}>
              {AMBIENCES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {idea.ambience !== "none" && <Listen key={idea.ambience} ambience={idea.ambience} />}
        </div>
      </fieldset>

      <fieldset>
        <legend>Look</legend>
        <div className="swatches four">
          {(Object.keys(COLORS) as Array<keyof typeof COLORS>).map((key) => (
            <label key={key} className="swatch">
              <input type="color" value={idea.colors[key]} onChange={(e) => patch({ colors: { ...idea.colors, [key]: e.target.value } })} />
              <span>{COLORS[key]}</span>
            </label>
          ))}
        </div>
        <label className="swatch">
          <input
            type="color"
            value={idea.door.paint ?? kitOf("security_door")?.defaults.paint ?? "#3F5563"}
            onChange={(e) => patch({ door: { ...idea.door, paint: e.target.value } })}
          />
          <span>Exit door</span>
        </label>
        <Slider
          label="Brightness"
          min={0.4}
          max={1.6}
          step={0.1}
          value={idea.brightness}
          shown={`${Math.round(idea.brightness * 100)}%`}
          onChange={(v) => patch({ brightness: Math.round(v * 10) / 10 })}
        />
        <Slider
          label="Light temperature"
          min={1800}
          max={12000}
          step={100}
          value={idea.lighting_kelvin}
          shown={`${idea.lighting_kelvin} K`}
          paint={WARMTH}
          onChange={(lighting_kelvin) => patch({ lighting_kelvin })}
        />
      </fieldset>
    </>
  );
}

/** Plays the very sound the game gets: it is worked out here the same way. */
function Listen({ ambience }: { ambience: PlanIdea["ambience"] }) {
  const [playing, setPlaying] = useState<HTMLAudioElement>();
  useEffect(
    () => () => {
      if (!playing) return;
      playing.pause();
      URL.revokeObjectURL(playing.src);
    },
    [playing],
  );
  function toggle() {
    if (playing) return setPlaying(undefined);
    const audio = new Audio(URL.createObjectURL(new Blob([ambienceFile(ambience) as BlobPart], { type: "audio/wav" })));
    audio.loop = true;
    void audio.play();
    setPlaying(audio);
  }
  return (
    <button type="button" className="btn" onClick={toggle}>
      {playing ? <Stop aria-hidden /> : <Play aria-hidden />} {playing ? "Stop" : "Listen"}
    </button>
  );
}

function ItemTools(props: {
  name: string;
  kit: ForgeKit | undefined;
  item: PlanIdea["props"][number];
  onChange: (change: { count?: number; forge?: PlanIdea["props"][number]["forge"] }) => void;
  onRemove: (() => void) | undefined;
}) {
  const { name, kit, item, onChange } = props;
  return (
    <div className="item-tools">
      <select aria-label={`How many, ${name}`} value={item.count} onChange={(e) => onChange({ count: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <input
        type="color"
        aria-label={`Color, ${name}`}
        value={item.forge.paint ?? kit?.defaults.paint ?? "#888888"}
        onChange={(e) => onChange({ forge: { ...item.forge, paint: e.target.value } })}
      />
      {props.onRemove && (
        <button type="button" className="btn" aria-label={`Remove ${name}`} onClick={props.onRemove}>
          <Trash aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Top view, exit door up. Drawn from the same layout the engine builds. Its walls can be pulled. */
function FloorPlan(props: {
  plan: GamePlan;
  level: ReturnType<typeof layOut>["level"];
  kits: ForgeKit[];
  resize: (room_m: PlanIdea["room_m"]) => void;
}) {
  const { plan, level, kits } = props;
  const { width: w, depth: d } = level;
  const y = (z: number) => -z;
  const forge = new Map([...plan.objectives, ...plan.props].map((a) => [a.asset_id, a.forge]));
  const paint = (id: string) => forge.get(id)?.paint ?? kits.find((k) => k.id === forge.get(id)?.kit)?.defaults.paint ?? "#888";
  const door = plan.door.forge.paint ?? kits.find((k) => k.id === "security_door")?.defaults.paint;
  const path = [level.spawn, ...level.stops.flatMap((s) => s.route), ...level.exit_route];

  // The page stays as large as it was while a wall is pulled, and fits itself to the room afterwards.
  const paper = useRef<SVGSVGElement>(null);
  const [pulled, setPulled] = useState<[number, number]>();
  const size = useRef<Springs<"w" | "d">>(undefined);
  size.current ??= new Springs({ w, d }, (v) => paper.current?.setAttribute("viewBox", `${-v.w / 2 - 0.9} ${-v.d / 2 - 1.8} ${v.w + 1.8} ${v.d + 2.7}`), 0.002);
  useLayoutEffect(() => size.current!.set(size.current!.value), []);
  useEffect(() => {
    if (!pulled) size.current!.to({ w, d }, { response: 0.5 });
  }, [w, d, pulled]);
  const nearest = (n: number) => SIDES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
  function pull(axis: 0 | 1, event: PointerEvent<SVGElement>) {
    if (event.button !== 0) return;
    const scale = paper.current!.getScreenCTM()!.a;
    const from = [w, d] as [number, number];
    let last = from;
    size.current!.stop();
    hold(event, event.currentTarget, {
      move(dx, dy) {
        // The room grows from its middle, so the wall under the hand moves half of what the room does.
        const now = [...from] as [number, number];
        now[axis] = clamp(from[axis] + (2 * (axis ? dy : dx)) / scale, SIDES[0], SIDES.at(-1)!);
        setPulled(now);
        const next = [...from] as [number, number];
        next[axis] = nearest(now[axis]);
        if (next[axis] !== last[axis]) props.resize((last = next) as PlanIdea["room_m"]);
      },
      over: () => setPulled(undefined),
    });
  }
  return (
    <svg ref={paper} className="floor" role="img" aria-label={describe(level)}>
      <rect x={-1} y={-d / 2 - 1.5} width={2} height={1.5} className="floor-exit" />
      <rect x={-w / 2} y={-d / 2} width={w} height={d} className="floor-room" style={{ stroke: plan.colors.wall }} />
      <rect x={-0.7} y={-d / 2 - 0.12} width={1.4} height={0.24} fill={door} />
      {level.lamps.map((lamp, i) => (
        <circle key={i} cx={lamp.x} cy={y(lamp.z)} r={0.13} fill={plan.colors.accent} />
      ))}
      {level.objects.map((o, i) => (
        <rect
          key={i}
          x={-o.size[0] / 2}
          y={-o.size[1] / 2}
          width={o.size[0]}
          height={o.size[1]}
          rx={0.05}
          fill={paint(o.asset_id)}
          className="floor-object"
          style={{ transform: `translate(${o.x}px, ${y(o.z)}px) rotate(${o.yaw}deg)` }}
        />
      ))}
      <polyline className="floor-path" points={path.map((p) => `${p.x},${y(p.z)}`).join(" ")} />
      <circle cx={level.spawn.x} cy={y(level.spawn.z)} r={0.2} className="floor-player" />
      {level.stops.map((s, i) => {
        const o = level.objects[s.object]!;
        const inward = o.x === 0 ? 0 : -Math.sign(o.x) * (o.size[1] / 2 + 0.34);
        return (
          <g key={i} style={{ transform: `translate(${o.x + inward}px, ${y(o.z)}px)` }} className="floor-goal">
            <circle r={0.27} />
            <text dy={0.12}>{o.goal + 1}</text>
          </g>
        );
      })}
      {pulled && <rect x={-pulled[0] / 2} y={-pulled[1] / 2} width={pulled[0]} height={pulled[1]} className="floor-ghost" />}
      <g className="floor-pull" onPointerDown={(e) => pull(0, e)} style={{ cursor: "ew-resize" }}>
        <title>Pull to make the room wider or narrower</title>
        <rect x={w / 2 - 0.4} y={-d / 2} width={0.8} height={d} />
        <line x1={w / 2 + 0.38} x2={w / 2 + 0.38} y1={-0.6} y2={0.6} />
      </g>
      <g className="floor-pull" onPointerDown={(e) => pull(1, e)} style={{ cursor: "ns-resize" }}>
        <title>Pull to make the room deeper or shallower</title>
        <rect x={-w / 2} y={d / 2 - 0.4} width={w} height={0.8} />
        <line x1={-0.6} x2={0.6} y1={d / 2 + 0.38} y2={d / 2 + 0.38} />
      </g>
    </svg>
  );
}

const describe = (level: ReturnType<typeof layOut>["level"]) =>
  `Room ${level.width} by ${level.depth} meters. The player starts at the bottom, does ${level.stops.length} goals along the side walls, and leaves through the door at the top.`;
