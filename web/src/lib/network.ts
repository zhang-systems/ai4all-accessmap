/**
 * Network-structure results computed by `python -m pipeline.build_network`
 * (accessmap/network.py). Read-only: the UI shows these numbers, it never recomputes them.
 *
 * The step-free subgraph is the graph without unramped steps, raised-kerb crossings and
 * edges touching raised-kerb or barrier nodes, as documented in OpenStreetMap. It is the
 * documented network, not ground truth: unknown kerbs are kept, mis-tagging changes results.
 */

export const NETWORK_FORMAT = "accessmap-network/1";

/** A single link whose loss would cut `cut_m` metres of step-free network off (smaller side). */
export interface CriticalLink {
  edge: number;
  lon: number;
  lat: number;
  cut_m: number;
  kind: string;
  name: string | null;
}

/** An excluded element that, if it were step-free, would join `joins_m` to the largest component. */
export interface FixCandidate {
  /** edge index for steps / raised-kerb crossing edges, else null */
  edge: number | null;
  /** node index for raised-kerb / barrier nodes, else null */
  node: number | null;
  kind: "steps" | "raised_kerb" | "barrier";
  lon: number;
  lat: number;
  joins_m: number;
  /** elements with the same value would join the same piece of network */
  joins_component: number;
  name: string | null;
}

export interface StepFreeNetwork {
  components: number;
  total_m: number;
  largest_m: number;
  /** largest component length / step-free network length */
  largest_share: number;
  /** largest component length / full network length */
  largest_share_of_full: number;
  outside_largest_m: number;
  bridges: number;
  /** bridges whose smaller side is < meaningful_cut_m */
  bridges_dead_end: number;
  bridges_meaningful_count: number;
  articulation_points: number;
  excluded: { steps_edges: number; raised_kerb_edges: number; raised_kerb_nodes: number; barrier_nodes: number };
  fixes_joining: number;
  fix_groups: number;
  /** top 25 by cut_m (descending) */
  bridges_meaningful: CriticalLink[];
  /** top 25 by joins_m (descending) */
  top_fixes: FixCandidate[];
}

export interface FullNetwork {
  components: number;
  total_m: number;
  largest_share: number;
  bridges: number;
  bridges_meaningful: number;
  articulation_points: number;
}

export interface NetworkFile {
  format: "accessmap-network/1";
  region: string;
  meaningful_cut_m: number;
  step_free: StepFreeNetwork;
  full: FullNetwork;
}

export interface NetworkSummaryRow {
  region: string;
  step_free: Omit<StepFreeNetwork, "largest_m" | "bridges_meaningful" | "top_fixes"> & { top_bridge_cut_m: number; top_fix_joins_m: number };
  full: FullNetwork;
}

export interface NetworkSummary {
  format: "accessmap-network-summary/1";
  meaningful_cut_m: number;
  note: string;
  regions: NetworkSummaryRow[];
}

/** Group fix candidates that would join the same piece of network (input order kept). */
export function groupFixes(fixes: FixCandidate[]): FixCandidate[][] {
  const groups = new Map<number, FixCandidate[]>();
  for (const f of fixes) {
    const g = groups.get(f.joins_component);
    if (g) g.push(f);
    else groups.set(f.joins_component, [f]);
  }
  return [...groups.values()];
}

const cache = new Map<string, Promise<unknown>>();
function loadJson<T>(url: string): Promise<T> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return r.json();
    });
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p as Promise<T>;
}

export function loadNetwork(regionId: string): Promise<NetworkFile> {
  return loadJson<NetworkFile>(`/data/regions/${regionId}/network.json`);
}

export function loadNetworkSummary(): Promise<NetworkSummary> {
  return loadJson<NetworkSummary>("/data/network.json");
}
