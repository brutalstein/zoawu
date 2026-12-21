import type { ForgeKit, GamePlan, PlanIdea } from "@zoawu/contracts";
import { ambienceFile, assemblePlan, draftPlan, GOAL_KINDS, goalText, ideaOf, layOut, SIGNAL_BELOW, type Draft } from "@zoawu/core/studio";
import { MapTrifold, Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { studioApi, type GddItem, type LocalModel } from "./api";
import { Slider } from "./parts";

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
  intro: "opening line",
  ending: "ending line",
};

interface Work extends Draft {
  brief: string;
}

/** The unapproved draft survives a reload or a visit to another screen. */
const draftKey = (projectId: string) => `zoawu.draft.${projectId}`;
function startingWork(projectId: string, gdd: GddItem | null): Work | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey(projectId)) ?? "null") as Work | null;
    if (saved?.idea) return saved;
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
  kits: ForgeKit[];
  onApproved: () => Promise<void>;
}) {
  const { projectId, gdd, kits } = props;
  const [work, setWork] = useState(() => startingWork(projectId, gdd));
  const [brief, setBrief] = useState(work?.brief ?? "");
  const [models, setModels] = useState<LocalModel[]>([]);
  const [reader, setReader] = useState("");
  const [busy, setBusy] = useState<"reading" | "saving">();
  const [error, setError] = useState<string>();
  const idea = work?.idea;

  useEffect(() => {
    studioApi.localModels().then(
      (r) => setModels(r.models),
      () => undefined, // the built-in reader does not need them
    );
  }, []);
  function update(next: Work) {
    setWork(next);
    localStorage.setItem(draftKey(projectId), JSON.stringify(next));
  }

  const built = useMemo(() => {
    if (!idea) return undefined;
    const plan = assemblePlan(idea, kits);
    return { plan, ...layOut(plan, kits) };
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

  const patch = (change: Partial<PlanIdea>) => work && update({ ...work, idea: { ...work.idea, ...change } });

  async function read(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setBusy("reading");
    try {
      const draft = reader
        ? await studioApi.draftPlan(projectId, brief, reader)
        : draftPlan(brief, kits, props.projectName);
      update({ brief, ...draft });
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

  return (
    <div className="create game">
      <section className="panel settings" aria-label="Brief">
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
          {models.length > 0 && (
            <label className="field">
              <span>Read it with</span>
              <select name="reader" value={reader} onChange={(e) => setReader(e.target.value)}>
                <option value="">Built-in rules, instant</option>
                {models.map((m) => (
                  <option key={m.name} value={m.name} disabled={m.license === "unknown"}>
                    {m.name}
                    {m.license === "unknown" ? " (license not stated)" : ""}
                  </option>
                ))}
              </select>
              <small>{reader ? "Runs in Ollama on this computer. Takes about half a minute." : "Works offline and gives the same plan every time."}</small>
            </label>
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
                update({ ...SIGNAL_BELOW, notes: [], missing: [] });
              }}
            >
              Use the sample, Signal Below
            </button>
          )}
        </form>
        <div className="generate">
          <button type="submit" form="brief" className={`btn big${idea ? "" : " primary"}`} disabled={busy !== undefined}>
            {busy === "reading" ? "Reading…" : idea ? "Plan again" : "Make a plan"}
          </button>
          {idea && <p className="hint">Replaces your edits to the plan.</p>}
        </div>
      </section>

      <section className="stage" aria-label="Floor plan">
        {built && idea ? (
          <>
            <div className="stage-title">
              <h1>{idea.title}</h1>
              <p>
                {idea.genre}, {idea.room_m.join(" × ")} m
                {idea.time_limit_s > 0 && `, ${Math.floor(idea.time_limit_s / 60)}:${String(idea.time_limit_s % 60).padStart(2, "0")} to escape`}
              </p>
            </div>
            <FloorPlan plan={built.plan} level={built.level} kits={kits} />
          </>
        ) : (
          <div className="stage-empty">
            <MapTrifold aria-hidden />
            <p>Your floor plan appears here, with the path the player has to walk.</p>
          </div>
        )}
      </section>

      <aside className="panel inspector" aria-label="Plan">
        {idea && built ? (
          <>
            <form id="plan" className="scroll" onSubmit={(e) => void approve(e)}>
              <PlanFields idea={idea} kits={kits} patch={patch} />
            </form>
            <div className="generate">
              {[...built.problems, ...(error ? [error] : [])].map((problem) => (
                <p key={problem} className="hint bad" role="alert">
                  {problem}
                </p>
              ))}
              <button
                type="submit"
                form="plan"
                className="btn primary big"
                disabled={busy !== undefined || built.problems.length > 0 || (approved !== undefined && changed.length === 0)}
              >
                {busy === "saving" ? "Saving…" : approved ? "Approve changes" : "Approve plan"}
              </button>
              <p className="hint">
                {!approved
                  ? `Adds ${newLooks.size + 6} steps to the pipeline. Nothing runs yet.`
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
      </aside>
    </div>
  );
}

function PlanFields({ idea, kits, patch }: { idea: PlanIdea; kits: ForgeKit[]; patch: (change: Partial<PlanIdea>) => void }) {
  type Goal = PlanIdea["objectives"][number];
  type Prop = PlanIdea["props"][number];
  const kitOf = (id: string) => kits.find((k) => k.id === id);

  const setGoal = (index: number, change: Partial<Goal>) =>
    patch({ objectives: idea.objectives.map((g, i) => (i === index ? { ...g, ...change } : g)) });
  /** Text the person wrote themselves is kept. Standard text follows the goal. */
  const reshapeGoal = (index: number, change: Partial<Goal>) => {
    const old = idea.objectives[index]!;
    const next = { ...old, ...change };
    const before = goalText(old.forge.kit, old.action, old.count, idea.language);
    const after = goalText(next.forge.kit, next.action, next.count, idea.language);
    const sameKind = old.forge.kit === next.forge.kit && old.action === next.action;
    setGoal(index, {
      ...change,
      ...(after && (!sameKind || old.label === before?.label) && { label: after.label }),
      ...(after && (!sameKind || old.done === before?.done) && { done: after.done }),
    });
  };
  const addGoal = () => {
    const kind = GOAL_KINDS.find((k) => !idea.objectives.some((g) => g.forge.kit === k.kit)) ?? GOAL_KINDS[0]!;
    const text = goalText(kind.kit, kind.action, 1, idea.language)!;
    patch({ objectives: [...idea.objectives, { forge: { kit: kind.kit }, action: kind.action, count: 1, ...text }] });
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
          <div key={i} className="item">
            <span className="item-number" aria-hidden>
              {i + 1}
            </span>
            <select
              aria-label={`Goal ${i + 1}, what to do`}
              value={`${goal.forge.kit}:${goal.action}`}
              onChange={(e) => {
                const [kit, action] = e.target.value.split(":") as [string, Goal["action"]];
                reshapeGoal(i, { action, forge: kit === goal.forge.kit ? goal.forge : { kit } });
              }}
            >
              {GOAL_KINDS.map(({ kit, action }) => (
                <option key={`${kit}:${action}`} value={`${kit}:${action}`}>
                  {goalText(kit, action, 1, "en")?.label}
                </option>
              ))}
            </select>
            <ItemTools
              name={`goal ${i + 1}`}
              kit={kitOf(goal.forge.kit)}
              item={goal}
              onChange={(change) => reshapeGoal(i, change)}
              onRemove={idea.objectives.length > 1 ? () => patch({ objectives: idea.objectives.filter((_, n) => n !== i) }) : undefined}
            />
            <label className="field wide">
              <span>On-screen goal</span>
              <input required maxLength={60} autoComplete="off" value={goal.label} onChange={(e) => setGoal(i, { label: e.target.value })} />
            </label>
            <label className="field wide">
              <span>When it is done</span>
              <input required maxLength={160} autoComplete="off" value={goal.done} onChange={(e) => setGoal(i, { done: e.target.value })} />
            </label>
          </div>
        ))}
        {idea.objectives.length < 5 && (
          <button type="button" className="btn" onClick={addGoal}>
            <Plus aria-hidden /> Add a goal
          </button>
        )}
      </fieldset>

      <fieldset>
        <legend>Other objects</legend>
        {idea.props.map((prop, i) => (
          <div key={i} className="item">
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
          onChange={(lighting_kelvin) => patch({ lighting_kelvin })}
        />
      </fieldset>

      <fieldset>
        <legend>Words</legend>
        <label className="field">
          <span>Opening line</span>
          <textarea required maxLength={160} rows={3} value={idea.intro} onChange={(e) => patch({ intro: e.target.value })} />
        </label>
        <label className="field">
          <span>Ending line</span>
          <textarea required maxLength={160} rows={2} value={idea.ending} onChange={(e) => patch({ ending: e.target.value })} />
        </label>
        <label className="field">
          <span>Menus and hints in</span>
          <select value={idea.language} onChange={(e) => patch({ language: e.target.value as PlanIdea["language"] })}>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </select>
        </label>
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

/** Top view, exit door up. Drawn from the same layout the engine builds. */
function FloorPlan({ plan, level, kits }: { plan: GamePlan; level: ReturnType<typeof layOut>["level"]; kits: ForgeKit[] }) {
  const { width: w, depth: d } = level;
  const y = (z: number) => -z;
  const forge = new Map([...plan.objectives, ...plan.props].map((a) => [a.asset_id, a.forge]));
  const paint = (id: string) => forge.get(id)?.paint ?? kits.find((k) => k.id === forge.get(id)?.kit)?.defaults.paint ?? "#888";
  const door = plan.door.forge.paint ?? kits.find((k) => k.id === "security_door")?.defaults.paint;
  const path = [level.spawn, ...level.stops.flatMap((s) => s.route), ...level.exit_route];
  return (
    <svg className="floor" viewBox={`${-w / 2 - 0.6} ${-d / 2 - 1.8} ${w + 1.2} ${d + 2.4}`} role="img" aria-label={describe(level)}>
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
          transform={`translate(${o.x} ${y(o.z)}) rotate(${o.yaw})`}
        />
      ))}
      <polyline className="floor-path" points={path.map((p) => `${p.x},${y(p.z)}`).join(" ")} />
      <circle cx={level.spawn.x} cy={y(level.spawn.z)} r={0.2} className="floor-player" />
      {level.stops.map((s, i) => {
        const o = level.objects[s.object]!;
        const inward = o.x === 0 ? 0 : -Math.sign(o.x) * (o.size[1] / 2 + 0.34);
        return (
          <g key={i} transform={`translate(${o.x + inward} ${y(o.z)})`} className="floor-goal">
            <circle r={0.27} />
            <text dy={0.12}>{o.goal + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}

const describe = (level: ReturnType<typeof layOut>["level"]) =>
  `Room ${level.width} by ${level.depth} meters. The player starts at the bottom, does ${level.stops.length} goals along the side walls, and leaves through the door at the top.`;
