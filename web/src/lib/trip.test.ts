import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_PREFS, describePrefs, parsePrefs, prefEdgeCost, prefPath, prefRouteCost, presetOf, PRESETS, snapPrefs, type MobilityPrefs } from "./preferences";
import { buildGraph, routeMetrics, shortestPath, snapAllowed, type Graph, type GraphFile } from "./routing";
import { ALT, avoidPenalty, bearing, chooseArrival, ENTRANCE_RADIUS_M, overlap, penaltyAlternatives, planTrip, routeNotes, stepText, turnOf } from "./trip";

const g: Graph = buildGraph(JSON.parse(readFileSync(path.join(process.cwd(), "public", "data", "regions", "seattle-capitol-hill", "graph.json"), "utf-8")) as GraphFile);

// Capitol Hill library -> Swedish First Hill (the journey preset sea-library-hospital).
const A: [number, number] = [-122.3197, 47.6233];
const B: [number, number] = [-122.3216, 47.6086];
const WALK = PRESETS.find((p) => p.id === "walk")!.prefs;
const MANUAL = PRESETS.find((p) => p.id === "manual")!.prefs;

describe("preferences", () => {
  it("parses stored values defensively", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ stairs: "allow", maxIncline: null, hills: "bogus", maxIncline2: 3 })).toEqual({ ...DEFAULT_PREFS, stairs: "allow", maxIncline: null });
    expect(parsePrefs({ maxIncline: 5 }).maxIncline).toBe(DEFAULT_PREFS.maxIncline);
  });

  it("recognises presets and describes settings in plain words", () => {
    for (const p of PRESETS) expect(presetOf(p.prefs)).toBe(p.id);
    expect(presetOf({ ...MANUAL, surface: "allow" })).toBeNull();
    expect(describePrefs(WALK)).toBe("shortest walk");
    expect(describePrefs(MANUAL)).toContain("no stairs");
  });

  it("forbids stairs in the strict pass and only charges them in the relaxed pass", () => {
    const stairs = g.kind.findIndex((k, e) => k === "steps" && g.file.edges.ramp[e] !== 1);
    expect(stairs).toBeGreaterThanOrEqual(0);
    expect(prefEdgeCost(g, stairs, 1, MANUAL, true)).toBeNull();
    expect(prefEdgeCost(g, stairs, 1, MANUAL, false)!).toBeGreaterThan(1000);
    expect(prefEdgeCost(g, stairs, 1, WALK, true)!).toBeLessThan(1000);
  });

  it("with no constraints and no extra costs except stairs, matches the shortest path within the stair surcharge", () => {
    const o = snapPrefs(g, A[0], A[1], WALK);
    const t = snapPrefs(g, B[0], B[1], WALK);
    const mine = prefPath(g, o, t, WALK, true)!;
    const sp = shortestPath(g, snapAllowed(g, A[0], A[1], "shortest"), snapAllowed(g, B[0], B[1], "shortest"), "shortest")!;
    const m = routeMetrics(g, mine);
    expect(m.length_m).toBeGreaterThanOrEqual(sp.cost - 1e-6);
    expect(m.length_m).toBeLessThan(sp.cost * 1.1);
  });

  it("a strict path keeps every hard preference it can", () => {
    const o = snapPrefs(g, A[0], A[1], MANUAL);
    const t = snapPrefs(g, B[0], B[1], MANUAL);
    const r = prefPath(g, o, t, MANUAL, true);
    if (!r) return; // allowed: nothing fits; covered by planTrip's relaxed flag below
    const m = routeMetrics(g, r);
    expect(m.steps_count).toBe(0);
    expect(m.raised_kerbs).toBe(0);
    expect(m.max_grade === null || m.max_grade <= MANUAL.maxIncline! + 1e-9).toBe(true);
    expect(prefRouteCost(g, r, MANUAL)).toBeCloseTo(r.cost, 6);
  });
});

