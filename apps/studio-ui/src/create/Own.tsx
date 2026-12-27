import { Cube, DownloadSimple, Person, Plus, Trash, X } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { modelActs } from "../shared/acts";
import { BODIES, worldApi, type Body, type OwnModel } from "../shared/api";
import { complain, discard, menu } from "../shared/Menu";
import { Island, Segments } from "../shared/parts";
import { Viewer } from "../shared/Viewer";
import { Backdrop, Workspace } from "../shared/Workspace";
import { OwnPicture, STEPS, useMakings, useModels } from "./Models";
import { Fact, LookTools, saveAs, trianglesOf, useLook, VIEW_MODES } from "./stage";

/** The model as it is now: with its skeleton, when it has one. */
export const ownFile = (projectId: string, { id, body }: OwnModel) => (body ? worldApi.movingFile(projectId, id) : worldApi.modelFile(projectId, id));
export const ownKey = ({ id, body }: OwnModel) => `${id}/${body ?? ""}`;
export const saveOwn = (projectId: string, model: OwnModel) => ownFile(projectId, model).then((glb) => saveAs(new Blob([glb]), `${model.id.slice(4)}.glb`)).catch(complain);

/** Which of its moves the stage shows. A model that was just given bones walks at once, unless somebody wants less motion. */
export function useMove(model: OwnModel | undefined) {
  const [move, setMove] = useState<string>();
  useEffect(() => setMove(matchMedia("(prefers-reduced-motion: reduce)").matches ? undefined : model?.moves.find((name) => name === "walk")), [model && ownKey(model)]);
  return { move, setMove };
}

