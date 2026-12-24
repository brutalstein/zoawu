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
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { loadArtifact, studioApi, type TaskItem } from "../shared/api";
import { propActs } from "../shared/acts";
import { complain, menu } from "../shared/Menu";
import { formatBytes, Island, latestRevisions, Segments, Slider, Thumb } from "../shared/parts";
import { clampSize, interpretPrompt } from "@zoawu/core/studio";
import { Viewer, type ViewerHandle, type ViewMode } from "../shared/Viewer";
import { Backdrop, Workspace } from "../shared/Workspace";
import { Sign } from "../shared/Sign";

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
  kits: ForgeKit[];
  assets: AssetRevision[];
  tasks: TaskItem[];
  selectedId: string | undefined;
  onSelect: (assetId: string | undefined) => void;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}

export function Create({ projectId, kits, assets, tasks, selectedId, onSelect, refresh, notify }: CreateProps) {
  const [settings, setSettings] = useState<Settings>(() => settingsFor(kits[0]!));
  const [name, setName] = useState(() => nextName(kits[0]!.id, assets));
  const [prompt, setPrompt] = useState("");
  const [heard, setHeard] = useState<{ ok: boolean; text: string }>();
  const [error, setError] = useState<string>();
  const [jobId, setJobId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submission = useRef(false);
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
  const busy = Boolean(submitting || jobId || job);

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
    if (busy || submission.current) return;
    submission.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      const { task } = await studioApi.forge(projectId, name, settings);
      setJobId(task.task_id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      submission.current = false;
      setSubmitting(false);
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

  const settingsSheet = (
    <>
        <form className="sheet-head describe" onSubmit={applyPrompt}>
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
                <label key={key} className="swatch" style={{ "--c": settings[key] } as CSSProperties}>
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

        <div className="sheet-foot">
          {error && (
            <p className="hint bad" role="alert">
              {error}
            </p>
          )}
          <button type="submit" form="forge" className="btn primary big" disabled={busy}>
            <Lightning weight="fill" aria-hidden />
            {busy ? "Generating…" : "Generate"}
          </button>
          <p className="hint">
            <Sign of="blender" /> Runs in Blender on this computer. Free.
          </p>
        </div>
    </>
  );
  const detailsSheet = (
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
                <Fact label="Made with" value={<MadeWith provider={asset.provenance.provider_id} />} />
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
                    void loadArtifact(shown.hash)
                      .then((b) => saveAs(new Blob([b]), `${asset.asset_id}${shown.level ? `_LOD${shown.level}` : ""}.glb`))
                      .catch(complain)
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
  );
  return (
    <Workspace
      name="create"
      sheets={[
        { id: "settings", label: "Settings", side: "left", width: 332, children: settingsSheet },
        { id: "details", label: "Details", side: "right", width: 300, children: detailsSheet },
      ]}
      shelf={
        library.length > 0 && (
          <nav className="strip" aria-label="Project props">
            {library.map((a) => (
              <button
                type="button"
                key={a.asset_id}
                aria-pressed={a.asset_id === selectedId}
                aria-label={a.asset_id}
                title={a.asset_id}
                onClick={() => onSelect(a.asset_id)}
                {...menu(a.asset_id.replaceAll("_", " "), () => propActs(projectId, a.asset_id, { after: refresh, open: () => onSelect(a.asset_id) }))}
              >
                <Thumb asset={a} size={64} />
              </button>
            ))}
          </nav>
        )
      }
    >
      <section className="stage" aria-label="3D view">
        <Backdrop>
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
        </Backdrop>

        <header className="stage-title">
          <h1>{asset?.asset_id ?? kit.label}</h1>
          <p>{asset ? `Revision ${asset.revision}` : "Kit preview, before colors and wear"}</p>
        </header>

        <div className="stage-bar glass">
          <Segments label="Surface view" options={VIEW_MODES} value={mode} onChange={setMode} />
        </div>

        <div className="tools glass">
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
              void viewer.current?.snapshot().then((b) => b && saveAs(b, `${asset?.asset_id ?? kit.id}.png`), (e: Error) => notify(e.message));
            }}
          >
            <Camera aria-hidden />
          </button>
        </div>

        <JobStatus
          task={job}
          busy={busy}
          onCancel={(id) => void studioApi.cancelTask(id).then(refresh, (e: Error) => notify(e.message))}
        />
      </section>
    </Workspace>
  );
}

/** The provider names itself for the records; here it is the program that a person knows. */
function MadeWith({ provider }: { provider: string }) {
  const [id, name] = /forge|blender/.test(provider) ? ["blender", "Blender"] : [provider, provider];
  return (
    <>
      <Sign of={id} /> {name}
    </>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function JobStatus({ task, busy, onCancel }: { task: TaskItem | undefined; busy: boolean; onCancel: (taskId: string) => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const seconds = task ? Math.max(0, Math.round((now - Date.parse(task.created_at)) / 1000)) : 0;
  return (
    <Island busy={busy}>
      {busy && (
        <>
          <span>
            {task?.state === "RUNNING" ? "Building the mesh and baking its textures" : "Waiting for Blender"}
            {seconds > 25 && <small>The first run prepares your graphics card and can take about two minutes.</small>}
          </span>
          <span className="num">{seconds}&nbsp;s</span>
          {task && (
            <button type="button" className="btn" onClick={() => onCancel(task.task_id)}>
              Cancel
            </button>
          )}
        </>
      )}
    </Island>
  );
}
