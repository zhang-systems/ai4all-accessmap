/**
 * Multi-objective (Pareto) path search and A* on an `accessmap-graph/1` graph.
 * Mirrors accessmap/pareto.py exactly (integer objectives, same heuristic arithmetic,
 * same label order); parity is checked against `__fixtures__/pareto_parity.json`.
 *
 * Objectives (all minimised, exact integers, accumulated in traversal direction):
 * length_dm; climb_dm (positive rise, unknown rise adds 0); barriers (unramped steps,
 * raised-kerb edges, raised-kerb and barrier nodes entered); unknowns (crossings with
 * undocumented / unknown kerbs, street_unknown edges, unknown_type kerb nodes entered).
 *
 * Martins-style label setting; labels settle in the total order
 * (length, climb, barriers, unknowns, node, label id). Approximations: paths longer than
 * (1 + eps) x the shortest length are pruned with an admissible straight-line bound, and at
 * most `maxLabels` labels settle per node (the destination is exempt). The result is a set
 * of mutually non-dominated candidate paths, not a recommendation: unknowns stay unknown.
 */

import { edgeCost, nodeAllowed, type Graph, type Profile, type Route } from "./routing";

export const EARTH_R = 6_371_008.8;
export const DEFAULT_EPS = 0.5;
export const DEFAULT_MAX_LABELS = 8;
export const H_SAFETY = 0.99;
export const H_SLACK_DM = 5.0;
const DEG = Math.PI / 180;

export type Vector = [number, number, number, number];

interface Prep {
  eBar: Int32Array;
  eUnk: Int32Array;
  nBar: Int32Array;
  nUnk: Int32Array;
  kx: number;
  ky: number;
}

/** Lower bound of cos(x) for |x| <= pi/2 (truncated Taylor series; only + - * /). */
export function cosLowerBound(x: number): number {
  const x2 = x * x;
  return 1 - x2 / 2 + (x2 * x2) / 24 - (x2 * x2 * x2) / 720;
}

const prepCache = new WeakMap<Graph, Prep>();
function prep(g: Graph): Prep {
  const hit = prepCache.get(g);
  if (hit) return hit;
  const m = g.m;
  const eBar = new Int32Array(m);
  const eUnk = new Int32Array(m);
  for (let e = 0; e < m; e++) {
    const kind = g.kind[e];
    const kerb = g.edgeKerb[e];
    eBar[e] = (kind === "steps" && g.file.edges.ramp[e] !== 1 ? 1 : 0) + (kerb === "raised" ? 1 : 0);
    eUnk[e] = (kind === "crossing" && (kerb === "kerb_type_unknown" || kerb === "undocumented") ? 1 : 0) + (kind === "street_unknown" ? 1 : 0);
  }
  const nBar = new Int32Array(g.n);
  const nUnk = new Int32Array(g.n);
  let latMax = 0;
  for (let v = 0; v < g.n; v++) {
    nBar[v] = (g.nodeKerb[v] === "raised" ? 1 : 0) + (g.file.nodes.barrier[v] === 1 ? 1 : 0);
    nUnk[v] = g.nodeKerb[v] === "unknown_type" ? 1 : 0;
    const a = Math.abs(g.lat[v]);
    if (a > latMax) latMax = a;
  }
  const ky = EARTH_R * 10 * DEG;
  const kx = ky * cosLowerBound(latMax * DEG);
  const p = { eBar, eUnk, nBar, nUnk, kx, ky };
  prepCache.set(g, p);
  return p;
}

/** Admissible lower bound (dm) of the network length from every node to `target`. */
export function heuristicDm(g: Graph, target: number): Float64Array {
  const { kx, ky } = prep(g);
  const lonT = g.lon[target];
  const latT = g.lat[target];
  const out = new Float64Array(g.n);
  for (let v = 0; v < g.n; v++) {
    const dx = (g.lon[v] - lonT) * kx;
    const dy = (g.lat[v] - latT) * ky;
    const hv = Math.sqrt(dx * dx + dy * dy) * H_SAFETY - H_SLACK_DM;
    out[v] = hv > 0 ? hv : 0;
  }
  return out;
}