/** Bones for a model, and all that it can do with them. */
export function Skeleton({ projectId, model, move, setMove, changed, notify }: ReturnType<typeof useMove> & { projectId: string; model: OwnModel; changed: () => Promise<unknown>; notify: (message: string) => void }) {
  const [body, setBody] = useState<Body>(model.body ?? "human");
  const [busy, setBusy] = useState(false);
  const give = async (next: Body | null) => {
    setBusy(true);
    try {
      await worldApi.moveModel(projectId, model.id, next);
      await changed();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="group">
      <h2>Skeleton</h2>
      <label className="row">
        <span>Built like</span>
        <select name="body" value={body} disabled={busy} onChange={(e) => setBody(e.target.value as Body)}>
          {Object.entries(BODIES).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn" disabled={busy || body === model.body} aria-busy={busy} onClick={() => void give(body)}>
        <Person aria-hidden /> {busy ? "Fits the bones" : model.body ? "Change the skeleton" : "Give it a skeleton"}
      </button>
      {model.body ? (
        <>
          <div className="own-moves" role="group" aria-label="Its moves">
            {model.moves.map((name) => (
              <button type="button" key={name} aria-pressed={name === move} onClick={() => setMove(name === move ? undefined : name)}>
                {name[0]!.toUpperCase() + name.slice(1)}
              </button>
            ))}
          </div>
          <button type="button" className="btn" disabled={busy} onClick={() => void give(null)}>
            <X aria-hidden /> Take the skeleton away
          </button>
        </>
      ) : (
        <p className="hint">For whatever has the limbs of such a body. A light game with depth lets it walk, run and hit then. It takes seconds and no graphics card.</p>
      )}
    </section>
  );
}

/** Every model that this game has of its own: to look at, to give bones to, to take along. */
export function Own({ projectId, head, notify }: { projectId: string; head: ReactNode; notify: (message: string) => void }) {
  const models = useModels(projectId, notify);
  const makings = useMakings(projectId, models.load);
  const [chosen, setChosen] = useState<string>();
  const model = models.own.find(({ id }) => id === chosen) ?? models.own[0];
  const moves = useMove(model);
  const look = useLook();
  const [triangles, setTriangles] = useState<number>();
  const failed = makings.now?.making.find((m) => m.problem);
  const drop = (id: string) => void worldApi.dropMaking(projectId, id).then(makings.take, complain);

  const settings = (
    <>
      <div className="sheet-head">{head}</div>
      <div className="scroll">
        <section className="group">
          <h2>A model of yours</h2>
          <label className="btn own-bring" aria-busy={models.busy !== undefined}>
            <input
              type="file"
              name="model"
              accept=".glb,model/gltf-binary"
              disabled={models.busy !== undefined}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void models.bring(file.name, file.arrayBuffer()).then((made) => made && setChosen(made.id));
              }}
            />
            <Plus aria-hidden /> {models.busy ? "Taking it in" : "Bring a .glb"}
          </label>
        </section>
        {makings.now?.making.filter((m) => !m.problem).map((m) => (
          <div className="row" key={m.id}>
            <span role="status">
              {m.name}: {STEPS[m.now]}
            </span>
            <button type="button" className="btn icon" aria-label={`Stop: ${m.name}`} onClick={() => drop(m.id)}>
              <X aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </>
  );
  const details = (
    <div className="scroll">
      <h2>Details</h2>
      {model ? (
        <>
          <dl>
            <Fact label="Size" value={`${model.size.join(" × ")} cm`} />
            {triangles !== undefined && <Fact label="Triangles" value={triangles.toLocaleString("en-US")} />}
          </dl>
          <Skeleton key={ownKey(model)} projectId={projectId} model={model} {...moves} changed={models.load} notify={notify} />
          <button type="button" className="btn" onClick={() => void saveOwn(projectId, model)}>
            <DownloadSimple aria-hidden /> Download GLB
          </button>
          <button type="button" className="btn" onClick={() => void discard(projectId, { what: "model", of: model.id }, models.load)}>
            <Trash aria-hidden /> Remove this model
          </button>
          <p className="hint">Name it when you ask for a light game, and it plays along.</p>
        </>
      ) : (
        <p className="hint">Bring a model, or make one from your words. It stands here then.</p>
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
        models.own.length > 0 && (
          <nav className="strip" aria-label="Your models">
            {models.own.map((m) => (
              <button type="button" key={m.id} aria-pressed={m.id === model?.id} aria-label={m.name} title={m.name} onClick={() => setChosen(m.id)} {...menu(m.name, () => modelActs(projectId, m, { after: models.load }))}>
                <OwnPicture projectId={projectId} model={m} />
              </button>
            ))}
          </nav>
        )
      }
    >
      <section className="stage" aria-label="3D view">
        {model && (
          <Backdrop>
            <Viewer
              modelKey={ownKey(model)}
              load={() =>
                ownFile(projectId, model).then((glb) => {
                  setTriangles(trianglesOf(glb));
                  return glb;
                })
              }
              mode={look.mode}
              spin={look.spin}
              grid={look.grid}
              move={moves.move}
              label={`3D view of ${model.name}`}
              onError={(message) => notify(`Could not show the model. ${message}`)}
              handle={look.viewer}
            />
          </Backdrop>
        )}
        <header className="stage-title">
          <h1>{model?.name ?? "Your models"}</h1>
          <p>{model ? (model.body ? `Moves like a ${BODIES[model.body].toLowerCase()}` : "Stands still") : "Everything of your own that this game has."}</p>
        </header>
        {model && (
          <div className="stage-bar glass">
            <Segments label="Surface view" options={VIEW_MODES} value={look.mode} onChange={look.setMode} />
          </div>
        )}
        {model && <LookTools look={look} name={model.id.slice(4)} notify={notify} />}
        {!model && <Cube className="own-none" aria-hidden />}
        <Island tone="bad">
          {failed && (
            <>
              <span>
                {failed.name}: {failed.problem}
              </span>
              <button type="button" className="btn" onClick={() => drop(failed.id)}>
                Put away
              </button>
            </>
          )}
        </Island>
      </section>
    </Workspace>
  );
}
