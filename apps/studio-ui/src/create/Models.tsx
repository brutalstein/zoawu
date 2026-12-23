import type { AssetRevision } from "@zoawu/contracts";
import { Cube, Plus } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { loadArtifact, worldApi, type OwnModel } from "../shared/api";
import { modelActs } from "../shared/acts";
import { modelPicture } from "../shared/studio3d";
import { menu } from "../shared/Menu";
import { Thumb } from "../shared/parts";
import { usePicture } from "../shared/useRecipe";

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

/** What this game has of its own: models from anywhere, and what was made in Create. */
export function OwnShelf(props: { projectId: string; models: ModelsHandle; made: readonly AssetRevision[]; onPick: (model: OwnModel) => void }) {
  const { models, made, onPick } = props;
  const bring = async (name: string, bytes: ArrayBuffer | Promise<ArrayBuffer>) => {
    const model = await models.bring(name, bytes);
    if (model) onPick(model);
  };
  // What was made in Create stands here once: as itself, or as the model that it became.
  const left = made.filter((a) => a.processed_hash && !models.own.some((m) => m.name === a.asset_id.replaceAll("_", " ")));
  return (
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
  );
}
