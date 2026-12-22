import type { CastLight, CastRecipe, CastTouch } from "@zoawu/contracts";
import { ArrowsClockwise, Copy, FilmSlate, Lightbulb, Microphone, Plus, Sun, Trash, VideoCamera, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { CastList } from "./api";
import { clamp, freeName, itemName, lampOf, mirrorOf, pick, placeLamp, put, REGIONS, sculptBoth, type Eyeline, type Region, type Vector } from "./eyeline";
import { hold } from "./motion";
import { menu, More, type Acts } from "./Menu";
import { Pad, Segments, Slider, WARMTH, Writing } from "./parts";
import { Playhead } from "./Playhead";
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
function Knob(props: PartProps & { label: string; path: Path; plain: number; min?: number; max?: number; step?: number; paint?: string; shown?: (n: number) => string }) {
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
      {...(props.paint && { paint: props.paint })}
      onChange={(n) => props.cast.change(put(props.recipe, props.path, n), props.path.join("."))}
    />
  );
}

/** Two numbers of the recipe that make one colour, on a chart of that colour. */
function Tint(props: PartProps & { label: string; x: readonly [string, Path]; y: readonly [string, Path]; plain?: number; paint: string }) {
  const { plain = 0.5 } = props;
  const measure = ([label, path]: readonly [string, Path]) => {
    const found = pick(props.recipe, path);
    const value = typeof found === "number" ? found : plain;
    return { label, min: 0, max: 1, step: 0.005, value, shown: percent(value) };
  };
  return (
    <Pad
      label={props.label}
      x={measure(props.x)}
      y={measure(props.y)}
      paint={props.paint}
      onChange={(x, y) => props.cast.change(put(put(props.recipe, props.x[1], x), props.y[1], y), props.label)}
    />
  );
}

export function Group(props: { title: string; children: ReactNode }) {
  return (
    <fieldset className="group">
      <legend>{props.title}</legend>
      {props.children}
    </fieldset>
  );
}

export function Portrait(props: { projectId: string; id: string; item: string; stamp?: number | undefined }) {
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
          <div key={name} className="mix">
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
          <div className="shelf-grid">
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

/** Light to dark from left to right, golden to rosy from top to bottom. A guide for the hand, the picture shows the skin. */
const SKIN =
  "linear-gradient(180deg, rgb(255 186 60 / 0.26), transparent 46%, rgb(255 40 96 / 0.2)), linear-gradient(90deg, #f6dcc6, #e0b18d 32%, #a9714c 60%, #5d3724 82%, #301b13)";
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
        <Tint {...props} label="Tone of the skin" x={["Light to dark", ["skin", "skin", "u"]]} y={["Golden to rosy", ["skin", "skin", "v"]]} paint={SKIN} />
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
  const chart = useCastFile(props.projectId, props.id, cast.catalog ? "library/iris-colours.png" : undefined);
  const colour = (name: string, key: string) =>
    chart ? (
      <Tint {...props} label={name} x={["Colour", [...iris, `${key}_u`]]} y={["Brightness", [...iris, `${key}_v`]]} paint={`url(${chart}) center / 100% 100%`} />
    ) : (
      <>
        <Knob {...props} label={name} path={[...iris, `${key}_u`]} plain={0.5} />
        <Knob {...props} label={`${name}, brightness`} path={[...iris, `${key}_v`]} plain={0.5} />
      </>
    );
  return (
    <>
      <Group title="Iris">
        <Segments
          label="Pattern"
          options={patterns.map((p, i) => [p, String(i + 1)] as const)}
          value={String(pick(recipe, [...iris, "pattern"]) ?? patterns[0])}
          onChange={(p) => cast.change(put(recipe, [...iris, "pattern"], p))}
        />
        {colour("Outer colour", "primary_color")}
        {colour("Inner colour, around the pupil", "secondary_color")}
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
          <Knob {...props} label="Light to dark" path={[...colour, "Melanin"]} plain={0.5} paint="linear-gradient(90deg, #eadbb6, #b98a4e 30%, #6b4426 58%, #1b120d)" />
          <Knob {...props} label="Red" path={[...colour, "Redness"]} plain={0.3} />
          <Knob {...props} label="Grey hairs" path={[...colour, "Whiteness"]} plain={0} />
          <Knob {...props} label="Shine to matte" path={[...colour, "Roughness"]} plain={0.3} />
        </Group>
      )}
      <Group title="Cut">
        <div className="shelf-grid">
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
            plain={props.cast.state?.measures?.[m.key] ?? m.now}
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

