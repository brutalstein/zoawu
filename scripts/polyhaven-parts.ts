/**
 * Writes `packages/providers/src/polyhaven-parts.json`: which things each file of the library holds and how large they are.
 * The library's own list says only how large the whole file is. Run it again when the library has grown:
 * pnpm exec tsx scripts/polyhaven-parts.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { partsOf, PolyHaven, type Gltf } from "../packages/providers/src/index.js";

const file = new URL("../packages/providers/src/polyhaven-parts.json", import.meta.url);
const library = new PolyHaven();
const cards = await library.catalog("models");
let known: Record<string, Array<[string, number, number, number]>> = {};
try {
  known = JSON.parse(readFileSync(file, "utf8")) as typeof known;
} catch {
  // the first time
}
const left = cards.filter((c) => !known[c.id]);
console.log(`${cards.length} files, ${left.length} new`);
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let card = left.shift(); card; card = left.shift()) {
      try {
        const gltf = JSON.parse((await library.outline(card.id)).toString("utf8")) as Gltf;
        const plain = (name: string) => name.replace(new RegExp(`^${card!.id}_?`), "") || card!.id;
        if (gltf.nodes?.some((n) => (n.scale ?? []).reduce((a, b) => a * b, 1) < 0)) console.log(card.id, "is mirrored");
        known[card.id] = partsOf(gltf, card.whole).map(({ name, size }) => [plain(name), ...size]);
      } catch (error) {
        console.log(card.id, String(error));
      }
    }
  }),
);
const lines = Object.entries(known).sort(([a], [b]) => a.localeCompare(b)).map(([id, parts]) => `${JSON.stringify(id)}: ${JSON.stringify(parts)}`);
writeFileSync(file, `{\n${lines.join(",\n")}\n}\n`);
