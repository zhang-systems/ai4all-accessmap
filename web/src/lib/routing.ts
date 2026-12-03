/**
 * Pedestrian graph (`accessmap-graph/1`, built by `python -m pipeline.build_graphs`)
 * and profile-based path search. Mirrors accessmap/routing.py exactly (same
 * float64 operation order); parity is checked against `routing_parity.json`.
 *
 * These are experimental comparisons of what sources document, never route
 * recommendations: unknown conditions are costed, not resolved.
 */

export type Profile = "shortest" | "step_free" | "gentle" | "documented";

export const PROFILES: Array<{ id: Profile; label: string; short: string; description: string; color: string }> = [
  { id: "shortest", label: "Shortest walk", short: "Shortest", description: "Distance only. Steps, kerbs and hills are ignored.", color: "#3a4742" },
  { id: "gentle", label: "Gentle slopes", short: "Gentle", description: "Every metre of climbing counts like 12 extra metres of walking; steps count triple.", color: "#9a6a12" },
  { id: "step_free", label: "Avoid steps", short: "Step-free", description: "No steps without a ramp and no documented raised kerbs. Crossings with unknown kerbs add a 40 m penalty; slopes over 5% weigh more.", color: "#1f5fad" },
  { id: "documented", label: "Only documented step-free", short: "Documented only", description: "Uses only crossings whose kerbs are documented as step-free, and streets with mapped sidewalks.", color: "#6b5b95" },
];

export interface GraphFile {
  format: "accessmap-graph/1";
  region: string;
  coord_scale: number;
  source: { osm: Record<string, unknown>; elevation: { name: string; url: string; licence: string; attribution: string; zoom?: number; note: string; resolution_m?: number; sample_step_m?: number; short_edge_m?: number; buffer_m?: number; fallback?: string; fallback_share?: number } };
  vocab: { kind: string[]; surface_class: string[]; edge_kerb: string[]; node_kerb: string[]; street?: string[] };
  nodes: { lon: number[]; lat: number[]; elev_dm: Array<number | null>; kerb: number[]; barrier: number[] };
  edges: {
    a: number[];
    b: number[];
    length_dm: number[];
    kind: number[];
    rise_dm: Array<number | null>;
    surface_class: number[];
    width_cm: Array<number | null>;
    kerb: number[];
    ramp: number[];
    name: Array<string | null>;
    /** Derived street the edge runs alongside (crossings: the street crossed), as an index into vocab.street; -1 = none (also where the edge has an OSM name). Not used for routing; optional. */
    street?: number[];
    osm: string[];
    /** 1 = synthetic crossing connector (crossing mapped only as a node on the road); optional. */
    synthetic?: number[];
  };
  lines: number[][];
}

export interface Graph {
  file: GraphFile;
  n: number;
  m: number;
  lon: Float64Array;
  lat: Float64Array;
  /** adjacency: for node v, adjStart[v]..adjStart[v+1] index into adjEdge/adjDir */
  adjStart: Int32Array;
  adjEdge: Int32Array;
  /** 1 = traverse a→b, -1 = b→a */
  adjDir: Int8Array;
  kind: string[];
  edgeKerb: string[];
  nodeKerb: string[];
}

export function buildGraph(file: GraphFile): Graph {
  const n = file.nodes.lon.length;
  const m = file.edges.a.length;
  const s = file.coord_scale;
  const lon = Float64Array.from(file.nodes.lon, (v) => v / s);
  const lat = Float64Array.from(file.nodes.lat, (v) => v / s);
  const deg = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    deg[file.edges.a[e]]++;
    deg[file.edges.b[e]]++;
  }
  const adjStart = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) adjStart[v + 1] = adjStart[v] + deg[v];
  const fill = adjStart.slice(0, n);
  const adjEdge = new Int32Array(2 * m);
  const adjDir = new Int8Array(2 * m);
  // Insertion order (edge index ascending, a-side then b-side) matches Python's adjacency build.
  for (let e = 0; e < m; e++) {
    const a = file.edges.a[e];
    const b = file.edges.b[e];
    adjEdge[fill[a]] = e;
    adjDir[fill[a]++] = 1;
    adjEdge[fill[b]] = e;
    adjDir[fill[b]++] = -1;
  }
  return {
    file,
    n,
    m,
    lon,
    lat,
    adjStart,
    adjEdge,
    adjDir,
    kind: file.edges.kind.map((k) => file.vocab.kind[k]),
    edgeKerb: file.edges.kerb.map((k) => file.vocab.edge_kerb[k]),
    nodeKerb: file.nodes.kerb.map((k) => file.vocab.node_kerb[k]),
  };
}