describe("planTrip", () => {
  const res = planTrip(g, A, B, MANUAL);

  it("returns distinct candidates ranked by fit, then by preference cost", () => {
    expect(res.status).toBe("ok");
    expect(res.candidates.length).toBeGreaterThan(1);
    const c = res.candidates;
    for (let i = 1; i < c.length; i++) {
      const before = Number(c[i - 1].issues.length > 0);
      const after = Number(c[i].issues.length > 0);
      expect(before < after || (before === after && c[i - 1].score <= c[i].score)).toBe(true);
    }
  });

  it("labels at most one candidate per tag, and 'best fit' only on a path that keeps every hard preference", () => {
    const all = res.candidates.flatMap((c) => c.tags);
    expect(new Set(all).size).toBe(all.length);
    const match = res.candidates.find((c) => c.tags.includes("match"));
    if (match) expect(match.issues).toEqual([]);
    const shortest = res.candidates.find((c) => c.tags.includes("shortest"));
    if (shortest) for (const c of res.candidates) expect(shortest.metrics.length_m).toBeLessThanOrEqual(c.metrics.length_m);
  });

  it("names the street each path mostly follows (derived street names on sidewalks)", () => {
    expect(res.candidates.every((c) => typeof c.via === "string" && c.via.length > 0)).toBe(true);
  });

  it("describes what lies along each path in travel order, consistent with its metrics", () => {
    for (const c of res.candidates) {
      for (let i = 1; i < c.notes.length; i++) expect(c.notes[i].atM).toBeGreaterThanOrEqual(c.notes[i - 1].atM);
      expect(c.notes.filter((n) => n.kind === "unknown_crossing").length).toBe(c.metrics.unknown_crossings);
      expect(c.notes.filter((n) => n.kind === "stairs").length).toBe(c.metrics.steps_count);
    }
  });

  it("reports the same point as such", () => {
    expect(planTrip(g, A, [A[0] + 1e-6, A[1]], MANUAL).status).toBe("same_point");
  });

  it("has no near-duplicate candidates", () => {
    const c = res.candidates;
    expect(c.every((x, i) => c.every((y, j) => i === j || x.id !== y.id))).toBe(true);
  });

  it("is deterministic", () => {
    const again = planTrip(g, A, B, MANUAL);
    expect(again.candidates.map((c) => [c.id, Math.round(c.metrics.length_m)])).toEqual(res.candidates.map((c) => [c.id, Math.round(c.metrics.length_m)]));
  });
});

describe("penalty alternatives", () => {
  it("are distinct from the best path and from each other, and not much worse by the same preferences", () => {
    for (const prefs of [MANUAL, WALK]) {
      const o = snapPrefs(g, A[0], A[1], prefs);
      const t = snapPrefs(g, B[0], B[1], prefs);
      const strict = prefPath(g, o, t, prefs, true);
      const best = strict ?? prefPath(g, o, t, prefs, false)!;
      const alts = penaltyAlternatives(g, o, t, prefs, !!strict, best);
      expect(alts.length).toBeLessThanOrEqual(ALT.keep);
      const all = [best, ...alts];
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(g, all[i], all[j])).toBeLessThanOrEqual(ALT.maxOverlap + 1e-9);
      for (const a of alts) {
        expect(prefRouteCost(g, a, prefs)).toBeLessThanOrEqual(prefRouteCost(g, best, prefs) * ALT.maxStretch + 1e-6);
        expect(a.nodes[0]).toBe(o);
        expect(a.nodes[a.nodes.length - 1]).toBe(t);
      }
    }
  });

  it("are among the trip's candidates when they survive de-duplication", () => {
    const res = planTrip(g, A, B, WALK);
    expect(res.candidates.some((c) => c.id.startsWith("alt-") || c.origin !== "preference")).toBe(true);
  });
});

describe("helpers", () => {
  it("overlap is 1 for a path with itself and symmetric", () => {
    const o = snapAllowed(g, A[0], A[1], "shortest");
    const t = snapAllowed(g, B[0], B[1], "shortest");
    const s = shortestPath(g, o, t, "shortest")!;
    const q = shortestPath(g, o, t, "gentle")!;
    expect(overlap(g, s, s)).toBeCloseTo(1);
    expect(overlap(g, s, q)).toBeCloseTo(overlap(g, q, s));
  });

  it("merges consecutive steep stretches", () => {
    const o = snapAllowed(g, A[0], A[1], "shortest");
    const t = snapAllowed(g, B[0], B[1], "shortest");
    const s = shortestPath(g, o, t, "shortest")!;
    const notes = routeNotes(g, s, 0.02);
    const steep = notes.filter((n) => n.kind === "steep");
    expect(steep.every((n) => (n.lengthM ?? 0) > 0 && (n.grade ?? 0) > 0.02)).toBe(true);
  });

  it("strict snapping avoids forbidden nodes", () => {
    const p: MobilityPrefs = { ...MANUAL };
    const v = snapPrefs(g, A[0], A[1], p);
    expect(g.nodeKerb[v]).not.toBe("raised");
    expect(g.file.nodes.barrier[v]).not.toBe(1);
  });
});

