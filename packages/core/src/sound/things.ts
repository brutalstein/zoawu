import type { Mission } from "@zoawu/contracts";

/** What is heard when a thing is used (`use`) and when a trap works (`poison`, `crush` and so on). `{name}` is the thing. */
export type ThingBook = Record<string, { caption: string; seconds: number }>;
export interface ThingSound {
  id: string;
  caption: string;
  seconds: number;
  seed: number;
}

export const useSound = (thing: string) => `${thing}-use`;
export const workSound = (thing: string) => `${thing}-works`;

/** Whatever is worked by hand sounds like itself: a winch is no light switch. */
export function thingSounds({ things }: Pick<Mission, "things">, book: ThingBook): ThingSound[] {
  return things.flatMap((thing) => {
    if (thing.kind !== "trap" && thing.kind !== "switch") return [];
    const order = (id: string, moment: string) => {
      const made = Object.hasOwn(book, moment) ? book[moment] : undefined;
      if (!made) return [];
      const caption = made.caption.replaceAll("{name}", () => thing.name);
      return [{ id, caption, seconds: made.seconds, seed: seedOf(`${id} ${caption}`) }];
    };
    return [...order(useSound(thing.id), "use"), ...(thing.kind === "trap" ? order(workSound(thing.id), thing.does) : [])];
  });
}

/** The same words give the same number, so that what did not change is not made again. */
export function seedOf(words: string): number {
  let seed = 2166136261;
  for (let i = 0; i < words.length; i++) seed = Math.imul(seed ^ words.charCodeAt(i), 16777619);
  return seed & 0x7fffffff;
}
