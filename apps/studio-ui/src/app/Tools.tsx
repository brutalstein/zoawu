import type { GameReading, Stock, StockItem, ToolGroup, ToolStatus, Toolset } from "@zoawu/contracts";
import { BUILT_IN, chooseTools, type Feature, type Pick } from "@zoawu/core/studio";
import {
  ArrowSquareOut, Books, Check, Cube, Cpu, Engine, ExclamationMark, Eye, FilmSlate, FilmStrip, Fingerprint, GraduationCap, Desktop, HardDrives, Lamp, MapTrifold, Package, Memory, MicrophoneStage, PenNib, Person, SpeakerHigh, Sword, UsersThree, type Icon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { studioApi, type DoctorData, type LocalModel } from "../shared/api";
import { Slider } from "../shared/parts";
import { askSure } from "../shared/Menu";
import { Sign, SignPicker } from "../shared/Sign";

const GROUPS: Record<ToolGroup, [name: string, icon: Icon]> = {
  mind: ["Reading and writing", PenNib],
  skill: ["Skills and engines for light games", GraduationCap],
  engine: ["Engines", Engine],
  make: ["People and objects", UsersThree],
  library: ["Libraries", Books],
  voice: ["Voices", MicrophoneStage],
  music: ["Music", SpeakerHigh],
  film: ["Film", FilmStrip],
  ship: ["Trying and packing", Package],
};
/** By the craft that `packages/core/src/orchestration/toolset.ts` names. */
const CRAFT_ICONS: Record<string, Icon> = { engine: Engine, people: Person, writing: PenNib, props: Cube, light: Lamp, voice: MicrophoneStage, music: SpeakerHigh, film: FilmStrip };
const PARTS: Record<string, Icon> = { "hardware.gpu": Cpu, "hardware.ram": Memory, "hardware.disk": HardDrives };
const STATES: Record<ToolStatus["state"], string> = {
  ready: "Ready",
  off: "Off",
  sign_in: "Not signed in",
  stopped: "Not running",
  missing: "Not installed",
};
const fetching = (tool: ToolStatus) => Boolean(tool.kit?.progress && !tool.kit.progress.problem);

/** The tools of this computer, asked again whenever the person comes back from installing or signing in. */
export function useTools(notify: (message: string) => void) {
  const [tools, setTools] = useState<ToolStatus[]>();
  const [busy, setBusy] = useState<string>();
  const load = useCallback((again: boolean) => {
    studioApi.tools(again).then(
      (r) => setTools(r.tools),
      (e: Error) => notify(e.message),
    );
  }, []);
  useEffect(() => {
    load(false);
    const back = () => load(true);
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [load]);
  const downloading = tools?.some(fetching);
  useEffect(() => {
    if (!downloading || busy) return;
    let gone = false, timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const answer = await studioApi.tools(false);
        if (gone) return;
        setTools(answer.tools);
        if (!answer.tools.some(fetching)) return;
      } catch {
        if (gone) return;
      }
      timer = setTimeout(ask, 1000);
    };
    timer = setTimeout(ask, 1000);
    return () => { gone = true; clearTimeout(timer); };
  }, [downloading, busy]);
  const act = async (id: string, work: Promise<{ tools: ToolStatus[] }>) => {
    setBusy(id);
    try {
      setTools((await work).tools);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(undefined);
    }
  };
  return {
    tools,
    busy,
    load,
    allow: (id: string, on: boolean) => void act(id, studioApi.allowTool(id, on)),
    start: (id: string) => void act(id, studioApi.startTool(id)),
    stop: (id: string) => void act(id, studioApi.stopTool(id)),
    remove: (id: string) => void act(id, studioApi.removeTool(id)),
  };
}
export type ToolDesk = ReturnType<typeof useTools>;

/** Everybody who can read and write right now: `claude`, or `ollama/<model>`, each with a name to show. */
export const mindsOf = (tools: readonly ToolStatus[] | undefined, models: readonly LocalModel[]) => [
  ...(tools ?? []).filter((t) => t.group === "mind" && t.id !== "ollama" && t.state === "ready").map((t) => [t.id, t.name] as const),
  ...models.filter((m) => m.license !== "unknown").map((m) => [`ollama/${m.name}`, `${m.name}, on this computer`] as const),
];

/** Subscriptions that draw, and that are turned on. A game that is to stay on this computer has none. */
export const artistsOf = (tools: readonly ToolStatus[] | undefined, privacy: string) =>
  privacy === "local-only" ? [] : (tools ?? []).filter((t) => (t.id === "codex" || t.id === "agy") && t.state === "ready").map((t) => [t.id, t.name] as const);