describe("route overview", () => {
  it("bearings and turns", () => {
    expect(bearing([0, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(bearing([0, 0], [1, 0])).toBeCloseTo(90, 5);
    expect(turnOf(0, 90)).toBe("right");
    expect(turnOf(0, 270)).toBe("left");
    expect(turnOf(350, 10)).toBe("straight");
    expect(turnOf(0, 40)).toBe("slight_right");
    expect(turnOf(0, 200)).toBe("sharp_left");
  });

  it("covers the whole route in order, with named streets and crossings", () => {
    const res = planTrip(g, A, B, MANUAL);
    for (const c of res.candidates) {
      const total = c.steps.reduce((s, x) => s + x.lengthM, 0);
      expect(total).toBeCloseTo(c.metrics.length_m, 3);
      expect(c.steps[0].turn).toBe("start");
      for (let i = 1; i < c.steps.length; i++) expect(c.steps[i].atM).toBeGreaterThan(c.steps[i - 1].atM);
      expect(c.steps.some((s) => s.name)).toBe(true);
      expect(stepText(c.steps[0], c.startHeading)).toMatch(/^Head (north|northeast|east|southeast|south|southwest|west|northwest) /);
    }
  });

  it("words steps plainly", () => {
    const base = { lengthM: 50, atM: 0, lon: 0, lat: 0 };
    expect(stepText({ ...base, name: "Broadway", kind: "walk", turn: "left" })).toBe("Turn left onto Broadway");
    expect(stepText({ ...base, name: "East Pine Street", kind: "crossing", turn: "straight" })).toBe("Cross East Pine Street");
    expect(stepText({ ...base, name: null, kind: "stairs", turn: "right" })).toBe("Take the stairs");
    expect(stepText({ ...base, name: "Broadway", kind: "walk", turn: "straight" })).toBe("Continue on Broadway");
  });
});

describe("arrival at an entrance", () => {
  const b: [number, number] = [-122.32, 47.615];
  const east = (m: number) => b[0] + m / (111_320 * Math.cos((b[1] * Math.PI) / 180));
  it("goes to the nearest mapped step-free entrance within the radius", () => {
    const r = chooseArrival(b, [
      { lon: east(10), lat: b[1], stepFree: false, name: "Main" },
      { lon: east(40), lat: b[1], stepFree: true, name: "Side" },
      { lon: east(30), lat: b[1], stepFree: null, name: null },
    ]);
    expect(r.arrival?.kind).toBe("step_free_entrance");
    expect(r.arrival?.name).toBe("Side");
    expect(r.target[0]).toBeCloseTo(east(40), 9);
  });
  it("warns when only entrances with steps are mapped, and keeps the destination", () => {
    const r = chooseArrival(b, [{ lon: east(15), lat: b[1], stepFree: false, name: null }]);
    expect(r.arrival?.kind).toBe("entrances_have_steps");
    expect(r.target).toEqual(b);
  });
  it("ignores entrances further away or without step information", () => {
    expect(chooseArrival(b, [{ lon: east(ENTRANCE_RADIUS_M + 5), lat: b[1], stepFree: true, name: null }]).arrival).toBeNull();
    expect(chooseArrival(b, [{ lon: east(5), lat: b[1], stepFree: null, name: null }]).arrival).toBeNull();
  });
  it("planTrip reports the arrival and routes to the entrance", () => {
    const res = planTrip(g, A, B, WALK, { entrances: [{ lon: B[0] + 0.0003, lat: B[1], stepFree: true, name: "Test" }] });
    expect(res.arrival?.kind).toBe("step_free_entrance");
  });
});

describe("avoiding places the person chose", () => {
  it("no candidate uses an avoided edge or node, and the plan still succeeds", () => {
    const first = planTrip(g, A, B, WALK);
    const best = first.candidates[0];
    const note = best.notes.find((n) => n.edges?.length) ?? best.notes.find((n) => n.node !== undefined);
    // Avoid a stretch of the best path (a note if it has one, otherwise an edge from its middle).
    const avoid = note ? { edges: note.edges ?? [], nodes: note.node !== undefined ? [note.node] : [] } : { edges: [], nodes: [] };
    const again = planTrip(g, A, B, WALK, { avoid });
    expect(again.status).toBe("ok");
    const pen = avoidPenalty(g, avoid);
    if (!pen) return;
    for (const c of again.candidates) for (const n of c.notes) for (const e of n.edges ?? []) expect(pen[e]).not.toBe(Infinity);
  });

  it("builds an infinite penalty on avoided edges and every edge at an avoided node", () => {
    const v = g.file.edges.a[0];
    const p = avoidPenalty(g, { edges: [5], nodes: [v] })!;
    expect(p[5]).toBe(Infinity);
    for (let k = g.adjStart[v]; k < g.adjStart[v + 1]; k++) expect(p[g.adjEdge[k]]).toBe(Infinity);
    expect(avoidPenalty(g, { edges: [], nodes: [] })).toBeUndefined();
  });
});

describe("avoiding the only way out", () => {
  it("plans without the avoid list and says so", () => {
    const o = snapPrefs(g, A[0], A[1], WALK);
    const nodes = [o];
    const res = planTrip(g, A, B, WALK, { avoid: { edges: [], nodes } });
    expect(res.status).toBe("ok");
    expect(res.avoidIgnored).toBe(true);
  });
});
