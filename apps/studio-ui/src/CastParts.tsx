import type { CastLight, CastRecipe, CastTouch } from "@zoawu/contracts";
import { ArrowsClockwise, FilmSlate, Microphone, Plus, Trash, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CastList } from "./api";
import { freeName, itemName, lampOf, mirrorOf, pick, placeLamp, put, REGIONS, sculptBoth, type Eyeline, type Region, type Vector } from "./eyeline";
import { Segments, Slider } from "./parts";
import { useCastFile, type CastHandle } from "./useCast";

export interface PartProps {
  cast: CastHandle;
  recipe: CastRecipe;
  projectId: string;
  id: string;
  eyeline: Eyeline;
  setEyeline: (next: Eyeline) => void;
  spot: number | null;
  setSpot: (spot: number | null) => void;
  region: Region;
  setRegion: (region: Region) => void;
  both: boolean;
  setBoth: (both: boolean) => void;
  voice: CastList["voice"];
  film: (motion: string, seconds: number) => void;
}

type Path = ReadonlyArray<string | number>;
const percent = (n: number) => `${Math.round(n * 100)}%`;

/** A slider that is one number of the recipe. */
function Knob(props: PartProps & { label: string; path: Path; plain: number; min?: number; max?: number; step?: number; shown?: (n: number) => string }) {
  const { min = 0, max = 1, step = 0.01 } = props;
  const found = pick(props.recipe, props.path);
  const value = typeof found === "number" ? found : props.plain;
  const shown = props.shown ?? ((n: number) => percent((n - min) / (max - min)));
  return (
    <Slider
      label={props.label}
      min={min}
      max={max}
      step={step}
      value={value}
      shown={shown(value)}
      onChange={(n) => props.cast.change(put(props.recipe, props.path, n), props.path.join("."))}
    />
  );
}

function Group(props: { title: string; children: ReactNode }) {
  return (
    <fieldset className="cast-group">
      <legend>{props.title}</legend>
      {props.children}
    </fieldset>
  );
}

function Portrait(props: { projectId: string; id: string; item: string; stamp?: number | undefined }) {
  const url = useCastFile(props.projectId, props.id, `library/${props.item}.png`, props.stamp);
  return url ? <img src={url} alt="" loading="lazy" /> : <span className="thumb-empty" aria-hidden>{itemName(props.item).charAt(0)}</span>;
}

// ---------------------------------------------------------------- face

