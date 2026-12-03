/**
 * Mobility preferences and how they become a path search.
 *
 * People with the same mobility aid can have very different needs, so preferences are a
 * handful of plain-language choices, not a profile tied to a device. Presets are only starting
 * points. Each choice maps to either a constraint (an edge or node the search may not use) or a
 * cost (extra metres a person would rather walk than meet that condition):
 *
 *   stairs / raised kerbs / barriers = "avoid"   -> forbidden in the strict pass
 *   maxIncline                                    -> edges whose estimated grade exceeds it are
 *                                                    forbidden in the strict pass
 *   hills                                         -> metres of climbing cost k extra metres
 *   unknowns                                      -> each crossing or kerb nobody has recorded
 *                                                    costs extra metres; so does a street with no
 *                                                    mapped sidewalk
 *   surface                                       -> rough surfaces cost extra per metre
 *
 * If the strict pass finds no path, a relaxed pass turns every constraint into a large cost
 * (so the result breaks as few of them as possible) and reports which ones it breaks. Nothing
 * here certifies a path: conditions that no source records are unknown, and elevation is an
 * estimate from a terrain model.
 */

import { Heap, type Graph, type Route } from "./routing";

export type Avoid = "avoid" | "allow";
export interface MobilityPrefs {
  stairs: Avoid;
  kerbs: Avoid;
  barriers: Avoid;
  /** Steepest estimated grade the person wants to meet (0.05 = 5%), or null for no limit. */
  maxIncline: number | null;
  hills: "avoid" | "some" | "ignore";
  unknowns: "avoid" | "minimise" | "accept";
  surface: "avoid_rough" | "allow";
  /** Only for time estimates; never changes which path is chosen. */
  pace: Pace;
}

export type Pace = "unhurried" | "average" | "brisk";
/** Metres per second for each pace. 1.2 m/s is a common planning figure for walking; many people, and many wheelchair users, are slower or faster. */
export const PACE_MPS: Record<Pace, number> = { unhurried: 0.8, average: 1.2, brisk: 1.5 };

export const DEFAULT_PREFS: MobilityPrefs = {
  stairs: "avoid",
  kerbs: "avoid",
  barriers: "avoid",
  maxIncline: 0.08,
  hills: "some",
  unknowns: "minimise",
  surface: "allow",
  pace: "average",
};

export const PRESETS: Array<{ id: string; label: string; prefs: MobilityPrefs }> = [
  { id: "manual", label: "Manual wheelchair", prefs: { stairs: "avoid", kerbs: "avoid", barriers: "avoid", maxIncline: 0.08, hills: "avoid", unknowns: "minimise", surface: "avoid_rough", pace: "average" } },
  { id: "power", label: "Power wheelchair or scooter", prefs: { stairs: "avoid", kerbs: "avoid", barriers: "avoid", maxIncline: 0.12, hills: "some", unknowns: "minimise", surface: "allow", pace: "average" } },
  { id: "walker", label: "Walker, cane or crutches", prefs: { stairs: "avoid", kerbs: "allow", barriers: "allow", maxIncline: null, hills: "avoid", unknowns: "accept", surface: "avoid_rough", pace: "average" } },
  { id: "stroller", label: "Stroller or luggage", prefs: { stairs: "avoid", kerbs: "allow", barriers: "avoid", maxIncline: null, hills: "some", unknowns: "accept", surface: "allow", pace: "average" } },
  { id: "walk", label: "Just the shortest walk", prefs: { stairs: "allow", kerbs: "allow", barriers: "allow", maxIncline: null, hills: "ignore", unknowns: "accept", surface: "allow", pace: "average" } },
];

export const INCLINE_CHOICES: Array<{ value: number | null; label: string }> = [
  { value: 0.05, label: "5%" },
  { value: 0.08, label: "8% (ramp limit)" },
  { value: 0.12, label: "12%" },
  { value: null, label: "No limit" },
];

const PREFS_KEY = "accessmap:prefs:v1";

