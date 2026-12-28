import type { WorldPiece, WorldRecipe, WorldSky } from "@zoawu/contracts";
import { ArrowsOut, Copy, Crosshair, Cube, Cylinder, FlagPennant, Flashlight, Lamp, Lightbulb, MagnifyingGlass, Rectangle, Sphere, Trash, Triangle, WarningCircle } from "@phosphor-icons/react";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { worldApi, type LibraryCard, type WorldState } from "../shared/api";
import { menu, type Acts } from "../shared/Menu";
import { Slider, WARMTH } from "../shared/parts";
import type { WorldHandle } from "./useWorld";
import { Sign } from "../shared/Sign";
import { Loading } from "../shared/Wait";

export interface WorldPartProps {
  world: WorldHandle;
  recipe: WorldRecipe;
  state: WorldState | undefined;
  chosen: readonly string[];
  choose: (ids: string[]) => void;
  open: boolean;
  add: (piece: WorldPiece) => void;
  remove: (ids: readonly string[]) => void;
  copy: (ids: readonly string[]) => void;
  actsOf: (ids: readonly string[]) => Acts;
}
type Kind = "things" | "surfaces";
type Shape = Extract<WorldPiece, { what: "shape" }>;
type Light = Extract<WorldPiece, { what: "light" }>;

const SHAPES = { box: Cube, pillar: Cylinder, ball: Sphere, cone: Triangle, sheet: Rectangle } as const;
const LIGHTS = { bulb: Lightbulb, spot: Flashlight, panel: Lamp } as const;
const iconOf = (p: WorldPiece) => (p.what === "shape" ? SHAPES[p.shape] : p.what === "light" ? LIGHTS[p.light] : p.what === "start" ? FlagPennant : Cube);
const words = (id: string) => id.replaceAll(/[-_]+/g, " ");
const cm = (n: number) => (Math.abs(n) >= 100 ? `${(n / 100).toFixed(2)} m` : `${Math.round(n)} cm`);
const degrees = (n: number) => `${Math.round(n)}°`;
const percent = (n: number) => `${Math.round(n * 100)}%`;

/** The list of the library, asked for once. It says why when there is none. */
const shelves = new Map<Kind, Promise<LibraryCard[]>>();
function useLibrary(kind: Kind) {
  const [cards, setCards] = useState<LibraryCard[]>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let shelf = shelves.get(kind);
    if (!shelf) {
      shelf = worldApi.library(kind).then((r) => r.cards);
      shelves.set(kind, shelf);
      shelf.catch(() => shelves.delete(kind));
    }
    shelf.then(setCards, (error: Error) => setProblem(error.message));
  }, [kind]);
  return { cards, problem };
}

function Group(props: { title: string; children: ReactNode }) {
  return (
    <fieldset className="group">
      <legend>{props.title}</legend>
      {props.children}
    </fieldset>
  );
}

// ---------------------------------------------------------------- what stands here

const SHOWN = 200;

