import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { webGame } from "@zoawu/engine-adapters";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openAlone, takeControl } from "../../services/local-daemon/src/arcade/player.js";
import { openBrowser } from "../../services/local-daemon/src/arcade/tester.js";
import { design, ENGINES } from "../support/arcade.js";

const cache = mkdtempSync(path.join(os.tmpdir(), "zoawu-engines-"));
afterAll(() => rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
const there = await openBrowser().then((b) => b.close().then(() => true), () => false);
const deep = design({ depth: "3d", shape: "landscape", engines: ["jolt", "recast", "effekseer"] });

describe("the page of a game with engines", () => {
  it("takes along only what the design names, and may start WebAssembly only then", async () => {
    const [plain, flat, ways] = await Promise.all([webGame(design({ depth: "3d" }), "", cache), webGame(design({ engines: ["jolt"] }), "", cache), webGame({ ...deep, engines: ["recast"] }, "", cache)]);
    for (const page of [plain, flat]) expect(page).not.toContain("wasm-unsafe-eval");
    expect(ways).toContain("script-src 'unsafe-inline' 'wasm-unsafe-eval';");
    expect(ways).not.toContain("'unsafe-eval'");
    expect(ways).not.toContain("Effekseer for WebGL v");
    expect(ways.length).toBeLessThan(3_500_000);
  });
});

describe.skipIf(!there)("Jolt, Recast and Effekseer in one world", () => {
  let browser: Browser;
  beforeAll(async () => void (browser = await openBrowser()));
  afterAll(() => browser?.close());
  type Seen = { hero: number[]; ground: boolean; chaser: number[]; there: boolean; crate: number[]; ball: number[]; swing: number[]; bumps: string[]; top: number; jumped?: boolean; landed?: number; path: number[][]; place: number[] | null; ray: { at: number[]; far: number; thing: boolean } };

  it("walks, stacks, swings, finds the way around a wall and glows, and starts a round anew without a trace", async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } }), errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
    await openAlone(page, await webGame(deep, ENGINES, cache));
    const control = await takeControl(page), look = async () => { const { seen, time, faults } = await control.evaluate((c) => c.see()); expect(faults).toEqual([]); return { seen: JSON.parse(seen ?? "null") as Seen | null, time }; };
    const until = async (what: (s: Seen, time: number) => boolean) => { for (let i = 0; i < 600; i++) { const { seen, time } = await look(); if (seen && what(seen, time)) return seen; await page.waitForTimeout(60); } throw new Error(`Never came: ${what} ${JSON.stringify(await look())} ${errors.join()}`); };
    expect([await control.evaluate((c) => c.started()), (await control.evaluate((c) => c.look())).faults, errors]).toEqual([true, [], []]);
    await control.evaluate((c) => c.begin());

    const first = await until((s) => s.ground);
    expect(first.path.length).toBeGreaterThan(2); // around the wall, not through it
    expect(Math.max(...first.path.map(([x]) => Math.abs(x!)))).toBeGreaterThan(5);
    expect(first.ray).toMatchObject({ thing: true }); expect(first.ray.at[1]).toBeCloseTo(2, 1);
    expect(first.place).toHaveLength(3);
    if (process.env.ENGINES_SHOT) { await until((_, t) => t > 1.2); writeFileSync(process.env.ENGINES_SHOT, await page.screenshot()); }

    const caught = await until((s) => s.there || s.bumps.includes("person"));
    expect(caught.chaser[2]).toBeGreaterThan(3);
    expect(caught.crate[1]).toBeCloseTo(0, 1);
    expect(caught.ball[1]).toBeLessThan(6);
    expect(Math.hypot(caught.swing[0]! + 6, caught.swing[1]! - 4.5)).toBeLessThan(2.6); // still held

    await page.keyboard.down("ArrowRight");
    const pushed = await until((s) => s.bumps.includes("crate") && s.crate[0]! > 3.2);
    expect(pushed.hero[0]).toBeGreaterThan(1.5);
    await page.keyboard.up("ArrowRight"); await page.keyboard.press("Space");
    expect((await until((s) => s.top > 1)).jumped).toBe(true);
    await until((s) => s.ground);

    for (let i = 0; i < 12; i++) await control.evaluate((c) => c.begin());
    const again = await until((s, t) => s.ground && t < 3);
    expect(again.crate[0]).toBeCloseTo(3, 0);
    expect(errors).toEqual([]);
  }, 60_000);
});