const UNKNOWN_KERB = new Set(["kerb_type_unknown", "undocumented"]);

/** Rise in metres when traversing edge e in direction dir, or null. */
function rise(g: Graph, e: number, dir: number): number | null {
  const r = g.file.edges.rise_dm[e];
  if (r === null || r === undefined) return null;
  return dir === 1 ? r / 10 : -r / 10;
}

export function edgeCost(g: Graph, e: number, dir: number, profile: Profile): number | null {
  const L = g.file.edges.length_dm[e] / 10;
  const r = rise(g, e, dir);
  const grade = r !== null && L > 0 ? r / L : null;
  const kind = g.kind[e];
  const kerb = g.edgeKerb[e];
  const ramp = g.file.edges.ramp[e];
  switch (profile) {
    case "shortest":
      return L;
    case "step_free": {
      if (kind === "steps" && ramp !== 1) return null;
      if (kerb === "raised") return null;
      let c = L;
      if (kind === "street_unknown") c = c * 1.5;
      if (UNKNOWN_KERB.has(kerb)) c = c + 40;
      if (grade !== null) c = c * (1 + 10 * Math.max(0, Math.abs(grade) - 0.05));
      return c;
    }
    case "gentle": {
      let c = L;
      if (kind === "steps") c = c * 3;
      if (r !== null && r > 0) c = c + 12 * r;
      return c;
    }
    case "documented": {
      if (kind === "steps" && ramp !== 1) return null;
      if (kerb === "raised" || UNKNOWN_KERB.has(kerb)) return null;
      if (kind === "street_unknown") return null;
      let c = L;
      if (grade !== null) c = c * (1 + 10 * Math.max(0, Math.abs(grade) - 0.05));
      return c;
    }
  }
}

export function nodeAllowed(g: Graph, v: number, profile: Profile): boolean {
  if (profile === "step_free" || profile === "documented") {
    if (g.nodeKerb[v] === "raised" || g.file.nodes.barrier[v] === 1) return false;
    if (profile === "documented" && g.nodeKerb[v] === "unknown_type") return false;
  }
  return true;
}

/** Binary min-heap of (cost, node) with lexicographic ordering for deterministic ties. */
export class Heap {
  private c: number[] = [];
  private v: number[] = [];
  get size() {
    return this.c.length;
  }
  private less(i: number, j: number) {
    return this.c[i] < this.c[j] || (this.c[i] === this.c[j] && this.v[i] < this.v[j]);
  }
  private swap(i: number, j: number) {
    [this.c[i], this.c[j]] = [this.c[j], this.c[i]];
    [this.v[i], this.v[j]] = [this.v[j], this.v[i]];
  }
  push(cost: number, node: number) {
    this.c.push(cost);
    this.v.push(node);
    let i = this.c.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.c[0], this.v[0]];
    const lc = this.c.pop()!;
    const lv = this.v.pop()!;
    if (this.c.length) {
      this.c[0] = lc;
      this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < this.c.length && this.less(l, s)) s = l;
        if (r < this.c.length && this.less(r, s)) s = r;
        if (s === i) break;
        this.swap(i, s);
        i = s;
      }
    }
    return top;
  }
}

export interface Route {
  profile: Profile;
  cost: number;
  nodes: number[];
  edges: Array<{ edge: number; dir: number }>;
}

export function shortestPath(g: Graph, origin: number, dest: number, profile: Profile): Route | null {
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
      const c = edgeCost(g, e, dir, profile);
      if (c === null) continue;
      if (!nodeAllowed(g, v, profile)) continue;
      const nd = d + c;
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
  return { profile, cost: dist[dest], nodes, edges };
}