/** Generic binary min-heap over integer ids with a strict total-order comparator. */
class IdHeap {
  private a: number[] = [];
  constructor(private less: (x: number, y: number) => boolean) {}
  get size() {
    return this.a.length;
  }
  push(id: number) {
    const a = this.a;
    a.push(id);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): number {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < a.length && this.less(a[l], a[s])) s = l;
        if (r < a.length && this.less(a[r], a[s])) s = r;
        if (s === i) break;
        [a[i], a[s]] = [a[s], a[i]];
        i = s;
      }
    }
    return top;
  }
}

/** Heap of (key, node, g) entries stored in parallel arrays; ordered lexicographically. */
class EntryHeap {
  private f: number[] = [];
  private v: number[] = [];
  private gv: number[] = [];
  private heap: IdHeap;
  constructor() {
    this.heap = new IdHeap((x, y) => {
      const f = this.f;
      if (f[x] !== f[y]) return f[x] < f[y];
      if (this.v[x] !== this.v[y]) return this.v[x] < this.v[y];
      return this.gv[x] < this.gv[y];
    });
  }
  get size() {
    return this.heap.size;
  }
  push(f: number, v: number, g: number) {
    this.f.push(f);
    this.v.push(v);
    this.gv.push(g);
    this.heap.push(this.f.length - 1);
  }
  pop(): [number, number] {
    const id = this.heap.pop();
    return [this.v[id], this.gv[id]];
  }
}

/** Exact shortest network length in dm (integer A*), or null if unreachable. */
export function shortestLengthDm(g: Graph, origin: number, dest: number, h?: Float64Array): number | null {
  const hh = h ?? heuristicDm(g, dest);
  const dist = new Float64Array(g.n).fill(Infinity);
  dist[origin] = 0;
  const heap = new EntryHeap();
  heap.push(hh[origin], origin, 0);
  const E = g.file.edges;
  while (heap.size) {
    const [u, d] = heap.pop();
    if (d !== dist[u]) continue;
    if (u === dest) return d;
    for (let k = g.adjStart[u]; k < g.adjStart[u + 1]; k++) {
      const e = g.adjEdge[k];
      const v = g.adjDir[k] === 1 ? E.b[e] : E.a[e];
      const nd = d + E.length_dm[e];
      if (nd < dist[v]) {
        dist[v] = nd;
        heap.push(nd + hh[v], v, nd);
      }
    }
  }
  return null;
}

export type AStarRoute = Route & { settled: number };

/**
 * Profile search with the costs of routing.ts and an admissible length heuristic
 * (every profile's edge cost is at least the edge length). Nodes are re-opened on a
 * strictly lower cost. With useHeuristic=false this is Dijkstra.
 */