/** The one next step that brings a tool to work, or nothing when it does. */
function Bring({ tool, desk }: { tool: ToolStatus; desk: ToolDesk }) {
  const busy = desk.busy === tool.id;
  if (tool.kit && (fetching(tool) || tool.action)) {
    return fetching(tool) ? (
      <button type="button" className="btn" disabled={busy} onClick={() => desk.stop(tool.id)}>Stop</button>
    ) : (
      <div>
        <button type="button" className="btn" disabled={busy} onClick={() => desk.start(tool.id)}>{tool.action}</button>
        <small>{(tool.kit.bytes / 1e9).toFixed(1)} GB download</small>
      </div>
    );
  }
  if (tool.state === "ready" && !tool.sends && tool.group !== "skill") return null;
  if (tool.state === "ready" || tool.state === "off") {
    const on = tool.state === "ready";
    return (
      <button type="button" className="switch" role="switch" aria-checked={on} aria-label={`Use ${tool.name}`} disabled={busy} onClick={() => desk.allow(tool.id, !on)}>
        <i aria-hidden />
      </button>
    );
  }
  return tool.action ? (
    <button type="button" className="btn" disabled={busy} onClick={() => desk.start(tool.id)}>
      {tool.action}
    </button>
  ) : (
    <a className="btn" href={tool.get} target="_blank" rel="noreferrer">
      Get it <ArrowSquareOut aria-hidden />
    </a>
  );
}

/** Whether it works, on the corner of its sign. */
const Works = ({ state }: { state: ToolStatus["state"] }) => (
  <i className="works" data-state={state}>
    {state === "ready" ? <Check weight="bold" /> : state === "off" ? null : <ExclamationMark weight="bold" />}
  </i>
);

const room = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : "under 1 MB");

/** What takes up room on this computer. While folders are being measured it asks again. */
function useStock(notify: (message: string) => void, installed: string | undefined, reload: () => void) {
  const [stock, setStock] = useState<Stock>();
  const [going, setGoing] = useState<string>();
  useEffect(() => setStock(undefined), [installed]);
  useEffect(() => {
    if (stock && !stock.measuring) return;
    const wait = setTimeout(() => studioApi.stock().then(setStock, (e: Error) => notify(e.message)), stock ? 1500 : 0);
    return () => clearTimeout(wait);
    // An answer that comes together with a change of what is installed is thrown away unseen, so that change asks as well.
  }, [stock, installed]);
  const remove = (item: StockItem) =>
    askSure(
      `Delete ${item.name} from this computer?`,
      `${item.bytes === null ? "" : `This frees ${room(item.bytes)}. `}${item.kind === "pack" && item.shared ? `${room(item.shared)} stay, because your games hold the same files. ` : ""}${item.needed ? "The Studio uses it, so new games will miss it. " : ""}To have it again: ${item.back}`,
      "Delete",
      async () => {
        setGoing(item.id);
        try {
          setStock(await studioApi.removeStock(item.id));
          if (item.kind === "program") reload();
          notify(`${item.name} is deleted.`);
        } catch (error) {
          notify(error instanceof Error ? error.message : String(error));
        } finally {
          setGoing(undefined);
        }
      },
    );
  return { stock, going, remove };
}

const KINDS: Record<StockItem["kind"], string> = { program: "Programs of the Studio", model: "Models on this computer", pack: "Ready packs for Unreal", leftover: "Made again when needed" };

function Room({ stock, going, remove }: ReturnType<typeof useStock>) {
  const total = (items: StockItem[]) => items.reduce((sum, i) => sum + (i.bytes ?? 0), 0);
  return (
    <section className="disk-room">
      <h2>
        <HardDrives aria-hidden /> Room on this computer
      </h2>
      <p>
        What Zoawu keeps beside your games. Delete what you do not need. Your games and projects are never touched here.{" "}
        <span role="status">{!stock || stock.measuring ? "Measuring…" : `All of it: ${room(total(stock.items))}.`}</span>
      </p>
      {(Object.keys(KINDS) as Array<StockItem["kind"]>).map((kind) => {
        const items = (stock?.items ?? []).filter((i) => i.kind === kind).sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0));
        return (
          items.length > 0 && (
            <details key={kind} open={kind !== "pack"}>
              <summary>
                {KINDS[kind]}{" "}
                <small>
                  {items.length}, {room(total(items))}
                </small>
              </summary>
              <ul>
                {items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.about} {item.kind === "pack" && item.shared ? `${room(item.shared)} more are held by your games and stay with them.` : ""}
                      </small>
                    </div>
                    <span>{item.bytes === null ? "…" : room(item.bytes)}</span>
                    <button type="button" className="btn" aria-label={`Delete ${item.name}`} disabled={going !== undefined} onClick={() => remove(item)}>
                      {going === item.id ? "Deleting…" : "Delete"}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )
        );
      })}
    </section>
  );
}

