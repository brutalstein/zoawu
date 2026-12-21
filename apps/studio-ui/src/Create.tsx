import type { AssetRevision, ForgeKit, ForgeSpec } from "@zoawu/contracts";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Camera,
  CheckCircle,
  DownloadSimple,
  GridFour,
  Lightning,
  Shuffle,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { loadArtifact, studioApi, type TaskItem } from "./api";
import { formatBytes, latestRevisions, Thumb } from "./parts";
import { clampSize, interpretPrompt } from "./prompt";
import type { ViewerHandle, ViewMode } from "./Viewer";

const Viewer = lazy(() => import("./Viewer"));

const VIEW_MODES: Array<[ViewMode, string]> = [
  ["textured", "Textured"],
  ["clay", "Clay"],
  ["wire", "Wireframe"],
  ["normals", "Normals"],
];
const AXES = ["Width", "Depth", "Height"] as const;

type Settings = Required<ForgeSpec>;

function settingsFor(kit: ForgeKit, spec: Partial<ForgeSpec> = {}): Settings {
  return { size_m: kit.size_m, seed: 1, texture_px: 1024, ...kit.defaults, ...spec, kit: kit.id };
}

function nextName(kitId: string, assets: AssetRevision[]): string {
  const taken = new Set(assets.map((a) => a.asset_id));
  let n = 1;
  while (taken.has(`${kitId}_${String(n).padStart(2, "0")}`)) n++;
  return `${kitId}_${String(n).padStart(2, "0")}`;
}

