import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import fixture from "./__fixtures__/pareto_parity.json";
import { groupFixes, type NetworkFile, type NetworkSummary } from "./network";
import { astar, dominatesOrEqual, heuristicDm, objectiveVector, paretoPaths, paretoRoute } from "./pareto";
import { buildGraph, routeMetrics, shortestPath, type Graph, type GraphFile } from "./routing";

const dataDir = path.join(process.cwd(), "public", "data");
const graphs = new Map<string, Graph>();
function graph(region: string): Graph {
  let g = graphs.get(region);
  if (!g) {
    const file = JSON.parse(readFileSync(path.join(dataDir, "regions", region, "graph.json"), "utf-8")) as GraphFile;
    g = buildGraph(file);
    graphs.set(region, g);
  }
  return g;
}

type Case = {
  region: string;
  origin: number;
  dest: number;
  eps: number;
  max_labels: number;
  shortest_dm: number;
  stats: { labels: number; settled: number; capped: number };
  paths: Array<{ length_dm: number; climb_dm: number; barriers: number; unknowns: number; nodes: number[]; edges: number[][] }>;
};
const cases = (fixture as unknown as { cases: Case[] }).cases;

describe("pareto parity with accessmap/pareto.py", () => {
  it("covers three regions x five pairs", () => {
    expect(cases.length).toBe(15);
    expect(new Set(cases.map((c) => c.region)).size).toBe(3);
  });
  for (const c of cases) {
    it(`${c.region} ${c.origin}→${c.dest}`, () => {
      const g = graph(c.region);
      const t0 = performance.now();
      const r = paretoPaths(g, c.origin, c.dest, { eps: c.eps, maxLabels: c.max_labels });
      const ms = performance.now() - t0;
      console.info(`[pareto] ${c.region} ${c.origin}->${c.dest}: ${r.paths.length} paths, ${ms.toFixed(0)} ms`);
      expect(r.complete).toBe(true);
      expect(r.shortest_dm).toBe(c.shortest_dm);
      expect(r.stats).toEqual(c.stats);
      expect(r.paths.map((p) => [p.length_dm, p.climb_dm, p.barriers, p.unknowns])).toEqual(c.paths.map((p) => [p.length_dm, p.climb_dm, p.barriers, p.unknowns]));
      expect(r.paths.map((p) => p.nodes)).toEqual(c.paths.map((p) => p.nodes));
      expect(r.paths.map((p) => p.edges.map((x) => [x.edge, x.dir]))).toEqual(c.paths.map((p) => p.edges));
    });
  }
});

describe("pareto semantics on real graphs", () => {
  const c = cases[0];
  it("returns sorted, mutually non-dominated paths with consistent vectors", () => {
    const g = graph(c.region);
    const r = paretoPaths(g, c.origin, c.dest);
    const vecs = r.paths.map((p) => [p.length_dm, p.climb_dm, p.barriers, p.unknowns]);
    for (let i = 0; i < vecs.length; i++) {
      expect(objectiveVector(g, r.paths[i].edges)).toEqual(vecs[i]);
      for (let j = 0; j < vecs.length; j++) if (i !== j) expect(dominatesOrEqual(vecs[i], vecs[j])).toBe(false);
      if (i) expect(vecs[i][0]).toBeGreaterThanOrEqual(vecs[i - 1][0]);
    }
    expect(vecs[0][0]).toBe(r.shortest_dm);
    // Usable with routing.ts helpers.
    expect(routeMetrics(g, paretoRoute(r.paths[0])).length_m).toBeCloseTo(r.paths[0].length_m, 6);
  });

  it("respects the work budget", () => {
    const g = graph(c.region);
    const r = paretoPaths(g, c.origin, c.dest, { maxSettled: 100 });
    expect(r.complete).toBe(false);
    expect(r.stats.settled).toBe(100);
  });

  it("A* matches Dijkstra and settles fewer nodes", () => {
    for (const cc of cases.slice(0, 6)) {
      const g = graph(cc.region);
      for (const prof of ["shortest", "step_free", "gentle", "documented"] as const) {
        const ref = shortestPath(g, cc.origin, cc.dest, prof);
        const dij = astar(g, cc.origin, cc.dest, prof, false);
        const a = astar(g, cc.origin, cc.dest, prof);
        if (ref === null) {
          expect(a).toBeNull();
          continue;
        }
        expect(dij!.nodes).toEqual(ref.nodes);
        expect(a!.cost).toBeCloseTo(ref.cost, 9);
        expect(a!.settled).toBeLessThanOrEqual(dij!.settled);
      }
    }
  });

  it("heuristic is zero at the target and below the shortest length at the origin", () => {
    const g = graph(c.region);
    const h = heuristicDm(g, c.dest);
    expect(h[c.dest]).toBe(0);
    expect(h[c.origin]).toBeLessThanOrEqual(c.shortest_dm);
  });
});

describe("network.json files", () => {
  const summary = JSON.parse(readFileSync(path.join(dataDir, "network.json"), "utf-8")) as NetworkSummary;
  it("summary lists every region with a per-region file", () => {
    expect(summary.format).toBe("accessmap-network-summary/1");
    expect(summary.regions.length).toBeGreaterThanOrEqual(5);
    for (const row of summary.regions) {
      const doc = JSON.parse(readFileSync(path.join(dataDir, "regions", row.region, "network.json"), "utf-8")) as NetworkFile;
      expect(doc.format).toBe("accessmap-network/1");
      expect(doc.step_free.components).toBe(row.step_free.components);
      expect(doc.step_free.bridges_meaningful.length).toBeLessThanOrEqual(25);
      expect(doc.step_free.bridges_meaningful.every((b) => b.cut_m >= doc.meaningful_cut_m)).toBe(true);
      const groups = groupFixes(doc.step_free.top_fixes);
      expect(groups.flat().length).toBe(doc.step_free.top_fixes.length);
    }
  });
});
