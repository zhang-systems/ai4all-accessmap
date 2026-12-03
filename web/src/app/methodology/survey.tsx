import exp from "../../../public/data/survey_experiment.json";

/* Survey prioritisation experiment (a simulation). Every number comes from survey_experiment.json. */

type Region = {
  f_test_at: Record<string, Record<string, number>>;
  random_f_test_at: Record<string, Record<string, [number, number, number]>>;
};
type Exp = {
  assumptions: string[];
  k_headline: number;
  n_splits: number;
  random_seeds: number;
  strategies: Record<string, { label: string; objective: string; uses_trips: boolean }>;
  regions: Record<string, Region>;
};

const X = exp as unknown as Exp;
const SHOW = ["greedy_fraction", "greedy_f", "frequency", "greedy_coverage", "betweenness", "density"];
const REGION_LABEL: Record<string, string> = {
  "amsterdam-centrum": "Amsterdam Centrum",
  "amsterdam-osdorp": "Amsterdam Osdorp",
  "seattle-capitol-hill": "Seattle",
  "nyc-lower-east-side": "New York",
  "washington-dc-downtown": "Washington, DC",
  "columbus-downtown": "Columbus",
};
const pct = (x: number | undefined) => (x === undefined ? "–" : `${Math.round(x * 100)}%`);

export function SurveyMethod() {
  const k = String(X.k_headline);
  const regions = Object.entries(X.regions);
  return (
    <>
      <p className="prose-am">
        If a city could check only {X.k_headline} places, which should it check? AccessMap samples trips between named places, routes them on the
        pedestrian graph, and counts a trip as <em>resolved</em> when nothing on its path is undocumented. Strategies choose places using half of the
        trips and are scored on the other half, which they never saw ({X.n_splits} splits). Random choice is repeated {X.random_seeds} times.{" "}
        <strong>This is a simulation:</strong> surveying a place makes it known, not accessible.
      </p>
      <p className="text-ink-2">
        The objectives differ mathematically. The share of resolved trips is not submodular (one survey can be worthless until a second one completes
        the same trip), so greedy selection has no guarantee for it. The share of trips touched is submodular, so lazy greedy gets within 1−1/e of the
        best choice on the training trips. The expected resolved fraction is additive, so ranking places by it is exact.
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[760px] text-sm">
          <caption className="px-3 pt-3 text-left text-sm font-bold">
            Held-out trips fully documented after surveying {X.k_headline} places (simulation)
          </caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Strategy
              </th>
              {regions.map(([id]) => (
                <th key={id} scope="col" className="px-3 py-2 text-right font-normal">
                  {REGION_LABEL[id] ?? id}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            <tr className="border-b border-rule text-ink-3">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                Before any survey
              </th>
              {regions.map(([id, r]) => (
                <td key={id} className="px-3 py-2 text-right">
                  {pct(r.f_test_at.greedy_f?.["0"])}
                </td>
              ))}
            </tr>
            {SHOW.map((s) => (
              <tr key={s} className="border-b border-rule">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  {X.strategies[s]?.label ?? s}
                </th>
                {regions.map(([id, r]) => (
                  <td key={id} className="px-3 py-2 text-right">
                    {pct(r.f_test_at[s]?.[k])}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-3 py-2 text-left font-normal text-ink-3">
                Random choice: mean (95% range)
              </th>
              {regions.map(([id, r]) => {
                const v = r.random_f_test_at.random?.[k];
                return (
                  <td key={id} className="px-3 py-2 text-right text-ink-3">
                    {v ? `${pct(v[1])} (${pct(v[0])}–${pct(v[2])})` : "–"}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-ink-2">
        The gain depends heavily on how much is already documented. Strategies that use trips beat the random mean in every region (in Washington, DC
        by only about one point), but their advantage measured on training trips shrinks on held-out trips. Proxies that ignore trips (busiest links,
        densest gaps) mostly do not help; busiest links help clearly only in New York. The{" "}
        <a href="/survey" className="font-bold text-brand underline underline-offset-2">
          survey planner
        </a>{" "}
        lets you vary the budget and strategy for each area.
      </p>
      <details className="text-sm text-ink-2">
        <summary className="cursor-pointer font-bold">Assumptions of the simulation</summary>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          {X.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </>
  );
}
