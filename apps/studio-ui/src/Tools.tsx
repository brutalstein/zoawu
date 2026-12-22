import type { GameReading, ToolGroup, ToolStatus, Toolset } from "@zoawu/contracts";
import { BUILT_IN, chooseTools, type Pick } from "@zoawu/core/studio";
import { ArrowSquareOut, CheckCircle, Circle, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { studioApi, type DoctorData, type LocalModel } from "./api";
import { Slider } from "./parts";

const GROUPS: Record<ToolGroup, string> = {
  mind: "Reading and writing",
  engine: "Engines",
  make: "People and objects",
  library: "Libraries",
  voice: "Voices",
  film: "Film",
};
const STATES: Record<ToolStatus["state"], string> = {
  ready: "Ready",
  off: "Off",
  sign_in: "Not signed in",
  stopped: "Not running",
  missing: "Not installed",
};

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
    allow: (id: string, on: boolean) => void act(id, studioApi.allowTool(id, on)),
    start: (id: string) => void act(id, studioApi.startTool(id)),
  };
}
export type ToolDesk = ReturnType<typeof useTools>;

/** Everybody who can read and write right now: `claude`, or `ollama/<model>`, each with a name to show. */
export const mindsOf = (tools: readonly ToolStatus[] | undefined, models: readonly LocalModel[]) => [
  ...(tools ?? []).filter((t) => t.group === "mind" && t.id !== "ollama" && t.state === "ready").map((t) => [t.id, t.name] as const),
  ...models.filter((m) => m.license !== "unknown").map((m) => [`ollama/${m.name}`, `${m.name}, on this computer`] as const),
];

/** The one next step that brings a tool to work, or nothing when it does. */
function Bring({ tool, desk }: { tool: ToolStatus; desk: ToolDesk }) {
  const busy = desk.busy === tool.id;
  if (tool.state === "ready" && !tool.sends) return null;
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

const nameOf = (id: string, tools: ToolStatus[]) => (id === BUILT_IN ? "Zoawu itself" : (tools.find((t) => t.id === id)?.name ?? id));

/** One tool per craft, picked for this game. Another one can be chosen for each. */
export function ToolsetPicker(props: {
  reading: GameReading;
  picks: Toolset["picks"];
  desk: ToolDesk;
  /** The engine holds a project together, so it can only be chosen before there is one. */
  engine?: string | undefined;
  onPick: (picks: Toolset["picks"]) => void;
}) {
  const tools = props.desk.tools ?? [];
  const wanted = props.engine ? { ...props.picks, engine: props.engine } : props.picks;
  const row = (pick: Pick) => {
    const tool = tools.find((t) => t.id === pick.tool);
    const better = tools.find((t) => t.id === pick.better);
    const options = [{ tool: pick.tool, state: pick.state }, ...pick.others];
    const fixed = options.length === 1 || (pick.craft === "engine" && props.engine);
    return (
      <li key={pick.craft}>
        <span>{pick.label}</span>
        <div>
          {fixed ? (
            <strong>{nameOf(pick.tool, tools)}</strong>
          ) : (
            <select aria-label={pick.label} value={pick.tool} onChange={(e) => props.onPick({ ...props.picks, [pick.craft]: e.target.value })}>
              {options.map((o) => (
                <option key={o.tool} value={o.tool}>
                  {nameOf(o.tool, tools)}
                  {o.state === "ready" ? "" : ` (${STATES[o.state].toLowerCase()})`}
                </option>
              ))}
            </select>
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
  return <ul className="toolset">{chooseTools(props.reading, tools, wanted).map(row)}</ul>;
}

const NEEDS = [
  ["people", "People", ["None", "Far away", "In play", "Close-up"]],
  ["realism", "Realism", ["Simple", "Plain", "Detailed", "Lifelike"]],
  ["film", "Film scenes", ["None", "A few", "Many", "Directed"]],
  ["speech", "Speech", ["None", "Lines", "Dialogue", "Acted"]],
  ["combat", "Combat", ["None", "Rare", "Some", "The core"]],
] as const;
const VIEWS = { first: "Through the player's eyes", third: "Over the shoulder", fixed: "From a fixed camera" } as const;
const SPACES = { room: "One room", building: "A building", open: "Open country or city" } as const;

/** What the Studio understood of a brief, to be corrected by hand. */
export function ReadingFields({ reading, onChange }: { reading: GameReading; onChange: (reading: GameReading) => void }) {
  return (
    <>
      <div className="pair-fields">
        <label className="field">
          <span>Seen</span>
          <select value={reading.view} onChange={(e) => onChange({ ...reading, view: e.target.value as GameReading["view"] })}>
            {Object.entries(VIEWS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Takes place in</span>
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
        {NEEDS.map(([key, label, words]) => (
          <Slider key={key} label={label} min={0} max={3} step={1} value={reading[key]} shown={words[reading[key]]!} onChange={(value) => onChange({ ...reading, [key]: value })} />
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
            const list = desk.tools!.filter((t) => t.group === group);
            return (
              <section key={group}>
                <h2>{GROUPS[group]}</h2>
                <ul>
                  {list.map((tool) => (
                    <li key={tool.id} data-state={tool.state}>
                      {tool.state === "ready" ? <CheckCircle weight="fill" aria-hidden /> : tool.state === "off" ? <Circle aria-hidden /> : <WarningCircle aria-hidden />}
                      <div>
                        <strong>
                          {tool.name} {tool.version && <small>{tool.version}</small>}
                        </strong>
                        <p>{tool.does}</p>
                        {tool.state !== "ready" && tool.state !== "off" && <small>{STATES[tool.state]}. {tool.note}</small>}
                        {(tool.state === "ready" || tool.state === "off") && (tool.note || tool.sends) && (
                          <small>
                            {tool.note} {tool.sends && `${tool.sends} ${tool.state === "ready" ? "go" : "would go"} to its service.`}
                          </small>
                        )}
                      </div>
                      <Bring tool={tool} desk={desk} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <section>
            <h2>This computer</h2>
            <ul>
              {report?.checks
                .filter((c) => c.category === "hardware")
                .map((c) => (
                  <li key={c.id} data-state={c.status === "ok" ? "ready" : "stopped"}>
                    {c.status === "ok" ? <CheckCircle weight="fill" aria-hidden /> : <WarningCircle aria-hidden />}
                    <div>
                      <strong>{c.summary}</strong>
                      {c.detail && <small>{c.detail}</small>}
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
