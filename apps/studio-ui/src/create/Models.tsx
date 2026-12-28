import type { AssetRevision } from "@zoawu/contracts";
import { Cube, Plus, Sparkle, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadArtifact, worldApi, type Makings, type OwnModel } from "../shared/api";
import { modelActs } from "../shared/acts";
import { modelPicture } from "../shared/studio3d";
import { menu } from "../shared/Menu";
import { AttachButton, PaperShelf, usePapers } from "../shared/papers";
import { Thumb } from "../shared/parts";
import { usePicture } from "../shared/useRecipe";
import { Wait } from "../shared/Wait";

/** The models that somebody brought into this game. `bring` takes a .glb in and hands it over. */
export function useModels(projectId: string, notify: (message: string) => void) {
  const [own, setOwn] = useState<OwnModel[]>([]);
  const [busy, setBusy] = useState<string>();
  const load = useCallback(() => worldApi.models(projectId).then((r) => setOwn(r.models), (error: Error) => notify(error.message)), [projectId]);
  useEffect(() => void load(), [load]);
  const bring = async (name: string, bytes: ArrayBuffer | Promise<ArrayBuffer>): Promise<OwnModel | undefined> => {
    setBusy(name);
    try {
      const glb = await bytes;
      const { model } = await worldApi.bringModel(projectId, name, glb);
      if (!model.picture) {
        // It is as good without a picture.
        const picture = await modelPicture(glb).catch(() => undefined);
        if (picture) await worldApi.keepModelPicture(projectId, model.id, picture).catch(() => undefined);
      }
      await load();
      return model;
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      return undefined;
    } finally {
      setBusy(undefined);
    }
  };
  return { own, busy, bring, load };
}
export type ModelsHandle = ReturnType<typeof useModels>;

export function OwnPicture({ projectId, model }: { projectId: string; model: OwnModel }) {
  const picture = usePicture((id) => worldApi.modelPicture(projectId, id), projectId, model.picture ? model.id : undefined);
  return picture ? (
    <img src={picture.url} alt="" />
  ) : (
    <span className="thumb-empty">
      <Cube aria-hidden />
    </span>
  );
}

export const STEPS: Record<Makings["making"][number]["now"], string> = { waits: "Waits for the computer", picture: "Draws a picture of it", shape: "Shapes it" };

/** What is being made in this game now. When one is done, the shelf is read again. */
export function useMakings(projectId: string, done: () => unknown) {
  const [now, setNow] = useState<Makings>();
  const count = useRef(0);
  const take = (next: Makings) => {
    if (next.making.length < count.current) void done();
    count.current = next.making.length;
    setNow(next);
  };
  const works = now?.making.some((m) => !m.problem);
  useEffect(() => {
    let gone = false;
    const ask = () => worldApi.makings(projectId).then((next) => !gone && take(next), () => undefined);
    void ask();
    const timer = works ? setInterval(ask, 2000) : undefined;
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [projectId, works]);
  return { now, take, ask: () => worldApi.makings(projectId).then(take) };
}

/** Words or a picture become a model on this computer. */
function MakeModel({ projectId, can, begun, notify }: { projectId: string; can: Makings["can"]; begun: () => unknown; notify: (message: string) => void }) {
  const [words, setWords] = useState("");
  const [size, setSize] = useState(100);
  const [busy, setBusy] = useState(false);
  const papers = usePapers();
  const picture = papers.papers.find((p) => p.url);
  const ready = words.trim().length > 1 && size >= 1 && !papers.reading && (picture ? can.picture : can.words);
  const make = async () => {
    setBusy(true);
    try {
      await worldApi.makeModel(projectId, { words: words.trim(), size, ...(picture && { picture: await base64(picture.data) }) });
      setWords("");
      papers.clear();
      await begun();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="make-model"
      {...papers.takes}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void make();
      }}
    >
      <textarea name="words" aria-label="What to make" rows={2} maxLength={600} placeholder="A rusty red fire hydrant with chipped paint" value={words} onChange={(e) => setWords(e.target.value)} />
      <PaperShelf from={papers} />
      <div>
        <AttachButton from={papers} disabled={busy} />
        <label>
          Longest side
          <input type="number" name="size" min={1} max={10000} value={size || ""} onChange={(e) => setSize(Math.round(Number(e.target.value)))} />
          cm
        </label>
        <button type="submit" className="btn primary" disabled={!ready || busy}>
          Make it
        </button>
      </div>
      {!can.words && <small>{can.picture ? "Attach a picture of it, or install Pictures under Tools to make it from words alone." : "Install Shapes under Tools first."}</small>}
    </form>
  );
}

