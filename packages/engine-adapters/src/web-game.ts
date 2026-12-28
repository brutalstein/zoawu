import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ArcadeDesign, ArcadeEngine } from "@zoawu/contracts";
import { writeFileAtomicSync } from "@zoawu/core";
import { build, transform } from "esbuild";
import type { LightModel, LightSurface } from "./light-model.js";
import type { LightSky } from "./light-sky.js";

const TEMPLATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "web-game");
const { resolve } = createRequire(import.meta.url);
/** Effekseer for WebGL is not in the registry, so its release lies here as it came. */
const EFFEKSEER = path.resolve(TEMPLATE, "..", "..", "vendor", "effekseer");

/** Raised when games that were taken along must be made anew although no file of the page changed, as when a pack around it did. Files from before the closed frame have no version. */
const ARCADE_RUNTIME = 2;
let runtime: string | undefined;
/** What a light game is put together with, as one name: the files of the page and the engines in it. It stands in every page. */
export function arcadeRuntime(): string {
  if (runtime) return runtime;
  const hash = createHash("sha256");
  for (const name of ["shell.css", "shell.js", "runtime.js", "engines.js", "models.js", "bot.js", "bot-room.js"]) hash.update(template(name).replace(/\r\n/g, "\n"));
  for (const file of [resolve("phaser/package.json"), path.join(path.dirname(resolve("three")), "..", "package.json"), path.join(path.dirname(resolve("cannon-es")), "..", "package.json"), resolve("jolt-physics/package.json"), path.join(path.dirname(resolve("recast-navigation")), "package.json"), path.join(EFFEKSEER, "package.json")]) hash.update((JSON.parse(readFileSync(file, "utf8")) as { version: string }).version);
  return (runtime = `${ARCADE_RUNTIME}-${hash.digest("hex").slice(0, 12)}`);
}

/** What a script calls an effect, with its file and the pictures, meshes and materials that it needs. */
const EFFECTS = JSON.parse(readFileSync(path.join(EFFEKSEER, "effects", "index.json"), "utf8")) as Record<string, { file: string; needs: string[] }>;
export const ARCADE_EFFECTS = Object.keys(EFFECTS);

const versionOf = (from: string) => (JSON.parse(readFileSync(from, "utf8")) as { version: string }).version;
/** The engines that a game of this design truly takes along. A flat game has its own. */
const enginesOf = ({ depth, engines = [] }: ArcadeDesign): ArcadeEngine[] => (depth === "3d" ? [...new Set(engines)].sort() : []);

/** Effekseer asks for its program and its pictures over the network, which the frame has not. It finds them here instead, those of the effects that the script names. */
function effekseer(code: string): string {
  const read = (name: string) => readFileSync(path.join(EFFEKSEER, "effects", name)).toString("base64"), named = Object.entries(EFFECTS).filter(([name]) => new RegExp(`["'\`]${name}["'\`]`).test(code));
  const effects = named.map(([name, { file }]) => [name, { in: path.posix.dirname(file), data: read(file) }]), files = named.flatMap(([, { file, needs }]) => needs.map((need) => `${path.posix.dirname(file)}/${need}`));
  return `window.EFFECTS=${JSON.stringify({ effects: Object.fromEntries(effects), files: Object.fromEntries([...new Set(files)].map((name) => [name, read(name)])) })};
(window.ENGINE_CODE ??= {}).effekseer = ((XMLHttpRequest) => {
${readFileSync(path.join(EFFEKSEER, "effekseer.min.js"), "utf8")}
return effekseer; })(class { open() {} send() { this.response = Uint8Array.from(atob(${JSON.stringify(readFileSync(path.join(EFFEKSEER, "effekseer.wasm")).toString("base64"))}), (c) => c.charCodeAt(0)).buffer; this.onload(); } });`;
}

