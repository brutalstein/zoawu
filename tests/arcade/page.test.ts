import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findAndroid, newKeyPassword, packAndroid, packageOf, run, unknownArt, webGame } from "@zoawu/engine-adapters";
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
