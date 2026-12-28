import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** Claude Code Game Studios as its makers wrote it: its sheets of genres, its look book and its specialists. See vendor/game-studios/LICENSE. */
const STUDIO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "vendor", "game-studios");
const read = (...at: string[]) => readFileSync(path.join(STUDIO, ...at), "utf8");
const names = (folder: string) => readdirSync(path.join(STUDIO, folder)).map((file) => path.parse(file).name);

export const GENRES = names("genres/chipsets"), SPECIALISTS = names("agents");
export const StudioPickSchema = z.object({
  genres: z.array(z.enum(GENRES as [string, ...string[]])).max(2).describe("The one genre that fits best, or two when the game truly is both"),
  specialists: z.array(z.enum(SPECIALISTS as [string, ...string[]])).min(1).max(3).describe("Those whose craft decides whether this game is good"),
});

/** What the studio has, for whoever picks: only names and what each is for. */
export const studioIndex = (): string => `Genres:\n${read("genres", "chipsets.yaml").replace(/^#.*\n/gm, "").replace(/^ +variety:.*\n/gm, "")}\nSpecialists:\n${SPECIALISTS.map((name) => `- ${name}: ${/^description: "(.*)"$/m.exec(read("agents", `${name}.md`))?.[1] ?? ""}`).join("\n")}`;

/** How they ask, hand over and write their files belongs to their own studio, where a person answers. Here only their craft counts. */
const OFFICE = /collab|workflow|mindset|structured decisions|must not|reports to|coordinat|delegation|escalat|registry|version safety|planning documents|report|verdict format|findings format|audit|analytics|season|battle pass|cadence/i;
/** A text without the parts whose heading fits. A part goes with all that stands under it. */
function without(text: string, heads: RegExp): string {
  let gone = 0;
  return text.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n").filter((line) => {
    const depth = /^(#+) /.exec(line)?.[1]!.length ?? 0;
    if (depth && (!gone || depth <= gone)) gone = heads.test(line) ? depth : 0;
    return !gone;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The sheets of what was picked, for whoever writes the game. */
export const studioText = ({ genres, specialists }: z.infer<typeof StudioPickSchema>): string => [
  ...genres.map((name) => without(read("genres", "chipsets", `${name}.md`), /later, never/i)),
  ...(genres.length > 1 ? [without(read("genres", "mashups.md"), /^$/)] : []),
  without(read("genres", "art-direction.md"), /^$/),
  ...specialists.map((name) => `# Specialist: ${name}\n${without(read("agents", `${name}.md`), OFFICE)}`),
].join("\n\n");
