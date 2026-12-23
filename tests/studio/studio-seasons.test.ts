import { describe, expect, it } from "vitest";
import { freeSky, Ride, Stroll } from "../../apps/studio-ui/src/season/ride";
import { chosenSeason, Ledge, seasonOf, SEASONS } from "../../apps/studio-ui/src/season/seasons";
import { signOf, SIGNS } from "../../apps/studio-ui/src/shared/signs";

const on = (day: string) => seasonOf(new Date(`${day}T12:00:00`)).id;
/** WCAG contrast of two colours given as #rrggbb. */
function contrast(a: string, b: string) {
  const light = (hex: string) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe("the look of the season", () => {
  it("has one for every day of the year, New Year over the turn of it", () => {
    for (let day = new Date(2028, 0, 1, 12); day.getFullYear() === 2028; day.setDate(day.getDate() + 1)) expect(seasonOf(day)).toBeDefined();
    expect(["2026-12-05", "2026-12-22", "2027-01-07", "2027-01-08", "2028-02-29", "2027-03-01", "2027-07-15", "2027-10-31"].map(on)).toEqual([
      "winter", "new-year", "new-year", "winter", "winter", "spring", "summer", "autumn",
    ]);
  });
  it("follows the calendar unless somebody chose", () => {
    const today = new Date("2026-12-22T12:00:00");
    expect(chosenSeason("auto", today)?.id).toBe("new-year");
    expect(chosenSeason("spring", today)?.id).toBe("spring");
    expect(chosenSeason("gone-in-an-update", today)?.id).toBe("new-year");
    expect(chosenSeason("none", today)).toBeUndefined();
  });
  it("keeps every colour readable", () => {
    for (const s of SEASONS) {
      expect(contrast(s.accent, s.onAccent), s.id).toBeGreaterThan(7);
      expect(contrast(s.accent, s.top), s.id).toBeGreaterThan(4.5);
    }
  });
});

describe("snow on a ledge", () => {
  it("piles up without getting steep or too deep, and comes off where it is knocked", () => {
    const ledge = new Ledge(300);
    for (let i = 0; i < 400; i++) ledge.rest(150, 0.5);
    const top = ledge.at(150);
    expect(top).toBeGreaterThan(5);
    expect(Math.max(...ledge.heights)).toBeLessThanOrEqual(8);
    for (let i = 1; i < ledge.heights.length; i++) expect(Math.abs(ledge.heights[i]! - ledge.heights[i - 1]!)).toBeLessThan(2.2);
    const loose = ledge.shake(150, 60);
    expect(loose.length).toBeGreaterThan(3);
    expect(ledge.at(150)).toBeLessThan(top / 2);
  });
});

describe("who comes by at New Year", () => {
  it("flies another way each time, turns like somebody who flies, and always leaves", () => {
    const ways = new Set<string>();
    for (let flight = 0; flight < 200; flight++) {
      let seed = flight + 1;
      const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      const ride = new Ride(1440, 900, random);
      let [seconds, seen, before] = [0, 0, ride.at(0)];
      // One look at the end of each flight: to ask at every step takes the test half a minute.
      const most = { step: 0, high: Infinity, low: -Infinity };
      while (seconds < 90 && ride.step(1 / 60)) {
        seconds += 1 / 60;
        const now = ride.at(0);
        most.step = Math.max(most.step, Math.hypot(now.x - before.x, now.y - before.y));
        if (now.x > 0 && now.x < 1440) {
          seen += 1 / 60;
          most.high = Math.min(most.high, now.y);
          most.low = Math.max(most.low, now.y);
        }
        before = now;
      }
      expect(most.step).toBeLessThan(6);
      expect(most.high).toBeGreaterThan(-40);
      expect(most.low).toBeLessThan(840);
      expect(seconds).toBeLessThan(90);
      expect(seen).toBeGreaterThan(5);
      ways.add(`${Math.round(before.x)} ${Math.round(before.y)} ${Math.round(seconds)}`);
    }
    expect(ways.size).toBeGreaterThan(190);
  });
  it("flies only where nobody reads", () => {
    expect(freeSky([], 900)).toEqual([0, 900]);
    expect(freeSky([[0, 80], [60, 300], [700, 760]], 900)).toEqual([300, 700]);
    expect(freeSky([[0, 300], [420, 900]], 900)).toBeUndefined();
    for (let flight = 0; flight < 60; flight++) {
      let seed = flight + 1;
      const ride = new Ride(1440, 900, () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646, [300, 700]);
      for (let i = 0; i < 60 * 60 && ride.step(1 / 60); i++) {
        expect(ride.at(0).y).toBeGreaterThanOrEqual(355);
        expect(ride.at(0).y).toBeLessThanOrEqual(625);
      }
    }
  });
  it("strolls about without leaving its ground", () => {
    let seed = 5;
    const deer = new Stroll(500, () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
    const did = new Set<string>();
    for (let i = 0; i < 60 * 300; i++) {
      deer.step(1 / 60, 400, 900);
      did.add(deer.doing);
      expect(deer.x).toBeGreaterThan(398);
      expect(deer.x).toBeLessThan(902);
    }
    expect([...did].sort()).toEqual(["graze", "stand", "walk"]);
  });
});

describe("the signs of the programs", () => {
  it("knows a tool, a model by its family, and says so when it knows neither", () => {
    expect(signOf("unreal")).toBe(SIGNS.unreal);
    expect(signOf("ollama/qwen3:8b")).toBe(SIGNS.qwen);
    expect(signOf("ollama/phi4")).toBe(SIGNS.ollama);
    expect(signOf("something-else")).toBeUndefined();
  });
});