export function astar(g: Graph, origin: number, dest: number, profile: Profile = "shortest", useHeuristic = true): AStarRoute | null {
  const h = useHeuristic ? heuristicDm(g, dest).map((x) => x / 10) : new Float64Array(g.n);
  const dist = new Float64Array(g.n).fill(Infinity);
  const prevEdge = new Int32Array(g.n).fill(-1);
  const prevDir = new Int8Array(g.n);
  dist[origin] = 0;
  const heap = new EntryHeap();
  heap.push(h[origin], origin, 0);
  let settled = 0;
  const E = g.file.edges;
  while (heap.size) {
    const [u, d] = heap.pop();
    if (d > dist[u]) continue;
    settled++;
    if (u === dest) break;
    for (let k = g.adjStart[u]; k < g.adjStart[u + 1]; k++) {
      const e = g.adjEdge[k];
      const dir = g.adjDir[k];
      const v = dir === 1 ? E.b[e] : E.a[e];
      const c = edgeCost(g, e, dir, profile);
      if (c === null || !nodeAllowed(g, v, profile)) continue;
      const nd = d + c;
      if (nd < dist[v]) {
        dist[v] = nd;
        prevEdge[v] = e;
        prevDir[v] = dir;
        heap.push(nd + h[v], v, nd);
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
    v = dir === 1 ? E.a[e] : E.b[e];
    nodes.push(v);
  }
  nodes.reverse();
  edges.reverse();
  return { profile, cost: dist[dest], nodes, edges, settled };
}

export function dominatesOrEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  return a[0] <= b[0] && a[1] <= b[1] && a[2] <= b[2] && a[3] <= b[3];
}

export interface ParetoPath {
  length_dm: number;
  climb_dm: number;
  barriers: number;
  unknowns: number;
  length_m: number;
  climb_m: number;
  nodes: number[];
  edges: Array<{ edge: number; dir: number }>;
}

export interface ParetoResult {
  shortest_dm: number | null;
  bound_dm: number | null;
  /** false if `maxSettled` stopped the search early */
  complete: boolean;
  paths: ParetoPath[];
  stats: { labels: number; settled: number; capped: number };
}

export interface ParetoOptions {
  eps?: number;
  /** null = no cap (exact within the length bound; can be slow) */
  maxLabels?: number | null;
  /** work budget in settled labels; null = unlimited */
  maxSettled?: number | null;
}

/** Objective vector [length_dm, climb_dm, barriers, unknowns] of an edge sequence. */
export function objectiveVector(g: Graph, edges: Array<{ edge: number; dir: number }>): Vector {
  const p = prep(g);
  const E = g.file.edges;
  let ln = 0;
  let cl = 0;
  let br = 0;
  let uk = 0;
  for (const { edge: e, dir } of edges) {
    ln += E.length_dm[e];
    const r0 = E.rise_dm[e];
    if (r0 !== null && r0 !== undefined) {
      const r = dir === 1 ? r0 : -r0;
      if (r > 0) cl += r;
    }
    const v = dir === 1 ? E.b[e] : E.a[e];
    br += p.eBar[e] + p.nBar[v];
    uk += p.eUnk[e] + p.nUnk[v];
  }
  return [ln, cl, br, uk];
}

export function paretoPaths(g: Graph, origin: number, dest: number, opts: ParetoOptions = {}): ParetoResult {
  const eps = opts.eps ?? DEFAULT_EPS;
  const maxLabels = opts.maxLabels === undefined ? DEFAULT_MAX_LABELS : opts.maxLabels;
  const budget = opts.maxSettled === undefined || opts.maxSettled === null ? Infinity : opts.maxSettled;
  const cap = maxLabels === null ? Infinity : maxLabels;
  const { eBar, eUnk, nBar, nUnk } = prep(g);
  const E = g.file.edges;
  const h = heuristicDm(g, dest);
  const shortest = shortestLengthDm(g, origin, dest, h);
  const stats = { labels: 0, settled: 0, capped: 0 };
  if (shortest === null) return { shortest_dm: null, bound_dm: null, complete: true, paths: [], stats };
  const bound = (1 + eps) * shortest;

  // Label storage (index = label id).
  const lNode: number[] = [];
  const lVec: number[] = []; // 4 entries per label
  const lParent: number[] = [];
  const lEdge: number[] = [];
  const lDir: number[] = [];
  const dead: boolean[] = [];
  const live: number[][] = Array.from({ length: g.n }, () => []);
  const perm = new Int32Array(g.n);
  const targets: number[][] = [];
  const targetIds: number[] = [];
  const heap = new IdHeap((x, y) => {
    for (let k = 0; k < 4; k++) {
      const a = lVec[4 * x + k];
      const b = lVec[4 * y + k];
      if (a !== b) return a < b;
    }
    if (lNode[x] !== lNode[y]) return lNode[x] < lNode[y];
    return x < y;
  });
  const vecOf = (id: number) => [lVec[4 * id], lVec[4 * id + 1], lVec[4 * id + 2], lVec[4 * id + 3]];
  const newLabel = (v: number, vec: number[], parent: number, e: number, d: number) => {
    const id = lNode.length;
    lNode.push(v);
    lVec.push(vec[0], vec[1], vec[2], vec[3]);
    lParent.push(parent);
    lEdge.push(e);
    lDir.push(d);
    dead.push(false);
    live[v].push(id);
    heap.push(id);
  };
  const targetPruned = (lb: number[]) => targets.some((t) => dominatesOrEqual(t, lb));

  let complete = true;
  newLabel(origin, [0, 0, 0, 0], -1, -1, 0);
  while (heap.size) {
    const id = heap.pop();
    if (dead[id]) continue;
    const u = lNode[id];
    const vec = vecOf(id);
    const capped = u !== dest && perm[u] >= cap;
    if (capped || targetPruned([vec[0] + h[u], vec[1], vec[2], vec[3]])) {
      dead[id] = true;
      const lu = live[u];
      lu.splice(lu.indexOf(id), 1);
      if (capped) stats.capped++;
      continue;
    }
    if (stats.settled >= budget) {
      complete = false;
      break;
    }
    perm[u]++;
    stats.settled++;
    if (u === dest) {
      targets.push(vec);
      targetIds.push(id);
      continue;
    }
    for (let k = g.adjStart[u]; k < g.adjStart[u + 1]; k++) {
      const e = g.adjEdge[k];
      const dir = g.adjDir[k];
      const w = dir === 1 ? E.b[e] : E.a[e];
      const ln = vec[0] + E.length_dm[e];
      if (ln + h[w] > bound) continue;
      const r0 = E.rise_dm[e];
      let cl = vec[1];
      if (r0 !== null && r0 !== undefined) {
        const r = dir === 1 ? r0 : -r0;
        if (r > 0) cl += r;
      }
      const nv = [ln, cl, vec[2] + eBar[e] + nBar[w], vec[3] + eUnk[e] + nUnk[w]];
      if (w !== dest && perm[w] >= cap) {
        stats.capped++;
        continue;
      }
      if (targetPruned([ln + h[w], nv[1], nv[2], nv[3]])) continue;
      const lw = live[w];
      let dominated = false;
      for (const o of lw) {
        if (dominatesOrEqual(vecOf(o), nv)) {
          dominated = true;
          break;
        }
      }
      if (dominated) continue;
      const keep: number[] = [];
      for (const o of lw) {
        if (dominatesOrEqual(nv, vecOf(o))) dead[o] = true;
        else keep.push(o);
      }
      live[w] = keep;
      newLabel(w, nv, id, e, dir);
    }
  }
  stats.labels = lNode.length;

  const paths: ParetoPath[] = [];
  const seen = new Set<string>();
  for (const id of targetIds) {
    const nodes = [lNode[id]];
    const edges: ParetoPath["edges"] = [];
    let cur = id;
    while (lParent[cur] !== -1) {
      edges.push({ edge: lEdge[cur], dir: lDir[cur] });
      cur = lParent[cur];
      nodes.push(lNode[cur]);
    }
    nodes.reverse();
    edges.reverse();
    const key = edges.map((x) => `${x.edge}:${x.dir}`).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const [ln, cl, br, uk] = vecOf(id);
    paths.push({ length_dm: ln, climb_dm: cl, barriers: br, unknowns: uk, length_m: ln / 10, climb_m: cl / 10, nodes, edges });
  }
  return { shortest_dm: shortest, bound_dm: bound, complete, paths, stats };
}

/**
 * A Pareto path as a routing.ts Route (for routeCoords / routeMetrics / elevationProfile).
 * `profile` is nominal ("shortest") and `cost` is the length in metres.
 */
export function paretoRoute(p: ParetoPath): Route {
  return { profile: "shortest", cost: p.length_m, nodes: p.nodes, edges: p.edges };
}
