import findings from "../../../public/data/findings.json";

/* X3: can undocumented OSM crossings' kerb status be estimated? Every number is read from findings.json. */

type M = { auc: number | null; confident_step_free_error?: number | null; n: number; positives: number };
type X3 = {
  question: string;
  data: { cities: string[]; labelled: number; raised: number };
  splits: Record<string, Record<string, M>>;
  inventory_check: { undocumented_crossings: number; city_missing_rate: number; label_agreement_on_documented: { agreement: number }; models: Record<string, M> };
  decision: {
    rule: { min_auc_gain_vs_knn: number; max_confident_step_free_error: number; confident_p_step_free: number };
    best_model: string;
    loco_auc_best: number;
    loco_auc_knn: number;
    auc_gain_vs_knn: number;
    confident_step_free_error_city_check: number;
    city_check_base_rate: number;
    passes_auc: boolean;
    passes_error: boolean;
    publish_estimates: boolean;
  };
};

const SPLIT_LABEL: Record<string, string> = {
  random_5fold: "Random split",
  spatial_blocks: "Spatial blocks (400 m)",
  leave_one_city_out: "Unseen city",
};
const MODEL_LABEL: Record<string, string> = { majority: "majority", control_rule: "crossing-type rule", knn: "nearest documented crossings", logistic: "logistic regression", hgb: "gradient boosting" };
const a2 = (x: number | null | undefined) => (x === null || x === undefined ? "–" : x.toFixed(2));
const pct = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${(x * 100).toFixed(1)}%`);

export function X3Section() {
  const x3 = (findings as unknown as { x3?: X3 }).x3;
  if (!x3) return null;
  const d = x3.decision;
  return (
    <div className="space-y-3">
      <h3 className="text-xl font-bold">X3 · Could AccessMap estimate kerbs that nobody has recorded?</h3>
      <p className="prose-am">
        Many crossings in OpenStreetMap have no kerb information. If a model could predict step-free versus raised from what is recorded nearby
        (crossing type, tactile paving, the road crossed, and the kerbs of the nearest documented crossings), the map could fill some gaps with
        clearly labelled estimates. X3 tests this on {x3.data.labelled.toLocaleString("en-US")} documented crossings in {x3.data.cities.length} cities (
        {x3.data.cities.join(", ")}), of which {x3.data.raised.toLocaleString("en-US")} have a raised kerb. Neighbour features use training labels
        only.
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[620px] text-sm">
          <caption className="sr-only">ROC-AUC for predicting a raised kerb, by evaluation split and model</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">Evaluation</th>
              {["knn", "logistic", "hgb"].map((m) => (
                <th key={m} scope="col" className="px-3 py-2 text-right font-normal">
                  {MODEL_LABEL[m]}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Confident &ldquo;step-free&rdquo; wrong
              </th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(x3.splits).map(([split, models]) => (
              <tr key={split} className="border-b border-rule/60 last:border-0">
                <th scope="row" className="px-3 py-1.5 text-left font-normal">{SPLIT_LABEL[split] ?? split}</th>
                {["knn", "logistic", "hgb"].map((m) => (
                  <td key={m} className="px-3 py-1.5 text-right font-mono tabular-nums">{a2(models[m]?.auc)}</td>
                ))}
                <td className="px-3 py-1.5 text-right font-mono tabular-nums">{pct(models.logistic?.confident_step_free_error)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-3">
        ROC-AUC for detecting a raised kerb (0.5 = chance). &ldquo;Confident step-free wrong&rdquo;: share of crossings predicted step-free with
        probability ≥ {d.rule.confident_p_step_free} that actually have a raised kerb, for logistic regression. That is the costly error for someone
        who cannot use a raised kerb.
      </p>
      <div className="space-y-2 text-ink-2">
        <p>
          <strong>Decision rule, fixed before running:</strong> publish estimates only if, in unseen cities, the best model beats the
          nearest-documented-crossings baseline by at least {d.rule.min_auc_gain_vs_knn} AUC, <em>and</em> confident step-free predictions are wrong
          at most {pct(d.rule.max_confident_step_free_error)} of the time when checked against city ramp records at crossings OSM does not document.
        </p>
        <p>
          <strong>Outcome: not published.</strong> The gain over the baseline was {d.auc_gain_vs_knn.toFixed(3)} ({d.passes_auc ? "passes" : "fails"}). On{" "}
          {x3.inventory_check.undocumented_crossings} undocumented crossings that have a city ramp record, confident step-free predictions were wrong{" "}
          {pct(d.confident_step_free_error_city_check)} of the time ({d.passes_error ? "passes" : "fails"}), barely better than the{" "}
          {pct(d.city_check_base_rate)} you would get by assuming every crossing is step-free. A model that looks good on random splits (AUC{" "}
          {a2(x3.splits.random_5fold?.logistic?.auc)}) loses most of its edge exactly where it would be used: where OpenStreetMap is silent. Unknown
          kerbs therefore stay unknown on the map.
        </p>
      </div>
    </div>
  );
}
