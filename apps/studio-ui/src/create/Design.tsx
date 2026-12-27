import { ArrowsClockwise, Cube, DownloadSimple, Eraser, MagicWand, MapPin, PaintBrush, Plus, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from "react";
import type { WorldPiece } from "@zoawu/contracts";
import { designActs } from "../shared/acts";
import { designApi, worldApi, type Design as DesignCard, type Designs, type Detail, type OwnModel, type WorldList } from "../shared/api";
import { freeName } from "../shared/eyeline";
import { complain, discard, menu } from "../shared/Menu";
import { AttachButton, PaperShelf, usePapers } from "../shared/papers";
import { Island, Segments, Slider } from "../shared/parts";
import { SignPicker } from "../shared/Sign";
import { usePicture } from "../shared/useRecipe";
import { Viewer } from "../shared/Viewer";
import { askOf, useMind, type Mind } from "../shared/words";
import { Backdrop, Workspace } from "../shared/Workspace";
import { Making } from "./Making";
import { base64 } from "./Models";
import { Fact, LookTools, saveAs, useLook, VIEW_MODES } from "./stage";

const LOOK_AGAIN_MS = 1500;
const HERE = "pictures";
const [ARTIST, DETAIL] = ["zoawu.create.artist", "zoawu.create.detail"];
/** The programs that draw work on a square of this many points. */
const SIDE = 1024;
const SIDES = ["Width", "Depth", "Height"] as const;
const sameSize = (a: readonly number[], b: readonly number[]) => a.every((n, i) => n === b[i]);

export interface DesignProps {
  projectId: string;
  minds: readonly Mind[];
  /** The subscriptions that draw, by id and name. */
  artists: ReadonlyArray<readonly [id: string, name: string]>;
  /** The mind of this game's tool set. */
  picked: string | undefined;
  /** What stands above everything in the settings. */
  head: ReactNode;
  open: (room: "world", id?: string) => void;
  notify: (message: string) => void;
}

/** What is being designed in this game. While something is made, it looks again. */
function useDesigns(projectId: string) {
  const [all, setAll] = useState<Designs>();
  const works = all?.designs.some((d) => d.work && !d.work.problem);
  useEffect(() => {
    let gone = false;
    const look = () => designApi.list(projectId).then((next) => !gone && setAll(next), (error) => all ? undefined : complain(error));
    void look();
    const timer = works ? setInterval(look, LOOK_AGAIN_MS) : undefined;
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [projectId, works]);
  return { all, setAll, look: () => designApi.list(projectId).then(setAll, complain) };
}

/**
 * Any thing, from words to a model in the game, in one go. Who wants to have a say in between takes the picture first,
 * because that takes seconds: it is changed until it is right, by words and only where somebody paints if they like.
 */
export function Design({ projectId, minds, artists, picked, head, open, notify }: DesignProps) {
  const { all, setAll, look: lookAgain } = useDesigns(projectId);
  const [own, setOwn] = useState<OwnModel[]>([]);
  const loadOwn = useCallback(() => worldApi.models(projectId).then((r) => setOwn(r.models), complain), [projectId]);
  useEffect(() => void loadOwn(), [loadOwn]);
  const [places, setPlaces] = useState<WorldList>();
  useEffect(() => void worldApi.list(projectId).then(setPlaces, complain), [projectId]);

  const [chosen, setChosen] = useState<string | null>();
  const [pickedStep, setStep] = useState<number>();
  const [pickedModel, setModel] = useState<string>();
  const [view, setView] = useState<"picture" | "model" | "making">("picture");
  const [busy, setBusy] = useState(false);
  const { mind, setMind } = useMind(minds, picked);
  const by = mind ? askOf(mind) : {};
  const [drawer, setDrawer] = useState(() => localStorage.getItem(ARTIST));
  const drawers = [...artists, ...(all?.can.draw ? [[HERE, "This computer"] as const] : [])];
  // A subscription draws while nobody says otherwise: it leaves the graphics card to the model.
  const draws = drawers.find(([id]) => id === drawer)?.[0] ?? drawers[0]?.[0];
  const artist = draws === HERE ? undefined : draws;
  const [detail, setDetailNow] = useState<Detail>(() => (localStorage.getItem(DETAIL) === "best" ? "best" : "high"));
  const setDetail = (next: Detail) => {
    localStorage.setItem(DETAIL, next);
    setDetailNow(next);
  };
  const paint = useRef<PaintHandle>(null);
  const [painting, setPainting] = useState(false);
  const [painted, setPainted] = useState(false);
  const [brush, setBrush] = useState(60);
  const look = useLook();
  const [triangles, setTriangles] = useState<number>();

  // Nobody chose yet: the newest one, or an empty sheet.
  const design = chosen === null ? undefined : (all?.designs.find((d) => d.id === chosen) ?? (chosen === undefined ? all?.designs[0] : undefined));
  const step = design?.steps.find((s) => s.n === pickedStep) ?? design?.steps.at(-1);
  const models = step?.models.flatMap((id) => own.find((m) => m.id === id) ?? []) ?? [];
  const model = models.find((m) => m.id === pickedModel) ?? models.at(-1);
  const works = design?.work && !design.work.problem;
  const shown = works && (view === "making" || !step) ? "making" : view === "model" && model ? "model" : "picture";

  // What has just been made is what somebody waits to see.
  const before = useRef<{ id: string; steps: number; models: number }>(undefined);
  const count = design && { id: design.id, steps: design.steps.length, models: design.steps.reduce((sum, s) => sum + s.models.length, 0) };
  useEffect(() => {
    const was = before.current;
    before.current = count;
    if (!count) return;
    if (was?.id !== count.id) {
      setStep(undefined);
      setModel(undefined);
      setView(design!.steps.at(-1)?.models.length ? "model" : "picture");
    } else if (count.steps > was.steps) {
      setStep(undefined);
      if (!works) setView("picture");
    } else if (count.models > was.models) {
      setModel(undefined);
      void loadOwn().then(() => setView("model"));
    }
  }, [count?.id, count?.steps, count?.models]);
  useEffect(() => {
    if (works) setView("making");
  }, [design?.id, works]);
  useEffect(() => {
    paint.current?.clear();
    setPainting(false);
  }, [design?.id, step?.n, shown]);

  const ask = async (work: () => Promise<Designs>): Promise<boolean> => {
    setBusy(true);
    try {
      setAll(await work());
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const stop = () => design && designApi.stop(projectId, design.id).then(setAll, complain);
  const off = busy || Boolean(works);
  const can = all?.can;
  const helper = minds.length > 1 && mind && (
    <SignPicker bare label="Who puts it into words" options={minds.map(([id, name]) => ({ id, name }))} value={mind[0]} onChange={setMind} />
  );

  const drawnBy = drawers.length > 1 && draws && (
    <SignPicker
      bare
      label="Who draws it"
      options={drawers.map(([id, name]) => ({ id, name }))}
      value={draws}
      onChange={(id) => {
        localStorage.setItem(ARTIST, id);
        setDrawer(id);
      }}
    />
  );
  const fine = <DetailField detail={detail} setDetail={setDetail} />;

  const settings = (
    <>
      <div className="sheet-head">{head}</div>
      {!design || !can ? (
        can && (
          <NewDesign
            key="new"
            can={{ ...can, draw: draws !== undefined }}
            helper={helper}
            drawnBy={drawnBy}
            online={artist !== undefined}
            fine={fine}
            off={busy}
            begin={(wish) =>
              ask(async () => {
                const made = await designApi.create(projectId, { ...wish, ...by, artist, detail });
                setChosen(made.id);
                return made;
              })
            }
          />
        )
      ) : (
        <>
          <div className="scroll design-steps">
            <section className="group">
              <h2>Pictures</h2>
              {design.steps.length > 0 && (
                <ul className="design-pictures" aria-label="Pictures">
                  {design.steps.map((s) => (
                    <li key={s.n}>
                      <button
                        type="button"
                        aria-pressed={s.n === step?.n}
                        title={s.words}
                        onClick={() => {
                          setStep(s.n);
                          setModel(undefined);
                          setView("picture");
                        }}
                      >
                        <StepPicture projectId={projectId} design={design.id} n={s.n} label={`Picture ${s.n}: ${s.words}`} />
                        {s.models.some((id) => own.some((m) => m.id === id)) && <Cube weight="fill" aria-label="Has a model" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="btn" disabled={off || !draws} onClick={() => void ask(() => designApi.draw(projectId, design.id, { ...by, artist }))}>
                <ArrowsClockwise aria-hidden /> Draw another one
              </button>
              {drawnBy && (
                <div className="row">
                  <span>Drawn by</span>
                  {drawnBy}
                </div>
              )}
            </section>
            {step && (
              <Change
                key={`${design.id}/${step.n}`}
                off={off || !can.change}
                helper={helper}
                painting={painting}
                painted={painted}
                brush={brush}
                setBrush={setBrush}
                setPainting={(on) => {
                  setPainting(on);
                  if (on) setView("picture");
                }}
                clear={() => paint.current?.clear()}
                change={(words) =>
                  ask(async () => {
                    const mask = painted ? await paint.current?.mask() : undefined;
                    return designApi.change(projectId, design.id, { from: step.n, words, ...(mask && { mask }), ...by });
                  })
                }
              />
            )}
            {can.draw && !can.change && <p className="hint">To change pictures, remove Pictures under <a href="#/tools">Tools</a> and install it again. The new one can.</p>}
            <button type="button" className="btn" disabled={busy} onClick={() => void discard(projectId, { what: "design", of: design.id }, lookAgain)}>
              <Trash aria-hidden /> Remove this design
            </button>
            <p className="hint">Its models stay in the game. What you remove can be brought back in Library.</p>
          </div>
          {step && (
            <Shape
              key={design.id}
              design={design}
              photo={step.own && step.from === undefined && can.change}
              fine={fine}
              again={models.length > 0} off={off || !can.shape} missing={!can.shape}
              shape={(size, clear) => void ask(() => designApi.shape(projectId, design.id, { from: step.n, size, clear, detail }))}
            />
          )}
        </>
      )}
    </>
  );

  const details = (
    <div className="scroll">
      <h2>Details</h2>
      {model && design && step ? (
        <>
          {models.length > 1 && (
            <label className="row">
              <span>Model</span>
              <select name="model" value={model.id} onChange={(e) => { setModel(e.target.value); setView("model"); }}>
                {models.map((m, i) => (
                  <option key={m.id} value={m.id}>
                    {i + 1}: {m.size.join("×")} cm
                  </option>
                ))}
              </select>
            </label>
          )}
          <dl>
            <Fact label="Size" value={`${model.size.join(" × ")} cm`} />
            {triangles !== undefined && <Fact label="Triangles" value={triangles.toLocaleString("en-US")} />}
            <Fact label="Release" value={step.free ? "Allowed" : "Check first"} />
            {step.by.length > 0 && <Fact label="Picture by" value={[...new Set(step.by)].join(", ")} />}
          </dl>
          {step.own && <p className="hint warn">It began with a picture of yours. Zoawu does not know whose that is, so a release asks for a cleared one.</p>}
          {!step.own && !step.free && <p className="hint warn">A subscription drew the picture. Zoawu does not know what its maker allows with it, so a release asks for a cleared one. What this computer draws is allowed.</p>}
          <Sides
            key={model.id}
            size={model.size}
            off={busy}
            apply={(size) =>
              void ask(async () => {
                const made = await designApi.resize(projectId, design.id, { model: model.id, size });
                await loadOwn();
                setModel(made.model);
                return made;
              })
            }
          />
          <PutInto
            places={places}
            off={busy}
            put={async (place) => {
              setBusy(true);
              try {
                await putInto(projectId, place, model, design.steps.flatMap((s) => s.models));
                open("world", place);
              } catch (error) {
                complain(error);
              } finally {
                setBusy(false);
              }
            }}
          />
          <button type="button" className="btn" onClick={() => void worldApi.modelFile(projectId, model.id).then((b) => saveAs(new Blob([b]), `${model.id.slice(4)}.glb`)).catch(complain)}>
            <DownloadSimple aria-hidden /> Download GLB
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void discard(projectId, { what: "model", of: model.id }, loadOwn)}>
            <Trash aria-hidden /> Remove this model
          </button>
        </>
      ) : (
        <p className="hint">{design ? "When the picture is right, make the model of it. Its size, and the way into a place of your game, are here then." : "Say what it is, and the model of it stands here minutes later. With Draw it you see the picture first and can change it before the model is made."}</p>
      )}
    </div>
  );

  return (
    <Workspace
      name="create"
      sheets={[
        { id: "settings", label: "Settings", side: "left", width: 332, children: settings },
        { id: "details", label: "Details", side: "right", width: 300, children: details },
      ]}
      shelf={
        all && all.designs.length > 0 && (
          <nav className="strip" aria-label="Designs">
            <button type="button" className="strip-new" aria-label="New design" title="New design" aria-pressed={!design} onClick={() => setChosen(null)}>
              <Plus aria-hidden />
            </button>
            {all.designs.map((d) => (
              <button
                type="button"
                key={d.id}
                aria-pressed={d.id === design?.id}
                aria-label={d.name}
                title={d.name}
                onClick={() => setChosen(d.id)}
                {...menu(d.name, () => designActs(projectId, d, { after: lookAgain }))}
              >
                <StepPicture projectId={projectId} design={d.id} n={d.steps.at(-1)?.n} label="" />
              </button>
            ))}
          </nav>
        )
      }
    >
      <section className="stage" aria-label={shown === "model" ? "3D view" : shown === "making" ? "Being made" : "Picture"}>
        {shown === "making" && design?.work ? (
          <Making projectId={projectId} design={design.id} n={step?.n} work={design.work} stop={() => void stop()} />
        ) : shown === "model" && model ? (
          <Backdrop>
            <Viewer
              modelKey={model.id}
              load={() =>
                worldApi.modelFile(projectId, model.id).then((glb) => {
                  setTriangles(trianglesOf(glb));
                  return glb;
                })
              }
              mode={look.mode}
              spin={look.spin}
              grid={look.grid}
              label={`3D view of ${model.name}`}
              onError={(message) => notify(`Could not show the model. ${message}`)}
              handle={look.viewer}
            />
          </Backdrop>
        ) : (
          design && step && <Paint key={`${design.id}/${step.n}`} projectId={projectId} design={design.id} n={step.n} words={step.words} on={painting && !off} brush={brush} handle={paint} painted={setPainted} />
        )}
        <header className="stage-title">
          <h1>{design?.name ?? "What does your game need?"}</h1>
          <p>{design ? (step ? step.words : "") : "Say it in your own words, in any language."}</p>
        </header>
        {step && (
          <div className="stage-bar glass">
            <Segments label="What is shown" options={[...(works ? [["making", "Being made"]] as const : []), ["picture", "Picture"], ...(model ? [["model", "Model"]] as const : [])]} value={shown} onChange={setView} />
            {shown === "model" && <Segments label="Surface view" options={VIEW_MODES} value={look.mode} onChange={look.setMode} />}
          </div>
        )}
        {shown === "model" && model && <LookTools look={look} name={model.id.slice(4)} notify={notify} />}
        <Island tone="bad">
          {design?.work?.problem && (
            <>
              <span>{design.work.problem}</span>
              <button type="button" className="btn" onClick={() => void stop()}>
                Put away
              </button>
            </>
          )}
        </Island>
      </section>
    </Workspace>
  );
}

interface NewDesignProps {
  can: Designs["can"];
  helper: ReactNode;
  drawnBy: ReactNode;
  /** A subscription draws. */
  online: boolean;
  fine: ReactNode;
  off: boolean;
  begin: (wish: { words: string; size: number; picture?: string; make: boolean }) => Promise<boolean>;
}
function NewDesign({ can, helper, drawnBy, online, fine, off, begin }: NewDesignProps) {
  const [words, setWords] = useState("");
  const [size, setSize] = useState(100);
  const papers = usePapers();
  const picture = papers.papers.find((p) => p.url);
  const ready = words.trim().length > 1 && size >= 1 && !papers.reading && (picture !== undefined || can.draw);
  const submit = async (event: FormEvent, make: boolean) => {
    event.preventDefault();
    if (!ready || off || (make && !can.shape)) return;
    const given = picture && (await squared(picture.data));
    if (await begin({ words: words.trim(), size, make, ...(given && { picture: given }) })) papers.clear();
  };
  return (
    <>
      <form id="design" className="scroll" {...papers.takes} onSubmit={(e) => void submit(e, can.shape)}>
        <label className="field">
          <span>What it is</span>
          <textarea
            name="words"
            rows={4}
            maxLength={600}
            placeholder="An old brass diving helmet, dented, with green patina and three round windows"
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        </label>
        <PaperShelf from={papers} />
        <div className="row">
          <span>{picture ? "Made from your picture" : "A photo of it, if you have one"}</span>
          <AttachButton from={papers} disabled={off} />
        </div>
        <SizeField size={size} setSize={setSize} />
        {fine}
        {drawnBy && !picture && (
          <div className="row">
            <span>Drawn by</span>
            {drawnBy}
          </div>
        )}
        {helper && (
          <div className="row">
            <span>Put into words by</span>
            {helper}
          </div>
        )}
      </form>
      <div className="sheet-foot">
        <button type="submit" form="design" className="btn primary big" disabled={!ready || off || !can.shape}>
          <Cube weight="fill" aria-hidden /> Make the model
        </button>
        <button type="button" className="btn" disabled={!ready || off} onClick={(e) => void submit(e, false)}>
          {picture ? "Begin with it" : "Draw it"}
        </button>
        <p className="hint">
          {can.draw && can.shape ? (online ? "Your subscription draws the picture, this computer makes the model of it." : "Drawn and shaped on this computer. Free.") : <>Install {can.draw ? "Shapes" : can.shape ? "Pictures" : "Pictures and Shapes"} under <a href="#/tools">Tools</a> first. Both are free and work on this computer.</>}
        </p>
      </div>
    </>
  );
}

function DetailField({ detail, setDetail }: { detail: Detail; setDetail: (detail: Detail) => void }) {
  return (
    <label className="row">
      <span>Detail</span>
      <select name="detail" value={detail} onChange={(e) => setDetail(e.target.value as Detail)}>
        <option value="high">High, about 10 minutes</option>
        <option value="best">Highest, about 30 minutes</option>
      </select>
    </label>
  );
}

function SizeField({ size, setSize }: { size: number; setSize: (size: number) => void }) {
  return (
    <label className="row">
      <span>Longest side</span>
      <span className="design-cm">
        <input type="number" name="size" min={1} max={10000} value={size || ""} onChange={(e) => setSize(Math.round(Number(e.target.value)))} /> cm
      </span>
    </label>
  );
}

/** Says what is wrong with the picture, for all of it or for the part that is painted over. */
function Change(props: {
  off: boolean;
  helper: ReactNode;
  painting: boolean;
  painted: boolean;
  brush: number;
  setBrush: (size: number) => void;
  setPainting: (on: boolean) => void;
  clear: () => void;
  change: (words: string) => Promise<boolean>;
}) {
  const [words, setWords] = useState("");
  const { off, painting, painted } = props;
  return (
    <form
      className="group"
      onSubmit={(e) => {
        e.preventDefault();
        if (words.trim().length > 1 && !off) void props.change(words.trim()).then((ok) => ok && setWords(""));
      }}
    >
      <h2>What you do not like</h2>
      <textarea name="change" aria-label="What should change" rows={2} maxLength={600} placeholder={painted ? "What should be there instead" : "Make the handle longer and of dark wood"} value={words} onChange={(e) => setWords(e.target.value)} />
      <div className="row">
        <button type="button" className="btn" aria-pressed={painting} disabled={off} onClick={() => props.setPainting(!painting)}>
          <PaintBrush aria-hidden /> Paint the part
        </button>
        {painted && (
          <button type="button" className="btn" onClick={props.clear}>
            <Eraser aria-hidden /> Clear
          </button>
        )}
      </div>
      {painting && <Slider label="Brush" min={15} max={200} step={5} value={props.brush} shown={String(props.brush)} onChange={props.setBrush} />}
      <p className="hint">{painted ? "Only what is painted changes." : "Without paint, the words decide which part it is."}</p>
      <div className="row">
        {props.helper}
        <button type="submit" className="btn" disabled={off || words.trim().length < 2}>
          <MagicWand aria-hidden /> Change it
        </button>
      </div>
    </form>
  );
}

interface ShapeProps {
  design: DesignCard;
  /** Nobody took the thing out of its background yet. */
  photo: boolean;
  fine: ReactNode;
  again: boolean;
  off: boolean;
  missing: boolean;
  shape: (size: number, clear: boolean) => void;
}
function Shape({ design, photo, fine, again, off, missing, shape }: ShapeProps) {
  const [size, setSize] = useState(design.size);
  const [clear, setClear] = useState(true);
  return (
    <form
      className="sheet-foot"
      onSubmit={(e) => {
        e.preventDefault();
        if (!off && size >= 1) shape(size, photo && clear);
      }}
    >
      <SizeField size={size} setSize={setSize} />
      {fine}
      {photo && (
        <label className="row">
          <span>Take the background away first</span>
          <input type="checkbox" name="clear" checked={clear} onChange={(e) => setClear(e.target.checked)} />
        </label>
      )}
      <button type="submit" className="btn primary big" disabled={off || size < 1}>
        <Cube weight="fill" aria-hidden /> {again ? "Try the model again" : "Make the model"}
      </button>
      <p className="hint">{missing ? <>Install Shapes under <a href="#/tools">Tools</a> first.</> : "The sides that the picture does not show are made up."}</p>
    </form>
  );
}

/** Another size, as a model of its own: what stands in the game already does not move. */
function Sides({ size, off, apply }: { size: readonly number[]; off: boolean; apply: (size: number[]) => void }) {
  const [now, setNow] = useState([...size]);
  const [together, setTogether] = useState(true);
  const set = (side: number, value: number) => setNow(now.map((n, i) => (i === side ? value : together && value >= 1 ? Math.max(1, Math.round((size[i]! / size[side]!) * value)) : n)));
  return (
    <form
      className="group"
      onSubmit={(e) => {
        e.preventDefault();
        apply(now);
      }}
    >
      <h2>Size</h2>
      <div className="design-sides">
        {SIDES.map((side, i) => (
          <label key={side} className="field">
            <span>{side}</span>
            <input type="number" name={side.toLowerCase()} min={1} max={10000} value={now[i] || ""} onChange={(e) => set(i, Math.round(Number(e.target.value)))} />
          </label>
        ))}
      </div>
      <label className="row">
        <span>Keep its proportions</span>
        <input type="checkbox" name="together" checked={together} onChange={(e) => setTogether(e.target.checked)} />
      </label>
      <button type="submit" className="btn" disabled={off || sameSize(now, size) || now.some((n) => !(n >= 1))}>
        Take this size
      </button>
    </form>
  );
}

function PutInto({ places, off, put }: { places: WorldList | undefined; off: boolean; put: (place: string) => Promise<void> }) {
  const [chosen, setChosen] = useState<string>();
  const place = places?.places.find((p) => p.id === chosen) ?? places?.places.find((p) => p.open) ?? places?.places[0];
  if (!places) return null;
  return (
    <section className="group">
      <h2>In your game</h2>
      {place ? (
        <>
          <label className="row">
            <span>Place</span>
            <select name="place" value={place.id} onChange={(e) => setChosen(e.target.value)}>
              {places.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn primary" disabled={off} onClick={() => void put(place.id)}>
            <MapPin aria-hidden /> Put it there
          </button>
          <p className="hint">Where an earlier model of this design stands, the new one takes its place.</p>
        </>
      ) : (
        <p className="hint">{places.stage ? <>Make a place in <a href="#/world">World</a> first. The model waits there under Add.</> : "Places need a game with Unreal. Download the model to use it elsewhere."}</p>
      )}
    </section>
  );
}

/** Beside the start, where somebody sees it at once. Earlier models of the same thing are exchanged where they stand. */
async function putInto(projectId: string, place: string, { id, name }: OwnModel, earlier: readonly string[]) {
  const { recipe, revision } = await worldApi.read(projectId, place);
  const old = new Set(earlier.filter((m) => m !== id));
  let pieces = recipe.pieces.map((p) => (p.what === "scan" && old.has(p.scan) ? { ...p, scan: id } : p));
  if (!pieces.some((p) => p.what === "scan" && p.scan === id)) {
    const start = pieces.find((p) => p.what === "start")?.at ?? [0, 0, 0];
    const wanted = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "model";
    const piece = { id: freeName(pieces.map((p) => p.id), wanted, true), what: "scan", scan: id, at: [start[0] + 200, start[1], 0] } as WorldPiece;
    pieces = [...pieces, piece];
  }
  await worldApi.save(projectId, place, revision, { ...recipe, pieces });
}

function StepPicture({ projectId, design, n, label }: { projectId: string; design: string; n: number | undefined; label: string }) {
  const picture = usePicture((name) => designApi.picture(projectId, design, Number(name)), `${projectId}/${design}`, n === undefined ? undefined : String(n));
  return picture ? (
    <img src={picture.url} alt={label} width={72} height={72} />
  ) : (
    <span className="thumb-empty">
      <Cube aria-hidden />
    </span>
  );
}

interface PaintHandle {
  clear: () => void;
  /** Black, and white where somebody painted. */
  mask: () => Promise<string>;
}

/** The picture, and the paint over it that says which part is meant. */
function Paint(props: { projectId: string; design: string; n: number; words: string; on: boolean; brush: number; handle: { current: PaintHandle | null }; painted: (some: boolean) => void }) {
  const { projectId, design, n, on, brush, handle } = props;
  const picture = usePicture((name) => designApi.picture(projectId, design, Number(name)), `${projectId}/${design}`, String(n));
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<[number, number]>(undefined);
  useEffect(() => {
    handle.current = {
      clear() {
        canvas.current?.getContext("2d")!.clearRect(0, 0, SIDE, SIDE);
        props.painted(false);
      },
      async mask() {
        const sheet = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE });
        const to = sheet.getContext("2d")!;
        to.drawImage(canvas.current!, 0, 0);
        // All that was painted turns white, and the rest is black below it.
        to.globalCompositeOperation = "source-in";
        to.fillStyle = "#fff";
        to.fillRect(0, 0, SIDE, SIDE);
        to.globalCompositeOperation = "destination-over";
        to.fillStyle = "#000";
        to.fillRect(0, 0, SIDE, SIDE);
        const blob = await new Promise<Blob | null>((resolve) => sheet.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("The painted part could not be read.");
        return base64(blob);
      },
    };
    props.painted(false);
    return () => {
      handle.current = null;
    };
  }, []);
  const stroke = (event: PointerEvent<HTMLCanvasElement>) => {
    const { left, top, width } = event.currentTarget.getBoundingClientRect();
    const at: [number, number] = [((event.clientX - left) / width) * SIDE, ((event.clientY - top) / width) * SIDE];
    const to = event.currentTarget.getContext("2d")!;
    to.lineCap = "round";
    to.lineWidth = brush;
    to.strokeStyle = getComputedStyle(event.currentTarget).color;
    to.beginPath();
    to.moveTo(...(last.current ?? at));
    to.lineTo(...at);
    to.stroke();
    last.current = at;
  };
  return (
    <div className="design-picture">
      <div>
        {picture && <img src={picture.url} alt={props.words} draggable={false} />}
        <canvas
          ref={canvas}
          width={SIDE}
          height={SIDE}
          data-on={on || undefined}
          aria-hidden
          onPointerDown={(e) => {
            if (!on || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            last.current = undefined;
            stroke(e);
            props.painted(true);
          }}
          onPointerMove={(e) => on && e.currentTarget.hasPointerCapture(e.pointerId) && stroke(e)}
        />
      </div>
    </div>
  );
}

/** A picture of any form on the square that the programs work on, whole and in the middle. */
async function squared(data: Blob): Promise<string> {
  const image = await createImageBitmap(data);
  const sheet = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE });
  const to = sheet.getContext("2d")!;
  to.fillStyle = "#fff";
  to.fillRect(0, 0, SIDE, SIDE);
  const by = SIDE / Math.max(image.width, image.height), [w, h] = [image.width * by, image.height * by];
  to.drawImage(image, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
  image.close();
  const blob = await new Promise<Blob | null>((resolve) => sheet.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("The picture could not be read.");
  return base64(blob);
}

/** Counted from the file itself. */
function trianglesOf(glb: ArrayBuffer): number {
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, new DataView(glb).getUint32(12, true)))) as {
    accessors: Array<{ count: number }>;
    meshes: Array<{ primitives: Array<{ indices?: number; attributes: { POSITION: number } }> }>;
  };
  return json.meshes.flatMap((m) => m.primitives).reduce((sum, p) => sum + Math.floor(json.accessors[p.indices ?? p.attributes.POSITION]!.count / 3), 0);
}
