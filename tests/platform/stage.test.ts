import { ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Stage } from "@zoawu/local-daemon";

it("waits for an editor already told to close before reopening its project", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zoawu-stage-"));
  const projectFile = path.join(root, "Game.uproject");
  const room = (id: string) => ({
    worker: "cast", projectFile, recipe: path.join(root, id + ".json"),
    out: path.join(root, id), desk: path.join(root, id, "desk.json"), empty: {},
  });
  const opened: ChildProcess[] = [];
  const stage = new Stage(() => {
    const editor = new ChildProcess();
    opened.push(editor);
    return editor;
  }, () => "");
  const a = room("a");
  const b = room("b");
  const current = () => JSON.parse(readFileSync(path.join(root, "Saved", "zoawu-room.json"), "utf8")).ZOAWU_RECIPE;
  try {
    stage.open(a);
    stage.close(a);
    stage.open(b);
    expect(current()).toBe(a.recipe);
    opened[0]!.emit("exit");
    expect(current()).toBe(b.recipe);
    expect(opened).toHaveLength(2);
  } finally {
    stage.closeAll();
    opened.at(-1)?.emit("exit");
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps a room closing until the next room reports for the same editor", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zoawu-stage-"));
  const projectFile = path.join(root, "Game.uproject");
  const room = (id: string) => ({
    worker: "cast", projectFile, recipe: path.join(root, id + ".json"),
    out: path.join(root, id), desk: path.join(root, id, "desk.json"), empty: {},
  });
  const editor = new ChildProcess();
  const stage = new Stage(() => editor, () => "");
  const a = room("a");
  const b = room("b");
  try {
    stage.open(a);
    stage.open(b);
    expect(stage.state(a)).toBe("closing");
    writeFileSync(path.join(b.out, "state.json"), "{");
    expect(stage.state(a)).toBe("closing");
    writeFileSync(path.join(b.out, "state.json"), '{"status":"working"}');
    expect(stage.state(a)).toBe("closed");
  } finally {
    void stage.closeAll();
    editor.emit("exit");
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps the computer for one work: puts the open room away first, and turns others down with the reason", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zoawu-stage-"));
  const room = (id: string) => ({
    worker: "cast", projectFile: path.join(root, "Game.uproject"), recipe: path.join(root, id + ".json"),
    out: path.join(root, id), desk: path.join(root, id, "desk.json"), empty: {},
  });
  const opened: ChildProcess[] = [];
  const stage = new Stage(() => {
    opened.push(new ChildProcess());
    return opened.at(-1)!;
  }, () => "");
  const [a, b] = [room("a"), room("b")];
  try {
    stage.open(a);
    const reserved = stage.reserve("The mission is being made.", () => stage.open(b));
    expect(() => stage.open(b)).toThrow("The mission is being made.");
    expect(opened).toHaveLength(1);
    opened[0]!.emit("exit");
    await reserved;
    expect(opened).toHaveLength(2);
    expect([stage.state(a), stage.state(b)]).toEqual(["closed", "opening"]);
    expect(() => stage.open(a)).toThrow("The mission is being made.");
    stage.release();
    expect(() => stage.open(a)).not.toThrow();
  } finally {
    void stage.closeAll();
    for (const editor of opened) editor.emit("exit");
    rmSync(root, { recursive: true, force: true });
  }
});
