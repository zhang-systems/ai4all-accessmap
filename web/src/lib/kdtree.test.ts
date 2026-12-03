import { describe, expect, it } from "vitest";

import { KDTree } from "./kdtree";

/** Deterministic pseudo-random points around Seattle (mulberry32). */
function points(n: number, seed = 7) {
  let a = seed;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lon = Array.from({ length: n }, () => -122.34 + rnd() * 0.04);
  const lat = Array.from({ length: n }, () => 47.6 + rnd() * 0.03);
  return { lon, lat, rnd };
}

function brute(lon: number[], lat: number[], qx: number, qy: number, k: number, maxM: number, accept?: (i: number) => boolean) {
  const kx = 111_320 * Math.cos((qy * Math.PI) / 180);
  return lon
    .map((x, i) => [i, Math.hypot((x - qx) * kx, (lat[i] - qy) * 111_320)] as [number, number])
    .filter(([i, d]) => d <= maxM && (!accept || accept(i)))
    .sort((p, q) => p[1] - q[1] || p[0] - q[0])
    .slice(0, k);
}

describe("KDTree", () => {
  const { lon, lat, rnd } = points(2000);
  const tree = new KDTree(lon, lat);

  it("matches brute force for k nearest, radius limits and filters", () => {
    for (let q = 0; q < 200; q++) {
      const qx = -122.345 + rnd() * 0.05;
      const qy = 47.595 + rnd() * 0.04;
      const k = 1 + Math.floor(rnd() * 8);
      const maxM = rnd() < 0.5 ? Infinity : 50 + rnd() * 400;
      const accept = q % 3 === 0 ? (i: number) => i % 2 === 0 : undefined;
      const got = tree.nearest(qx, qy, k, maxM, accept);
      const want = brute(lon, lat, qx, qy, k, maxM, accept);
      expect(got.map((g) => g[0])).toEqual(want.map((w) => w[0]));
      got.forEach((g, i) => expect(g[1]).toBeCloseTo(want[i][1], 6));
    }
  });

  it("returns every point within a radius, nearest first", () => {
    const got = tree.within(-122.32, 47.615, 300);
    const want = brute(lon, lat, -122.32, 47.615, Infinity, 300);
    expect(got.map((g) => g[0])).toEqual(want.map((w) => w[0]));
  });

  it("handles empty, single and duplicate points", () => {
    expect(new KDTree([], []).nearest(0, 0, 3)).toEqual([]);
    expect(new KDTree([1], [1]).nearest(1, 1)[0][0]).toBe(0);
    const dup = new KDTree([5, 5, 5], [5, 5, 5]);
    expect(dup.nearest(5, 5, 3).map((d) => d[0])).toEqual([0, 1, 2]);
  });
});