function saveAs(bytes: Blob, fileName: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(bytes);
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

interface CreateProps {
  projectId: string;
  live: boolean;
  kits: ForgeKit[];
  assets: AssetRevision[];
  tasks: TaskItem[];
  selectedId: string | undefined;
  onSelect: (assetId: string | undefined) => void;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}

export function Create({ projectId, live, kits, assets, tasks, selectedId, onSelect, refresh, notify }: CreateProps) {
  const [settings, setSettings] = useState<Settings>(() => settingsFor(kits[0]!));
  const [name, setName] = useState(() => nextName(kits[0]!.id, assets));
  const [prompt, setPrompt] = useState("");
  const [heard, setHeard] = useState<{ ok: boolean; text: string }>();
  const [error, setError] = useState<string>();
  const [jobId, setJobId] = useState<string>();
  const [revision, setRevision] = useState<number>();
  const [lod, setLod] = useState(0);
  const [mode, setMode] = useState<ViewMode>("textured");
  const [spin, setSpin] = useState(false);
  const [grid, setGrid] = useState(true);
  const viewer = useRef<ViewerHandle | null>(null);

  const kit = kits.find((k) => k.id === settings.kit)!;
  const revisions = assets.filter((a) => a.asset_id === selectedId).sort((a, b) => a.revision - b.revision);
  const asset = revisions.find((a) => a.revision === revision) ?? revisions.at(-1);
  const library = useMemo(() => latestRevisions(assets), [assets]);
  const job = tasks.find((t) => t.task_id === jobId) ?? tasks.find((t) => t.state === "RUNNING" && t.payload.forge);
  const busy = Boolean(jobId ?? job);

  // Opening a prop loads its settings, so changing one and generating adds a revision.
  useEffect(() => {
    setRevision(undefined);
    setLod(0);
    const recipe = asset?.recipe as ForgeSpec | undefined;
    const from = kits.find((k) => k.id === recipe?.kit);
    if (!asset || !from) return;
    setSettings(settingsFor(from, recipe));
    setName(asset.asset_id);
  }, [asset?.asset_id]);

  const ownJob = tasks.find((t) => t.task_id === jobId);
  useEffect(() => {
    if (!ownJob || !["SUCCEEDED", "FAILED", "CANCELED"].includes(ownJob.state)) return;
    setJobId(undefined);
    if (ownJob.state === "SUCCEEDED") {
      setRevision(undefined);
      setLod(0);
      onSelect(String(ownJob.payload.asset_id));
    } else if (ownJob.state === "FAILED") {
      setError(ownJob.error_message ?? "Generation failed.");
    }
  }, [ownJob?.state]);

  function pickKit(next: ForgeKit, spec?: ForgeSpec) {
    setSettings(settingsFor(next, spec));
    setName(nextName(next.id, assets));
    setError(undefined);
    onSelect(undefined);
  }

  function applyPrompt(event: FormEvent) {
    event.preventDefault();
    const result = interpretPrompt(prompt, kits);
    if (!result) {
      setHeard({ ok: false, text: `No kit matches. Try: ${kits.map((k) => k.keywords[0]).join(", ")}.` });
      return;
    }
    pickKit(kits.find((k) => k.id === result.spec.kit)!, result.spec);
    setHeard({ ok: true, text: `Set: ${result.understood.join(", ")}.` });
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    try {
      const { task } = await studioApi.forge(projectId, name, settings);
      setJobId(task.task_id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const patch = (next: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...next }));
    if (asset) onSelect(undefined);
  };
  const setAxis = (axis: number, value: number) => {
    const size = [...settings.size_m];
    size[axis] = value;
    patch({ size_m: clampSize(size, kit) });
  };

  const lods = asset
    ? [
        { level: 0, hash: asset.processed_hash, triangle_count: asset.quality_metrics.triangle_count },
        ...asset.lods,
      ]
    : [];
  const shown = lods[lod] ?? lods[0];
  const load = () =>
    shown
      ? loadArtifact(shown.hash)
      : fetch(`/kits/${kit.id}.glb`).then((res) => {
          if (!res.ok) throw new Error(`Kit preview missing (${res.status})`);
          return res.arrayBuffer();
        });
  // glTF is Y-up, so Blender depth and height swap places.
  const stretch: [number, number, number] = [
    settings.size_m[0]! / kit.size_m[0]!,
    settings.size_m[2]! / kit.size_m[2]!,
    settings.size_m[1]! / kit.size_m[1]!,
  ];
  const lastRevision = Math.max(0, ...assets.filter((a) => a.asset_id === name).map((a) => a.revision));

  return (
    <div className="create">
      <section className="panel settings" aria-label="Prop settings">
        <form className="describe" onSubmit={applyPrompt}>
          <label htmlFor="describe">Describe a prop</label>
          <div className="describe-row">
            <input
              id="describe"
              name="describe"
              autoComplete="off"
              value={prompt}
              placeholder="Rusty red barrel, 1.2 m tall…"
              onChange={(e) => setPrompt(e.target.value)}
            />
            <button type="submit" className="btn" disabled={!prompt.trim()}>
              Apply
            </button>
          </div>
          <p className={heard && !heard.ok ? "hint bad" : "hint"} aria-live="polite">
            {heard?.text ?? "Matches your words to a kit, colors, wear and size."}
          </p>
        </form>

        <form id="forge" className="scroll" onSubmit={(e) => void generate(e)}>
          <fieldset>
            <legend>Kit</legend>
            <div className="kits">
              {kits.map((k) => (
                <button type="button" key={k.id} className="kit" aria-pressed={k.id === kit.id} onClick={() => pickKit(k)}>
                  <img src={`/kits/${k.id}.webp`} alt="" width={84} height={84} />
                  <span>{k.label}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>Size</legend>
            {AXES.map((axis, i) => {
              const base = kit.size_m[i]!;
              const value = settings.size_m[i]!;
              return (
                <Slider
                  key={axis}
                  label={axis}
                  min={base * 0.5}
                  max={base * 2}
                  step={base / 100}
                  value={value}
                  shown={base < 0.1 ? `${(value * 100).toFixed(1)} cm` : `${value.toFixed(2)} m`}
                  onChange={(v) => setAxis(i, v)}
                />
              );
            })}
          </fieldset>

          <fieldset>
            <legend>Finish</legend>
            <div className="swatches">
              {(["paint", "accent", "glow"] as const).map((key) => (
                <label key={key} className="swatch">
                  <input type="color" name={key} value={settings[key]} onChange={(e) => patch({ [key]: e.target.value })} />
                  <span>{{ paint: "Paint", accent: "Accent", glow: "Glow" }[key]}</span>
                </label>
              ))}
            </div>
            <Slider
              label="Wear"
              min={0}
              max={1}
              step={0.05}
              value={settings.wear}
              shown={`${Math.round(settings.wear * 100)}%`}
              onChange={(wear) => patch({ wear })}
            />
            <div className="row">
              <span>Wear pattern</span>
              <button type="button" className="btn" onClick={() => patch({ seed: 1 + Math.floor(Math.random() * 9998) })}>
                <Shuffle aria-hidden /> Shuffle
              </button>
            </div>
          </fieldset>

          <fieldset>
            <legend>Output</legend>
            <div className="row">
              <span id="texture-label">Texture</span>
              <Segments
                labelledBy="texture-label"
                options={([512, 1024, 2048] as const).map((px) => [px, String(px)])}
                value={settings.texture_px}
                onChange={(texture_px) => patch({ texture_px })}
              />
            </div>
            <label className="field">
              <span>Name</span>
              <input
                name="asset"
                autoComplete="off"
                spellCheck={false}
                required
                pattern="[a-z0-9][a-z0-9_\-]{1,63}"
                title="2 to 64 characters: a-z, 0-9, _ or -"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {lastRevision > 0 && <small>Adds revision {lastRevision + 1}. Older revisions stay available.</small>}
            </label>
          </fieldset>
        </form>

        <div className="generate">
          {error && (
            <p className="hint bad" role="alert">
              {error}
            </p>
          )}
          <button type="submit" form="forge" className="btn primary big" disabled={busy}>
            <Lightning weight="fill" aria-hidden />
            {busy ? "Generating…" : "Generate"}
          </button>
          <p className="hint">{live ? "Runs in Blender on this computer. Free." : "Blender not found. Output is simulated."}</p>
        </div>
      </section>

      <section className="stage" aria-label="3D view">
        <Suspense fallback={null}>
          <Viewer
            modelKey={shown?.hash ?? `kit:${kit.id}`}
            load={load}
            mode={mode}
            spin={spin}
            grid={grid}
            {...(asset ? {} : { stretch })}
            label={`3D view of ${asset?.asset_id ?? kit.label}`}
            onError={(message) => notify(`Could not show the model. ${message}`)}
            handle={viewer}
          />
        </Suspense>

        <header className="stage-title">
          <h1>{asset?.asset_id ?? kit.label}</h1>
          <p>{asset ? `Revision ${asset.revision}` : "Kit preview. Colors and wear apply when you generate."}</p>
        </header>

        <div className="modes">
          <Segments label="Surface view" options={VIEW_MODES} value={mode} onChange={setMode} />
        </div>

        <div className="tools">
          <button type="button" aria-label="Rotate model" title="Rotate model" aria-pressed={spin} onClick={() => setSpin(!spin)}>
            <ArrowsClockwise aria-hidden />
          </button>
          <button type="button" aria-label="Show grid" title="Show grid" aria-pressed={grid} onClick={() => setGrid(!grid)}>
            <GridFour aria-hidden />
          </button>
          <button type="button" aria-label="Reset camera" title="Reset camera" onClick={() => viewer.current?.resetCamera()}>
            <ArrowCounterClockwise aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Save image"
            title="Save image"
            onClick={() => {
              const url = viewer.current?.snapshot();
              if (!url) return;
              void fetch(url)
                .then((r) => r.blob())
                .then((b) => saveAs(b, `${asset?.asset_id ?? kit.id}.png`));
            }}
          >
            <Camera aria-hidden />
          </button>
        </div>

        {busy && (
          <JobStatus
            task={job}
            onCancel={(id) => void studioApi.cancelTask(id).then(refresh, (e: Error) => notify(e.message))}
          />
        )}

        {library.length > 0 && (
          <nav className="strip" aria-label="Project props">
            {library.map((a) => (
              <button
                type="button"
                key={a.asset_id}
                aria-pressed={a.asset_id === selectedId}
                aria-label={a.asset_id}
                title={a.asset_id}
                onClick={() => onSelect(a.asset_id)}
              >
                <Thumb asset={a} size={64} />
              </button>
            ))}
          </nav>
        )}
      </section>

      <aside className="panel inspector" aria-label="Details">
        <div className="scroll">
          <h2>Details</h2>
          {asset && shown ? (
            <>
              {revisions.length > 1 && (
                <label className="row">
                  <span>Revision</span>
                  <select
                    name="revision"
                    value={asset.revision}
                    onChange={(e) => {
                      setRevision(Number(e.target.value));
                      setLod(0);
                    }}
                  >
                    {revisions.map((r) => (
                      <option key={r.revision} value={r.revision}>
                        {r.revision}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <dl>
                <Fact label="Triangles" value={shown.triangle_count.toLocaleString("en-US")} />
                {asset.quality_metrics.bounds_m && (
                  <Fact label="Size" value={`${asset.quality_metrics.bounds_m.map((v) => v.toFixed(2)).join(" × ")} m`} />
                )}
                <Fact label="Materials" value={String(asset.quality_metrics.material_count)} />
                <Fact label="File size" value={formatBytes(asset.quality_metrics.bytes)} />
                <Fact label="License" value={asset.provenance.license_classification.toUpperCase()} />
                <Fact label="Made with" value={asset.provenance.provider_id} />
                <Fact label="Saved to" value={asset.local_relative_path.replaceAll("/", "/\u200b")} />
              </dl>
              {lods.length > 1 && (
                <Segments
                  label="Detail level"
                  options={lods.map((l, i) => [i, `LOD ${l.level}`])}
                  value={lods.indexOf(shown)}
                  onChange={setLod}
                />
              )}
              <ul className="checks" aria-label="Checks">
                {asset.validation_report.checks.map((c) => (
                  <li key={c.id}>
                    {c.passed ? (
                      <CheckCircle weight="fill" className="ok" aria-label="Passed" />
                    ) : (
                      <XCircle weight="fill" className="bad" aria-label="Failed" />
                    )}
                    <span>{c.detail}</span>
                  </li>
                ))}
                {!asset.quality_metrics.has_collision && (
                  <li>
                    <WarningCircle weight="fill" className="warn" aria-label="Note" />
                    <span>No collision mesh. Add a collider in the engine.</span>
                  </li>
                )}
              </ul>
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    void loadArtifact(shown.hash).then((b) =>
                      saveAs(new Blob([b]), `${asset.asset_id}${shown.level ? `_LOD${shown.level}` : ""}.glb`),
                    )
                  }
                >
                  <DownloadSimple aria-hidden /> Download GLB
                </button>
              </div>
            </>
          ) : (
            <>
              <dl>
                <Fact label="Triangle limit" value={kit.max_triangles.toLocaleString("en-US")} />
                <Fact label="Maps" value="Color, normal, ORM, glow" />
                <Fact label="Detail levels" value="3" />
                <Fact label="License" value="CC0" />
              </dl>
              <p className="hint">Generate to save a GLB in your project folder, with checks and two lighter versions.</p>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Native radios, so arrow keys and focus work without extra code. */
function Segments<T extends string | number>(props: {
  label?: string;
  labelledBy?: string;
  options: Array<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  const group = props.label ?? props.labelledBy;
  return (
    <div className="segments" role="radiogroup" aria-label={props.label} aria-labelledby={props.labelledBy}>
      {props.options.map(([id, label]) => (
        <label key={id}>
          <input type="radio" name={group} checked={props.value === id} onChange={() => props.onChange(id)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown: string;
  onChange: (value: number) => void;
}) {
  const fill = ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <label className="slider">
      <span>{props.label}</span>
      <output>{props.shown}</output>
      <input
        type="range"
        name={props.label.toLowerCase()}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-valuetext={props.shown}
        style={{ ["--fill" as string]: `${fill}%` }}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function JobStatus({ task, onCancel }: { task: TaskItem | undefined; onCancel: (taskId: string) => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = task ? Math.max(0, Math.round((now - Date.parse(task.created_at)) / 1000)) : 0;
  return (
    <div className="job">
      <div className="job-bar" aria-hidden />
      <strong role="status">{task?.state === "RUNNING" ? "Building mesh and baking textures" : "Waiting for Blender"}</strong>
      <span className="num">{seconds}&nbsp;s</span>
      {task && (
        <button type="button" className="btn" onClick={() => onCancel(task.task_id)}>
          Cancel
        </button>
      )}
      {seconds > 25 && <p>The first run prepares your graphics card and can take about two minutes.</p>}
    </div>
  );
}