export async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** What this game has of its own: models from anywhere, and what was made in Create. */
export function OwnShelf(props: { projectId: string; models: ModelsHandle; made: readonly AssetRevision[]; onPick: (model: OwnModel) => void; notify: (message: string) => void }) {
  const { projectId, models, made, onPick, notify } = props;
  const [making, setMaking] = useState(false);
  const makings = useMakings(projectId, models.load);
  const bring = async (name: string, bytes: ArrayBuffer | Promise<ArrayBuffer>) => {
    const model = await models.bring(name, bytes);
    if (model) onPick(model);
  };
  // What was made in Create stands here once: as itself, or as the model that it became.
  const left = made.filter((a) => a.processed_hash && !models.own.some((m) => m.name === a.asset_id.replaceAll("_", " ")));
  return (
    <>
    {making && makings.now && <MakeModel projectId={projectId} can={makings.now.can} begun={makings.ask} notify={notify} />}
    <ul className="cards">
      <li>
        <label className="bring" data-busy={models.busy ? "" : undefined}>
          <input
            type="file"
            name="model"
            accept=".glb,model/gltf-binary"
            disabled={models.busy !== undefined}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void bring(file.name, file.arrayBuffer());
            }}
          />
          <Plus aria-hidden />
          <span>{models.busy ? "Taking it in" : "Bring a model"}</span>
          <small>.glb, or drop it</small>
        </label>
      </li>
      <li>
        <button type="button" className="bring" aria-expanded={making} onClick={() => setMaking(!making)}>
          <Sparkle aria-hidden />
          <span>Make a model</span>
          <small>words, picture</small>
        </button>
      </li>
      {makings.now?.making.map((m) => (
        <li key={m.id} className="making" data-busy={m.problem ? undefined : ""}>
          <span>{m.name}</span>
          {m.problem ? <small role="status">{m.problem}</small> : <Wait what={STEPS[m.now]} usual={{ waits: undefined, picture: 90, shape: 480 }[m.now]} />}
          <button type="button" className="btn icon" aria-label={m.problem ? `Put away: ${m.name}` : `Stop: ${m.name}`} onClick={() => void worldApi.dropMaking(projectId, m.id).then(makings.take, (e: Error) => notify(e.message))}>
            <X aria-hidden />
          </button>
        </li>
      ))}
      {models.own.map((model) => (
        <li key={model.id} {...menu(model.name, () => [{ label: "Put it into the place", icon: Plus, do: () => onPick(model) }, ...modelActs(props.projectId, model, { after: models.load })])}>
          <button type="button" title={model.name} onClick={() => onPick(model)}>
            <OwnPicture projectId={props.projectId} model={model} />
            <span>{model.name}</span>
            <small>{model.size.join("×")} cm</small>
          </button>
        </li>
      ))}
      {left.map((asset) => (
        <li key={asset.asset_id}>
          <button type="button" title={asset.asset_id} disabled={models.busy !== undefined} onClick={() => void bring(asset.asset_id, loadArtifact(asset.processed_hash!))}>
            <Thumb asset={asset} size={96} />
            <span>{asset.asset_id.replaceAll("_", " ")}</span>
            <small>Made in Create</small>
          </button>
        </li>
      ))}
    </ul>
    </>
  );
}
