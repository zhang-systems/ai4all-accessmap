import { describe, expect, it } from "vitest";

import { displayFront, type FrontPoint } from "./pareto-display";

const P = (length_m: number, climb_m: number, barriers: number, unknowns: number): FrontPoint => ({ length_m, climb_m, barriers, unknowns });

describe("displayFront", () => {
  it("hides a path that wins only by decimetres but has more barriers", () => {
    const paths = [P(1840.0, 29, 4, 2), P(1840.3, 29, 1, 2)];
    expect(displayFront(paths)).toEqual([1]);
  });

  it("keeps real trade-offs", () => {
    const paths = [P(1840, 29, 4, 2), P(2100, 31, 0, 3), P(2470, 12, 0, 0)];
    expect(displayFront(paths)).toEqual([0, 1, 2]);
  });

  it("never removes both of two near-identical paths", () => {
    const paths = [P(1000, 5, 0, 1), P(1000.2, 5.1, 0, 1)];
    expect(displayFront(paths)).toEqual([0]);
    expect(displayFront([paths[1], paths[0]])).toEqual([1]);
  });

  it("keeps something for any input and is order-independent in size", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 50; t++) {
      const paths = Array.from({ length: 1 + Math.floor(rnd() * 20) }, () =>
        P(1000 + rnd() * 60, rnd() * 4, Math.floor(rnd() * 3), Math.floor(rnd() * 3)),
      );
      const a = displayFront(paths);
      expect(a.length).toBeGreaterThan(0);
      expect(displayFront([...paths].reverse()).length).toBe(a.length);
    }
  });

  it("every hidden path is covered by a shown path", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 50; t++) {
      const paths = Array.from({ length: 2 + Math.floor(rnd() * 25) }, () =>
        P(1000 + rnd() * 40, rnd() * 3, Math.floor(rnd() * 3), Math.floor(rnd() * 3)),
      );
      const shown = new Set(displayFront(paths));
      paths.forEach((p, i) => {
        if (shown.has(i)) return;
        const ok = [...shown].some((j) => {
          const q = paths[j];
          return (
            q.barriers <= p.barriers &&
            q.unknowns <= p.unknowns &&
            q.length_m <= p.length_m + Math.max(10, p.length_m * 0.01) &&
            q.climb_m <= p.climb_m + 1
          );
        });
        expect(ok).toBe(true);
      });
    }
  });

  it("a big difference in climb is a trade-off worth showing", () => {
    const paths = [P(1500, 30, 0, 0), P(1505, 10, 0, 0)];
    expect(displayFront(paths)).toEqual([0, 1]);
  });
});