const nameOf = (id: string, tools: ToolStatus[]) => (id === BUILT_IN ? "Zoawu itself" : (tools.find((t) => t.id === id)?.name ?? id));

/** One tool per craft, picked for this game. Another one can be chosen for each. */
export function ToolsetPicker(props: {
  reading: GameReading;
  picks: Toolset["picks"];
  desk: ToolDesk;
  /** The engine holds a project together, so it can only be chosen before there is one. */
  engine?: string | undefined;
  onPick: (picks: Toolset["picks"]) => void;
  /** What the brief asks for in particular. */
  asked?: readonly Feature[];
}) {
  const tools = props.desk.tools ?? [];
  const wanted = props.engine ? { ...props.picks, engine: props.engine } : props.picks;
  const row = (pick: Pick) => {
    const tool = tools.find((t) => t.id === pick.tool);
    const better = tools.find((t) => t.id === pick.better);
    const options = [{ tool: pick.tool, state: pick.state }, ...pick.others];
    // They keep their places whichever is chosen.
    const order = [...tools.map((t) => t.id), BUILT_IN];
    const Craft = CRAFT_ICONS[pick.craft] ?? Cube;
    const fixed = options.length === 1 || (pick.craft === "engine" && props.engine);
    return (
      <li key={pick.craft}>
        <span>
          <Craft aria-hidden /> {pick.label}
        </span>
        <div>
          {fixed ? (
            <strong>
              <Sign of={pick.tool} /> {nameOf(pick.tool, tools)}
            </strong>
          ) : (
            <SignPicker
              label={pick.label}
              value={pick.tool}
              options={options
                .map((o) => ({ id: o.tool, name: nameOf(o.tool, tools), note: o.state === "ready" ? undefined : STATES[o.state].toLowerCase() }))
                .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))}
              onChange={(id) => props.onPick({ ...props.picks, [pick.craft]: id })}
            />
          )}
          <small>{pick.why}</small>
        </div>
        {tool && pick.state !== "ready" ? (
          <Bring tool={tool} desk={props.desk} />
        ) : (
          better && (
            <div className="better">
              <small>{better.name} would suit this game better.</small>
              <Bring tool={better} desk={props.desk} />
            </div>
          )
        )}
      </li>
    );
  };
  return <ul className="toolset">{chooseTools(props.reading, tools, wanted, props.asked).map(row)}</ul>;
}

const NEEDS = [
  ["people", "People", Person, ["None", "Far away", "In play", "Close-up"]],
  ["realism", "Realism", Fingerprint, ["Simple", "Plain", "Detailed", "Lifelike"]],
  ["film", "Film scenes", FilmSlate, ["None", "A few", "Many", "Directed"]],
  ["speech", "Speech", SpeakerHigh, ["None", "Lines", "Dialogue", "Acted"]],
  ["combat", "Combat", Sword, ["None", "Rare", "Some", "The core"]],
] as const;
const VIEWS = { first: "Through the player's eyes", third: "Over the shoulder", fixed: "From a fixed camera" } as const;
const SPACES = { room: "One room", building: "A building", open: "Open country or city" } as const;

