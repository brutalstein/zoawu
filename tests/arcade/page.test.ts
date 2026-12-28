import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findAndroid, findWindows, newKeyPassword, packAndroid, packageOf, packWindows, run, unknownArt, webGame, windowsLauncher } from "@zoawu/engine-adapters";
import { openAlone, takeControl } from "../../services/local-daemon/src/arcade/player.js";
import { openBrowser, tryArcade } from "../../services/local-daemon/src/arcade/tester.js";
import { DEEP, design, FLAT, TUMBLE } from "../support/arcade.js";

const cache = mkdtempSync(path.join(os.tmpdir(), "zoawu-web-"));
afterAll(() => rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
const signal = new AbortController().signal;
const browser = await openBrowser().then((b) => b.close().then(() => true), () => false);

describe("the page of a light game", () => {
  it("needs nothing from anywhere, and nothing that is written into it gets out of its place", async () => {
    const page = await webGame(design({ title: "A </title><script>alert(1)</script>", tagline: "</script><img src=x>", art: ["fox"] }), 'const s = "</script><b>";\n' + FLAT, cache);
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/(src|href)="https?:/);
    expect(page.match(/<\/script>/g)).toHaveLength(5);
    expect(page).toContain("fox");
    expect(page.length).toBeLessThan(2_500_000);
  });
  it("knows the ready pictures by name and what comes near a wrong one", () => {
    expect(unknownArt(["fox", "gem-stone", "rocket", "red-apple"])).toEqual([]);
    expect(unknownArt(["green-gem"])[0]).toContain("gem-stone");
  });
});

// A game is judged by how it plays, and a runner of the CI draws without a graphics card, a few pictures a second. These run on real computers.
describe.skipIf(!browser || Boolean(process.env.CI))("the trial of a light game", () => {
  const trial = async (kind: ReturnType<typeof design>, code: string, plays = 9000) => tryArcade({ html: await webGame(kind, code, cache), code }, kind, signal, () => {}, { plays, idles: 3000 });
  it("lets a flat and a deep game that hold through, with pictures of both devices", async () => {
    const [flat, deep] = await Promise.all([trial(design(), FLAT), trial(design({ depth: "3d" }), DEEP)]);
    for (const { faults, pictures } of [flat, deep]) {
      expect(faults.filter((f) => !/one picture in twenty|pictures a second/.test(f))).toEqual([]); // how fast it draws is the computer's affair here
      expect(new Set(pictures.map((p) => p.name.split("-")[0]))).toEqual(new Set(["phone", "computer"]));
    }
  });
  it("says what is wrong with one that breaks, one that lies still, and one that reaches out", async () => {
    const [broken, still, out] = await Promise.all([
      trial(design(), FLAT.replace("w.x -= 260 * dt;", "w.x -= 260 * dt; if (Z.time > 2) nothing.here();"), 5000),
      trial(design(), "Zoawu.game({ create() {}, update() {}, observe() { return {}; }, bot() { return {}; } });", 3000),
      trial(design(), FLAT.replace("walls = [];", 'walls = []; fetch("https://example.com/");'), 3000),
    ]);
    expect(broken.faults.join()).toContain("nothing is not defined");
    expect(still.faults.join()).toContain("got nowhere");
    // A program that breaks and one that nobody can play are two different things.
    expect([broken.proof!.runs, broken.proof!.playedItself]).toEqual([false, false]);
    expect(out.faults.join()).toMatch(/Content Security Policy|Failed to fetch/i);
  });
  it("plays every level, and names the one that cannot be won", async () => {
    const code = (stuck: number) => `let hits; Zoawu.game({ create(scene, Z) { hits = 0; Z.backdrop("hills"); Z.image(Z.W / 2, Z.H / 2, "fox"); Z.on("tap", () => { Z.add(1); if (++hits > 9 && Z.stage !== ${stuck}) Z.win(3); }); }, update() {}, observe() { return {}; }, bot({ W, H }) { return { tap: [W / 2, H / 2] }; } });`;
    const kind = design({ levels: 4, art: ["fox"] }), play = async (stuck: number) => tryArcade({ html: await webGame(kind, code(stuck), cache), code: code(stuck) }, kind, signal, () => {}, { plays: 4000, idles: 2000, level: 9000 });
    const [good, bad] = await Promise.all([play(0), play(4)]);
    expect(good.faults).toEqual([]);
    expect(good.told).toContain("all 4 levels won");
    expect(good.proof).toMatchObject({ runs: true, playedItself: true, levels: { won: [1, 2, 3, 4], of: 4 }, playedByPerson: false });
    expect(bad.proof).toMatchObject({ runs: true, playedItself: false });
    expect(bad.pictures.map((p) => p.name)).toContain("computer-6-play-level-4");
    expect(bad.faults).toEqual([expect.stringMatching(/^Level 4: .* never won it/)]);
  });
  it("has a menu, settings and levels that a finger and the keys can reach on a phone and on a computer", async () => {
    const code = 'Zoawu.game({ create(scene, Z) { Z.backdrop("hills"); Z.image(Z.W / 2, Z.H / 2, "fox"); Z.after(0.4, () => Z.win(Z.stage)); }, update() {}, bot() { return {}; } });';
    const chrome = await openBrowser();
    try {
      for (const [name, view, kind] of [["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, "2d"], ["flat-phone", { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true }, "2d"], ["computer", { viewport: { width: 1366, height: 768 } }, "2d"]] as const) {
        const page = await (await chrome.newContext(view)).newPage(), wrong: string[] = [];
        page.setDefaultTimeout(8000);
        page.on("pageerror", (e) => wrong.push(e.message));
        const shot = async (what: string) => void (process.env.ZOAWU_SHOTS && (await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/${name}-${what}.png` })));
        await openAlone(page, await webGame(design({ levels: 12, art: ["fox", "gem-stone", "rocket"], goals: ["one", "two", "three"].map((stat) => ({ say: `Collect ten of ${stat}`, stat, count: 10 })), controls: "Thumb buttons on a phone. Arrows or A and D to run, Space or Up to jump. A gamepad works too.", depth: kind, shape: name === "phone" ? "portrait" : "landscape" }), code, cache));
        const control = await takeControl(page);
        expect(await control.evaluate((c) => c.started())).toBe(true);
        await shot("title");
        // Whoever opens the game sees the way in without having to scroll.
        for (const id of ["#go", "#menu"]) expect(await page.locator(id).evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight && b.getBoundingClientRect().top >= 0), `${name} ${id}`).toBe(true);
        await page.getByRole("button", { name: "Settings" }).click();
        await page.getByRole("slider", { name: "Music" }).fill("20");
        await page.getByRole("checkbox", { name: "Less shaking" }).check();
        await shot("settings");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Levels" }).click();
        expect(await page.locator(".levels button:enabled").count()).toBe(1);
        await page.getByRole("button", { name: /^Level 1,/ }).click();
        await page.getByRole("button", { name: "Next level" }).waitFor();
        await page.getByRole("img", { name: "1/3" }).waitFor();
        await page.waitForTimeout(400); // it fades in
        await shot("won");
        await page.getByRole("button", { name: "Levels" }).click();
        expect(await page.locator(".levels button:enabled").count()).toBe(2);
        await shot("levels");
        await page.getByRole("button", { name: "Back" }).click();
        await page.getByRole("button", { name: "Next level" }).click();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Start over" }).waitFor();
        await shot("paused");
        await page.getByRole("button", { name: "Menu" }).click();
        expect((await control.evaluate((c) => c.look())).phase).toBe("title");
        // Nothing that is pressed lies outside the picture.
        const out = await page.locator("#card button").evaluateAll((all) => all.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.height < 40; }).length);
        expect(out).toBe(0);
        expect(wrong).toEqual([]);
        await page.context().close();
      }
    } finally {
      await chrome.close();
    }
  });
  it("keeps a camera steady that stands in the scene and carries something", async () => {
    const code = 'Zoawu.game({ create(world, Z) { world.camera.position.set(0, 6, 8); world.camera.lookAt(0, 0, -5); world.scene.add(world.camera, Z.toy("coin", "accent")); window.cam = world.camera; }, update(world, Z) { world.camera.position.z = 8 - Z.time * 4; }, bot() { return {}; } });';
    const chrome = await openBrowser();
    try {
      const page = await chrome.newPage();
      await openAlone(page, await webGame(design({ depth: "3d" }), code, cache));
      const control = await takeControl(page);
      await control.evaluate((c) => c.started().then(() => c.begin()));
      const turns = await page.frames()[1]!.evaluate(() => new Promise<number[]>((done) => {
        const seen: number[] = [], cam = (window as unknown as { cam: { rotation: { x: number } } }).cam;
        const look = () => (seen.push(cam.rotation.x), seen.length < 90 ? requestAnimationFrame(look) : done(seen));
        requestAnimationFrame(look);
      }));
      expect(Math.max(...turns) - Math.min(...turns)).toBeLessThan(0.001);
    } finally {
      await chrome.close();
    }
  });
  it("opens as the large games do, and turns the head with the mouse", async () => {
    const code = 'Zoawu.game({ create(world, Z) { window.seen = { yaw: 0, front: 0 }; world.camera.rotation.order = "YXZ"; Z.on("look", (yaw) => { seen.yaw -= yaw; world.camera.rotation.y = seen.yaw; }); }, front() { seen.front++; }, update(world, Z) { seen.run = Z.keys.run; }, bot() { return {}; } });';
    const chrome = await openBrowser();
    try {
      const page = await chrome.newPage();
      await openAlone(page, await webGame(design({ depth: "3d", view: "first", only: "computer", front: "cinema", levels: 3 }), code, cache));
      const control = await takeControl(page), seen = () => page.frames()[1]!.evaluate(() => (window as unknown as { seen: { yaw: number; front: number; run?: boolean } }).seen);
      await control.evaluate((c) => c.started());
      const opening = page.locator("#opening");
      expect(await opening.textContent()).toContain("Press any key");
      await page.locator("#opening.ready").waitFor();
      if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/cinema-opening.png` });
      await page.keyboard.press("KeyG");
      await opening.waitFor({ state: "detached" });
      expect((await control.evaluate((c) => c.look())).phase).toBe("title");
      expect((await seen()).front).toBeGreaterThan(10); // the world moves behind the menu
      if (process.env.ZOAWU_SHOTS) await page.screenshot({ path: `${process.env.ZOAWU_SHOTS}/cinema-menu.png` });
      await page.getByRole("button", { name: "Play" }).click();
      expect(await page.locator("#chapter").textContent()).toContain("Level 1");
      await page.keyboard.down("ShiftLeft");
      await page.mouse.move(400, 300);
      await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe("stage");
      const before = (await seen()).yaw;
      await page.mouse.move(500, 300, { steps: 5 });
      await expect.poll(async () => (await seen()).yaw - before).toBeCloseTo(-0.22);
      expect((await seen()).run).toBe(true);
    } finally {
      await chrome.close();
    }
  });
  it("gives true bodies, ready things and pictures in depth", async () => {
    const { faults } = await trial(design({ depth: "3d", physics: "solid", art: ["fox"] }), TUMBLE, 6000);
    expect(faults.filter((f) => !/one picture in twenty|pictures a second/.test(f))).toEqual([]);
  });
});

describe("the Android app", () => {
  it("has a name of its own for every project", () => {
    expect(packageOf(design(), "a")).toMatch(/^games\.zoawu\.g[0-9a-f]{10}\.gskyhop$/);
    expect(packageOf(design(), "a")).not.toBe(packageOf(design(), "b"));
  });
  const kit = findAndroid();
  it.skipIf("missing" in kit)("is built, signed, asks for no network, and keeps its key", async () => {
    if ("missing" in kit) return;
    const look = design({ title: `Tom's "Hop" & <co> \\ ğü` }), key = { file: path.join(cache, "keys", "k.p12"), password: newKeyPassword() };
    const html = await webGame(look, FLAT, cache);
    for (const out of ["one.apk", "two.apk"]) await packAndroid({ kit, design: look, projectId: "p", html, out: path.join(cache, out), key });
    expect(existsSync(path.join(cache, "two.apk"))).toBe(true);
    const aapt = path.join(kit.tools, process.platform === "win32" ? "aapt2.exe" : "aapt2");
    const { out } = await run({ exe: aapt, args: [] }, ["dump", "badging", path.join(cache, "one.apk")], { timeoutMs: 60_000 });
    expect(out).toContain(`package: name='${packageOf(look, "p")}'`);
    expect(out).toContain("Hop");
    expect(out).not.toContain("android.permission.INTERNET");
    expect(out).toContain("launchable-activity: name='games.zoawu.Game'");
    const certs = await Promise.all(["one.apk", "two.apk"].map((name) => run({ exe: kit.java("java"), args: [] }, ["-jar", path.join(kit.tools, "lib", "apksigner.jar"), "verify", "--print-certs", path.join(cache, name)], { timeoutMs: 60_000 })));
    expect(certs[0]!.ok && certs[1]!.ok).toBe(true);
    const print = (text: string) => /SHA-256 digest: (\w+)/.exec(text)?.[1];
    expect(print(certs[0]!.out)).toBeTruthy();
    expect(print(certs[0]!.out)).toBe(print(certs[1]!.out));
  });
});

describe("the Play Store bundle", () => {
  const kit = findAndroid();
  it.skipIf("missing" in kit)("has the base module, bundle config and the APK's signing key", async () => {
    if ("missing" in kit) return;
    const at = path.join(cache, "bundle"), look = design(), html = "<!doctype html><title>Sky Hop</title>";
    mkdirSync(at);
    const apk = path.join(at, "game.apk"), bundle = path.join(at, "game.aab");
    const key = { file: path.join(at, "key.p12"), password: newKeyPassword() };
    await packAndroid({ kit, design: look, projectId: "p", html, out: apk, bundle, key });
    const jar = { exe: kit.java("jar"), args: [] };
    const list = await run(jar, ["tf", bundle]);
    expect(list.ok, list.err).toBe(true);
    const files = list.out.trim().split(/\r?\n/);
    expect(files.filter((name) => !name.startsWith("META-INF/")).sort()).toEqual([
      "BundleConfig.pb", "base/assets/game.html", "base/dex/classes.dex", "base/manifest/AndroidManifest.xml",
      "base/res/drawable/mark.xml", "base/res/mipmap-anydpi-v26/icon.xml", "base/resources.pb",
    ]);
    const unpack = await run(jar, ["xf", bundle, "BundleConfig.pb", "base/assets/game.html"], { cwd: at });
    expect(unpack.ok, unpack.err).toBe(true);
    const config = readFileSync(path.join(at, "BundleConfig.pb"));
    expect([...config.subarray(0, 4)]).toEqual([0x0a, config.length - 2, 0x12, config.length - 4]);
    expect(config.subarray(4).toString()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(readFileSync(path.join(at, "base", "assets", "game.html"), "utf8")).toBe(html);
    const apkCert = await run({ exe: kit.java("java"), args: ["-jar", path.join(kit.tools, "lib", "apksigner.jar")] }, ["verify", "--print-certs", apk]);
    const bundleCert = await run({ exe: kit.java("keytool"), args: ["-J-Duser.language=en"] }, ["-printcert", "-jarfile", bundle]);
    const digest = /SHA-256 digest: (\w+)/.exec(apkCert.out)?.[1];
    expect(digest).toBeTruthy();
    expect(/SHA256: ([\dA-F:]+)/.exec(bundleCert.out)?.[1]?.replaceAll(":", "").toLowerCase()).toBe(digest);
  });
});

describe("the Windows game", () => {
  const hostile = design({ title: '"Hop"\n\\ */ 雪 🐦\u2028Again' });
  it("keeps the title in a C# string and gives the folder a safe name", () => {
    const source = windowsLauncher(hostile, '../"other"');
    expect(source).toContain('Title = "\\u0022Hop\\u0022\\u000a\\u005c */ \\u96ea \\ud83d\\udc26\\u2028Again";');
    expect(source).toMatch(/Path\.Combine\(local, "Zoawu-sky-hop-[a-f0-9]{16}"\)/);
    expect(source).not.toContain('../"other"');
    expect(source).not.toBe(windowsLauncher(hostile, "other"));
    expect(windowsLauncher({ ...hostile, shape: "portrait" }, "p")).toContain("new Size(480, 800)");
    expect(windowsLauncher({ ...hostile, shape: "landscape" }, "p")).toContain("new Size(1280, 720)");
  });

  const csc = findWindows();
  it.skipIf(typeof csc !== "string")("compiles a graphical executable with the game inside", async () => {
    if (typeof csc !== "string") return;
    const html = "<!doctype html><title>Sky Hop</title>", out = path.join(cache, "sky-hop.exe");
    await packWindows({ csc, design: hostile, projectId: "p", html, out });
    const exe = readFileSync(out), pe = exe.readUInt32LE(0x3c);
    expect(exe.subarray(pe, pe + 4).toString()).toBe("PE\0\0");
    expect(exe.readUInt16LE(pe + 24 + 68)).toBe(2); // Windows GUI subsystem
    expect(exe.includes(Buffer.from(html))).toBe(true);
  });
});
