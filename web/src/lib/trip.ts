/**
 * Plan one trip: every candidate path worth showing, described in plain terms.
 *
 * Candidates come from three searches over the same pedestrian graph:
 *   1. the person's own preferences (lib/preferences: strict pass, relaxed if nothing fits),
 *   2. the fixed comparison profiles (shortest, gentle, avoid steps, documented only),
 *   3. the approximate multi-objective front (lib/pareto, filtered by lib/pareto-display).
 * Near-duplicates (>= 90% shared length) are merged, keeping the first source in that order.
 * Every candidate is then ranked by the person's preference cost, checked against their hard
 * constraints, labelled by what it is best at, and annotated with what lies along it.
 *
 * The result is plain data (no graph references), so it can be computed in a Web Worker.
 */

import { distanceM } from "./analysis";
import { paretoPaths, paretoRoute } from "./pareto";
import { displayFront } from "./pareto-display";
import { prefPath, prefRouteCost, snapPrefs, type MobilityPrefs } from "./preferences";
import { elevationProfile, PROFILES, routeCoords, routeMetrics, shortestPath, snapAllowed, type Graph, type Profile, type Route, type RouteMetrics } from "./routing";

export type Tag = "match" | "shortest" | "least_climb" | "fewest_unknowns" | "fewest_barriers";
export type NoteKind = "stairs" | "raised_kerb" | "barrier" | "unknown_crossing" | "steep" | "no_sidewalk";

export interface RouteNote {
  kind: NoteKind;
  lon: number;
  lat: number;
  /** distance from the start (m) */
  atM: number;
  /** stretch length for steep / no_sidewalk notes; estimated grade for steep */
  lengthM?: number;
  grade?: number;
  /** the network edges (or node) behind the note, so the person can ask to avoid it */
  edges?: number[];
  node?: number;
}

/** Parts of the network the person asked to avoid on this trip. */
export interface Avoid {
  edges: number[];
  nodes: number[];
}

export interface Candidate {
  id: string;
  origin: "preference" | "profile" | "tradeoff";
  coords: number[][];
  metrics: RouteMetrics & { barriers: number };
  via: string | null;
  tags: Tag[];
  /** ways this path breaks the person's hard preferences (empty = none documented) */
  issues: string[];
  score: number;
  elevation: Array<{ d: number; z: number; lon: number; lat: number }>;
  notes: RouteNote[];
  /** written overview of the route (see routeSteps) and the compass heading at the start */
  steps: RouteStep[];
  startHeading: number;
}

export interface TripResult {
  status: "ok" | "no_path" | "same_point";
  /** true while only the fast searches have run; the multi-objective front follows */
  partial?: boolean;
  candidates: Candidate[];
  /** the strict preference search found nothing; the first candidate breaks as few preferences as possible */
  relaxed: boolean;
  /** distance from each requested point to the network node it was snapped to (m) */
  snapM: [number, number];
  front: { found: number; shown: number; complete: boolean };
  ms: { prefs: number; profiles: number; front: number; total: number };
  /** how the destination was reached: a mapped step-free entrance, or a warning that the mapped entrances have steps */
  arrival?: Arrival | null;
  /** avoiding what the person chose left no path at all, so these paths ignore it */
  avoidIgnored?: boolean;
}

export interface Entrance {
  lon: number;
  lat: number;
  stepFree: boolean | null;
  name: string | null;
}

export interface Arrival {
  kind: "step_free_entrance" | "entrances_have_steps";
  lon: number;
  lat: number;
  name: string | null;
  distanceM: number;
}

/** Entrances this close to the chosen destination are taken to belong to it (large buildings such as hospitals put entrances 70-80 m from their centre point). */
export const ENTRANCE_RADIUS_M = 80;

/**
 * Where to go for a destination: if a step-free entrance is mapped within ENTRANCE_RADIUS_M,
 * go there (the destination point is often a building's centre); if only entrances with steps
 * are mapped, keep the point but report it. Entrances without step information change nothing.
 */
