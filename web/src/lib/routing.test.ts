import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import fixture from "./__fixtures__/routing_parity.json";
import { buildGraph, edgeCost, routeMetrics, shortestPath, snap, type Graph, type GraphFile, type Profile } from "./routing";

const graphs = new Map<string, Graph>();
function graph(region: string): Graph {
  let g = graphs.get(region);
  if (!g) {
    const file = JSON.parse(readFileSync(path.join(process.cwd(), "public", "data", "regions", region, "graph.json"), "utf-8")) as GraphFile;
    g = buildGraph(file);
    graphs.set(region, g);
  }
  return g;
}

type Case = { region: string; origin: number; dest: number; profile: Profile; cost: number | null; nodes: number[] | null; metrics: Record<string, number | null> | null };

describe("routing parity with accessmap/routing.py", () => {
  const cases = (fixture as unknown as { cases?: Case[] }).cases ?? (fixture as unknown as Case[]);
  it("has cases for every profile", () => {
    expect(new Set(cases.map((c) => c.profile))).toEqual(new Set(["shortest", "step_free", "gentle", "documented"]));
  });
  for (const c of cases) {
    it(`${c.region} ${c.origin}→${c.dest} ${c.profile}`, () => {
      const g = graph(c.region);
      const r = shortestPath(g, c.origin, c.dest, c.profile);
      if (c.nodes === null) {
        expect(r).toBeNull();
        return;
      }
      expect(r).not.toBeNull();
      expect(r!.nodes).toEqual(c.nodes);
      expect(r!.cost).toBeCloseTo(c.cost as number, 6);
      const m = routeMetrics(g, r!);
      for (const [k, v] of Object.entries(c.metrics ?? {})) {
        const got = (m as unknown as Record<string, number | null>)[k];
        if (v === null) expect(got).toBeNull();
        else expect(got).toBeCloseTo(v, 6);
      }
    });
  }
});

describe("profile semantics", () => {
  it("forbids unramped steps for step-free profiles and charges climbing in gentle", () => {
    const g = graph("seattle-capitol-hill");
    const stepsEdge = g.kind.findIndex((k, e) => k === "steps" && g.file.edges.ramp[e] !== 1);
    expect(stepsEdge).toBeGreaterThanOrEqual(0);
    expect(edgeCost(g, stepsEdge, 1, "step_free")).toBeNull();
    expect(edgeCost(g, stepsEdge, 1, "documented")).toBeNull();
    expect(edgeCost(g, stepsEdge, 1, "shortest")).toBeCloseTo(g.file.edges.length_dm[stepsEdge] / 10);
    const uphill = g.file.edges.rise_dm.findIndex((r, e) => r !== null && r > 20 && g.kind[e] === "sidewalk");
    const L = g.file.edges.length_dm[uphill] / 10;
    expect(edgeCost(g, uphill, 1, "gentle")).toBeCloseTo(L + 12 * (g.file.edges.rise_dm[uphill]! / 10));
    expect(edgeCost(g, uphill, -1, "gentle")).toBeCloseTo(L); // downhill is free
  });

  it("snaps to the nearest node", () => {
    const g = graph("seattle-capitol-hill");
    const v = 123;
    expect(snap(g, g.lon[v], g.lat[v])).toBe(v);
  });
});
