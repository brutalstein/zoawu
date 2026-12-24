import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@zoawu/contracts";
import { SafePathBroker, ZoawuEngine } from "@zoawu/core";
import { MINDS } from "@zoawu/engine-adapters";
import { MindProvider, type AskMind } from "@zoawu/providers";
import { keepPaper, noted, notePapers, openPapers } from "../../services/local-daemon/src/play/papers.js";
import { testServices } from "../support/doubles.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
let home: string;
let root: SafePathBroker;
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "zoawu-papers-"));
  root = new SafePathBroker(home);
});
afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

describe("the files of a wish", () => {
  it("lie beside the mission under plain names, each once", () => {
    expect(keepPaper(root, "villa", "../../Mood board.png", JPEG)).toBe("mood-board.jpg");
    expect(keepPaper(root, "villa", "Mood board.png", JPEG)).toBe("mood-board.jpg");
    expect(keepPaper(root, "villa", "Mood board.png", Buffer.concat([JPEG, JPEG]))).toBe("mood-board-2.jpg");
    expect(keepPaper(root, "villa", "日本.txt", Buffer.from("Sea"))).toBe("file.txt");
    expect(openPapers(root, "villa", ["file.txt", "mood-board.jpg"])).toEqual([{ name: "file.txt", text: "Sea" }, { name: "mood-board.jpg", picture: JPEG }]);
  });

  it("are text or a picture and nothing else, and are never taken from another place", () => {
    expect(() => keepPaper(root, "villa", "a.exe", Buffer.from([0x4d, 0x5a, 0, 0]))).toThrow("neither text nor");
    expect(() => keepPaper(root, "villa", "a.txt", Buffer.alloc(0))).toThrow("empty");
    expect(() => openPapers(root, "villa", ["../../x.txt"])).toThrow();
    expect(() => openPapers(root, "villa", ["gone.txt"])).toThrow("not there any more");
  });

  it("strips local computer paths from attached filenames and error messages", () => {
    expect(keepPaper(root, "villa", "C:\\Users\\alice\\Desktop\\Mood board.png", JPEG)).toBe("mood-board.jpg");
    expect(keepPaper(root, "villa", "/Users/alice/docs/Brief.txt", Buffer.from("Sea"))).toBe("brief.txt");
    expect(() => keepPaper(root, "villa", "C:\\Users\\alice\\secret.exe", Buffer.from([0x4d, 0x5a, 0, 0]))).toThrow(/^secret\.exe is neither/);
    expect(() => keepPaper(root, "villa", "/home/alice/empty.txt", Buffer.alloc(0))).toThrow(/^empty\.txt is empty\.$/);
  });
});

describe("what files say", () => {
  const project = { project_id: "p" } as Project;
  const signal = new AbortController().signal;
  const withMind = async (ask: AskMind, work: (services: ReturnType<typeof testServices>) => Promise<void>) => {
    const engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false });
    try {
      const services = testServices(engine, home, [{ id: "claude", name: "Claude", group: "mind", does: "Reads.", get: "https://claude.com", sends: "Your words.", probe: async () => ({ state: "ready" }) }]);
      await services.tools.allow("claude", true);
      services.providers.register(new MindProvider(MINDS.find((m) => m.tool === "claude")!, ask));
      await work(services);
    } finally {
      engine.close();
    }
  };

  it("goes into the wish as it stands when it is short, and no mind is asked", () =>
    withMind(async () => { throw new Error("asked"); }, async (services) => {
      const notes = await notePapers(services, { tool: "claude" }, { project, ask: "A villa", papers: [{ name: "a.txt", text: "Red shutters." }], signal });
      expect(noted("A villa", notes)).toBe("A villa\n\nFrom the files of the person:\na.txt:\nRed shutters.");
    }));

  it("is noted down by a mind when it is long or a picture, and a book is cut", () => {
    const asked: Array<{ prompt: string; pictures: number }> = [];
    return withMind(async (_, prompt, __, { pictures = [] } = {}) => (asked.push({ prompt, pictures: pictures.length }), JSON.stringify({ notes: "n".repeat(5000) })), async (services) => {
      const notes = await notePapers(services, { tool: "claude" }, { project, ask: "A villa", papers: [{ name: "book.txt", text: "x".repeat(200_000) }, { name: "m.jpg", picture: JPEG }], signal });
      expect(notes).toHaveLength(2400);
      expect(asked).toHaveLength(1);
      expect(asked[0]!.pictures).toBe(1);
      expect(asked[0]!.prompt.length).toBeLessThan(42_000);
    });
  });
});
