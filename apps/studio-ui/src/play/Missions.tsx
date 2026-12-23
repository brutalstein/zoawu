import { GameController } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { playApi, type PlayCard } from "../shared/api";
import { usePicture } from "../shared/useRecipe";

/** The missions of a game, for every room that would else call the game empty. Without any, what the room says instead. */
export function Missions({ projectId, otherwise = null }: { projectId: string; otherwise?: ReactNode }) {
  const [missions, setMissions] = useState<PlayCard[]>();
  useEffect(() => void playApi.list(projectId).then(setMissions, () => setMissions([])), [projectId]);
  if (!missions) return null;
  if (missions.length === 0) return otherwise;
  return (
    <section>
      <h2>Missions</h2>
      <ul className="scenes">
        {missions.map((mission) => (
          <li key={mission.id}>
            <button type="button" onClick={() => (location.hash = `/play/${mission.id}`)}>
              <MissionPicture projectId={projectId} mission={mission} />
              <span className="label">
                <strong>{mission.title}</strong>
                <small>{mission.now ? "Being made" : (mission.problem ?? `${mission.people} people, ${mission.stories} stories`)}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the self-player saw last. */
export function MissionPicture({ projectId, mission }: { projectId: string; mission: PlayCard }) {
  const picture = usePicture(useCallback((name: string) => playApi.picture(projectId, mission.id, name), [projectId, mission.id]), mission.id, mission.picture);
  return picture ? <img src={picture.url} alt="" /> : <span className="thumb-empty"><GameController aria-hidden /></span>;
}
