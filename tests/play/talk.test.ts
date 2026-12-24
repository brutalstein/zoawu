import { describe, expect, it } from "vitest";
import { lastDeed, report, say, settled, type Said, type ToolLine } from "../../services/local-daemon/src/play/talk.js";

describe("the chat about a mission", () => {
  const card = (): ToolLine => ({ at: 0, who: "tool", step: "voices", tool: "voice", command: "", lines: [] });
  it("lets a count go over the one before, and keeps what is news", () => {
    const at = card();
    for (const line of ["Finds a voice for each of 31 people", "1 of 40 lines", "2 of 40 lines", "2 of 40 lines", "Done"]) report(at, line);
    expect(at.lines).toEqual(["Finds a voice for each of 31 people", "2 of 40 lines", "Done"]);
  });
  it("never grows without end", () => {
    const talk: Said[] = [], at = card();
    for (let i = 0; i < 500; i++) say(talk, { at: i, who: "you", text: `${i}` }), report(at, "x".repeat(i));
    expect(talk).toHaveLength(120);
    expect(at.lines).toHaveLength(40);
  });
  it("hears what the self-player does, not what it measures, and no half line", () => {
    const line = (text: string) => `[2026.12.24-06.27.38:450][345]LogTemp: Display: ZoawuPlay ${text}\r\n`;
    expect(lastDeed(line("test 3.0 takes the glass") + line("test 4.0 laws: floats=0.0") + "LogTemp: Display: ZoawuPlay test 5.0 goes to")).toBe("takes the glass");
    expect(lastDeed("")).toBeUndefined();
  });
  it("hands the answers on with the wish", () => {
    expect(settled("An island", [])).toBe("An island");
    expect(settled("An island", [{ ask: "When?", answer: "Night" }])).toBe("An island\n\nSettled with the person:\n- When? Night");
  });
});
