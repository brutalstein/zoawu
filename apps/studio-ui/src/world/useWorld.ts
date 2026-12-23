import type { WorldDesk, WorldPiece, WorldRecipe } from "@zoawu/contracts";
import { useCallback, useRef } from "react";
import { worldApi, type WorldState } from "../shared/api";
import { latest, usePicture, useRecipe } from "../shared/useRecipe";

const PICK_MS = 700;
let last = 0;
/** A number that no ask had before, also not one from before the page was loaded again. */
const fresh = () => (last = Math.max(Date.now(), last + 1));

type Finger = { phase: "down" | "move" | "up"; x: number; y: number; turn: number; lift: number };

/** One place of the game: the recipe on screen, its way to disk, and the editor whose picture is on the stage. */
export function useWorld(projectId: string, id: string, notify: (message: string) => void) {
  const hands = useRef({ done: undefined as number | undefined, carrying: false, asked: false, answered: 0 }).current;
  const room = useRecipe<WorldRecipe, WorldState>(
    {
      read: () => worldApi.read(projectId, id),
      save: (revision, recipe) => worldApi.save(projectId, id, revision, recipe),
      state: () => worldApi.state(projectId, id),
      heard: (next) => {
        hands.answered = next.asked ?? 0;
        const did = next.hands ?? { number: 0, moved: {}, gone: [] };
        const recipe = room.now();
        // What was moved before this page was here is in the recipe already. An editor that opens again starts at nothing.
        if (hands.done === undefined || did.number < hands.done) hands.done = did.number;
        if (did.number === hands.done || hands.carrying || !recipe) return;
        hands.done = did.number;
        const pieces = recipe.pieces
          .filter((p) => !did.gone.includes(p.id))
          .map((p) => (did.moved[p.id] ? ({ ...p, ...did.moved[p.id] } as WorldPiece) : p));
        const asked = hands.asked;
        hands.asked = false;
        if (JSON.stringify(pieces) === JSON.stringify(recipe.pieces)) return;
        if (asked) room.change({ ...recipe, pieces }, "hands");
        else room.amend({ ...recipe, pieces });
      },
    },
    notify,
  );
  const { after, stir } = room;
  const finger = useRef<ReturnType<typeof latest<Finger>>>(undefined);
  finger.current ??= latest(async (hand: Finger) => {
    stir();
    await worldApi.ask(projectId, id, { hand: { ...hand, number: fresh() } }).catch(() => undefined);
  });
  /** A finger in the picture. Presses and releases are never skipped, only the moves between them. */
  const touch = useCallback(async (hand: Finger) => {
    hands.carrying = hand.phase !== "up";
    hands.asked = true;
    if (hand.phase !== "move") await finger.current?.settled();
    await finger.current?.(hand);
  }, []);
  /** Picks what is there for a menu, and is done when the editor knows it. */
  const pick = useCallback(async (at: { x: number; y: number }) => {
    const number = fresh();
    stir();
    await worldApi.ask(projectId, id, { hand: { phase: "ask", ...at, turn: 0, lift: 0, number } });
    for (const end = Date.now() + PICK_MS; Date.now() < end; await new Promise((next) => setTimeout(next, 30))) {
      if (hands.answered === number) return;
    }
  }, [projectId, id, stir]);
  const ask = useCallback((desk: WorldDesk) => after(async () => void (await worldApi.ask(projectId, id, desk))), [projectId, id, after]);
  return {
    ...room,
    touch,
    pick,
    run: useCallback((action: "open" | "close") => after(() => worldApi.run(projectId, id, action)), [projectId, id, after]),
    select: (select: string[]) => ask({ select }),
    /** The camera goes to a piece, or to where a shot was taken from. */
    look: (to: { piece: string } | NonNullable<WorldRecipe["view"]>) =>
      ask({ look: "piece" in to ? { piece: to.piece, number: fresh() } : { at: to.at, to: to.to, number: fresh() } }),
    moveApart: () => {
      hands.asked = true;
      return ask({ apart: fresh() });
    },
    play: (play: boolean) => ask({ play }),
    shoot: (name: string) => ask({ make: { [name]: fresh() } }),
  };
}
export type WorldHandle = ReturnType<typeof useWorld>;

export const useWorldPicture = (projectId: string, id: string, name: string, stamp: number | undefined) =>
  usePicture((file) => worldApi.file(projectId, id, file), `${projectId}/${id}`, stamp ? `${name}.png` : undefined, stamp)?.url;