export function FacePart(props: PartProps) {
  const { recipe, cast, spot, both } = props;
  const [adding, setAdding] = useState(false);
  const sculpt = recipe.face?.sculpt ?? [];
  const mix = Object.entries(recipe.face?.mix ?? {});
  const landmarks = cast.state?.landmarks ?? [];
  const touch = spot === null ? undefined : sculpt.findLast((t) => t.at === spot);
  const move = touch?.move ?? [0, 0, 0];
  const setSculpt = (next: CastTouch[], gesture = "") => cast.change(put(recipe, ["face", "sculpt"], next), gesture);
  const shift = (axis: number, value: number) =>
    setSculpt(sculptBoth(sculpt, landmarks, spot!, { to: move.map((m, k) => (k === axis ? value : m)) as Vector }, both), `spot.${axis}`);
  const cm = (n: number) => `${n > 0 ? "+" : ""}${(n * 10).toFixed(1)} mm`;
  const faces = cast.catalog?.library.Presets ?? [];
  const made = cast.state?.portraits?.[0];
  return (
    <>
      <Group title={spot === null ? "Shape" : "The spot you chose"}>
        {spot === null ? (
          <p className="hint">Take a spot of the face in the picture and pull it. Drag beside the face to walk around.</p>
        ) : (
          <>
            <Slider label="In and out" min={-1.5} max={1.5} step={0.01} value={move[1]} shown={cm(move[1])} onChange={(n) => shift(1, n)} />
            <Slider label="Up and down" min={-1.5} max={1.5} step={0.01} value={move[2]} shown={cm(move[2])} onChange={(n) => shift(2, n)} />
            <Slider label="To the side" min={-1.5} max={1.5} step={0.01} value={move[0]} shown={cm(move[0])} onChange={(n) => shift(0, n)} />
            <Slider
              label="How far around it follows"
              min={0}
              max={6}
              step={0.1}
              value={touch?.radius ?? 1.2}
              shown={`${(touch?.radius ?? 1.2).toFixed(1)} cm`}
              onChange={(radius) => setSculpt(sculptBoth(sculpt, landmarks, spot, { radius }, both), "spot.radius")}
            />
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={!touch}
                onClick={() => setSculpt(sculpt.filter((t) => t.at !== spot && !(both && t.at === mirrorOf(landmarks, spot))))}
              >
                As it was
              </button>
              <button type="button" className="btn" onClick={() => props.setSpot(null)}>
                Done
              </button>
            </div>
          </>
        )}
        <Segments
          label="Sides"
          options={[["both", "Both sides"], ["one", "This side only"]] as const}
          value={both ? "both" : "one"}
          onChange={(v) => props.setBoth(v === "both")}
        />
      </Group>

      <Group title="Whose face it comes from">
        {mix.map(([name, share]) => (
          <div key={name} className="cast-mix">
            <Portrait projectId={props.projectId} id={props.id} item={name} stamp={made} />
            <Slider
              label={itemName(name)}
              min={0}
              max={1}
              step={0.05}
              value={share}
              shown={percent(share / (mix.reduce((sum, [, s]) => sum + s, 0) || 1))}
              onChange={(n) => cast.change(put(recipe, ["face", "mix", name], n), `mix.${name}`)}
            />
            <button
              type="button"
              className="btn icon"
              aria-label={`Without ${itemName(name)}`}
              disabled={mix.length === 1}
              onClick={() => cast.change(put(recipe, ["face", "mix"], Object.fromEntries(mix.filter(([n]) => n !== name))))}
            >
              <X aria-hidden />
            </button>
          </div>
        ))}
        <button type="button" className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          <Plus aria-hidden /> Mix in another face
        </button>
        {adding && (
          <div className="cast-shelf">
            {faces
              .filter((f) => !recipe.face?.mix?.[f])
              .map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => {
                    cast.change(put(recipe, ["face", "mix", f], 0.25));
                    setAdding(false);
                  }}
                >
                  <Portrait projectId={props.projectId} id={props.id} item={f} stamp={made} />
                  {itemName(f)}
                </button>
              ))}
          </div>
        )}
        {adding && made !== undefined && made < faces.length && (
          <p className="hint">Portraits are taken while you pause: {made} of {faces.length} so far.</p>
        )}
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- skin

const REGION_NAMES: Record<Region, string> = {
  scalp: "Scalp",
  forehead: "Forehead",
  nose: "Nose",
  under_eye: "Under the eyes",
  cheeks: "Cheeks",
  lips: "Lips",
  chin: "Chin",
  ears: "Ears",
};

