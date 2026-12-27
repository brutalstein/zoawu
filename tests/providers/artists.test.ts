import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ARTISTS, drawnBy, helpersOf, pictureIn, type Artist } from "@zoawu/engine-adapters";

const ID = "055a398f-db14-4c5f-abbb-1bf03f8120a7";
let home: string;
beforeEach(() => void (home = mkdtempSync(path.join(os.tmpdir(), "zoawu-artists-"))));
afterEach(() => rmSync(home, { recursive: true, force: true }));
const put = (file: string, secondsAgo: number, words = "picture") => {
  mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  writeFileSync(path.join(home, file), words);
  const at = Date.now() / 1000 - secondsAgo;
  utimesSync(path.join(home, file), at, at);
};

describe("a subscription that draws", () => {
  it("is found by the name of its call, which can lead nowhere else", () => {
    const [codex, agy] = ["codex", "agy"].map((tool) => ARTISTS.find((a) => a.tool === tool)!);
    expect(codex!.id(`{"type":"thread.started","thread_id":"${ID}"}\n{"type":"turn.started"}`)).toBe(ID);
    expect(agy!.id(JSON.stringify({ conversation_id: ID, status: "SUCCESS" }))).toBe(ID);
    for (const bad of ["../../secrets", "", "nothing"]) expect(agy!.id(JSON.stringify({ conversation_id: bad }))).toBeUndefined();
    // What is asked never becomes a flag, and no commands are let through.
    expect(agy!.args("--help me").at(-1)).toBe("--print=--help me");
    expect([...codex!.args("x"), ...agy!.args("x")].join(" ")).not.toMatch(/dangerously|bypass|full-access/);
  });

  it("gives its newest whole picture, from the likeliest folder", () => {
    const folders = ["own", "own/media"].map((f) => path.join(home, f));
    expect(pictureIn(folders)).toBeUndefined();
    put("own/media/copy.jpg", 5);
    expect(pictureIn(folders)).toMatch(/copy\.jpg$/);
    put("own/first.png", 9);
    put("own/second.jpg", 5);
    put("own/still-written.png", -5);
    put("own/empty.png", 5, "");
    put("own/notes.md", 5);
    expect(pictureIn(folders)).toMatch(/second\.jpg$/);
  });

  it("finds the helpers that a call handed its work to", () => {
    expect(helpersOf(home)).toEqual([]);
    put(`.system_generated/subagents/${ID}.json`, 1);
    put(".system_generated/subagents/notes.json", 1);
    expect(helpersOf(home)).toEqual([ID]);
  });

  // A node program stands in for the real one: it prints the name of its call and leaves a picture.
  const stand = (script: string, more: Partial<Artist> = {}): Artist => ({
    tool: "stand", name: "Stand-in", call: () => ({ exe: process.execPath, args: ["-e", script] }), signedIn: async () => true,
    args: () => [], id: (printed) => /id=(\w+)/.exec(printed)?.[1], folders: (id) => [path.join(home, id)], lateMs: 0, ...more,
  });
  const signal = new AbortController().signal;

  it("hands over the picture and leaves nothing of a call that nobody can open again", async () => {
    put("call/a.png", 5, "drawn");
    expect(String(await drawnBy(stand("console.log('id=call')", { tidy: true }), "a lamp", signal))).toBe("drawn");
    expect(existsSync(path.join(home, "call"))).toBe(false);
  });

  it("says why there is none", async () => {
    await expect(drawnBy(stand("console.log('id=none')"), "a lamp", signal)).rejects.toThrow(/no picture came/);
    await expect(drawnBy(stand("console.error('quota exceeded'); process.exit(1)"), "a lamp", signal)).rejects.toThrow(/no pictures left/);
    await expect(drawnBy(stand("console.error('You have hit your usage limit'); process.exit(1)"), "a lamp", signal)).rejects.toThrow(/no pictures left/);
    await expect(drawnBy(stand("console.log('id=none a speed limit sign')"), "a speed limit sign", signal)).rejects.toThrow(/no picture came/);
    await expect(drawnBy(stand("console.log('id=none HTTP 503: No capacity available')", { lateMs: 60_000 }), "a lamp", signal)).rejects.toThrow(/servers are full/);
    await expect(drawnBy(stand("", { signedIn: async () => false }), "a lamp", signal)).rejects.toThrow(/not signed in/);
    await expect(drawnBy(stand("", { call: () => undefined }), "a lamp", signal)).rejects.toThrow(/not installed/);
  });
});
