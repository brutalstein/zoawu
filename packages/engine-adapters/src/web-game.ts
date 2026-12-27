import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ArcadeDesign } from "@zoawu/contracts";
import { writeFileAtomicSync } from "@zoawu/core";
import { build, transform } from "esbuild";

const TEMPLATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "web-game");
const { resolve } = createRequire(import.meta.url);

/** Raised when games that were taken along must be made anew although no file of the page changed, as when a pack around it did. Files from before the closed frame have no version. */
const ARCADE_RUNTIME = 2;
let runtime: string | undefined;
/** What a light game is put together with, as one name: the files of the page and the engines in it. It stands in every page. */
export function arcadeRuntime(): string {
  if (runtime) return runtime;
  const hash = createHash("sha256");
  for (const name of ["shell.css", "shell.js", "runtime.js", "bot.js", "bot-room.js"]) hash.update(template(name).replace(/\r\n/g, "\n"));
  for (const file of [resolve("phaser/package.json"), path.join(path.dirname(resolve("three")), "..", "package.json"), path.join(path.dirname(resolve("cannon-es")), "..", "package.json")]) hash.update((JSON.parse(readFileSync(file, "utf8")) as { version: string }).version);
  return (runtime = `${ARCADE_RUNTIME}-${hash.digest("hex").slice(0, 12)}`);
}

/** What draws the game, as one plain script. three.js comes as modules only, so it is put together once and kept. */
async function engine({ depth, physics }: ArcadeDesign, cache: string): Promise<string> {
  const solid = physics === "solid";
  if (depth === "2d") return readFileSync(path.join(path.dirname(resolve("phaser/package.json")), "dist", solid ? "phaser.min.js" : "phaser-arcade-physics.min.js"), "utf8");
  const home = path.dirname(resolve("three")), { version } = JSON.parse(readFileSync(path.join(home, "..", "package.json"), "utf8")) as { version: string };
  const kept = path.join(cache, `three-${version}${solid ? "-solid" : ""}-1.js`);
  if (existsSync(kept)) return readFileSync(kept, "utf8");
  const made = await build({ stdin: { contents: `import * as THREE from "three"; import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"; ${solid ? 'import * as CANNON from "cannon-es"; window.CANNON = CANNON;' : ""} window.THREE = { ...THREE, RoundedBoxGeometry };`, resolveDir: path.dirname(fileURLToPath(import.meta.url)) }, bundle: true, minify: true, format: "iife", write: false, legalComments: "inline" });
  mkdirSync(cache, { recursive: true });
  writeFileAtomicSync(kept, made.outputFiles[0]!.text);
  return made.outputFiles[0]!.text;
}

const FLUENT = "@iconify-json/fluent-emoji";
let names: Set<string> | undefined;
const pictures = () => (names ??= new Set(JSON.parse(readFileSync(path.join(TEMPLATE, "art.json"), "utf8")) as string[]));

/** Names of pictures that do not exist, each with the ones that come nearest. */
export function unknownArt(art: readonly string[]): string[] {
  return art.filter((name) => !pictures().has(name)).map((name) => {
    const words = name.split("-").filter((w) => w.length > 2);
    const near = [...pictures()].map((n) => [n, n.split("-").filter((w) => words.includes(w)).length / n.split("-").length] as const).filter(([, fits]) => fits > 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n]) => n);
    return `There is no ready picture "${name}".${near.length ? ` Near it: ${near.join(", ")}.` : " Paint it with Z.picture."}`;
  });
}

/** The ready pictures of a game. The set is a hundred megabytes, so what was once taken out of it is kept by itself. */
function artOf(art: readonly string[], cache: string): Record<string, string> {
  const file = (name: string) => path.join(cache, "art", `${name}.svg`), fresh = art.filter((name) => pictures().has(name) && !existsSync(file(name)));
  if (fresh.length) {
    const { icons } = JSON.parse(readFileSync(resolve(`${FLUENT}/icons.json`), "utf8")) as { icons: Record<string, { body: string }> };
    mkdirSync(path.join(cache, "art"), { recursive: true });
    for (const name of fresh) if (icons[name]) writeFileAtomicSync(file(name), `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="256" height="256" viewBox="0 0 32 32">${icons[name].body}</svg>`);
  }
  return Object.fromEntries(art.filter((name) => existsSync(file(name))).map((name) => [name, readFileSync(file(name), "utf8")]));
}

/** Nothing in a script may end the element that it stands in. */
const inside = (script: string) => script.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const data = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

export interface WebSound {
  wav: string;
  model: string;
  license: string;
  sha256: string;
}

/** What is wrong with the way a script is written, or nothing. */
export async function misspelt(code: string): Promise<string | undefined> {
  try {
    await transform(code, { loader: "js", target: "es2022", logLevel: "silent" });
    return undefined;
  } catch (error) {
    const [first] = (error as { errors?: Array<{ text: string; location: { line: number; lineText: string } | null }> }).errors ?? [];
    return first ? `Line ${first.location?.line}: ${first.text}\n${first.location?.lineText ?? ""}` : String(error);
  }
}

/** The page forbids itself every connection. The frame of the game stands under the same rule. */
const CLOSED = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; base-uri 'none'";
const template = (name: string) => readFileSync(path.join(TEMPLATE, name), "utf8");

/**
 * The page in which the player of a light game thinks, far from the game. Only here may a worker be made, and only
 * whoever tries a game opens it: no game that somebody takes along has it.
 */
export const botPage = (): string => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:"><script>${template("bot-room.js")}</script></head><body></body></html>`;
/** What runs in its worker: the hand-over first, then the script of the game. */
export const botScript = (code: string): string => `${template("bot.js")}\n(()=>{"use strict";\n${code}\n})();`;

/**
 * A light game as one page that needs nothing else: no server, no network, no other file. The shell is the page itself.
 * What a mind wrote lies in it as text and runs only in a closed frame, where it can draw and hear hands, and nothing more.
 */
export async function webGame(design: ArcadeDesign, code: string, cache: string, takes: Record<string, WebSound> = {}): Promise<string> {
  const [css, shell, drawn] = [template("shell.css"), template("shell.js"), await engine(design, cache)];
  const title = design.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const sounds = data(takes);
  const recordings = sounds !== "{}" && Buffer.byteLength(sounds) <= 1_500_000 ? `window.TAKES=${sounds};` : "";
  return `<!doctype html>
<html lang="${design.language}"><head><meta charset="utf-8"><title>${title}</title>
<meta http-equiv="Content-Security-Policy" content="${CLOSED}">
<meta name="zoawu-runtime" content="${arcadeRuntime()}">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no"><meta name="theme-color" content="${design.colors.back}">
<style>${css}</style></head><body><div id="stage"></div><div id="ui"></div>
<script>window.DESIGN=${data(design)};window.ART=${data(artOf(design.art, cache))};${recordings}</script>
<script type="text/plain" id="engine-code">${inside(drawn)}</script>
<script type="text/plain" id="runtime-code">${inside(template("runtime.js"))}</script>
<script type="text/plain" id="game-code">${inside(code)}</script>
<script>${inside(shell)}</script>
</body></html>`;
}
