import { ArrowSquareOut, PencilSimple, Trash } from "@phosphor-icons/react";
import { filmApi, worldApi } from "./api";
import { askName, discard, type Acts } from "./Menu";

/** What can be done with a thing of the game, wherever it is shown. `after` looks again at what there is. */
interface Around {
  after: () => unknown;
  open?: () => void;
}
const goTo = (name: string, open: (() => void) | undefined) => open && { label: `Go to ${name}`, icon: ArrowSquareOut, do: open };

export const placeActs = (projectId: string, { id, name }: { id: string; name: string }, { after, open }: Around): Acts => [
  goTo(name, open),
  {
    label: "Rename",
    icon: PencilSimple,
    do: () =>
      askName(`Rename ${name}`, name, async (next) => {
        const { recipe, revision } = await worldApi.read(projectId, id);
        await worldApi.save(projectId, id, revision, { ...recipe, name: next });
        await after();
      }),
  },
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "place", of: id }, after) },
];

export const missionActs = (projectId: string, { id, title }: { id: string; title: string }, { after, open }: Around): Acts => [
  goTo(title, open),
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "mission", of: id }, after) },
];

export const sceneActs = (projectId: string, { id, name }: { id: string; name: string }, { after, open }: Around): Acts => [
  goTo(name, open),
  {
    label: "Rename",
    icon: PencilSimple,
    do: () =>
      askName(`Rename ${name}`, name, async (next) => {
        const { recipe, revision } = await filmApi.read(projectId, id);
        await filmApi.save(projectId, id, revision, { ...recipe, name: next });
        await after();
      }),
  },
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "scene", of: id }, after) },
];

export const personActs = (projectId: string, id: string, { after, open }: Around): Acts => [
  goTo(id, open),
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "person", of: id }, after) },
];

export const modelActs = (projectId: string, { id }: { id: string }, { after }: Around): Acts => [
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "model", of: id }, after) },
];

export const designActs = (projectId: string, { id }: { id: string }, { after }: Around): Acts => [
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "design", of: id }, after) },
];

export const propActs = (projectId: string, id: string, { after, open }: Around): Acts => [
  goTo(id.replaceAll("_", " "), open),
  { label: "Remove", icon: Trash, removes: true, do: () => discard(projectId, { what: "prop", of: id }, after) },
];
