import findings from "../../../public/data/findings.json";

/* X2: cross-city prediction of crowd-audited sidewalk problems. Every number is read from findings.json. */

type Headline = {
  loco_auc: Record<string, number>;
  spatial_within_city_auc: Record<string, number>;
  random_within_city_auc: Record<string, number>;
  best_model: string;
  best_minus_length_only_auc: number;
  logistic_loco_ece_before: number;
  logistic_loco_ece_after_prevalence_shift: number;
  base_rate_loco_ece: number;
};

const TARGET_LABEL: Record<string, string> = {
  SurfaceProblem: "Surface problem",
  Obstacle: "Obstacle",
  NoCurbRamp: "Missing curb ramp",
  any_problem: "Any problem",
};
const MODEL_LABEL: Record<string, string> = {
  base_rate: "base rate",
  way_type_rate: "road-class rate",
  length_only: "street length only",
  logistic: "logistic regression",
  hgb: "gradient boosting",
};

const a3 = (x: number | undefined) => (x === undefined ? "–" : x.toFixed(2));
const best = (m: Record<string, number>) => Math.max(m.logistic ?? 0, m.hgb ?? 0);

export function X2Section() {
  const x2 = findings.x2 as unknown as {
    edges: number;
    cities: Array<{ city: string; edges: number; prevalence: Record<string, number> }>;
    headline: Record<string, Headline>;
    audit_effort: { auc_user_count_alone_within_city_mean: number; any_problem_prevalence_by_audit_count: Record<string, { edges: number; prevalence: number }> };
    features: string[];
  };
  const targets = Object.keys(x2.headline);
  const prevs = x2.cities.map((c) => c.prevalence.any_problem);
  const effort = x2.audit_effort.any_problem_prevalence_by_audit_count;
  const anyH = x2.headline.any_problem;
  return (
    <div className="space-y-3">
      <h3 className="text-xl font-bold">X2 · Can open street data predict crowd-audited problems in a city it has never seen?</h3>
      <p className="prose-am">
        If street features could predict where volunteers find problems, AccessMap could flag likely problem streets in cities nobody has audited.
        X2 tests that on {x2.edges.toLocaleString("en-US")} audited street edges in {x2.cities.length} Project Sidewalk cities (
        {x2.cities.map((c) => c.city).join(", ")}). Features available without an audit: road class, speed limit, grade, length, intersection degree,
        dead ends, sinuosity and street density. Audit effort is deliberately excluded. Models are evaluated within a city (random and 500 m spatial
        blocks) and on whole held-out cities, against a base-rate, a road-class lookup and a street-length-only baseline.
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[680px] text-sm">
          <caption className="sr-only">ROC-AUC by target and evaluation split</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Target (edge has ≥1 label)
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Random split, best model
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Spatial blocks, best model
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Unseen city, best model
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Unseen city, length only
              </th>
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => {
              const h = x2.headline[t];
              const gain = h.best_minus_length_only_auc;
              return (
                <tr key={t} className="border-b border-rule/60 last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {TARGET_LABEL[t] ?? t}
                  </th>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{a3(best(h.random_within_city_auc))}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{a3(best(h.spatial_within_city_auc))}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {a3(h.loco_auc[h.best_model])} <span className="text-ink-3">{MODEL_LABEL[h.best_model]}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {a3(h.loco_auc.length_only)}{" "}
                    <span className={gain > 0 ? "text-ink-3" : "text-fails"}>
                      ({gain > 0 ? "+" : ""}
                      {gain.toFixed(3)})
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-3">ROC-AUC, 0.5 = chance. The bracket is the best model minus the length-only baseline in unseen cities.</p>
      <div className="space-y-2 text-ink-2">
        <p>
          <strong>Result: mostly negative.</strong> Most of the signal is street length, which measures how much sidewalk there was to label, not its
          condition. In unseen cities the best model beats length alone by more than 0.01 AUC only for{" "}
          {targets.filter((t) => x2.headline[t].best_minus_length_only_auc > 0.01).map((t) => (TARGET_LABEL[t] ?? t).toLowerCase()).join(", ") || "no target"}, and only slightly. Predicted probabilities are
          also badly calibrated in a new city (logistic expected calibration error {anyH.logistic_loco_ece_before.toFixed(2)} for any problem, worse
          than simply predicting the training base rate at {anyH.base_rate_loco_ece.toFixed(2)}), because problem prevalence differs so much between
          cities ({Math.round(Math.min(...prevs) * 100)}%–{Math.round(Math.max(...prevs) * 100)}% of edges). Re-centring on the held-out city&apos;s
          prevalence brings the error to {anyH.logistic_loco_ece_after_prevalence_shift.toFixed(2)}, but that uses the very labels a new city would not
          have.
        </p>
        <p>
          <strong>Labels track audit effort.</strong> The number of volunteers who audited a street predicts its labels on its own (mean within-city AUC{" "}
          {x2.audit_effort.auc_user_count_alone_within_city_mean.toFixed(2)}), and the share of edges with any problem rises from{" "}
          {Math.round((effort["1"]?.prevalence ?? 0) * 100)}% for streets audited once to {Math.round((effort["3+"]?.prevalence ?? 0) * 100)}% for
          streets audited three or more times. A missing label is weak evidence of no problem.
        </p>
        <p>
          <strong>Consequence for the product:</strong> AccessMap does not publish predicted problem probabilities. Unaudited streets stay
          &ldquo;not audited&rdquo; on the map. Promising next steps are features that describe the sidewalk itself (OSM surface, width and kerb
          tags, slope from elevation models, construction age) rather than the street, and effort-aware labels.
        </p>
      </div>
    </div>
  );
}