export function chooseArrival(b: [number, number], entrances: Entrance[]): { target: [number, number]; arrival: Arrival | null } {
  const near = entrances
    .map((e) => ({ e, d: distanceM(b[0], b[1], e.lon, e.lat) }))
    .filter((x) => x.d <= ENTRANCE_RADIUS_M)
    .sort((x, y) => x.d - y.d);
  const sf = near.find((x) => x.e.stepFree === true);
  if (sf) return { target: [sf.e.lon, sf.e.lat], arrival: { kind: "step_free_entrance", lon: sf.e.lon, lat: sf.e.lat, name: sf.e.name, distanceM: sf.d } };
  const steps = near.find((x) => x.e.stepFree === false);
  if (steps) return { target: b, arrival: { kind: "entrances_have_steps", lon: steps.e.lon, lat: steps.e.lat, name: steps.e.name, distanceM: steps.d } };
  return { target: b, arrival: null };
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const UNKNOWN_KERB = new Set(["kerb_type_unknown", "undocumented"]);

function edgeLength(g: Graph, r: Route): Map<number, number> {
  const m = new Map<number, number>();
  for (const { edge } of r.edges) m.set(edge, g.file.edges.length_dm[edge] / 10);
  return m;
}

/** Share of the longer path's length that the two paths have in common. */
export function overlap(g: Graph, a: Route, b: Route): number {
  const ea = edgeLength(g, a);
  const eb = edgeLength(g, b);
  let shared = 0;
  let la = 0;
  let lb = 0;
  for (const [e, L] of ea) {
    la += L;
    if (eb.has(e)) shared += L;
  }
  for (const L of eb.values()) lb += L;
  return shared / Math.max(la, lb, 1e-9);
}

/**
 * The street name covering most of the path's length. Prefers the derived street an edge runs
 * alongside (edges.street → vocab.street, set where the edge has no OSM name), then the OSM name.
 */
export function viaName(g: Graph, r: Route): string | null {
  const byName = new Map<string, number>();
  const street = g.file.edges.street;
  const streets = g.file.vocab.street;
  for (const { edge } of r.edges) {
    const s = street?.[edge] ?? -1;
    const n = (s >= 0 ? streets?.[s] : undefined) ?? g.file.edges.name[edge];
    if (n) byName.set(n, (byName.get(n) ?? 0) + g.file.edges.length_dm[edge] / 10);
  }
  let best: string | null = null;
  let bestL = 0;
  for (const [n, L] of byName) if (L > bestL) [best, bestL] = [n, L];
  return best;
}

function edgeMid(g: Graph, e: number): [number, number] {
  const s = g.file.coord_scale;
  const flat = g.file.lines[e];
  const pts: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  for (let j = 0; j < flat.length; j += 2) {
    x += flat[j];
    y += flat[j + 1];
    pts.push([x / s, y / s]);
  }
  return pts[Math.floor(pts.length / 2)] ?? [g.lon[g.file.edges.a[e]], g.lat[g.file.edges.a[e]]];
}

/** What lies along a route, in travel order. Consecutive steep or sidewalk-less edges are merged. */
export function routeNotes(g: Graph, r: Route, steepAbove: number): RouteNote[] {
  const E = g.file.edges;
  const out: RouteNote[] = [];
  let d = 0;
  let open: RouteNote | null = null;
  r.edges.forEach(({ edge: e }, i) => {
    const L = E.length_dm[e] / 10;
    const kind = g.kind[e];
    const kerb = g.edgeKerb[e];
    const [lon, lat] = edgeMid(g, e);
    if (kind === "steps" && E.ramp[e] !== 1) out.push({ kind: "stairs", lon, lat, atM: d + L / 2, edges: [e] });
    if (kerb === "raised") out.push({ kind: "raised_kerb", lon, lat, atM: d + L / 2, edges: [e] });
    else if (kind === "crossing" && UNKNOWN_KERB.has(kerb)) out.push({ kind: "unknown_crossing", lon, lat, atM: d + L / 2, edges: [e] });
    const r0 = E.rise_dm[e];
    const gr = r0 !== null && r0 !== undefined && L >= 10 ? Math.abs(r0 / 10 / L) : null;
    const stretch: NoteKind | null = gr !== null && gr > steepAbove ? "steep" : kind === "street_unknown" ? "no_sidewalk" : null;
    if (stretch && open && open.kind === stretch) {
      open.lengthM! += L;
      open.edges!.push(e);
      if (stretch === "steep") open.grade = Math.max(open.grade ?? 0, gr!);
    } else {
      if (open) out.push(open);
      open = stretch ? { kind: stretch, lon, lat, atM: d, lengthM: L, edges: [e], ...(stretch === "steep" ? { grade: gr! } : {}) } : null;
    }
    d += L;
    const v = r.nodes[i + 1];
    if (i < r.edges.length - 1) {
      if (g.nodeKerb[v] === "raised") out.push({ kind: "raised_kerb", lon: g.lon[v], lat: g.lat[v], atM: d, node: v });
      if (g.file.nodes.barrier[v] === 1) out.push({ kind: "barrier", lon: g.lon[v], lat: g.lat[v], atM: d, node: v });
    }
  });
  if (open) out.push(open);
  return out.sort((a, b) => a.atM - b.atM);
}

export const ALT = { penalty: 1.6, maxOverlap: 0.7, maxStretch: 1.3, tries: 4, keep: 2 } as const;

export function penaltyAlternatives(g: Graph, o: number, t: number, prefs: MobilityPrefs, strict: boolean, best: Route, base?: Float64Array): Route[] {
  const penalty = base ? Float64Array.from(base) : new Float64Array(g.m).fill(1);
  const bestCost = prefRouteCost(g, best, prefs);
  const found: Route[] = [best];
  const out: Route[] = [];
  for (let i = 0; i < ALT.tries && out.length < ALT.keep; i++) {
    for (const { edge } of found[found.length - 1].edges) penalty[edge] *= ALT.penalty;
    const r = prefPath(g, o, t, prefs, strict, penalty);
    if (!r) break;
    if (found.some((f) => overlap(g, f, r) > ALT.maxOverlap)) {
      found.push(r); // still penalise it, so the next round moves further away
      continue;
    }
    if (prefRouteCost(g, r, prefs) > bestCost * ALT.maxStretch) break; // only worse ones remain
    found.push(r);
    out.push(r);
  }
  return out;
}

function issuesFor(m: Candidate["metrics"], p: MobilityPrefs): string[] {
  const out: string[] = [];
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (p.stairs === "avoid" && m.steps_count) out.push(`${pl(m.steps_count, "stairway", "stairways")} documented`);
  if (p.kerbs === "avoid" && m.raised_kerbs) out.push(`${pl(m.raised_kerbs, "raised curb", "raised curbs")} documented`);
  if (p.barriers === "avoid" && m.barriers) out.push(`${pl(m.barriers, "barrier", "barriers")} documented`);
  if (p.maxIncline !== null && m.max_grade !== null && m.max_grade > p.maxIncline) out.push(`steepest part about ${Math.round(m.max_grade * 100)}% (estimated)`);
  return out;
}

type PlanOpts = { maxSettled?: number; maxCandidates?: number; front?: boolean; entrances?: Entrance[]; avoid?: Avoid };

/** Per-edge cost multipliers: Infinity on avoided edges and on every edge touching an avoided node. */
export function avoidPenalty(g: Graph, avoid: Avoid | undefined): Float64Array | undefined {
  if (!avoid || (!avoid.edges.length && !avoid.nodes.length)) return undefined;
  const p = new Float64Array(g.m).fill(1);
  for (const e of avoid.edges) if (e >= 0 && e < g.m) p[e] = Infinity;
  for (const v of avoid.nodes) if (v >= 0 && v < g.n) for (let k = g.adjStart[v]; k < g.adjStart[v + 1]; k++) p[g.adjEdge[k]] = Infinity;
  return p;
}

/** Whether a route uses anything the person asked to avoid. */
function usesAvoided(r: Route, penalty: Float64Array | undefined): boolean {
  return !!penalty && r.edges.some(({ edge }) => penalty[edge] === Infinity);
}

export function planTrip(g: Graph, a: [number, number], b0: [number, number], prefs: MobilityPrefs, opts: PlanOpts = {}): TripResult {
  const { target, arrival } = chooseArrival(b0, opts.entrances ?? []);
  const res = planCore(g, a, target, prefs, opts);
  // If avoiding what the person chose cuts the start or destination off entirely, say so and plan without it.
  if (res.status === "no_path" && opts.avoid && (opts.avoid.edges.length || opts.avoid.nodes.length)) {
    const free = planCore(g, a, target, prefs, { ...opts, avoid: undefined });
    if (free.status === "ok") return { ...free, arrival, avoidIgnored: true };
  }
  return { ...res, arrival };
}

function planCore(g: Graph, a: [number, number], b: [number, number], prefs: MobilityPrefs, opts: PlanOpts): TripResult {
  const t0 = now();
  const o = snapPrefs(g, a[0], a[1], prefs);
  const t = snapPrefs(g, b[0], b[1], prefs);
  const snapM: [number, number] = [distanceM(a[0], a[1], g.lon[o], g.lat[o]), distanceM(b[0], b[1], g.lon[t], g.lat[t])];
  const empty = { found: 0, shown: 0, complete: true };
  if (o === t) return { status: "same_point", candidates: [], relaxed: false, snapM, front: empty, ms: { prefs: 0, profiles: 0, front: 0, total: now() - t0 } };

  const routes: Array<{ id: string; origin: Candidate["origin"]; route: Route }> = [];
  let relaxed = false;
  const block = avoidPenalty(g, opts.avoid);
  let pref = prefPath(g, o, t, prefs, true, block);
  if (!pref) {
    pref = prefPath(g, o, t, prefs, false, block);
    relaxed = pref !== null;
  }
  if (pref) routes.push({ id: "prefs", origin: "preference", route: pref });
  // Alternatives that keep the same preferences (iterative penalty method): make the edges of
  // the paths found so far more expensive and search again. Accept a new path only if it is
  // substantially different and not much worse by the person's own yardstick.
  if (pref) for (const alt of penaltyAlternatives(g, o, t, prefs, !relaxed, pref, block)) routes.push({ id: `alt-${routes.length}`, origin: "preference", route: alt });
  const t1 = now();

  for (const p of PROFILES) {
    const po = snapAllowed(g, a[0], a[1], p.id as Profile);
    const pt = snapAllowed(g, b[0], b[1], p.id as Profile);
    const r = po >= 0 && pt >= 0 && po !== pt ? shortestPath(g, po, pt, p.id as Profile) : null;
    if (r && !usesAvoided(r, block)) routes.push({ id: p.id, origin: "profile", route: r });
  }
  const t2 = now();

  const so = snapAllowed(g, a[0], a[1], "shortest");
  const st = snapAllowed(g, b[0], b[1], "shortest");
  let front = empty;
  if (opts.front !== false && so >= 0 && st >= 0 && so !== st) {
    const res = paretoPaths(g, so, st, { maxSettled: opts.maxSettled ?? 300_000 });
    const shown = displayFront(res.paths);
    front = { found: res.paths.length, shown: shown.length, complete: res.complete };
    shown.forEach((i) => {
      const r = paretoRoute(res.paths[i]);
      if (!usesAvoided(r, block)) routes.push({ id: `front-${i}`, origin: "tradeoff", route: r });
    });
  }
  const t3 = now();

  if (!routes.length) return { status: "no_path", candidates: [], relaxed: false, snapM, front, ms: { prefs: t1 - t0, profiles: t2 - t1, front: t3 - t2, total: now() - t0 } };

  // Merge near-duplicates, keeping the earlier (preference > profile > trade-off) one.
  const kept: typeof routes = [];
  for (const r of routes) if (!kept.some((k) => overlap(g, k.route, r.route) >= 0.9)) kept.push(r);

  const steepAbove = prefs.maxIncline ?? 0.08;
  let cands: Candidate[] = kept.map(({ id, origin, route }) => {
    const notes = routeNotes(g, route, steepAbove);
    const metrics = { ...routeMetrics(g, route), barriers: notes.filter((n) => n.kind === "barrier").length };
    const elevation: Candidate["elevation"] = [];
    elevationProfile(g, route).forEach((p, i) => {
      if (p.z !== null) elevation.push({ d: p.d, z: p.z, lon: g.lon[route.nodes[i]], lat: g.lat[route.nodes[i]] });
    });
    const coords = routeCoords(g, route);
    const steps = routeSteps(g, route);
    const startHeading = coords.length > 1 ? bearing(coords[0], along(coords, 15)) : 0;
    return { id, origin, coords, metrics, via: viaName(g, route), tags: [], issues: issuesFor(metrics, prefs), score: prefRouteCost(g, route, prefs), elevation, notes, steps, startHeading };
  });

  // Paths that keep to the person's preferences first, then by their preference cost.
  cands.sort((x, y) => Number(x.issues.length > 0) - Number(y.issues.length > 0) || x.score - y.score);
  cands = cands.slice(0, opts.maxCandidates ?? 8);
  if (!cands[0].issues.length) cands[0].tags.push("match");

  const tagMin = (tag: Tag, f: (c: Candidate) => number, minGap: number) => {
    const vals = cands.map(f);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    if (hi - lo < minGap) return; // everyone is about the same: the label would mean nothing
    cands[vals.indexOf(lo)].tags.push(tag);
  };
  tagMin("shortest", (c) => c.metrics.length_m, 15);
  tagMin("least_climb", (c) => c.metrics.climb_m, 2);
  tagMin("fewest_barriers", (c) => c.metrics.steps_count + c.metrics.raised_kerbs + c.metrics.barriers, 1);
  tagMin("fewest_unknowns", (c) => c.metrics.unknown_crossings, 1);

  return { status: "ok", partial: opts.front === false, candidates: cands, relaxed, snapM, front, ms: { prefs: t1 - t0, profiles: t2 - t1, front: t3 - t2, total: now() - t0 } };
}

export const TAG_LABEL: Record<Tag, string> = {
  match: "Best fit for your settings",
  shortest: "Shortest",
  least_climb: "Least climbing",
  fewest_unknowns: "Fewest unknowns",
  fewest_barriers: "Fewest documented barriers",
};

// ------------------------------------------------------------------ route overview

export type Turn = "start" | "straight" | "slight_left" | "left" | "sharp_left" | "slight_right" | "right" | "sharp_right";

export interface RouteStep {
  /** street followed in this stretch (derived or OSM name), or null when unnamed */
  name: string | null;
  /** what the stretch mostly is: crossing a street, stairs, or a path */
  kind: "walk" | "crossing" | "stairs" | "path";
  turn: Turn;
  lengthM: number;
  atM: number;
  lon: number;
  lat: number;
  /** streets crossed while carrying straight on along this one */
  crosses?: string[];
  /** the previous walking stretch followed a different street */
  newStreet?: boolean;
}

const toRad = (d: number) => (d * Math.PI) / 180;
/** Initial bearing from a to b in degrees (0 = north, clockwise). */
export function bearing(a: number[], b: number[]): number {
  const [l1, p1, l2, p2] = [toRad(a[0]), toRad(a[1]), toRad(b[0]), toRad(b[1])];
  const y = Math.sin(l2 - l1) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(l2 - l1);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Turn between two bearings: signed change in (-180, 180], right positive. */
export function turnOf(from: number, to: number): Turn {
  const d = ((to - from + 540) % 360) - 180;
  const a = Math.abs(d);
  if (a < 25) return "straight";
  const side = d > 0 ? "right" : "left";
  if (a < 60) return `slight_${side}` as Turn;
  if (a < 135) return side as Turn;
  return `sharp_${side}` as Turn;
}

/** A point `m` metres into a polyline, and the bearing there (looking `look` metres ahead or back). */
function along(coords: number[][], m: number): number[] {
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = distanceM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (acc + seg >= m) {
      const t = seg ? (m - acc) / seg : 0;
      return [coords[i - 1][0] + t * (coords[i][0] - coords[i - 1][0]), coords[i - 1][1] + t * (coords[i][1] - coords[i - 1][1])];
    }
    acc += seg;
  }
  return coords[coords.length - 1];
}

/**
 * A short written overview of a route: consecutive edges grouped by the street they follow,
 * very short stretches (< MIN_STEP_M) folded into their neighbours, and the turn between
 * stretches taken from the bearings 15 m either side of the junction. An overview, not
 * turn-by-turn navigation.
 */
export function routeSteps(g: Graph, r: Route, minStepM = 25): RouteStep[] {
  const E = g.file.edges;
  const streets = g.file.vocab.street;
  type Run = { name: string | null; kind: RouteStep["kind"]; edges: Array<{ edge: number; dir: number }>; lengthM: number };
  const runs: Run[] = [];
  for (const step of r.edges) {
    const e = step.edge;
    const s = E.street?.[e] ?? -1;
    const name = (s >= 0 ? streets?.[s] : null) ?? E.name[e] ?? null;
    const k = g.kind[e];
    const kind: RouteStep["kind"] = k === "crossing" ? "crossing" : k === "steps" ? "stairs" : k === "footway" || k === "path" ? "path" : "walk";
    const L = E.length_dm[e] / 10;
    const last = runs[runs.length - 1];
    // A crossing takes the name of the street it crosses; keep it as its own step.
    if (last && last.kind === kind && last.name === name) {
      last.edges.push(step);
      last.lengthM += L;
    } else runs.push({ name, kind, edges: [step], lengthM: L });
  }
  // Fold short unnamed or same-street fragments into the previous stretch (but keep stairs and crossings).
  const merged: Run[] = [];
  for (const run of runs) {
    const prev = merged[merged.length - 1];
    const short = run.lengthM < minStepM && run.kind !== "stairs" && run.kind !== "crossing";
    if (prev && (short || (prev.name === run.name && prev.kind === run.kind))) {
      prev.edges.push(...run.edges);
      prev.lengthM += run.lengthM;
    } else merged.push({ ...run, edges: [...run.edges] });
  }
  const out: RouteStep[] = [];
  let at = 0;
  let prevCoords: number[][] | null = null;
  for (const run of merged) {
    const coords = routeCoords(g, { profile: "shortest", cost: 0, nodes: [], edges: run.edges });
    let turn: Turn = "start";
    if (prevCoords && coords.length > 1) {
      const before = along([...prevCoords].reverse(), Math.min(15, run.lengthM));
      const end = prevCoords[prevCoords.length - 1];
      const after = along(coords, Math.min(15, run.lengthM));
      turn = turnOf(bearing(before, end), bearing(coords[0], after));
    }
    out.push({ name: run.name, kind: run.kind, turn, lengthM: run.lengthM, atM: at, lon: coords[0]?.[0] ?? 0, lat: coords[0]?.[1] ?? 0 });
    at += run.lengthM;
    prevCoords = coords;
  }
  // Fold "cross a side street, carry straight on along the same street" into one step.
  const folded: RouteStep[] = [];
  for (let i = 0; i < out.length; i++) {
    const s = out[i];
    const last = folded[folded.length - 1];
    const next = out[i + 1];
    if (s.kind === "crossing" && last && last.kind === "walk" && last.name && next && next.kind === "walk" && next.name === last.name && (next.turn === "straight" || next.turn.startsWith("slight"))) {
      last.lengthM += s.lengthM + next.lengthM;
      last.crosses = [...(last.crosses ?? []), ...(s.name ? [s.name] : [])];
      i++;
      continue;
    }
    folded.push({ ...s });
  }
  let walked: string | null = null;
  for (const s of folded) {
    if (s.kind !== "walk") continue;
    s.newStreet = s.name !== walked;
    walked = s.name;
  }
  return folded;
}

const TURN_TEXT: Record<Turn, string> = {
  start: "Start",
  straight: "Continue",
  slight_left: "Bear left",
  left: "Turn left",
  sharp_left: "Turn sharply left",
  slight_right: "Bear right",
  right: "Turn right",
  sharp_right: "Turn sharply right",
};
const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

/** "Turn left onto East Pine Street", "Cross Broadway", "Take the stairs". */
export function stepText(s: RouteStep, headingDeg?: number): string {
  if (s.kind === "crossing") return s.name ? `Cross ${s.name}` : "Cross the street";
  if (s.kind === "stairs") return "Take the stairs";
  const where = s.name ? (s.turn === "start" ? `along ${s.name}` : `onto ${s.name}`) : s.kind === "path" ? "along the path" : "along the sidewalk";
  if (s.turn === "start") return `Head ${headingDeg === undefined ? "" : `${COMPASS[Math.round(headingDeg / 45) % 8]} `}${where}`;
  if (s.turn === "straight") return s.name ? `Continue ${s.newStreet ? "onto" : "on"} ${s.name}` : "Continue";
  return `${TURN_TEXT[s.turn]} ${where}`;
}
