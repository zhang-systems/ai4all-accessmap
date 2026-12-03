import net from "../../../public/data/network.json";

/* Multi-objective paths, A* and network structure. Every number comes from network.json (pipeline/build_network.py). */

type Row = {
  region: string;
  step_free: {
    components: number;
    largest_share: number;
    outside_largest_m: number;
    bridges: number;
    bridges_meaningful_count: number;
    fixes_joining: number;
    fix_groups: number;
    top_bridge_cut_m: number | null;
    top_fix_joins_m: number | null;
  };
};
type Pareto = {
  region: string;
  pairs: number;
  eps: number;
  max_labels: number;
  front_size: { median: number; min: number; max: number };
  vs_uncapped: { pairs_compared: number; recall: number[]; precision: number[]; uncapped_front_size: number[] };
};
type AStar = {
  region: string;
  pairs: number;
  shortest: { max_cost_difference: number; settled_ratio_median: number };
  step_free: { max_cost_difference: number; settled_ratio_median: number };
};
type Net = { meaningful_cut_m: number; regions: Row[]; pareto: Pareto[]; astar: AStar[] };

const N = net as unknown as Net;
const NAME: Record<string, string> = {
  "amsterdam-centrum": "Amsterdam Centrum",
  "amsterdam-osdorp": "Amsterdam Osdorp",
  "seattle-capitol-hill": "Seattle",
  "nyc-lower-east-side": "New York",
  "washington-dc-downtown": "Washington, DC",
  "columbus-downtown": "Columbus",
};
const pct = (x: number) => `${Math.round(x * 100)}%`;
const m = (x: number | null) => (x === null ? "–" : x >= 1000 ? `${(x / 1000).toFixed(1)} km` : `${Math.round(x)} m`);
const range = (xs: number[]) => (xs.length ? `${pct(Math.min(...xs))}–${pct(Math.max(...xs))}` : "–");

export function PathsMethod() {
  const par = N.pareto ?? [];
  const ast = N.astar ?? [];
  const recall = par.flatMap((p) => p.vs_uncapped?.recall ?? []);
  const precision = par.flatMap((p) => p.vs_uncapped?.precision ?? []);
  const compared = par.reduce((a, p) => a + (p.vs_uncapped?.pairs_compared ?? 0), 0);
  const uncapped = par.flatMap((p) => p.vs_uncapped?.uncapped_front_size ?? []);
  const sizes = par.map((p) => p.front_size);
  const eps = par[0]?.eps ?? 0.5;
  const cap = par[0]?.max_labels ?? 8;
  const maxDiff = Math.max(0, ...ast.flatMap((a) => [a.shortest.max_cost_difference, a.step_free.max_cost_difference]));
  const ratios = ast.map((a) => a.shortest.settled_ratio_median);
  return (
    <>
      <p className="prose-am">
        The four journey profiles each collapse a trip into one cost. The trade-off view keeps the costs apart instead. Every path has four counts:
        distance, climbing, documented barriers (steps without a ramp, raised kerbs, blocking barriers) and unknowns (crossings and kerbs nobody has
        recorded). A path is kept if no other path is at least as good on all four and better on one. These non-dominated paths are found with
        multi-objective label setting (Martins&apos; algorithm): every partial path is a label, labels are expanded in order, and a label dominated by
        another at the same junction is dropped.
      </p>
      <p className="text-ink-2">
        The exact front can be huge, because a 0.1 m difference in climbing makes two paths distinct. AccessMap therefore applies two stated
        approximations: paths longer than {1 + eps}× the shortest are not searched (pruned with a straight-line lower bound that never overestimates),
        and at most {cap} labels are kept per junction. On sample trips the front then has {Math.min(...sizes.map((s) => s.min))}–
        {Math.max(...sizes.map((s) => s.max))} paths. Compared with the uncapped search on {compared} trips (uncapped fronts of{" "}
        {Math.min(...uncapped)}–{Math.max(...uncapped)} paths), the capped search found {range(recall)} of the exact front, and {range(precision)} of
        what it returned was truly non-dominated. It is a useful sample of the trade-offs, not the complete set. The TypeScript version in the browser
        reproduces the Python fronts exactly on shared test trips.
      </p>
      <p className="text-ink-2">
        Single-profile journeys use A*, with the same straight-line bound as its heuristic. On sample trips it returns the same cost as Dijkstra
        (largest difference {maxDiff}) while settling a median of {range(ratios)} of the junctions Dijkstra settles for the shortest profile.
      </p>

      <h3 className="text-lg font-bold">Where the step-free network hangs on a single link</h3>
      <p className="text-ink-2">
        The step-free network is the walkable graph without steps lacking a ramp, crossings with a documented raised kerb, and junctions with a raised
        kerb or blocking barrier. Unknown kerbs stay in, so this is an optimistic view of what is documented. A <em>bridge</em> is a link whose loss
        splits the network; it is <em>critical</em> here if the smaller side has at least {N.meaningful_cut_m} m of path. A <em>fix</em> is an
        excluded element that would join a cut-off piece to the main network if it were step-free. The explorer&apos;s &ldquo;Weak links&rdquo; layer
        shows both.
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[700px] text-sm">
          <caption className="px-3 pt-3 text-left text-sm font-bold">The documented step-free network, per region</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Region
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Pieces
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                In the largest piece
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Cut off
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Critical links
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Largest cut
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Best single fix joins
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {N.regions.map((r) => (
              <tr key={r.region} className="border-b border-rule last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  {NAME[r.region] ?? r.region}
                </th>
                <td className="px-3 py-2 text-right">{r.step_free.components}</td>
                <td className="px-3 py-2 text-right">{pct(r.step_free.largest_share)}</td>
                <td className="px-3 py-2 text-right">{m(r.step_free.outside_largest_m)}</td>
                <td className="px-3 py-2 text-right">{r.step_free.bridges_meaningful_count}</td>
                <td className="px-3 py-2 text-right">{m(r.step_free.top_bridge_cut_m)}</td>
                <td className="px-3 py-2 text-right">{m(r.step_free.top_fix_joins_m)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-3">
        Most bridges in any street network are dead ends (a stub into a courtyard), so only cuts of {N.meaningful_cut_m} m or more are counted.
        Consecutive critical links along one corridor protect the same stretch, and several fixes often guard the same piece. The pedestrian graph
        keeps only the largest connected part of the full network, and a mis-tagged step or kerb changes these results.
      </p>
    </>
  );
}
