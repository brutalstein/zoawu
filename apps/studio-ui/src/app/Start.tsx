import type { ForgeKit, GameReading, Toolset } from "@zoawu/contracts";
import { asksForRoom, chooseTools, lacking, readFeatures, readGame, tellLacking } from "@zoawu/core/studio";
import { ArrowLeft, ArrowUp, CircleNotch, FolderOpen } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { arcadeApi, playApi, storyApi, studioApi, type LocalModel, type ProjectSummary } from "../shared/api";
import { ReadingFields, ToolsetPicker, type ToolDesk } from "./Tools";
import { complain } from "../shared/Menu";
import { AttachButton, handOver, PaperShelf, usePapers } from "../shared/papers";
import { Segments } from "../shared/parts";
import { Sign } from "../shared/Sign";

const EXAMPLES = [
  ["Rain over the harbour", "A tired field agent follows a courier through a harbour city at night in the rain. Third person, realistic, with a pistol, cover and acted scenes. Called Cold Water."],
  ["Submarine", "A flooded submarine has lost power. Turn two valves, restart the power and escape through the rusty red door within 3 minutes."],
  ["Frontier town", "An old sheriff walks through a dusty frontier town at sunset and talks to people about a missing horse. Realistic, third person."],
  ["Neon runner", "A quick 3D runner through a neon city at night. Three lanes, coins, jumps, and it gets faster and faster."],
  ["Fox platformer", "A 2D platformer with a small fox in an autumn forest, eight short levels, secret places in each."],
  ["Cake tower", "A calm one-tap phone game: slices of cake swing across, and I stack them as high as I can."],
] as const;
/** What kind of game it is to be. Left alone, the words decide. */
const KINDS = [["", "Zoawu decides"], ["unreal", "Lifelike 3D"], ["web", "Light: 2D, casual, mobile"]] as const;
const DEVICES = [["", "Phone and PC"], ["phones", "Phone"], ["computers", "PC"]] as const;

interface Read {
  title: string;
  reading: GameReading;
  folder: string;
}

/** The first words of a brief that gives the game no name. */
const nameFrom = (brief: string) => {
  const words = brief.trim().split(/[\n.,;:!?]/)[0]!.split(/\s+/).slice(0, 6).join(" ");
  return words.length > 40 ? `${words.slice(0, 40).replace(/\s\S*$/, "")}` : words;
};