export function parsePrefs(raw: unknown): MobilityPrefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof MobilityPrefs, unknown>>;
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  const inc = typeof p.maxIncline === "number" && p.maxIncline > 0 && p.maxIncline < 1 ? p.maxIncline : p.maxIncline === null ? null : DEFAULT_PREFS.maxIncline;
  return {
    stairs: pick(p.stairs, ["avoid", "allow"], DEFAULT_PREFS.stairs),
    kerbs: pick(p.kerbs, ["avoid", "allow"], DEFAULT_PREFS.kerbs),
    barriers: pick(p.barriers, ["avoid", "allow"], DEFAULT_PREFS.barriers),
    maxIncline: inc,
    hills: pick(p.hills, ["avoid", "some", "ignore"], DEFAULT_PREFS.hills),
    unknowns: pick(p.unknowns, ["avoid", "minimise", "accept"], DEFAULT_PREFS.unknowns),
    surface: pick(p.surface, ["avoid_rough", "allow"], DEFAULT_PREFS.surface),
    pace: pick(p.pace, ["unhurried", "average", "brisk"], DEFAULT_PREFS.pace),
  };
}

export function loadPrefs(): MobilityPrefs | null {
  try {
    const s = window.localStorage.getItem(PREFS_KEY);
    return s ? parsePrefs(JSON.parse(s)) : null;
  } catch {
    return null;
  }
}

export function savePrefs(p: MobilityPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // Storage can be unavailable (private mode); preferences then last for the visit only.
  }
}

export function presetOf(p: MobilityPrefs): string | null {
  return PRESETS.find((x) => (Object.keys(x.prefs) as Array<keyof MobilityPrefs>).every((k) => k === "pace" || x.prefs[k] === p[k]))?.id ?? null;
}

/** One-line summary for the directions panel. */
export function describePrefs(p: MobilityPrefs): string {
  const parts: string[] = [];
  if (p.stairs === "avoid") parts.push("no stairs");
  if (p.kerbs === "avoid") parts.push("no raised curbs");
  if (p.maxIncline !== null) parts.push(`inclines under ${Math.round(p.maxIncline * 100)}%`);
  if (p.hills === "avoid") parts.push("little climbing");
  if (p.unknowns === "avoid") parts.push("avoid unknowns");
  if (p.surface === "avoid_rough") parts.push("smooth surfaces");
  return parts.length ? parts.join(" · ") : "shortest walk";
}

// ------------------------------------------------------------------ costs

const UNKNOWN_KERB = new Set(["kerb_type_unknown", "undocumented"]);
const ROUGH = new Set(["sett_cobble", "unpaved"]);
const CLIMB_W = { avoid: 12, some: 4, ignore: 0 } as const;
const UNKNOWN_M = { avoid: 120, minimise: 40, accept: 0 } as const;
const NO_SIDEWALK = { avoid: 1.0, minimise: 0.5, accept: 0 } as const;
/** Cost of breaking a constraint in the relaxed pass (metres): large, so it is broken only when unavoidable. */
const BREAK_M = 2000;

/** Estimated grade of edge e (absolute), or null when unknown or the edge is too short to judge. */
function grade(g: Graph, e: number): number | null {
  const L = g.file.edges.length_dm[e] / 10;
  const r = g.file.edges.rise_dm[e];
  return r === null || r === undefined || L < 10 ? null : Math.abs(r / 10 / L);
}

/**
 * Cost of traversing edge e in direction dir, or null if `strict` forbids it.
 * Exported for tests and for ranking other candidate paths by the same preferences.
 */
export function prefEdgeCost(g: Graph, e: number, dir: number, p: MobilityPrefs, strict: boolean): number | null {
  const E = g.file.edges;
  const L = E.length_dm[e] / 10;
  const kind = g.kind[e];
  const kerb = g.edgeKerb[e];
  let c = L;
  if (kind === "steps" && E.ramp[e] !== 1) {
    if (p.stairs === "avoid") {
      if (strict) return null;
      c += BREAK_M;
    } else c += L * 0.5; // stairs are slow for everyone
  }
  if (kerb === "raised" && p.kerbs === "avoid") {
    if (strict) return null;
    c += BREAK_M;
  }
  if (UNKNOWN_KERB.has(kerb)) c += UNKNOWN_M[p.unknowns];
  if (kind === "street_unknown") c += L * NO_SIDEWALK[p.unknowns];
  const gr = grade(g, e);
  if (gr !== null && p.maxIncline !== null && gr > p.maxIncline) {
    if (strict) return null;
    c += BREAK_M * Math.min(1, L / 50);
  }
  const r0 = E.rise_dm[e];
  if (r0 !== null && r0 !== undefined) {
    const r = (dir === 1 ? r0 : -r0) / 10;
    if (r > 0) c += CLIMB_W[p.hills] * r;
  }
  if (p.surface === "avoid_rough" && ROUGH.has(g.file.vocab.surface_class[E.surface_class[e]])) c += L * 0.6;
  return c;
}

