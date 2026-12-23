import type { Mission } from "@zoawu/contracts";
import { chance } from "../world/site/goods.js";
import { sexOf } from "./dress.js";

type Role = Mission["people"][number]["role"];
/** What people call out when something happens to them, and how each kind of person speaks otherwise. */
export interface BarkBook {
  manner: Record<Role, string>;
  barks: Record<string, { who: Role[]; how: string; says: string[] }>;
}
export interface SpokenLine {
  person: string;
  says: string;
  how: string;
  /** The event of the book that it belongs to. A line of a round has none. */
  of?: string;
}

/** The voice of somebody, in words, from what they look like. */
function voiceOf(look: string, id: string): string {
  const age = /\b([2-9]\d)\b/.exec(look)?.[1];
  const from = look.split(/[,;.]/).map((c) => c.trim()).find((c) => /^[A-Z][a-z]+( [A-Z][a-z]+)?$/.test(c) && !/^(Male|Female|Man|Woman)$/.test(c));
  const tone = /heavy|broad|thick|stout/i.test(look) ? "a deep, full voice" : /slim|slight|thin|lean|wiry/i.test(look) ? "a light, dry voice" : "a warm, ordinary voice";
  return `${age ? `A ${age} year old` : "An adult"} ${sexOf(look, id)} with ${tone}${from ? ` and a light ${from} accent` : ""}. A real person in conversation, natural and unrehearsed, lively intonation.`;
}

/** Who is heard in a mission: one voice for each person, what they say on their round, and one of the calls for each event. */
export function castVoices(mission: Mission, book: BarkBook) {
  const lines: SpokenLine[] = mission.people.flatMap((p) => [
    ...[...new Set(p.route.map((s) => s.says).filter(Boolean))].map((says) => ({ person: p.id, says, how: book.manner[p.role] })),
    ...Object.entries(book.barks).filter(([, b]) => b.who.includes(p.role)).map(([of, b]) => ({ person: p.id, of, how: b.how, says: b.says[Math.floor(chance(`${p.id} ${of}`) * b.says.length)]! })),
  ]);
  const voices = Object.fromEntries(mission.people.map((p) => [p.id, { instruction: voiceOf(p.look, p.id), seed: 1 + Math.floor(chance(`${p.id} voice`) * 9999) }]));
  return { voices, lines };
}
