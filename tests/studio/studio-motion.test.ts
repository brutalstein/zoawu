import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { held, Pace, project, rubberband, spring, Springs } from "../../apps/studio-ui/src/shared/motion";

describe("how the Studio moves", () => {
  it("reaches the goal without passing it, and passes it once when it was thrown", () => {
    const run = (damping: number) => {
      let [x, v, most] = [0, 0, 0];
      for (let i = 0; i < 240; i++) {
        [x, v] = spring(x, v, 100, 1 / 60, { damping });
        most = Math.max(most, x);
      }
      return { x, most };
    };
    expect(run(1).x).toBeCloseTo(100, 3);
    expect(run(1).most).toBeLessThanOrEqual(100.0001);
    expect(run(0.8).most).toBeGreaterThan(101);
    expect(run(0.8).x).toBeCloseTo(100, 3);
  });

  it("is the same after one long frame as after many short ones", () => {
    for (const damping of [1, 0.7]) {
      let short: [number, number] = [10, 300];
      for (let i = 0; i < 10; i++) short = spring(...short, 80, 0.01, { damping });
      const long = spring(10, 300, 80, 0.1, { damping });
      expect(short[0]).toBeCloseTo(long[0], 6);
      expect(short[1]).toBeCloseTo(long[1], 5);
    }
  });

  it("resists past an edge and never gives more than the room", () => {
    expect(held(50, 0, 100, 60)).toBe(50);
    expect(held(110, 0, 100, 60)).toBeLessThan(106);
    expect(held(-40, 0, 100, 60)).toBeLessThan(0);
    expect(rubberband(1e6, 60)).toBeLessThan(60);
    expect(rubberband(20, 60)).toBeGreaterThan(rubberband(10, 60));
  });

  it("throws as far as the speed says, and not at all after a pause", () => {
    expect(project(1000)).toBeCloseTo(99, 5);
    const pace = new Pace();
    for (let t = 0; t <= 100; t += 10) pace.add(t, t * 2, 0);
    expect(pace.at(100).x).toBeCloseTo(2000, 5);
    expect(pace.at(200)).toEqual({ x: 0, y: 0 });
  });

  describe("on screen", () => {
    let queue: Array<(now: number) => void> = [];
    let now = 0;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) {
        now += 16;
        const due = queue;
        queue = [];
        for (const f of due) f(now);
      }
    };
    beforeEach(() => {
      vi.stubGlobal("requestAnimationFrame", (f: (now: number) => void) => queue.push(f));
      vi.stubGlobal("cancelAnimationFrame", () => (queue = []));
      vi.spyOn(performance, "now").mockImplementation(() => now);
    });
    afterEach(() => {
      queue = [];
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("turns around in the middle without a jump in place or speed", () => {
      const seen: number[] = [];
      const s = new Springs({ x: 0 }, (v) => seen.push(v.x));
      s.to({ x: 100 });
      frames(6);
      const [before, speed] = [s.value.x, s.velocity.x];
      expect(speed).toBeGreaterThan(0);
      s.to({ x: 0 });
      frames(1);
      expect(s.value.x - before).toBeGreaterThan(0); // still carried on
      expect(Math.abs(s.value.x - before)).toBeLessThan(speed * 0.017);
      frames(200);
      expect(s.value.x).toBe(0);
      expect(queue).toHaveLength(0);
    });

    it("says once that it rests, and stops where a hand takes it", () => {
      const rests: boolean[] = [];
      const s = new Springs({ x: 0, y: 5 }, (_, resting) => rests.push(resting));
      s.to({ x: 10 });
      frames(300);
      expect(rests.filter(Boolean)).toHaveLength(1);
      expect(s.value).toEqual({ x: 10, y: 5 });
      s.to({ x: 0 });
      frames(3);
      const at = s.value.x;
      s.stop();
      frames(5);
      expect(s.value.x).toBe(at);
    });
  });
});
