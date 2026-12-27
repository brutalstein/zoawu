import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SafePathBroker, type ZoawuEngine } from "@zoawu/core";
import { BODIES, giveSkeleton, webGame } from "@zoawu/engine-adapters";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copied, GameModels } from "../../services/local-daemon/src/arcade/models.js";
import { openAlone, takeControl } from "../../services/local-daemon/src/arcade/player.js";
import { GENRES, SPECIALISTS, studioIndex, studioText } from "../../services/local-daemon/src/arcade/studio.js";
import { openBrowser } from "../../services/local-daemon/src/arcade/tester.js";
import { codeProblems } from "../../services/local-daemon/src/arcade/writer.js";
import { Models } from "../../services/local-daemon/src/library/models.js";
import { design } from "../support/arcade.js";

const home = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "zoawu-own-"))), root = new SafePathBroker(home);
afterAll(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
const engine = { getProjectPathBroker: () => root } as unknown as ZoawuEngine, models = new Models(engine);
const fox = readFileSync("packages/engine-adapters/vendor/mesh2motion/fox/model.glb");
const there = await openBrowser().then((b) => b.close().then(() => true), () => false);

/** A fox that is led along a line, and hits once. */
const GAME = `
let fox, x;
Zoawu.game({ gravity: 0,
  create({ scene, camera }, Z) { x = -2; camera.position.set(0, 2, 6); camera.lookAt(0, 0.5, 0); fox = Z.model("own_fox", 1); scene.add(fox); fox.rotation.y = Math.PI / 2; },
  update(_, Z, dt) { if (Z.time > 0.5) { x += dt * 1.5; fox.position.x = x; } },
  observe(Z) {
    const bones = []; fox.traverse((n) => { if (n.isBone) bones.push(n.quaternion.x, n.quaternion.y, n.quaternion.z); });
    return { x, moves: fox.moves, bones, missing: fox.play("no such move") };
  },
  bot() { return {}; },
});`;

describe("a model of the owner's", () => {
  it("gets the bones of a body and what that can do, and loses them again", async () => {
    const { id } = models.bring("p", "Fox.glb", fox);
    expect(models.list("p")).toMatchObject([{ id: "own_fox", body: null, moves: [] }]);
    await models.move("p", id, "fox");
    const [mine] = models.list("p");
    expect(mine).toMatchObject({ body: "fox" });
    expect(mine!.moves).toEqual(expect.arrayContaining(["idle", "walk", "run"]));
    expect(models.moving("p", id)!.toString("latin1", 0, 4)).toBe("glTF");
    await models.move("p", id, null);
    expect(models.list("p")[0]).toMatchObject({ body: null, moves: [] });
    expect(models.moving("p", id)).toBeUndefined();
  }, 60_000);

  it("fits the bones of each body into the body they were made for", async () => {
    for (const body of BODIES) {
      const { glb, off } = await giveSkeleton(readFileSync(`packages/engine-adapters/vendor/mesh2motion/${body}/model.glb`), body);
      const { animations, skins } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as { animations: Array<{ name: string }>; skins: unknown[] };
      expect([body, skins.length, off < 0.1]).toEqual([body, 1, true]);
      expect(animations.length, body).toBeGreaterThan(2);
    }
  }, 120_000);

  it("is asked for by its name in the design, and only in a deep game", async () => {
    const problems = (code: string, more: Parameters<typeof design>[0]) => codeProblems({ code: `${code}\nfunction update() {} function observe() {} function bot() {} Zoawu.game({ update, observe, bot });`, design: design(more) });
    expect(await problems(`Z.model("own_fox")`, { depth: "3d", models: ["own_fox"] })).toEqual([]);
    expect(await problems(`Z.model("own_fox")`, { depth: "3d" })).toEqual([`"own_fox" is not in the "models" of the design.`]);
    expect(await problems("", { depth: "3d", models: ["own_fox"] })).toEqual([expect.stringContaining("never shows it")]);
    expect(await problems("", { models: ["own_fox"] })).toEqual([expect.stringContaining("are for deep games")]);
    expect(await problems(`Z.walker(1); Z.effect("no such")`, { depth: "3d" })).toEqual([expect.stringContaining(`"jolt"`), expect.stringContaining(`"effekseer"`), expect.stringContaining(`no effect "no such"`)]);
  });
});

describe.skipIf(!there)("a model of the owner's in a light game", () => {
  beforeAll(async () => void (await models.move("p", "own_fox", "fox")), 60_000);

  it("walks by itself while it is led, and its copy stays as it was until the game is written again", async () => {
    const game = new GameModels(engine), goods = await game.copies(root, "p", { models: ["own_fox", "own_gone"] }, { fresh: true }), light = goods.models, before = copied(root);
    expect(Object.keys(light)).toEqual(["own_fox"]);
    expect(JSON.stringify(light).length).toBeLessThan(6_000_000);
    const browser = await openBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 600 } }), errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text())); page.on("pageerror", (e) => errors.push(e.message));
      await openAlone(page, await webGame(design({ depth: "3d", shape: "landscape", models: ["own_fox"] }), GAME, path.join(home, "cache"), {}, goods));
      const control = await takeControl(page);
      const see = async () => { const { seen, faults } = await control.evaluate((c) => c.see()); expect(faults).toEqual([]); return JSON.parse(seen ?? "null") as { x: number; moves: string[]; bones: number[]; missing: boolean } | null; };
      const until = async (what: (s: NonNullable<Awaited<ReturnType<typeof see>>>) => boolean) => { for (let i = 0; i < 200; i++) { const s = await see(); if (s && what(s)) return s; await page.waitForTimeout(60); } throw new Error("Never came"); };
      await control.evaluate((c) => c.begin());
      const still = await until((s) => s.x === -2);
      expect(still.moves).toContain("walk"); expect(still.missing).toBe(false);
      const goes = await until((s) => s.x > -0.5), next = await until((s) => s.x > goes.x + 0.3);
      expect(Math.max(...goes.bones.map((n, i) => Math.abs(n - next.bones[i]!)))).toBeGreaterThan(0.05);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }

    await models.move("p", "own_fox", null);
    expect((await game.copies(root, "p", { models: ["own_fox"] })).models.own_fox!.clips).toEqual(light.own_fox!.clips);
    expect(copied(root)).toEqual(before);
    expect((await game.copies(root, "p", { models: ["own_fox"] }, { fresh: true })).models.own_fox!.bones).toBeUndefined();
    expect(copied(root)).not.toEqual(before);
  }, 90_000);
});

describe("Claude Code Game Studios", () => {
  it("offers its genres and specialists by name, and gives the sheets of those that were picked", () => {
    const index = studioIndex();
    for (const name of [...GENRES, ...SPECIALISTS]) expect(index).toContain(name);
    expect(SPECIALISTS.filter((name) => index.includes(`- ${name}: \n`))).toEqual([]);
    const one = studioText({ genres: [GENRES[0]!], specialists: [SPECIALISTS[0]!] }), two = studioText({ genres: GENRES.slice(0, 2), specialists: SPECIALISTS.slice(0, 3) });
    expect(one.length).toBeGreaterThan(2_000);
    expect(two.length).toBeGreaterThan(one.length);
    expect(two).not.toMatch(/^---$/m);
    expect(two.length).toBeLessThan(60_000);
  });
});