export function SkinPart(props: PartProps) {
  const { recipe, cast, region } = props;
  const freckles = pick(recipe, ["skin", "freckles", "mask"]) ?? "NONE";
  return (
    <>
      <Group title="Tone">
        <Knob {...props} label="Light to dark" path={["skin", "skin", "u"]} plain={0.5} />
        <Knob {...props} label="Golden to rosy" path={["skin", "skin", "v"]} plain={0.5} />
        <Knob {...props} label="Shine to matte" path={["skin", "skin", "roughness"]} plain={1.06} min={0.85} max={1.15} />
        <Knob
          {...props}
          label="Pores and lines, by person"
          path={["skin", "skin", "face_texture_index"]}
          plain={0}
          max={150}
          step={1}
          shown={(n) => `No. ${n}`}
        />
      </Group>
      <Group title="One region">
        <label className="field">
          <span className="hint">Click it in the picture, or choose it here.</span>
          <select name="region" aria-label="Region" value={region} onChange={(e) => props.setRegion(e.target.value as Region)}>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {REGION_NAMES[r]}
              </option>
            ))}
          </select>
        </label>
        <Knob {...props} label="Blood under the skin" path={["skin", "accents", region, "redness"]} plain={0.5} />
        <Knob {...props} label="Colour" path={["skin", "accents", region, "saturation"]} plain={0.5} />
        <Knob {...props} label="Brightness" path={["skin", "accents", region, "lightness"]} plain={0.5} />
      </Group>
      <Group title="Freckles">
        <Segments
          label="Freckles"
          options={[["NONE", "None"], ["TYPE1", "Fine"], ["TYPE2", "Mixed"], ["TYPE3", "Large"]] as const}
          value={String(freckles).toUpperCase() as "NONE"}
          onChange={(v) => cast.change(put(recipe, ["skin", "freckles", "mask"], v))}
        />
        {freckles !== "NONE" && (
          <>
            <Knob {...props} label="How many" path={["skin", "freckles", "density"]} plain={0.5} />
            <Knob {...props} label="How strong" path={["skin", "freckles", "strength"]} plain={0.2} />
          </>
        )}
      </Group>
      <Group title="Detail of the maps">
        <Segments
          label="Detail of the maps"
          options={[["RES2K", "2K"], ["RES4K", "4K"], ["RES8K", "8K"]] as const}
          value={recipe.textures?.size ?? "RES2K"}
          onChange={(size) => cast.change(put(recipe, ["textures"], { size }))}
        />
        <p className="hint">More detail costs video memory. The maps are made with the next shot.</p>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- eyes