const KINDS: Record<string, string> = { RectLight: "Lamp", DirectionalLight: "Sun", SkyLight: "Light of the sky", SkyAtmosphere: "Air", Backdrop: "Backdrop" };

export function LightPart(props: PartProps) {
  const { recipe, cast, eyeline } = props;
  const look = eyeline.look;
  const lights = recipe.looks[look] ?? [];
  const [chosen, setChosen] = useState(0);
  const setLights = (next: CastLight[], gesture = "") => cast.change({ ...recipe, looks: { ...recipe.looks, [look]: next } }, gesture);
  const removeLight = (i: number) => {
    setLights(lights.filter((_, k) => k !== i));
    setChosen(0);
  };
  const setLight = (i: number, next: CastLight, gesture = "") => setLights(lights.map((l, k) => (k === i ? next : l)), `light.${i}.${gesture}`);
  const choose = (name: string) => {
    const from = recipe.shots.find((s) => s.look === name)?.grade?.auto_exposure_bias;
    props.setEyeline({ ...eyeline, look: name, exposure: Number(from ?? eyeline.exposure) });
  };
  return (
    <>
      <Group title="Time and place">
        <div className="chips">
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
      <Group title="Where the light comes from">
        <LightMap
          lights={lights}
          chosen={chosen}
          onChoose={setChosen}
          onMove={(i, next) => setLight(i, next, "place")}
          bearing={eyeline.bearing}
          onTurn={(bearing) => props.setEyeline({ ...eyeline, bearing })}
        />
        <div className="chips">
          {lights.map((l, i) => (
            <button
              key={i}
              type="button"
              className="btn"
              aria-pressed={i === chosen}
              onClick={() => setChosen(i)}
              {...menu(lampName(lights, i), () => [
                { label: "Copy", icon: Copy, do: () => setLights([...lights, structuredClone(lights[i]!)]) },
                { label: "Remove", icon: Trash, removes: true, do: () => removeLight(i) },
              ])}
            >
              {lampName(lights, i)}
            </button>
          ))}
          <button
            type="button"
            className="btn icon"
            aria-label="Add a lamp"
            title="Add a lamp"
            onClick={() => {
              setChosen(lights.length);
              setLights([
                ...lights,
                {
                  class: "RectLight",
                  at: [100, 60, 30],
                  aim: [0, 0, 0],
                  set: { intensity_units: "candelas", intensity: 10, use_temperature: true, temperature: 5600, source_width: 60, source_height: 60, attenuation_radius: 1500 },
                },
              ]);
            }}
          >
            <Plus aria-hidden />
          </button>
        </div>
      </Group>
      {lights[chosen] && (
        <Lamp
          key={chosen}
          light={lights[chosen]}
          name={lampName(lights, chosen)}
          set={(next, gesture) => setLight(chosen, next, gesture)}
          remove={() => removeLight(chosen)}
        />
      )}
    </>
  );
}

const lampName = (lights: readonly CastLight[], i: number) => {
  const alike = lights.filter((l) => l.class === lights[i]!.class);
  return `${KINDS[lights[i]!.class] ?? lights[i]!.class}${alike.length > 1 ? ` ${alike.indexOf(lights[i]!) + 1}` : ""}`;
};