/** Nearest node by equirectangular distance (ties: lower index). */
export function snap(g: Graph, lon: number, lat: number): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = -1;
  let bestD = Infinity;
  for (let v = 0; v < g.n; v++) {
    const dx = (g.lon[v] - lon) * k;
    const dy = g.lat[v] - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

export interface RouteMetrics {
  length_m: number;
  climb_m: number;
  descent_m: number;
  max_grade: number | null;
  steps_count: number;
  raised_kerbs: number;
  unknown_crossings: number;
  street_unknown_m: number;
}

export function routeMetrics(g: Graph, r: Route): RouteMetrics {
  let length = 0;
  let climb = 0;
  let descent = 0;
  let maxGrade: number | null = null;
  let steps = 0;
  let raised = 0;
  let unknown = 0;
  let streetUnknown = 0;
  for (const { edge: e, dir } of r.edges) {
    const L = g.file.edges.length_dm[e] / 10;
    length += L;
    const rs = rise(g, e, dir);
    if (rs !== null) {
      if (rs > 0) climb += rs;
      else descent -= rs;
      if (L >= 10) {
        const gr = Math.abs(rs / L);
        if (maxGrade === null || gr > maxGrade) maxGrade = gr;
      }
    }
    if (g.kind[e] === "steps" && g.file.edges.ramp[e] !== 1) steps++;
    if (g.edgeKerb[e] === "raised") raised++;
    if (g.kind[e] === "crossing" && UNKNOWN_KERB.has(g.edgeKerb[e])) unknown++;
    if (g.kind[e] === "street_unknown") streetUnknown += L;
  }
  for (const v of r.nodes) if (g.nodeKerb[v] === "raised") raised++;
  return { length_m: length, climb_m: climb, descent_m: descent, max_grade: maxGrade, steps_count: steps, raised_kerbs: raised, unknown_crossings: unknown, street_unknown_m: streetUnknown };
}

/** Flat [lon, lat, ...] coordinates of a route in travel order. */
export function routeCoords(g: Graph, r: Route): number[][] {
  const s = g.file.coord_scale;
  const out: number[][] = [];
  for (const { edge: e, dir } of r.edges) {
    const flat = g.file.lines[e];
    const pts: number[][] = [];
    let x = 0;
    let y = 0;
    for (let j = 0; j < flat.length; j += 2) {
      x += flat[j];
      y += flat[j + 1];
      pts.push([x / s, y / s]);
    }
    if (dir === -1) pts.reverse();
    if (out.length) pts.shift();
    out.push(...pts);
  }
  return out;
}

/** Elevation profile: cumulative distance (m) and elevation (m) at each node of the route. */
export function elevationProfile(g: Graph, r: Route): Array<{ d: number; z: number | null }> {
  const out: Array<{ d: number; z: number | null }> = [];
  let d = 0;
  const z = (v: number) => {
    const e = g.file.nodes.elev_dm[v];
    return e === null || e === undefined ? null : e / 10;
  };
  out.push({ d: 0, z: z(r.nodes[0]) });
  r.edges.forEach(({ edge }, i) => {
    d += g.file.edges.length_dm[edge] / 10;
    out.push({ d, z: z(r.nodes[i + 1]) });
  });
  return out;
}

export function edgeGrade(g: Graph, e: number): number | null {
  const L = g.file.edges.length_dm[e] / 10;
  const r = g.file.edges.rise_dm[e];
  return r === null || r === undefined || L < 10 ? null : Math.abs(r / 10 / L);
}

/** Nearest node that the profile may enter (so a destination is never a node the profile forbids). */
export function snapAllowed(g: Graph, lon: number, lat: number, profile: Profile): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = -1;
  let bestD = Infinity;
  for (let v = 0; v < g.n; v++) {
    if (g.adjStart[v + 1] === g.adjStart[v] || !nodeAllowed(g, v, profile)) continue;
    const dx = (g.lon[v] - lon) * k;
    const dy = g.lat[v] - lat;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best;
}

const graphCache = new Map<string, Promise<Graph>>();
export function loadGraph(regionId: string): Promise<Graph> {
  let p = graphCache.get(regionId);
  if (!p) {
    p = fetch(`/data/regions/${regionId}/graph.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`graph ${regionId}: HTTP ${r.status}`);
        return r.json() as Promise<GraphFile>;
      })
      .then(buildGraph);
    graphCache.set(regionId, p);
    p.catch(() => graphCache.delete(regionId));
  }
  return p;
}