/** Extra cost of entering node v, or null if `strict` forbids it. */
export function prefNodeCost(g: Graph, v: number, p: MobilityPrefs, strict: boolean): number | null {
  let c = 0;
  if (g.nodeKerb[v] === "raised" && p.kerbs === "avoid") {
    if (strict) return null;
    c += BREAK_M;
  }
  if (g.file.nodes.barrier[v] === 1 && p.barriers === "avoid") {
    if (strict) return null;
    c += BREAK_M;
  }
  if (g.nodeKerb[v] === "unknown_type") c += UNKNOWN_M[p.unknowns] / 2;
  return c;
}

/** Nearest connected node that the strict preferences allow (falls back to any connected node). */
export function snapPrefs(g: Graph, lon: number, lat: number, p: MobilityPrefs): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = -1;
  let bestD = Infinity;
  let any = -1;
  let anyD = Infinity;
  for (let v = 0; v < g.n; v++) {
    if (g.adjStart[v + 1] === g.adjStart[v]) continue;
    const dx = (g.lon[v] - lon) * k;
    const dy = g.lat[v] - lat;
    const d = dx * dx + dy * dy;
    if (d < anyD) {
      anyD = d;
      any = v;
    }
    if (d < bestD && prefNodeCost(g, v, p, true) !== null) {
      bestD = d;
      best = v;
    }
  }
  return best >= 0 ? best : any;
}

/**
 * Dijkstra with preference costs. Returns null when no path exists under `strict`.
 * `penalty` (optional, per edge, >= 1) multiplies edge costs; used to find alternatives.
 */
export function prefPath(g: Graph, origin: number, dest: number, p: MobilityPrefs, strict: boolean, penalty?: Float64Array): Route | null {
  const dist = new Float64Array(g.n).fill(Infinity);
  const prevEdge = new Int32Array(g.n).fill(-1);
  const prevDir = new Int8Array(g.n);
  const done = new Uint8Array(g.n);
  dist[origin] = 0;
  const heap = new Heap();
  heap.push(0, origin);
  while (heap.size) {
    const [d, u] = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === dest) break;
    for (let k = g.adjStart[u]; k < g.adjStart[u + 1]; k++) {
      const e = g.adjEdge[k];
      const dir = g.adjDir[k];
      const v = dir === 1 ? g.file.edges.b[e] : g.file.edges.a[e];
      if (done[v]) continue;
      const c0 = prefEdgeCost(g, e, dir, p, strict);
      if (c0 === null) continue;
      const c = penalty ? c0 * penalty[e] : c0;
      const nc = v === dest ? 0 : prefNodeCost(g, v, p, strict);
      if (nc === null) continue;
      const nd = d + c + nc;
      if (nd < dist[v]) {
        dist[v] = nd;
        prevEdge[v] = e;
        prevDir[v] = dir;
        heap.push(nd, v);
      }
    }
  }
  if (!Number.isFinite(dist[dest])) return null;
  const nodes = [dest];
  const edges: Route["edges"] = [];
  let v = dest;
  while (v !== origin) {
    const e = prevEdge[v];
    const dir = prevDir[v];
    edges.push({ edge: e, dir });
    v = dir === 1 ? g.file.edges.a[e] : g.file.edges.b[e];
    nodes.push(v);
  }
  nodes.reverse();
  edges.reverse();
  return { profile: "shortest", cost: dist[dest], nodes, edges };
}

/** Relaxed preference cost of an existing route, so every candidate is ranked by the same yardstick. */
export function prefRouteCost(g: Graph, r: Route, p: MobilityPrefs): number {
  let c = 0;
  for (const { edge, dir } of r.edges) c += prefEdgeCost(g, edge, dir, p, false)!;
  for (let i = 1; i < r.nodes.length - 1; i++) c += prefNodeCost(g, r.nodes[i], p, false)!;
  return c;
}