export function EyesPart(props: PartProps) {
  const { recipe, cast } = props;
  const iris = ["eyes", "both", "iris"] as const;
  const patterns = cast.catalog?.iris ?? [];
  const lashes = cast.catalog?.lashes ?? [];
  return (
    <>
      <Group title="Iris">
        <Segments
          label="Pattern"
          options={patterns.map((p, i) => [p, String(i + 1)] as const)}
          value={String(pick(recipe, [...iris, "pattern"]) ?? patterns[0])}
          onChange={(p) => cast.change(put(recipe, [...iris, "pattern"], p))}
        />
        <Knob {...props} label="Outer colour" path={[...iris, "primary_color_u"]} plain={0.5} />
        <Knob {...props} label="Outer brightness" path={[...iris, "primary_color_v"]} plain={0.5} />
        <Knob {...props} label="Inner colour" path={[...iris, "secondary_color_u"]} plain={0.5} />
        <Knob {...props} label="Inner brightness" path={[...iris, "secondary_color_v"]} plain={0.5} />
        <Knob {...props} label="Strength of the colour" path={[...iris, "global_saturation"]} plain={2} max={4} />
        <Knob {...props} label="Dark ring" path={[...iris, "limbal_ring_size"]} plain={0.725} min={0.6} max={0.85} />
      </Group>
      <Group title="Life in the eye">
        <Knob {...props} label="Width of the pupil" path={["eyes", "both", "pupil", "dilation"]} plain={0.95} min={0.85} max={1.2} />
        <Knob {...props} label="Red veins" path={["eyes", "both", "sclera", "vascularity_intensity"]} plain={1} max={2} />
        <Knob {...props} label="How far the veins reach" path={["eyes", "both", "sclera", "vascularity_coverage"]} plain={0.2} min={0.1} max={0.4} />
      </Group>
      <Group title="Lashes">
        <select
          name="lashes"
          aria-label="Lashes"
          value={String(pick(recipe, ["head", "eyelashes", "type"]) ?? "NONE")}
          onChange={(e) => cast.change(put(recipe, ["head", "eyelashes", "type"], e.target.value))}
        >
          {lashes.map((l) => (
            <option key={l} value={l}>
              {itemName(l.toLowerCase())}
            </option>
          ))}
        </select>
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- hair

const SLOTS = [
  ["Hair", "Hair", "Hair"],
  ["Eyebrows", "Brows", "Eyebrows"],
  ["Beard", "Beard", "Beards"],
  ["Mustache", "Moustache", "Mustaches"],
] as const;

export function HairPart(props: PartProps) {
  const { recipe, cast } = props;
  const [slot, setSlot] = useState<(typeof SLOTS)[number][0]>("Hair");
  const worn = recipe.wear?.[slot];
  const library = cast.catalog?.library ?? {};
  const items = [...new Set(Object.values(library).flat())].filter((n) => n.startsWith(`WI_${slot}`) && !n.includes("Binding")).sort();
  const wear = (item: string | undefined) => {
    const { [slot]: old, ...rest } = recipe.wear ?? {};
    // The colour stays: somebody who gets another cut keeps their hair.
    cast.change({ ...recipe, wear: item ? { ...rest, [slot]: { ...(old ?? recipe.wear?.Hair), item } } : rest });
  };
  const colour = ["wear", slot, "set"] as const;
  return (
    <>
      <Segments label="Where" options={SLOTS.map(([s, label]) => [s, label] as const)} value={slot} onChange={setSlot} />
      {worn && (
        <Group title="Colour">
          <Knob {...props} label="Light to dark" path={[...colour, "Melanin"]} plain={0.5} />
          <Knob {...props} label="Red" path={[...colour, "Redness"]} plain={0.3} />
          <Knob {...props} label="Grey hairs" path={[...colour, "Whiteness"]} plain={0} />
          <Knob {...props} label="Shine to matte" path={[...colour, "Roughness"]} plain={0.3} />
        </Group>
      )}
      <Group title="Cut">
        <div className="cast-shelf">
          <button type="button" aria-pressed={!worn} onClick={() => wear(undefined)}>
            <span className="thumb-empty">
              <X aria-hidden />
            </span>
            None
          </button>
          {items.map((item) => (
            <button key={item} type="button" aria-pressed={worn?.item === item} onClick={() => wear(item)}>
              <Portrait projectId={props.projectId} id={props.id} item={item} />
              {itemName(item)}
            </button>
          ))}
        </div>
        {items.length === 0 && <p className="hint">The library appears here once {props.id} has been on the stage.</p>}
      </Group>
    </>
  );
}

// ---------------------------------------------------------------- body

const FIRST = ["height", "masculine/feminine", "muscularity", "fat", "across_shoulder", "chest", "waist", "hip", "neck"];

export function BodyPart(props: PartProps) {
  const [all, setAll] = useState(false);
  const measures = (props.cast.catalog?.body ?? []).map((m) => ({ ...m, key: m.name.toLowerCase().replaceAll(" ", "_") }));
  const first = measures.filter((m) => FIRST.includes(m.key)).sort((a, b) => FIRST.indexOf(a.key) - FIRST.indexOf(b.key));
  const shown = all ? [...first, ...measures.filter((m) => !first.includes(m))] : first;
  return (
    <Group title="Measures">
      {measures.length === 0 && <p className="hint">The measures appear here once {props.id} has been on the stage.</p>}
      {shown.map((m) => {
        const fine = m.min < 0; // muscle, fat and sex go from one end to the other, without a unit
        return (
          <Knob
            key={m.key}
            {...props}
            label={m.name}
            path={["body", m.key]}
            plain={m.now}
            min={m.min}
            max={m.max}
            step={fine ? 0.01 : 0.5}
            shown={(n) => (fine ? percent((n - m.min) / (m.max - m.min)) : `${n.toFixed(n % 1 ? 1 : 0)} cm`)}
          />
        );
      })}
      {measures.length > first.length && (
        <button type="button" className="btn" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Only the main measures" : `All ${measures.length} measures`}
        </button>
      )}
    </Group>
  );
}

// ---------------------------------------------------------------- light

const KINDS: Record<string, string> = { RectLight: "Lamp", DirectionalLight: "Sun", SkyLight: "Light of the sky", SkyAtmosphere: "Air" };

export function LightPart(props: PartProps) {
  const { recipe, cast, eyeline } = props;
  const look = eyeline.look;
  const lights = recipe.looks[look] ?? [];
  const setLights = (next: CastLight[], gesture = "") => cast.change({ ...recipe, looks: { ...recipe.looks, [look]: next } }, gesture);
  const setLight = (i: number, next: CastLight, gesture = "") => setLights(lights.map((l, k) => (k === i ? next : l)), `light.${i}.${gesture}`);
  const choose = (name: string) => {
    const from = recipe.shots.find((s) => s.look === name)?.grade?.auto_exposure_bias;
    props.setEyeline({ ...eyeline, look: name, exposure: Number(from ?? eyeline.exposure) });
  };
  return (
    <>
      <Group title="Time and place">
        <div className="cast-chips">
          {Object.keys(recipe.looks).map((name) => (
            <button key={name} type="button" className="btn" aria-pressed={name === look} onClick={() => choose(name)}>
              {name}
            </button>
          ))}
          <button
            type="button"
            className="btn"
            onClick={() => {
              const name = freeName(Object.keys(recipe.looks), "light");
              cast.change({ ...recipe, looks: { ...recipe.looks, [name]: structuredClone(lights) } });
              props.setEyeline({ ...eyeline, look: name });
            }}
          >
            <Plus aria-hidden /> Copy
          </button>
        </div>
        <Slider
          label="Exposure"
          min={-6}
          max={4}
          step={0.05}
          value={eyeline.exposure}
          shown={`${eyeline.exposure > 0 ? "+" : ""}${eyeline.exposure.toFixed(1)} EV`}
          onChange={(exposure) => props.setEyeline({ ...eyeline, exposure })}
        />
      </Group>
      {lights.map((light, i) => (
        <Lamp key={i} light={light} number={i + 1} set={(next, gesture) => setLight(i, next, gesture)} remove={() => setLights(lights.filter((_, k) => k !== i))} />
      ))}
      <button
        type="button"
        className="btn"
        onClick={() =>
          setLights([
            ...lights,
            {
              class: "RectLight",
              at: [100, 60, 30],
              aim: [0, 0, 0],
              set: { intensity_units: "candelas", intensity: 10, use_temperature: true, temperature: 5600, source_width: 60, source_height: 60, attenuation_radius: 1500 },
            },
          ])
        }
      >
        <Plus aria-hidden /> Add a lamp
      </button>
    </>
  );
}

function Lamp(props: { light: CastLight; number: number; set: (next: CastLight, gesture: string) => void; remove: () => void }) {
  const { light, set } = props;
  const number = (key: string, plain: number) => (typeof light.set?.[key] === "number" ? (light.set[key] as number) : plain);
  const put1 = (values: Record<string, number>, gesture: string) => set({ ...light, set: { ...light.set, ...values } }, gesture);
  const lamp = lampOf(light);
  const strength = number("intensity", 1);
  const [pitch, yaw] = light.turn ?? [0, 0, 0];
  const width = number("source_width", 60);
  return (
    <fieldset className="cast-group">
      <legend>
        {KINDS[light.class] ?? light.class} {light.class === "RectLight" && props.number}
      </legend>
      {light.why && <p className="hint">{light.why.charAt(0).toUpperCase() + light.why.slice(1)}</p>}
      {"intensity" in (light.set ?? {}) && (
        <Slider
          label="Strength"
          min={-3}
          max={10}
          step={0.05}
          value={Math.log2(Math.max(strength, 0.125))}
          shown={strength >= 10 ? strength.toFixed(0) : strength.toFixed(1)}
          onChange={(n) => put1({ intensity: Number((2 ** n).toFixed(2)) }, "strength")}
        />
      )}
      {"temperature" in (light.set ?? {}) && (
        <Slider label="Warm to cold" min={1700} max={12000} step={50} value={number("temperature", 6500)} shown={`${number("temperature", 6500)} K`} onChange={(n) => put1({ temperature: n }, "warmth")} />
      )}
      {light.at && (
        <>
          <Slider label="Around the person" min={-180} max={180} step={1} value={lamp.around} shown={`${lamp.around}°`} onChange={(around) => set(placeLamp(light, { around }), "around")} />
          <Slider label="Height over the eyes" min={-150} max={300} step={5} value={lamp.height} shown={`${Math.round(lamp.height)} cm`} onChange={(height) => set(placeLamp(light, { height }), "height")} />
          <Slider label="Distance" min={40} max={600} step={5} value={lamp.away} shown={`${Math.round(lamp.away)} cm`} onChange={(away) => set(placeLamp(light, { away }), "away")} />
        </>
      )}
      {"source_width" in (light.set ?? {}) && (
        <Slider
          label="Hard to soft"
          min={2}
          max={250}
          step={2}
          value={width}
          shown={`${Math.round(width)} cm`}
          onChange={(n) => put1({ source_width: n, source_height: Math.max(1, Math.round((number("source_height", width) * n) / width)) }, "size")}
        />
      )}
      {light.turn && (
        <>
          <Slider label="Height of the sun" min={0} max={90} step={1} value={-pitch} shown={`${-pitch}°`} onChange={(n) => set({ ...light, turn: [-n, yaw, 0] }, "pitch")} />
          <Slider label="Direction" min={-180} max={180} step={1} value={yaw} shown={`${yaw}°`} onChange={(n) => set({ ...light, turn: [pitch, n, 0] }, "yaw")} />
        </>
      )}
      <button type="button" className="btn" onClick={props.remove}>
        <Trash aria-hidden /> Remove
      </button>
    </fieldset>
  );
}

// ---------------------------------------------------------------- voice

const MOODS = ["AUTO_DETECT", "NEUTRAL", "HAPPINESS", "SADNESS", "ANGER", "FEAR", "SURPRISE", "DISGUST", "CONFIDENCE", "CONFUSION", "EXCITEMENT", "BOREDOM", "PLAYFULNESS"];

export function VoicePart(props: PartProps) {
  const { recipe, cast, eyeline } = props;
  const lines = Object.entries(recipe.motions ?? {}).filter(([, m]) => m.speech);
  const [chosen, setChosen] = useState(eyeline.motion && recipe.motions?.[eyeline.motion]?.speech ? eyeline.motion : lines[0]?.[0]);
  const name = lines.find(([n]) => n === chosen)?.[0] ?? lines[0]?.[0];
  const speech = name ? recipe.motions?.[name]?.speech : undefined;
  const made = speech && cast.state?.takes[speech.file];
  const sound = useCastFile(props.projectId, props.id, made ? speech.file : undefined, made);
  const [seconds, setSeconds] = useState(0);
  const [recordedFor, setRecordedFor] = useState<string>();
  const order = speech && JSON.stringify([speech.says, speech.voice]);
  const before = useRef(made);
  useEffect(() => {
    if (made !== before.current) setRecordedFor(order);
    before.current = made;
  }, [made]);

  function add() {
    const next = freeName(Object.keys(recipe.motions ?? {}), "line");
    const like = lines[0]?.[1];
    const idle = like ?? Object.values(recipe.motions ?? {})[0] ?? { Face: "mhc_mh001_fmn_f_idle", Body: "mhc_mh001_fmn_b_idle" };
    cast.change({
      ...recipe,
      motions: {
        ...recipe.motions,
        [next]: {
          Face: idle.Face,
          Body: idle.Body,
          speech: {
            at: 1,
            set: { mood: "NEUTRAL", mood_intensity: 0.5 },
            ...structuredClone(like?.speech ?? {}),
            file: `voice/${next}.wav`,
            says: "Say something here.",
            voice: structuredClone(like?.speech?.voice) ?? {
              instruction: "A calm adult voice, casual, like a real person in a conversation, with lively natural intonation.",
              seed: 1,
              "cfg-scale": 1.5,
            },
          },
        },
      },
    });
    setChosen(next);
  }

  if (!name || !speech) {
    return (
      <Group title="Lines">
        <p className="hint">{props.id} has nothing to say yet.</p>
        <button type="button" className="btn primary" onClick={add}>
          <Plus aria-hidden /> Write a line
        </button>
      </Group>
    );
  }
  const path = ["motions", name, "speech"] as const;
  const set = (key: Path, value: unknown, gesture = "") => cast.change(put(recipe, [...path, ...key], value), gesture);
  const start = speech.at ?? 1;
  const length = start + seconds + 1;
  const looking = eyeline.motion === name;
  const recording = cast.state?.recording ?? false;
  return (
    <>
      <Group title="Line">
        <div className="cast-chips">
          {lines.map(([n]) => (
            <button key={n} type="button" className="btn" aria-pressed={n === name} onClick={() => setChosen(n)}>
              {n}
            </button>
          ))}
          <button type="button" className="btn icon" aria-label="New line" title="New line" onClick={add}>
            <Plus aria-hidden />
          </button>
        </div>
        <label className="field">
          <span>What is said, in English</span>
          <Writing rows={3} value={speech.says} max={600} onDone={(v) => set(["says"], v)} />
        </label>
        <label className="field">
          <span>Who says it, and how</span>
          <Writing rows={5} value={speech.voice.instruction} max={800} onDone={(v) => set(["voice", "instruction"], v)} />
        </label>
        <Slider
          label="How closely the voice follows that"
          min={0.5}
          max={4}
          step={0.1}
          value={speech.voice["cfg-scale"] ?? 1.5}
          shown={(speech.voice["cfg-scale"] ?? 1.5).toFixed(1)}
          onChange={(n) => set(["voice", "cfg-scale"], n, "cfg")}
        />
        {props.voice ? (
          <>
            <div className="row">
              <button type="button" className="btn primary" disabled={recording} onClick={() => void cast.run("record")}>
                <Microphone aria-hidden weight="fill" /> {recording ? "Recording" : made ? "Record again" : "Record"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={recording}
                onClick={() => {
                  set(["voice", "seed"], speech.voice.seed + 1);
                  void cast.run("record");
                }}
              >
                <ArrowsClockwise aria-hidden /> Another take
              </button>
            </div>
            {sound && <audio controls src={sound} aria-label={`Recording of ${name}`} onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)} />}
            {recordedFor && recordedFor !== order && <p className="hint warn">The text has changed since this recording.</p>}
            {props.voice.license !== "commercial" && (
              <p className="hint">{props.voice.name} may not be used commercially. It is fine for trying things out; a game that you sell needs another voice.</p>
            )}
          </>
        ) : (
          <p className="hint">There is no voice program on this computer yet, so lines cannot be recorded.</p>
        )}
      </Group>
      <Group title="Face while speaking">
        <label className="field">
          <span>Mood</span>
          <select name="mood" value={String(speech.set?.mood ?? "AUTO_DETECT")} onChange={(e) => set(["set", "mood"], e.target.value)}>
            {MOODS.map((m) => (
              <option key={m} value={m}>
                {m === "AUTO_DETECT" ? "From the voice" : itemName(m.toLowerCase())}
              </option>
            ))}
          </select>
        </label>
        <Knob {...props} label="How much of it shows" path={[...path, "set", "mood_intensity"]} plain={0.5} />
        <Knob {...props} label="Movement of the brows" path={[...path, "scale", "brow"]} plain={1} max={2} />
      </Group>
      {made && (
        <Group title="On the stage">
          <Slider
            label="Moment"
            min={0}
            max={Math.max(1, length)}
            step={0.05}
            value={looking ? (eyeline.at ?? 0) : 0}
            shown={looking ? `${(eyeline.at ?? 0).toFixed(1)} s` : "Not speaking"}
            onChange={(at) => props.setEyeline({ ...eyeline, motion: name, at })}
          />
          {looking && (
            <button type="button" className="btn" onClick={() => props.setEyeline({ ...eyeline, motion: undefined, at: undefined })}>
              Stand still
            </button>
          )}
          {!!cast.state?.owed?.length && <p className="hint">The face was reshaped. Its joints and skin maps are made first, which takes about two minutes.</p>}
          <button type="button" className="btn primary" disabled={!seconds || cast.state?.status !== "ready"} onClick={() => props.film(name, length)}>
            <FilmSlate aria-hidden /> Film it from this view
          </button>
        </Group>
      )}
    </>
  );
}

/** Text that goes into the recipe when it is finished, not with every key. */
function Writing(props: { value: string; rows: number; max: number; onDone: (value: string) => void }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  return (
    <textarea
      rows={props.rows}
      maxLength={props.max}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (draft.trim() && draft !== props.value ? props.onDone(draft.trim()) : setDraft(props.value))}
    />
  );
}