export function ThingsPart(props: WorldPartProps & { toAdd: () => void }) {
  const { recipe, state, chosen, choose, world } = props;
  const [search, setSearch] = useState("");
  const looked = useDeferredValue(search.trim().toLowerCase());
  const found = recipe.pieces.filter((p) => !looked || words(p.id).includes(looked) || p.id.includes(looked));
  const picked = recipe.pieces.filter((p) => chosen.includes(p.id));
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => void list.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest" }), [chosen]);
  const clashes = (state?.clashes ?? []).filter(([a, b]) => [a, b].every((id) => recipe.pieces.some((p) => p.id === id)));
  return (
    <>
      {picked.length > 0 && (
        <div className="scroll picked" key={chosen.join()}>
          <Group title={picked.length === 1 ? words(picked[0]!.id) : `${picked.length} things`}>
            {picked.length === 1 && <Measures {...props} piece={picked[0]!} />}
            <div className="row">
              <button type="button" className="btn" disabled={!props.open} onClick={() => void world.look({ piece: picked[0]!.id })}>
                <Crosshair aria-hidden /> Look at
              </button>
              <button type="button" className="btn" onClick={() => props.copy(chosen)}>
                <Copy aria-hidden /> Copy
              </button>
              <button type="button" className="btn" onClick={() => props.remove(chosen)}>
                <Trash aria-hidden /> Remove
              </button>
            </div>
          </Group>
        </div>
      )}
      <div className="scroll">
        {clashes.length > 0 && (
          <Group title="Standing in each other">
            <ul className="pieces">
              {clashes.slice(0, 5).map(([a, b, deep]) => (
                <li key={`${a} ${b}`}>
                  <button
                    type="button"
                    onClick={() => {
                      choose([a]);
                      void world.look({ piece: a });
                    }}
                  >
                    <WarningCircle aria-hidden className="warn" />
                    <span>
                      {words(a)} and {words(b)}
                    </span>
                    <small>{cm(deep)}</small>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="btn wide" onClick={() => void world.moveApart()}>
              Move apart
            </button>
          </Group>
        )}
        <Group title="Everything here">
          {recipe.pieces.length > 8 && (
            <label className="search">
              <MagnifyingGlass aria-hidden />
              <input type="search" name="find" aria-label="Find a thing" placeholder="Find" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
          )}
          <ul ref={list} className="pieces">
            {found.slice(0, SHOWN).map((p) => {
              const Icon = iconOf(p);
              const problem = p.what === "scan" ? state?.failed[p.scan.split("#")[0]!] : p.what === "shape" && p.surface ? state?.failed[p.surface] : undefined;
              return (
                <li
                  key={p.id}
                  {...menu(words(p.id), () => {
                    // On one of several that are chosen it is about all of them.
                    if (chosen.includes(p.id)) return props.actsOf(chosen);
                    choose([p.id]);
                    return props.actsOf([p.id]);
                  })}
                >
                  <button
                    type="button"
                    aria-pressed={chosen.includes(p.id)}
                    title={problem}
                    onClick={(e) =>
                      choose(e.ctrlKey || e.metaKey || e.shiftKey ? (chosen.includes(p.id) ? chosen.filter((c) => c !== p.id) : [...chosen, p.id]) : [p.id])
                    }
                    onDoubleClick={() => void world.look({ piece: p.id })}
                  >
                    {problem ? <WarningCircle aria-hidden className="warn" /> : <Icon aria-hidden />}
                    <span>{words(p.id)}</span>
                    {state?.owed?.includes(p.id) && !problem && <small>on its way</small>}
                    {problem && <small>did not come</small>}
                  </button>
                </li>
              );
            })}
          </ul>
          {found.length > SHOWN && <p className="hint">{found.length - SHOWN} more. Search to find them.</p>}
          <button type="button" className="btn" onClick={props.toAdd}>
            Add something
          </button>
        </Group>
      </div>
    </>
  );
}

function Measures({ piece, world, state }: WorldPartProps & { piece: WorldPiece }) {
  const [surfaces, setSurfaces] = useState(false);
  const set = (more: object, gesture: string) => {
    const now = world.now();
    if (now) world.change({ ...now, pieces: now.pieces.map((p) => (p.id === piece.id ? ({ ...p, ...more } as WorldPiece) : p)) }, `${piece.id}.${gesture}`);
  };
  const [pitch, yaw, roll] = piece.turn ?? [0, 0, 0];
  const round = ((((yaw + 180) % 360) + 360) % 360) - 180;
  const problem = piece.what === "scan" ? state?.failed[piece.scan.split("#")[0]!] : piece.what === "shape" && piece.surface ? state?.failed[piece.surface] : undefined;
  return (
    <>
      {problem && <p className="hint warn">{problem}</p>}
      <div className="xyz" role="group" aria-label="Place in cm">
        {(["Left, right", "Forward, back", "Height"] as const).map((label, i) => (
          <label key={label} title={label}>
            <span aria-hidden>{"XYZ"[i]}</span>
            <input
              type="number"
              name={label}
              aria-label={`${label}, cm`}
              step={10}
              value={Math.round(piece.at[i]! * 10) / 10}
              onChange={(e) => Number.isFinite(e.target.valueAsNumber) && set({ at: piece.at.map((n, k) => (k === i ? e.target.valueAsNumber : n)) }, `at${i}`)}
            />
          </label>
        ))}
      </div>
      <Slider label="Turned" min={-180} max={180} step={1} value={round} shown={degrees(round)} onChange={(n) => set({ turn: [pitch, n, roll] }, "yaw")} />
      {piece.what === "scan" && <Variants scan={piece.scan} onPick={(scan) => set({ scan }, "")} />}
      {(piece.what === "scan" || piece.what === "asset") && (
        <Slider label="Size" min={0.2} max={4} step={0.01} value={piece.size ?? 1} shown={percent(piece.size ?? 1)} onChange={(size) => set({ size }, "size")} />
      )}
      {piece.what === "shape" && (
        <>
          {(["Width", "Depth", "Height"] as const).map((label, i) => (
            <Slider
              key={label}
              label={label}
              min={1}
              max={Math.max(1000, 10 ** Math.ceil(Math.log10(piece.size[i]! + 1)))}
              step={1}
              value={piece.size[i]!}
              shown={cm(piece.size[i]!)}
              onChange={(n) => set({ size: piece.size.map((s, k) => (k === i ? n : s)) }, label)}
            />
          ))}
          <button type="button" className="btn" aria-expanded={surfaces} onClick={() => setSurfaces(!surfaces)}>
            {piece.surface ? `Surface: ${words(piece.surface)}` : "Choose a surface"}
          </button>
          {surfaces && (
            <Shelf
              kind="surfaces"
              chosen={piece.surface}
              onPick={(card) => set({ surface: card.id, tile: Math.max(50, card.size[0] || 200) }, "surface")}
            />
          )}
          {piece.surface && <Slider label="Pattern" min={20} max={1000} step={5} value={piece.tile ?? 200} shown={cm(piece.tile ?? 200)} onChange={(tile) => set({ tile }, "tile")} />}
        </>
      )}
      {piece.what === "light" && <LampMeasures piece={piece} pitch={pitch} set={set} turn={(n) => set({ turn: [n, yaw, roll] }, "pitch")} />}
      {(piece.what === "scan" || piece.what === "shape" || piece.what === "asset") && (
        <div className="chips">
          <button type="button" className="btn" aria-pressed={Boolean(piece.loose)} title="It falls, rolls and can be pushed around" onClick={() => set({ loose: !piece.loose }, "")}>
            Loose
          </button>
          <button type="button" className="btn" aria-pressed={piece.solid !== false} title="Nobody walks through it" onClick={() => set({ solid: piece.solid === false }, "")}>
            Solid
          </button>
        </div>
      )}
    </>
  );
}

/** Which of several things that came in one file, such as the pieces of a fence. */
function Variants({ scan, onPick }: { scan: string; onPick: (scan: string) => void }) {
  const { cards } = useLibrary("things");
  const [id = "", part = "0"] = scan.split("#");
  const parts = cards?.find((c) => c.id === id)?.parts;
  if (!parts) return null;
  return (
    <label className="field">
      <span>Which of {parts.length}</span>
      <select name="variant" value={part} onChange={(e) => onPick(e.target.value === "0" ? id : `${id}#${e.target.value}`)}>
        <option value="whole">All together</option>
        {parts.map((p, i) => (
          <option key={i} value={i}>
            {words(p.name)}, {p.size.join(" × ")} cm
          </option>
        ))}
      </select>
    </label>
  );
}

function LampMeasures({ piece, pitch, set, turn }: { piece: Light; pitch: number; set: (more: object, gesture: string) => void; turn: (pitch: number) => void }) {
  const log = Math.log10(Math.max(10, piece.lumens));
  return (
    <>
      <Slider label="Brightness" min={1} max={5.5} step={0.01} value={log} shown={`${Math.round(piece.lumens).toLocaleString("en")} lm`} onChange={(n) => set({ lumens: Math.round(10 ** n) }, "lumens")} />
      <Slider label="Warmth" min={1800} max={12000} step={50} value={piece.kelvin ?? 3200} shown={`${piece.kelvin ?? 3200} K`} paint={WARMTH} onChange={(kelvin) => set({ kelvin, colour: undefined }, "kelvin")} />
      <Slider label="Reach" min={100} max={6000} step={50} value={piece.reach ?? 1500} shown={cm(piece.reach ?? 1500)} onChange={(reach) => set({ reach }, "reach")} />
      {piece.light !== "bulb" && <Slider label="Tilted" min={-90} max={90} step={1} value={pitch} shown={degrees(pitch)} onChange={turn} />}
      {piece.light === "spot" && <Slider label="Cone" min={5} max={80} step={1} value={piece.cone ?? 45} shown={degrees(piece.cone ?? 45)} onChange={(cone) => set({ cone }, "cone")} />}
    </>
  );
}

// ---------------------------------------------------------------- what can come here

/** The floor in front of the camera, where a new thing is seen at once. */
export function ahead(state: WorldState | undefined): [number, number, number] {
  const view = state?.view;
  if (!view) return [0, 0, 0];
  const [from, to] = [view.at, view.to];
  const way = to.map((n, i) => n - from[i]!) as [number, number, number];
  const long = Math.hypot(...way) || 1;
  const down = -way[2] / long;
  const far = down > 0.05 ? Math.min(900, from[2] / down) : 600;
  return [Math.round(from[0] + (way[0] / long) * far), Math.round(from[1] + (way[1] / long) * far), 0];
}

export function AddPart({ add, state, own }: WorldPartProps & { own: ReactNode }) {
  const at = () => ahead(state);
  const shape = (kind: Shape["shape"], size: Shape["size"]) => () => add({ id: kind, what: "shape", shape: kind, size, at: at() });
  const light = (kind: Light["light"], more: Partial<Light>) => () => add({ id: kind, what: "light", light: kind, lumens: 3000, kelvin: 3000, ...more, at: [at()[0], at()[1], 260] });
  const plain = [
    ["Box", Cube, shape("box", [100, 100, 100])],
    ["Wall", Rectangle, shape("box", [400, 20, 300])],
    ["Pillar", Cylinder, shape("pillar", [40, 40, 300])],
    ["Ball", Sphere, shape("ball", [100, 100, 100])],
    ["Lamp", Lightbulb, light("bulb", {})],
    ["Spot", Flashlight, light("spot", { turn: [-90, 0, 0] })],
    ["Panel", Lamp, light("panel", { turn: [-90, 0, 0], wide: 120, tall: 30 })],
    ["Start", FlagPennant, () => add({ id: "start", what: "start", at: [at()[0], at()[1], 100] })],
  ] as const;
  return (
    <>
      <Group title="Building blocks">
        <div className="blocks">
          {plain.map(([label, Icon, onClick]) => (
            <button key={label} type="button" onClick={onClick} title={label === "Start" ? "Where the player begins" : undefined}>
              <Icon aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </Group>
      <Group title="Your own models">{own}</Group>
      <Group title="Scans of real things">
        <Shelf kind="things" onPick={(card) => add({ id: card.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 36), what: "scan", scan: card.id, at: at() })} />
      </Group>
    </>
  );
}

const PAGE = 24;

function Shelf({ kind, chosen, onPick }: { kind: Kind; chosen?: string | undefined; onPick: (card: LibraryCard) => void }) {
  const { cards, problem } = useLibrary(kind);
  const [search, setSearch] = useState("");
  const [pages, setPages] = useState(1);
  const looked = useDeferredValue(search);
  const found = useMemo(() => {
    const asked = looked.toLowerCase().split(/\s+/).filter(Boolean);
    return (cards ?? []).filter((c) => {
      const text = `${c.name} ${c.id} ${c.tags.join(" ")}`.toLowerCase();
      return asked.every((w) => text.includes(w));
    });
  }, [cards, looked]);
  if (problem) {
    return (
      <p className="hint">
        {problem} <a href="#/tools">Open Tools</a>
      </p>
    );
  }
  return (
    <>
      <label className="search">
        <MagnifyingGlass aria-hidden />
        <input
          type="search"
          name={`search-${kind}`}
          aria-label={`Search ${kind}`}
          placeholder={kind === "things" ? "Barrel, sofa, street lamp" : "Brick, wood, concrete"}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPages(1);
          }}
        />
      </label>
      {!cards ? (
        <Loading small what="Opens the library of scans" />
      ) : found.length === 0 ? (
        <p className="hint">Nothing by that name. Try one word, in English.</p>
      ) : (
        <ul className="cards">
          {found.slice(0, pages * PAGE).map((card) => (
            <li key={card.id}>
              <button type="button" aria-pressed={kind === "surfaces" ? chosen === card.id : undefined} title={card.about || card.name} onClick={() => onPick(card)}>
                {card.picture ? <img src={card.picture} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="thumb-empty"><Cube aria-hidden /></span>}
                <span>{card.name}</span>
                {kind === "things" && <small>{card.parts ? `${card.parts.length} to choose from` : `${card.size.join("×")} cm`}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > pages * PAGE && (
        <button type="button" className="btn" onClick={() => setPages(pages + 1)}>
          <ArrowsOut aria-hidden /> Show more of {found.length}
        </button>
      )}
      {cards && <p className="hint">
          {cards.some((card) => card.id.startsWith("acg-"))
            ? <><Sign of="polyhaven" /> <Sign of="ambientcg" /> From Poly Haven and ambientCG, free for any use.</>
            : <><Sign of="polyhaven" /> From Poly Haven, free for any use.</>}
        </p>}
    </>
  );
}

// ---------------------------------------------------------------- the sky

const HOURS: ReadonlyArray<readonly [string, Partial<WorldSky>]> = [
  ["Morning", { sun_height: 14, clouds: 0.3, fog: 0.25, rain: 0, warmth: 6200 }],
  ["Noon", { sun_height: 62, clouds: 0.25, fog: 0.05, rain: 0, warmth: 6500 }],
  ["Golden hour", { sun_height: 7, clouds: 0.35, fog: 0.15, rain: 0, warmth: 6500 }],
  ["Dusk", { sun_height: -3, clouds: 0.4, fog: 0.2, rain: 0, warmth: 6800 }],
  ["Night", { sun_height: -30, clouds: 0.3, fog: 0.15, rain: 0, warmth: 6500 }],
  ["After rain", { rain: 0, wet: 0.85, clouds: 0.6, fog: 0.25 }],
];

export function SkyPart({ recipe, world }: WorldPartProps) {
  const { sky } = recipe;
  const set = (more: Partial<WorldSky>, gesture = "") => world.change({ ...recipe, sky: { ...sky, ...more } }, gesture && `sky.${gesture}`);
  const knob = (label: string, key: Exclude<keyof WorldSky, "grade" | "lighting">, min: number, max: number, step: number, shown: (n: number) => string, paint?: string) => (
    <Slider key={key} label={label} min={min} max={max} step={step} value={sky[key]} shown={shown(sky[key])} {...(paint && { paint })} onChange={(n) => set({ [key]: n }, key)} />
  );
  return (
    <>
      <Group title="Time of day">
        <div className="chips">
          {HOURS.map(([name, hour]) => (
            <button key={name} type="button" className="btn" aria-pressed={Object.entries(hour).every(([k, v]) => sky[k as keyof WorldSky] === v)} onClick={() => set(hour)}>
              {name}
            </button>
          ))}
        </div>
        {knob("Sun over the horizon", "sun_height", -40, 90, 0.5, (n) => (n < -6 ? "night" : degrees(n)))}
        {knob("Sun from", "sun_bearing", -180, 180, 1, degrees)}
      </Group>
      <Group title="Weather">
        {knob("Clouds", "clouds", 0, 1, 0.01, percent)}
        {knob("Fog", "fog", 0, 1, 0.01, percent)}
        {knob("Wet ground", "wet", 0, 1, 0.01, percent)}
        {knob("Wind", "wind", 0, 30, 0.5, (n) => `${n} m/s`)}
        {knob("Wind to", "wind_bearing", -180, 180, 1, degrees)}
      </Group>
      <Group title="Picture">
        {knob("Exposure", "exposure", -4, 4, 0.05, (n) => `${n > 0 ? "+" : ""}${n.toFixed(1)} EV`)}
        {knob("White", "warmth", 2500, 12000, 50, (n) => `${n} K`)}
      </Group>
    </>
  );
}