/** The person from above, looking down the page, with every light and the camera where they are. Each can be taken and moved. */
function LightMap(props: {
  lights: CastLight[];
  chosen: number;
  onChoose: (i: number) => void;
  onMove: (i: number, next: CastLight) => void;
  bearing: number;
  onTurn: (bearing: number) => void;
}) {
  const map = useRef<HTMLDivElement>(null);
  const [NEAR, FAR] = [40, 600];
  // Half a step nearer matters more than half a step farther, so the map is finer around the person.
  const out = (away: number) => 0.2 + 0.68 * clamp(Math.log(away / NEAR) / Math.log(FAR / NEAR), 0, 1);
  const away = (r: number) => Math.round(NEAR * (FAR / NEAR) ** clamp((r - 0.2) / 0.68, 0, 1));
  const sunAt = (yaw: number) => (Math.atan2(-Math.cos((yaw * Math.PI) / 180), -Math.sin((yaw * Math.PI) / 180)) * 180) / Math.PI;
  const style = (around: number, r: number) => ({
    left: `${50 + 50 * r * Math.sin((around * Math.PI) / 180)}%`,
    top: `${50 + 50 * r * Math.cos((around * Math.PI) / 180)}%`,
  });
  function take(event: PointerEvent<HTMLElement>, place: (around: number, r: number) => void) {
    if (event.button !== 0) return;
    const box = map.current!.getBoundingClientRect();
    const own = event.currentTarget.getBoundingClientRect();
    // From the middle of the puck, so that it does not jump under the hand.
    const [x0, y0] = [own.left + own.width / 2 - box.left - box.width / 2, own.top + own.height / 2 - box.top - box.height / 2];
    const element = event.currentTarget;
    element.dataset.held = "";
    hold(event, element, {
      move: (dx, dy) => place(Math.round((Math.atan2(x0 + dx, y0 + dy) * 180) / Math.PI), Math.hypot(x0 + dx, y0 + dy) / (box.width / 2)),
      over: () => delete element.dataset.held,
    }, 2);
  }
  const keys = (event: KeyboardEvent, turn: (by: number) => void, step?: (by: number) => void) => {
    const by = { ArrowLeft: -5, ArrowRight: 5 }[event.key];
    const far = { ArrowUp: 1.08, ArrowDown: 1 / 1.08 }[event.key];
    if (by === undefined && (far === undefined || !step)) return;
    event.preventDefault();
    if (by !== undefined) turn(by);
    else step!(far!);
  };
  const wrap = (n: number) => ((((n + 180) % 360) + 360) % 360) - 180;
  return (
    <div ref={map} className="lightmap">
      <svg viewBox="-50 -50 100 100" aria-hidden>
        {[0.2, 0.54, 0.88].map((r) => (
          <circle key={r} r={r * 50} />
        ))}
        <path d="M-5.2 0a5.2 5.8 0 1 0 10.4 0a5.2 5.8 0 1 0 -10.4 0M-1.5 5.4L0 8.2L1.5 5.4" className="head" />
      </svg>
      <button
        type="button"
        className="puck camera"
        aria-label={`Camera, ${Math.round(props.bearing)} degrees around the person`}
        title="Camera"
        style={style(props.bearing, 0.94)}
        onPointerDown={(e) => take(e, (around) => props.onTurn(around))}
        onKeyDown={(e) => keys(e, (by) => props.onTurn(wrap(props.bearing + by)))}
      >
        <VideoCamera aria-hidden weight="fill" />
      </button>
      {props.lights.map((light, i) => {
        const sun = !light.at && light.turn;
        if (!light.at && !sun) return null;
        const lamp = lampOf(light);
        const around = sun ? sunAt(sun[1]) : lamp.around;
        const place = (to: number, r?: number) =>
          props.onMove(i, sun ? { ...light, turn: [sun[0], Math.round(sunAt(to)), 0] } : placeLamp(light, { around: to, ...(r !== undefined && { away: away(r) }) }));
        const warm = Number(light.set?.temperature ?? 6500);
        const name = lampName(props.lights, i);
        return (
          <button
            key={i}
            type="button"
            className="puck"
            aria-pressed={i === props.chosen}
            aria-label={`${name}, ${Math.round(around)} degrees around the person${sun ? "" : `, ${Math.round(lamp.away)} cm away`}`}
            title={name}
            style={{ ...style(around, sun ? 0.94 : out(lamp.away)), ["--warm" as string]: `${clamp(((warm - 1800) / 10200) * 100, 0, 100)}%` }}
            onPointerDown={(e) => {
              props.onChoose(i);
              take(e, place);
            }}
            onFocus={() => props.onChoose(i)}
            onKeyDown={(e) => keys(e, (by) => place(wrap(around + by)), sun ? undefined : (by) => props.onMove(i, placeLamp(light, { away: clamp(lamp.away * by, NEAR, FAR) })))}
          >
            {sun ? <Sun aria-hidden weight="fill" /> : <Lightbulb aria-hidden weight="fill" />}
          </button>
        );
      })}
    </div>
  );
}

