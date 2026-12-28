import type { AssetRevision } from "@zoawu/contracts";
import { ArrowCounterClockwise, Cube, FilmSlate, GameController, MapPin, Sparkle, Trash, User, type Icon } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { castApi, playApi, trashApi, worldApi, type CastList, type OwnModel, type PlayCard, type Removed, type WorldList } from "../shared/api";
import { modelActs, personActs, placeActs, propActs } from "../shared/acts";
import { askSure, complain, menu, More, type Acts } from "../shared/Menu";
import { OwnPicture } from "./Models";
import { latestRevisions, Thumb } from "../shared/parts";
import { Cover, Face } from "../game/Story";
import { Missions, MissionPicture } from "../play/Missions";
import { Loading } from "../shared/Wait";

interface Shelves {
  people: CastList["people"];
  places: WorldList["places"];
  models: OwnModel[];
  removed: Removed[];
  missions: PlayCard[];
}
const KINDS: Record<Removed["what"], [icon: Icon, name: string]> = { mission: [GameController, "Mission"], place: [MapPin, "Place"], person: [User, "Person"], scene: [FilmSlate, "Scene"], model: [Cube, "Model"], design: [Sparkle, "Design"], prop: [Cube, "Prop"] };
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Everything this game has, and what was taken out of it. */
export function Library(props: {
  projectId: string;
  assets: AssetRevision[];
  open: (room: "world" | "cast" | "create", id?: string) => void;
  refresh: () => Promise<void>;
}) {
  const { projectId, open } = props;
  const [has, setHas] = useState<Shelves>();
  const load = useCallback(async () => {
    try {
      const [{ people }, { places }, { models }, { removed }, missions] = await Promise.all([castApi.list(projectId), worldApi.list(projectId), worldApi.models(projectId), trashApi.list(projectId), playApi.list(projectId)]);
      setHas({ people, places, models, removed, missions });
    } catch (error) {
      complain(error);
    }
  }, [projectId]);
  useEffect(() => void load(), [load]);
  const after = async () => void (await Promise.all([load(), props.refresh()]));
  if (!has) return <Loading what="Opens your library" />;

  const made = latestRevisions(props.assets);
  const { people, places, models, removed, missions } = has;
  const nothing = people.length + places.length + models.length + made.length === 0;
  return (
    <div className="page library">
      <h1>Library</h1>
      {nothing && (
        <div className="empty">
          <p>What you make for this game is kept here: places, people, models and props.</p>
          <button type="button" className="btn primary" onClick={() => open("create")}>
            Create a prop
          </button>
        </div>
      )}
      <Missions key={missions.map((m) => m.id).join()} projectId={projectId} after={after} />
      <Shelf title="Places" className="scenes" items={places}>
        {(place) => (
          <Card key={place.id} title={place.name} acts={() => placeActs(projectId, place, { after, open: () => open("world", place.id) })} onOpen={() => open("world", place.id)}>
            <PlaceCover projectId={projectId} place={place.id} mission={missions.find((m) => m.id === place.id && m.picture)} />
          </Card>
        )}
      </Shelf>
      <Shelf title="People" className="faces" items={people}>
        {(person) => (
          <Card key={person.id} title={person.id} acts={() => personActs(projectId, person.id, { after, open: () => open("cast", person.id) })} onOpen={() => open("cast", person.id)}>
            <Face projectId={projectId} person={person} />
          </Card>
        )}
      </Shelf>
      <Shelf title="Your models" className="faces square" items={models}>
        {(model) => (
          <Card key={model.id} title={model.name} note={`${model.size.join("×")} cm`} acts={() => modelActs(projectId, model, { after })}>
            <OwnPicture projectId={projectId} model={model} />
          </Card>
        )}
      </Shelf>
      <Shelf title="Props" className="faces square" items={made}>
        {(asset) => (
          <Card
            key={asset.asset_id}
            title={asset.asset_id.replaceAll("_", " ")}
            note={`${asset.quality_metrics.triangle_count.toLocaleString("en-US")} triangles, revision ${asset.revision}`}
            acts={() => propActs(projectId, asset.asset_id, { after, open: () => open("create", asset.asset_id) })}
            onOpen={() => open("create", asset.asset_id)}
          >
            <Thumb asset={asset} size={320} />
          </Card>
        )}
      </Shelf>
      <Shelf title="Removed" className="removed" items={removed}>
        {(thing) => {
          const [Icon, kind] = KINDS[thing.what];
          const back = () => trashApi.back(projectId, thing.id).then(after, complain);
          const forget = () =>
            askSure(`Delete ${thing.name} for good?`, "Its files are deleted from this computer. This cannot be taken back.", "Delete for good", () => trashApi.forget(projectId, thing.id).then(after));
          // The files of a prop are shared with its history, so there is nothing to throw away.
          const last = thing.what !== "prop" && { label: "Delete for good", icon: Trash, removes: true, do: forget };
          return (
            <li key={thing.id} {...menu(thing.name, () => [{ label: "Bring back", icon: ArrowCounterClockwise, do: back }, last])}>
              <Icon aria-hidden />
              <span>
                <strong>{thing.name}</strong>
                <small>
                  {kind}, removed {day.format(new Date(thing.at))}
                </small>
              </span>
              <button type="button" className="btn" onClick={() => void back()}>
                Bring back
              </button>
              {last && (
                <button type="button" className="btn icon" aria-label={`Delete ${thing.name} for good`} title="Delete for good" onClick={forget}>
                  <Trash aria-hidden />
                </button>
              )}
            </li>
          );
        }}
      </Shelf>
    </div>
  );
}

/** A place that was played in shows what was seen there. */
function PlaceCover({ projectId, place, mission }: { projectId: string; place: string; mission: PlayCard | undefined }) {
  return mission ? <MissionPicture projectId={projectId} mission={mission} /> : <Cover place={`${projectId}/${place}`} />;
}

function Shelf<T>(props: { title: string; className: string; items: readonly T[]; children: (item: T) => ReactNode }) {
  if (props.items.length === 0) return null;
  return (
    <section>
      <h2>{props.title}</h2>
      <ul className={props.className}>{props.items.map(props.children)}</ul>
    </section>
  );
}

function Card(props: { title: string; note?: string; acts: () => Acts; onOpen?: () => void; children: ReactNode }) {
  const inside = (
    <>
      {props.children}
      <span className="label">
        <strong>{props.title}</strong>
        {props.note && <small>{props.note}</small>}
      </span>
    </>
  );
  return (
    <li {...menu(props.title, props.acts)}>
      {props.onOpen ? (
        <button type="button" onClick={props.onOpen}>
          {inside}
        </button>
      ) : (
        <div className="card">{inside}</div>
      )}
      <More title={props.title} acts={props.acts} off />
    </li>
  );
}