/** From one sentence to a game that is being made. Whoever wants to can look over the tools before. */
export function Start(props: { desk: ToolDesk; models: LocalModel[]; kits: ForgeKit[]; first: boolean; onCreated: (project: ProjectSummary, room: "game" | "play") => void; onBack: () => void; onRestored: () => unknown }) {
  const { desk } = props;
  const papers = usePapers();
  const [brief, setBrief] = useState("");
  const [read, setRead] = useState<Read>();
  const [picks, setPicks] = useState<Toolset["picks"]>({});
  const [busy, setBusy] = useState<"reading" | "creating">();
  const [device, setDevice] = useState<(typeof DEVICES)[number][0]>("");
  const [error, setError] = useState<string>();
  const tools = desk.tools ?? [];
  // While the person writes, the built-in reader follows along.
  const now = useMemo(() => readGame(brief), [brief]);
  const reading = read?.reading ?? now;
  const asked = useMemo(() => readFeatures(brief, reading), [brief, reading]);
  const chosen = chooseTools(reading, tools, picks, asked);
  const gaps = tellLacking(lacking(asked, chosen.find((p) => p.craft === "engine")?.tool ?? ""));
  const mind = chosen.find((p) => p.craft === "writing");
  const model = props.models.find((m) => m.license !== "unknown")?.name;
  const reader = mind?.state === "ready" && (mind.tool !== "ollama" || model) ? mind.tool : undefined;
  const readerName = tools.find((t) => t.id === reader)?.name;

  const unreal = tools.find((t) => t.id === "unreal")?.state === "ready";
  const light = chosen.find((p) => p.craft === "engine")?.tool === "web";
  // A closed room with valves and terminals is Unity's. Everything else becomes a mission that is talked about while it is made.
  const straight = Boolean(reader && reader !== "zoawu" && (light || (unreal && picks.engine !== "unity" && (picks.engine === "unreal" || papers.papers.length || !asksForRoom(brief, props.kits)))));
  const canGo = brief.trim().length > 2 && !busy && !papers.reading;

  /** Enter: the game is begun, and the talk about it opens. */
  async function begin() {
    if (!canGo) return;
    if (!straight) {
      if (light) return setError("A light game is written by a writer such as Claude. Turn one on in Tools.");
      if (papers.papers.length) return setError("Files are read by a writer such as Claude, for a game in Unreal Engine. Turn both on in Tools, or take the files out.");
      return next();
    }
    setError(undefined);
    setBusy("creating");
    try {
      const wanted = { ...picks, engine: light ? "web" : "unreal" };
      const { title, folder, reading } = await studioApi.readBrief(brief);
      const { project } = await studioApi.createProject({
        name: title === "New game" ? nameFrom(brief) || title : title,
        root_path: title === "New game" ? undefined : folder,
        engine: wanted.engine,
        brief,
        toolset: { reading, picks: Object.fromEntries(chooseTools(reading, tools, wanted, readFeatures(brief, reading)).map((p) => [p.craft, p.tool])) },
      });
      await hand(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(undefined);
    }
  }

  /** Gives the wish and its files to the room that makes the game, and goes there. */
  async function hand(project: ProjectSummary) {
    const id = project.project_id;
    const by = reader === "ollama" ? { tool: reader, model } : { tool: reader! };
    if (project.engine.id === "web") {
      const names = await handOver((name, data) => arcadeApi.bring(id, name, data), papers.papers);
      await arcadeApi.wish(id, { ask: device ? `${brief}\n\nIt is mainly for ${device}.` : brief, ...by, ...(names.length > 0 && { papers: names }) });
      return props.onCreated(project, "play");
    }
    const existing = await playApi.list(id).catch(() => []);
    if (existing.length === 0) {
      const names = await handOver((name, data) => playApi.bring(id, "mission", name, data), papers.papers);
      await playApi.ask(id, "mission", { ask: brief, ...by, ...(names.length > 0 && { papers: names }) });
    }
    props.onCreated(project, "play");
  }

  async function next() {
    setError(undefined);
    setBusy("reading");
    try {
      setRead(await studioApi.readBrief(brief, reader && reader !== "zoawu" ? { tool: reader, model } : undefined));
    } catch (err) {
      // The person can go on with what the built-in reader understood.
      setError(err instanceof Error ? err.message : String(err));
      setRead(await studioApi.readBrief(brief).catch(() => undefined));
    } finally {
      setBusy(undefined);
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!read) return;
    setError(undefined);
    setBusy("creating");
    try {
      const { project } = await studioApi.createProject({
        name: read.title,
        root_path: read.folder,
        engine: chosen.find((p) => p.craft === "engine")!.tool,
        brief,
        toolset: { reading: read.reading, picks: Object.fromEntries(chosen.map((p) => [p.craft, p.tool])) },
      });
      const able = project.engine.id === "unreal" && reader && reader !== "zoawu";
      const chosenMind = reader === "ollama" ? { tool: reader, model } : { tool: reader! };
      // A game of people and danger is made to the end from this one sentence. For any other, the story is told while the person looks around.
      if (project.engine.id === "web" && reader && reader !== "zoawu") return await hand(project);
      const plays = able && read.reading.people > 0 && read.reading.combat > 0;
      if (plays) return await hand(project);
      if (able) await storyApi.tell(project.project_id, chosenMind).catch(() => undefined);
      props.onCreated(project, "game");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(undefined);
    }
  }

  if (!read) {
    return (
      <form
        className="page start"
        data-goes={busy === "creating" || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          void begin();
        }}
      >
        <h1>What do you want to make?</h1>
        <div className="ask glass" {...papers.takes}>
          <PaperShelf from={papers} />
          <textarea
            aria-label="Describe the game"
            name="brief"
            required
            autoFocus
            minLength={3}
            maxLength={4000}
            rows={4}
            readOnly={busy !== undefined}
            value={brief}
            placeholder="Where are we, who are we, what do we do, and what should it feel like?"
            onChange={(e) => setBrief(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void begin();
            }}
          />
          <div className="ask-bar">
            <AttachButton from={papers} disabled={busy !== undefined} />
            <small>{busy === "creating" ? "Opens your game…" : busy ? `${readerName ?? "Zoawu"} is reading…` : "Pictures, PDF, Word and text can go along. Shift+Enter for a new line"}</small>
            <button type="submit" className="chat-send" aria-label="Make the game" title="Make the game" disabled={!canGo}>
              {busy ? <CircleNotch className="spin" aria-hidden /> : <ArrowUp aria-hidden weight="bold" />}
            </button>
          </div>
        </div>
        <div className="start-kind">
          <Segments label="Kind of game" options={KINDS} value={(picks.engine ?? "") as (typeof KINDS)[number][0]} onChange={(engine) => setPicks(({ engine: _, ...rest }) => (engine ? { ...rest, engine } : rest))} />
          {light && <Segments label="Made for" options={DEVICES} value={device} onChange={setDevice} />}
        </div>
        <div className="start-row">
          <div className="chips">
            {EXAMPLES.map(([label, text]) => (
              <button type="button" className="btn" key={label} onClick={() => setBrief(text)}>
                {label}
              </button>
            ))}
          </div>
          <div className="start-go">
            {!props.first && (
              <button type="button" className="btn" onClick={props.onBack}>
                Cancel
              </button>
            )}
            <button type="button" className="btn" disabled={!canGo} onClick={() => void next()}>
              Look over the tools first
            </button>
          </div>
        </div>
        {error && <p className="hint bad" role="alert">{error}</p>}
        {gaps && <p className="hint warn" role="status">{gaps}</p>}
        <Gone back={async (id) => void (await studioApi.restoreProject(id), await props.onRestored())} />
        {brief.trim().length > 2 && (
          <p className="hint" aria-live="polite">
            {now.kind}, made with{" "}
            {[...new Set(chosen.map((p) => p.tool))].filter((id) => id !== "zoawu").map((id) => (
              <span key={id} className="named">
                <Sign of={id} /> {tools.find((t) => t.id === id)?.name ?? id}
              </span>
            ))}
          </p>
        )}
      </form>
    );
  }
  return (
    <form className="page start" onSubmit={(e) => void create(e)}>
      <button type="button" className="btn back" onClick={() => setRead(undefined)}>
        <ArrowLeft aria-hidden /> Change the description
      </button>
      <label className="title-field">
        <span className="only-heard">Name of the game</span>
        <input name="title" required maxLength={60} autoComplete="off" value={read.title} onChange={(e) => setRead({ ...read, title: e.target.value })} />
      </label>
      <p className="lede">{read.reading.kind}. This is how the Studio understood it, and what it will work with. Change whatever is off.</p>
      {gaps && <p className="hint warn" role="status">{gaps}</p>}
      {error && (
        <p className="hint warn" role="alert">
          {error} The built-in reader took over.
        </p>
      )}
      <div className="start-split">
        <section>
          <h2>The game</h2>
          <ReadingFields reading={read.reading} onChange={(next) => setRead({ ...read, reading: next })} />
        </section>
        <section>
          <h2>The tools for it</h2>
          <ToolsetPicker reading={read.reading} asked={asked} picks={picks} desk={desk} onPick={setPicks} />
        </section>
      </div>
      <div className="start-row end">
        <label className="field folder">
          <span>Folder</span>
          <div className="row">
            <input name="root" required spellCheck={false} autoComplete="off" value={read.folder} onChange={(e) => setRead({ ...read, folder: e.target.value })} />
            <button
              type="button"
              className="btn icon"
              aria-label="Choose a folder"
              title="Choose a folder"
              onClick={() => void studioApi.pickFolder().then(({ folder }) => folder && setRead((r) => r && { ...r, folder }), (e: Error) => setError(e.message))}
            >
              <FolderOpen aria-hidden />
            </button>
          </div>
          <small>A new folder is made. If it already holds a project of this engine, that project is used.</small>
        </label>
        <button type="submit" className="btn primary" disabled={busy !== undefined}>
          {busy ? "Creating…" : "Create the game"}
        </button>
      </div>
    </form>
  );
}

/** Games that were taken out of the Studio. Their files are where they were. */
function Gone({ back }: { back: (id: string) => Promise<void> }) {
  const [gone, setGone] = useState<Awaited<ReturnType<typeof studioApi.removedProjects>>["projects"]>([]);
  const load = () => studioApi.removedProjects().then((r) => setGone(r.projects), () => undefined); // the page works without it
  useEffect(() => void load(), []);
  if (gone.length === 0) return null;
  return (
    <details className="gone">
      <summary>Games you took out ({gone.length})</summary>
      <ul className="removed">
        {gone.map((p) => (
          <li key={p.project_id}>
            <Sign of={p.engine.id} />
            <span>
              <strong>{p.name}</strong>
              <small>{p.folder}</small>
            </span>
            <button type="button" className="btn" onClick={() => void back(p.project_id).then(load, complain)}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
