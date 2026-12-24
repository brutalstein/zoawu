import { flushSync } from "react-dom";

/** A browser gives a change four seconds before it lets the old picture go. */
const PATIENCE_MS = 2500;

const until = (selector: string) =>
  new Promise<void>((resolve) => {
    const from = performance.now();
    // No frames are drawn while the old picture stands still, so this goes by the clock.
    const look = () => (document.querySelector(selector) || performance.now() - from > PATIENCE_MS ? resolve() : void setTimeout(look, 30));
    look();
  });

/** Goes to another room as one movement: the old picture stands until `selector` is there, then it turns into the new one. */
export function morph(change: () => void, selector: string) {
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  const root = document.documentElement;
  root.dataset.morph = "";
  const going = document.startViewTransition(async () => {
    flushSync(change);
    await until(selector);
    // The room arrives by this movement, so what it would do by itself on arriving is over already.
    for (const own of document.getAnimations()) if (own.effect?.getComputedTiming().endTime !== Infinity) own.finish();
  });
  const over = () => void delete root.dataset.morph;
  going.ready.catch(() => undefined); // a hidden window skips the movement, never the change
  going.finished.then(over, over);
}
