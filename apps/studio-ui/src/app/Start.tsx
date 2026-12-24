import type { GameReading, Toolset } from "@zoawu/contracts";
import { chooseTools, readGame, titleOf } from "@zoawu/core/studio";
import { ArrowLeft, FolderOpen } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { playApi, storyApi, studioApi, type LocalModel, type ProjectSummary } from "../shared/api";
import { ReadingFields, ToolsetPicker, type ToolDesk } from "./Tools";
import { complain } from "../shared/Menu";
import { Sign } from "../shared/Sign";

const EXAMPLES = [
  ["Rain over the harbour", "A tired field agent follows a courier through a harbour city at night in the rain. Third person, realistic, with a pistol, cover and acted scenes. Called Cold Water."],
  ["Submarine", "A flooded submarine has lost power. Turn two valves, restart the power and escape through the rusty red door within 3 minutes."],
  ["Frontier town", "An old sheriff walks through a dusty frontier town at sunset and talks to people about a missing horse. Realistic, third person."],
] as const;

interface Read {
  title: string;
  reading: GameReading;
  folder: string;
}

/** From one sentence to a project: say what the game is, look at what the Studio made of it, begin. */
export function Start(props: { desk: ToolDesk; models: LocalModel[]; first: boolean; onCreated: (project: ProjectSummary, room: "game" | "play") => void; onBack: () => void; onRestored: () => unknown }) {
  const { desk } = props;
  const [brief, setBrief] = useState("");
  const [read, setRead] = useState<Read>();
  const [picks, setPicks] = useState<Toolset["picks"]>({});
  const [busy, setBusy] = useState<"reading" | "creating">();
  const [error, setError] = useState<string>();
  const tools = desk.tools ?? [];
  // While the person writes, the built-in reader follows along.
  const now = useMemo(() => readGame(brief), [brief]);
  const reading = read?.reading ?? now;
  const chosen = chooseTools(reading, tools, picks);
  const mind = chosen.find((p) => p.craft === "writing");
  const model = props.models.find((m) => m.license !== "unknown")?.name;
  const reader = mind?.state === "ready" && (mind.tool !== "ollama" || model) ? mind.tool : undefined;
  const readerName = tools.find((t) => t.id === reader)?.name;

  async function next(event: FormEvent) {
    event.preventDefault();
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
      const plays = able && read.reading.people > 0 && read.reading.combat > 0;
      if (plays) {
        const existing = await playApi.list(project.project_id).catch(() => []);
        if (existing.length === 0) await playApi.ask(project.project_id, "mission", { ask: brief, ...chosenMind }).catch(() => undefined); // that room says what is missing
      } else if (able) await storyApi.tell(project.project_id, chosenMind).catch(() => undefined);
      props.onCreated(project, plays ? "play" : "game");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(undefined);
    }
  }

  if (!read) {
    return (
      <form className="page start" onSubmit={(e) => void next(e)}>
        <h1>What do you want to make?</h1>
        <label className="ask glass">
          <span className="only-heard">Describe the game</span>
          <textarea
            name="brief"
            required
            autoFocus
            minLength={3}
            maxLength={4000}
            rows={5}
            value={brief}
            placeholder="Where are we, who are we, what do we do, and what should it feel like?"
            onChange={(e) => setBrief(e.target.value)}
          />
        </label>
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
            <button type="submit" className="btn primary" disabled={busy !== undefined || brief.trim().length < 3}>
              {busy ? `${readerName ?? "Zoawu"} is reading…` : "Continue"}
            </button>
          </div>
        </div>
        {error && <p className="hint bad" role="alert">{error}</p>}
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
          <ToolsetPicker reading={read.reading} picks={picks} desk={desk} onPick={setPicks} />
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