/** What the Studio understood of a brief, to be corrected by hand. */
export function ReadingFields({ reading, onChange }: { reading: GameReading; onChange: (reading: GameReading) => void }) {
  return (
    <>
      <div className="pair-fields">
        <label className="field">
          <span>
            <Eye aria-hidden /> Seen
          </span>
          <select value={reading.view} onChange={(e) => onChange({ ...reading, view: e.target.value as GameReading["view"] })}>
            {Object.entries(VIEWS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>
            <MapTrifold aria-hidden /> Takes place in
          </span>
          <select value={reading.space} onChange={(e) => onChange({ ...reading, space: e.target.value as GameReading["space"] })}>
            {Object.entries(SPACES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="group">
        {NEEDS.map(([key, label, icon, words]) => (
          <Slider key={key} label={label} icon={icon} min={0} max={3} step={1} value={reading[key]} shown={words[reading[key]]!} onChange={(value) => onChange({ ...reading, [key]: value })} />
        ))}
      </div>
    </>
  );
}

export function ToolsRoom(props: {
  desk: ToolDesk;
  project?: { id: string; name: string; engine: string; privacy: string; toolset: Toolset | null } | undefined;
  onProjectChange: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const { desk, project, notify } = props;
  const [report, setReport] = useState<DoctorData>();
  const installed = desk.tools?.filter((tool) => tool.kit && tool.state === "ready").map(({ id, note }) => `${id}:${note}`).join("|");
  const space = useStock(notify, installed, () => desk.load(true));
  useEffect(() => {
    studioApi.doctor().then(setReport, (e: Error) => notify(e.message));
  }, []);
  const change = (body: { privacy?: string; toolset?: Toolset }) =>
    void studioApi.changeProject(project!.id, body).then(props.onProjectChange, (e: Error) => notify(e.message));
  const local = project?.privacy === "local-only";
  return (
    <div className="page tools-page">
      <h1>Tools</h1>
      <p className="lede">What this computer has to make games with. Zoawu uses your own programs and plans, and never pays for anything by itself.</p>
      {project && (
        <section className="for-game">
          <h2>For {project.name}</h2>
          {project.toolset && (
            <ToolsetPicker
              reading={project.toolset.reading}
              picks={project.toolset.picks}
              engine={project.engine}
              desk={desk}
              onPick={(picks) => change({ toolset: { reading: project.toolset!.reading, picks } })}
            />
          )}
          <div className="switch-row">
            <button type="button" className="switch" role="switch" aria-checked={local} aria-labelledby="stay" onClick={() => change({ privacy: local ? "hybrid-consent" : "local-only" })}>
              <i aria-hidden />
            </button>
            <span id="stay">
              Keep {project.name} on this computer
              <small>{local ? "No online tool sees anything of this game, even one that is on." : "Online tools that are on below may be used for this game."}</small>
            </span>
          </div>
        </section>
      )}
      {!desk.tools ? (
        <p className="lede" role="status">
          Looking at this computer…
        </p>
      ) : (
        <div className="tool-groups">
          {(Object.keys(GROUPS) as ToolGroup[]).map((group) => {
            const [name, Mark] = GROUPS[group];
            const list = desk.tools!.filter((t) => t.group === group);
            return (
              <section key={group}>
                <h2>
                  <Mark aria-hidden /> {name}
                </h2>
                <ul>
                  {list.map((tool) => (
                    <li key={tool.id} data-state={tool.state}>
                      <Sign of={tool.id}>
                        <Works state={tool.state} />
                      </Sign>
                      <div>
                        <strong>
                          {tool.name} {tool.version && <small>{tool.version}</small>} {space.stock?.programs[tool.id] !== undefined && <small>{room(space.stock.programs[tool.id]!)}</small>}
                        </strong>
                        <p>{tool.does}</p>
                        {!fetching(tool) && tool.state !== "ready" && tool.state !== "off" && <small>{STATES[tool.state]}. {tool.note}</small>}
                        {(tool.state === "ready" || tool.state === "off") && (tool.note || tool.sends) && (
                          <small>
                            {tool.note} {tool.sends && `${tool.sends} ${tool.state === "ready" ? "go" : "would go"} to its service.`}
                          </small>
                        )}
                        {tool.kit?.progress && (tool.kit.progress.problem ? (
                          <small role="status">{tool.kit.progress.problem}</small>
                        ) : (
                          <>
                            <small>{tool.kit.progress.done === tool.kit.bytes ? "Getting it ready…" : `Downloading… ${Math.floor(100 * tool.kit.progress.done / tool.kit.bytes)}%`}</small>
                            <progress className="kit-progress" aria-label={`Downloading ${tool.name}`} value={tool.kit.progress.done} max={tool.kit.bytes} />
                          </>
                        ))}
                      </div>
                      <div className="tool-acts">
                        <Bring tool={tool} desk={desk} />
                        {tool.removal && (
                          <button type="button" className="btn" aria-label={`${tool.removal}: ${tool.name}`} disabled={desk.busy === tool.id} onClick={() => (
                            tool.kit
                              ? askSure(`Remove ${tool.name}?`, "You can install it again here.", "Remove", () => desk.remove(tool.id))
                              : desk.remove(tool.id)
                          )}>
                            {tool.removal}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <section>
            <h2>
              <Desktop aria-hidden /> This computer
            </h2>
            <ul>
              {report?.checks
                .filter((c) => c.category === "hardware")
                .map((c) => {
                  const Part = PARTS[c.id] ?? Cpu;
                  const state = c.status === "ok" ? "ready" : "stopped";
                  return (
                  <li key={c.id} data-state={state}>
                    {/^NVIDIA/i.test(c.summary) ? (
                      <Sign of="nvidia">
                        <Works state={state} />
                      </Sign>
                    ) : (
                      <span className="sign part" aria-hidden>
                        <Part weight="fill" />
                        <Works state={state} />
                      </span>
                    )}
                    <div>
                      <strong>{c.summary}</strong>
                      {c.detail && <small>{c.detail}</small>}
                    </div>
                  </li>
                  );
                })}
            </ul>
          </section>
        </div>
      )}
      <Room {...space} />
    </div>
  );
}
