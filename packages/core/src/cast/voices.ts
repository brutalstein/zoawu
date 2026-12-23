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

/** Full, ordinary and light voices, and where their middle pitch lies in Hz. */
const TONES: Record<"man" | "woman", Array<[string, [number, number]]>> = {
  man: [["a deep, full bass voice", [80, 130]], ["a low, warm baritone voice", [95, 150]], ["a light, dry tenor voice", [105, 165]]],
  woman: [["a low, full voice", [150, 205]], ["a warm, ordinary voice", [165, 235]], ["a light, dry voice", [175, 250]]],
};

/** The voice of somebody, in words and in Hz, from what they look like. */
function voiceOf(look: string, id: string): { instruction: string; pitch: [number, number] } {
  const sex = sexOf(look, id);
  const age = /\b([2-9]\d)\b/.exec(look)?.[1];
  const from = look.split(/[,;.]/).map((c) => c.trim()).find((c) => /^[A-Z][a-z]+( [A-Z][a-z]+)?$/.test(c) && !/^(Male|Female|Man|Woman)$/.test(c));
  const kind = /heavy|broad|thick|stout/i.test(look) ? 0 : /slim|slight|thin|lean|wiry/i.test(look) ? 2 : 1;
  const [tone, pitch] = TONES[sex][kind]!;
  const instruction = `${age ? `A ${age} year old` : "An adult"} ${sex} with ${tone}${from ? ` and a light ${from} accent` : ""}. A real person in conversation, natural and unrehearsed, lively intonation.`;
  return { instruction, pitch };
}

/** Who is heard in a mission: one voice for each person, what they say on their round, and one of the calls for each event. */
export function castVoices(mission: Mission, book: BarkBook) {
  const lines: SpokenLine[] = mission.people.flatMap((p) => [
    ...[...new Set(p.route.map((s) => s.says).filter(Boolean))].map((says) => ({ person: p.id, says, how: book.manner[p.role] })),
    ...Object.entries(book.barks).filter(([, b]) => b.who.includes(p.role)).map(([of, b]) => ({ person: p.id, of, how: b.how, says: b.says[Math.floor(chance(`${p.id} ${of}`) * b.says.length)]! })),
  ]);
  const voices = Object.fromEntries(mission.people.map((p) => [p.id, { ...voiceOf(p.look, p.id), seed: 1 + Math.floor(chance(`${p.id} voice`) * 9999) }]));
  return { voices, lines };
}