/** What draws the game, as one plain script. three.js comes as modules only, so it is put together once and kept. */
async function engine(design: ArcadeDesign, code: string, cache: string): Promise<string> {
  const { depth, physics } = design, solid = physics === "solid", more = enginesOf(design);
  if (depth === "2d") return readFileSync(path.join(path.dirname(resolve("phaser/package.json")), "dist", solid ? "phaser.min.js" : "phaser-arcade-physics.min.js"), "utf8");
  // Jolt moves the bodies when it is there.
  const cannon = solid && !more.includes("jolt"), version = versionOf(path.join(path.dirname(resolve("three")), "..", "package.json"));
  const own = [...(cannon ? ["solid"] : []), ...(more.includes("jolt") ? [`jolt-${versionOf(resolve("jolt-physics/package.json"))}`] : []), ...(more.includes("recast") ? [`recast-${versionOf(path.join(path.dirname(resolve("recast-navigation")), "package.json"))}`] : [])];
  const kept = path.join(cache, `${[`three-${version}`, ...own].join("-")}-2.js`);
  if (!existsSync(kept)) {
    const contents = [
      `import * as THREE from "three"; import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"; window.THREE = { ...THREE, RoundedBoxGeometry };`,
      cannon ? `import * as CANNON from "cannon-es"; window.CANNON = CANNON;` : "",
      more.includes("jolt") ? `import jolt from "jolt-physics/wasm-compat"; (window.ENGINE_CODE ??= {}).jolt = jolt;` : "",
      more.includes("recast") ? `import { init, NavMeshQuery, Crowd } from "recast-navigation"; import { generateSoloNavMesh } from "recast-navigation/generators"; (window.ENGINE_CODE ??= {}).recast = { init, NavMeshQuery, Crowd, generateSoloNavMesh };` : "",
    ].join("\n");
    const made = await build({ stdin: { contents, resolveDir: path.dirname(fileURLToPath(import.meta.url)) }, bundle: true, minify: true, write: false, format: "iife", target: "es2022", legalComments: "inline", external: ["module", "node:*"], logOverride: { "empty-import-meta": "silent" } });
    mkdirSync(cache, { recursive: true });
    writeFileAtomicSync(kept, made.outputFiles[0]!.text);
  }
  return [readFileSync(kept, "utf8"), ...(more.includes("effekseer") ? [effekseer(code)] : []), ...(more.length ? [template("engines.js")] : [])].join("\n");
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

const LETTERS = path.join(TEMPLATE, "../../vendor/letters");
function lettersOf({ letters }: ArcadeDesign): string {
  if (!letters) return "";
  const face = (name: string, more = "") => `@font-face{font-family:Title;src:url(data:font/woff2;base64,${readFileSync(path.join(LETTERS, `${name}.woff2`)).toString("base64")})${more}}`;
  return `${face(letters)}${face(`${letters}-ext`, ";unicode-range:U+100-2BA,U+1E00-1EFF,U+20A0-20C0")}:root{--title:Title}`;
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

/** The page forbids itself every connection. The frame of the game stands under the same rule. The engines are WebAssembly: a page with one of them may start it, which lets no text run as a script. */
const CLOSED = (wasm: boolean) => `default-src 'none'; script-src 'unsafe-inline'${wasm ? " 'wasm-unsafe-eval'" : ""}; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; media-src data: blob:; form-action 'none'; base-uri 'none'`;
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
export async function webGame(design: ArcadeDesign, code: string, cache: string, takes: Record<string, WebSound> = {}, { models = {}, surfaces = {}, sky, cover }: { models?: Record<string, LightModel>; surfaces?: Record<string, LightSurface>; sky?: LightSky; /** An address of data. */ cover?: string | undefined } = {}): Promise<string> {
  const [css, shell, drawn] = [template("shell.css"), template("shell.js"), await engine(design, code, cache)];
  // They stand with the engines, in the frame: the shell has no use for them.
  const own = design.depth === "3d" && (Object.keys(models).length || sky) ? `\nwindow.GOODS=${data({ models, surfaces, sky })};\n${template("models.js")}` : "";
  const title = design.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const sounds = data(takes);
  const recordings = sounds !== "{}" && Buffer.byteLength(sounds) <= 1_500_000 ? `window.TAKES=${sounds};` : "";
  return `<!doctype html>
<html lang="${design.language}"><head><meta charset="utf-8"><title>${title}</title>
<meta http-equiv="Content-Security-Policy" content="${CLOSED(enginesOf(design).length > 0)}">
<meta name="zoawu-runtime" content="${arcadeRuntime()}">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no"><meta name="theme-color" content="${design.colors.back}">
<style>${lettersOf(design)}${css}</style></head><body><div id="stage"></div><div id="ui"></div>
<script>window.DESIGN=${data(design)};window.ART=${data(artOf(design.art, cache))};${recordings}${cover ? `window.COVER=${data(cover)};` : ""}</script>
<script type="text/plain" id="engine-code">${inside(drawn + own)}</script>
<script type="text/plain" id="runtime-code">${inside(template("runtime.js"))}</script>
<script type="text/plain" id="game-code">${inside(code)}</script>
<script>${inside(shell)}</script>
</body></html>`;
}