function Lamp(props: { light: CastLight; name: string; set: (next: CastLight, gesture: string) => void; remove: () => void }) {
  const { light, set } = props;
  const number = (key: string, plain: number) => (typeof light.set?.[key] === "number" ? (light.set[key] as number) : plain);
  const put1 = (values: Record<string, number>, gesture: string) => set({ ...light, set: { ...light.set, ...values } }, gesture);
  const lamp = lampOf(light);
  const strength = number("intensity", 1);
  const [pitch, yaw] = light.turn ?? [0, 0, 0];
  const width = number("source_width", 60);
  const paper = Array.isArray(light.set?.color) ? (light.set.color as number[]) : [0.18, 0.18, 0.19];
  return (
    <fieldset className="group">
      <legend>
        {props.name}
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
        <Slider label="Warm to cold" min={1700} max={12000} step={50} value={number("temperature", 6500)} shown={`${number("temperature", 6500)} K`} paint={WARMTH} onChange={(n) => put1({ temperature: n }, "warmth")} />
      )}
      {light.at && (
        <>
          <Slider label="Height over the eyes" min={-150} max={300} step={5} value={lamp.height} shown={`${Math.round(lamp.height)} cm`} onChange={(height) => set(placeLamp(light, { height }), "height")} />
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
        </>
      )}
      {light.class === "Backdrop" && (
        <Slider
          label="Dark to light"
          min={0}
          max={1}
          step={0.01}
          value={Math.sqrt(paper[1] ?? 0.2)}
          shown={`${Math.round(Math.sqrt(paper[1] ?? 0.2) * 100)}%`}
          onChange={(n) => set({ ...light, set: { ...light.set, color: paper.map((c) => Number(((c / Math.max(paper[1] ?? 0.2, 0.001)) * n * n).toFixed(4))) } }, "paper")}
        />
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
  const voice = useRef<HTMLAudioElement>(null);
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
  const stage = cast.state?.status === "ready" || cast.state?.status === "working";
  const recording = cast.state?.recording ?? false;
  const ofLine = (line: string): Acts => {
    const films = recipe.shots.filter((s) => s.motion === line).length;
    return [
      {
        label: films ? `Remove, with ${films === 1 ? "its film" : `${films} films of it`}` : "Remove",
        icon: Trash,
        removes: true,
        off: recording,
        do: () => {
          const { [line]: _gone, ...motions } = recipe.motions ?? {};
          if (eyeline.motion === line) props.setEyeline({ ...eyeline, motion: undefined, at: undefined });
          cast.change({ ...recipe, motions, shots: recipe.shots.filter((s) => s.motion !== line) });
        },
      },
    ];
  };
  return (
    <>
      <Group title="Line">
        <div className="chips">
          {lines.map(([n]) => (
            <button key={n} type="button" className="btn" aria-pressed={n === name} onClick={() => setChosen(n)} {...menu(n, () => ofLine(n))}>
              {n}
            </button>
          ))}
          <button type="button" className="btn icon" aria-label="New line" title="New line" onClick={add}>
            <Plus aria-hidden />
          </button>
          <More title={name} acts={() => ofLine(name)} />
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
            {sound && (
              <>
                <audio ref={voice} src={sound} onLoadedMetadata={(e) => setSeconds(e.currentTarget.duration)} />
                <Line
                  key={sound}
                  voice={voice}
                  start={start}
                  length={length}
                  at={looking ? (eyeline.at ?? 0) : 0}
                  show={(at) => stage && props.setEyeline({ ...eyeline, motion: name, at })}
                />
              </>
            )}
            {stage && looking && cast.state?.owed?.includes("rig") && <p className="hint">The face was reshaped. Its joints are made first, which takes about two minutes.</p>}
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
          <div className="row">
            <button type="button" className="btn" disabled={!looking} onClick={() => props.setEyeline({ ...eyeline, motion: undefined, at: undefined })}>
              Stand still
            </button>
            <button type="button" className="btn primary" disabled={!seconds || cast.state?.status !== "ready"} onClick={() => props.film(name, length)}>
              <FilmSlate aria-hidden /> Film from this view
            </button>
          </div>
        </Group>
      )}
    </>
  );
}

/** The line, heard and seen at once: the voice plays here, and the live picture follows as fast as it can be taken. */
function Line(props: { voice: React.RefObject<HTMLAudioElement | null>; start: number; length: number; at: number; show: (at: number) => void }) {
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(props.at);
  const latest = useRef(props);
  latest.current = props;
  const seek = (at: number) => {
    setTime(at);
    latest.current.show(at);
    const sound = latest.current.voice.current;
    if (sound) sound.currentTime = Math.max(0, at - latest.current.start);
  };
  useEffect(() => {
    const sound = props.voice.current;
    if (!playing || !sound) return;
    const from = time >= props.length - 0.05 ? 0 : time;
    const began = performance.now() - from * 1000;
    let frame = 0;
    const tick = () => {
      const { start, length, show } = latest.current;
      const at = (performance.now() - began) / 1000;
      if (at >= length) return setPlaying(false);
      if (sound.paused && at >= start && at < start + sound.duration) {
        sound.currentTime = at - start;
        void sound.play();
      }
      setTime(at);
      show(at);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      sound.pause();
    };
  }, [playing]);
  return (
    <Playhead
      playing={playing}
      onPlay={() => setPlaying(!playing)}
      time={time}
      seconds={props.length}
      onSeek={(at) => {
        setPlaying(false);
        seek(at);
      }}
    />
  );
}
