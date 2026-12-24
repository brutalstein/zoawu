import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findAndroid, findWindows, newKeyPassword, packAndroid, packageOf, packWindows, run, unknownArt, webGame, windowsLauncher } from "@zoawu/engine-adapters";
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
    expect(page.match(/<\/script>/g)).toHaveLength(4);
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
  const trial = async (kind: ReturnType<typeof design>, code: string, plays = 9000) => tryArcade(await webGame(kind, code, cache), kind, signal, () => {}, { plays, idles: 3000 });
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
      trial(design(), "Zoawu.game({ create() {}, update() {}, bot() { return {}; } });", 3000),
      trial(design(), FLAT.replace("walls = [];", 'walls = []; fetch("https://example.com/");'), 3000),
    ]);
    expect(broken.faults.join()).toContain("nothing is not defined");
    expect(still.faults.join()).toContain("got nowhere");
    expect(out.faults.join()).toMatch(/Content Security Policy|Failed to fetch/i);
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
    expect(source).toContain('MessageBox.Show(error.Message, "\\u0022Hop\\u0022\\u000a\\u005c */ \\u96ea \\ud83d\\udc26\\u2028Again",');
    expect(source).toMatch(/Path\.Combine\(local, "Zoawu-sky-hop-[a-f0-9]{16}"\)/);
    expect(source).not.toContain('../"other"');
    expect(source).not.toBe(windowsLauncher(hostile, "other"));
    expect(windowsLauncher({ ...hostile, shape: "portrait" }, "p")).toContain("--window-size=480,800");
    expect(windowsLauncher({ ...hostile, shape: "landscape" }, "p")).toContain("--window-size=1000,620");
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
