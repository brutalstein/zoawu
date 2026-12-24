import type { CastRecipe, CastView } from "@zoawu/contracts";
import { useCallback, useRef, useState } from "react";
import { castApi, type CastCatalog, type CastState } from "../shared/api";
import { latest, usePicture, useRecipe } from "../shared/useRecipe";

/** One person of the cast: the recipe on screen, its way to disk, and what the editor answers. */
export function useCast(projectId: string, id: string, notify: (message: string) => void) {
  const [catalog, setCatalog] = useState<CastCatalog | null>(null);
  const read = async () => {
    const answer = await castApi.read(projectId, id);
    setCatalog(answer.catalog);
    return answer;
  };
  const room = useRecipe<CastRecipe, CastState>(
    {
      read,
      save: (revision, recipe) => castApi.save(projectId, id, revision, recipe),
      state: () => castApi.state(projectId, id),
      heard: (next, before) => {
        if (next.status === "ready" && (before?.status === "opening" || before?.status === "working")) void read().catch(() => undefined);
      },
    },
    notify,
  );
  const { after, stir } = room;
  const look = useRef<ReturnType<typeof latest<CastView>>>(undefined);
  look.current ??= latest(async (view: CastView) => {
    stir();
    await castApi.ask(projectId, id, { view }).catch(() => undefined); // closed meanwhile: the next state says so
  });
  const run = useCallback((action: "open" | "close" | "record" | "hush") => after(() => castApi.run(projectId, id, action)), [projectId, id, after]);
  const order = useCallback((ask: { make?: string; stop?: string }) => after(async () => void (await castApi.ask(projectId, id, ask))), [projectId, id, after]);
  return { ...room, catalog, run, order, look: look.current };
}
export type CastHandle = ReturnType<typeof useCast>;

export const useCastFile = (projectId: string, id: string, name: string | undefined, stamp?: string | number) =>
  useCastPicture(projectId, id, name, stamp)?.url;

/** With the name of the file that is shown, which may still be the one before. */
export const useCastPicture = (projectId: string, id: string, name: string | undefined, stamp?: string | number) =>
  usePicture((file) => castApi.file(projectId, id, file), `${projectId}/${id}`, name, stamp);
