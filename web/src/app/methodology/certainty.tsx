import evidence from "../../../public/data/evidence.json";

/* "How sure are we?": the evidence-status decision table and what cross-source checks found. Every number comes from evidence.json. */

type Rate = { k: number; n: number; rate: number; ci: [number, number] };
type Headline = Rate & {
  scope: string;
  source: string;
  claim: string;
  text: string;
};
type Temporal = {
  disagreeing: Rate;
  agreeing: Rate;
  difference: number;
  difference_ci_block_bootstrap: [number, number];
  associated: boolean;
};
type Region = {
  name: string;
  city: string;
  counts: Record<string, number>;
  ambiguous_excluded: number;
};
type Ev = {
  radius_m: number;
  stale_before_year: number;
  decision_table: Array<{
    rule: string;
    status: string;
    class: string;
    condition: string;
  }>;
  regions: Record<string, Region>;
  headlines: Headline[];
  temporal: { regions: Record<string, Temporal> };
  limitations: string[];
};

const E = evidence as unknown as Ev;
const STATUS_LABEL: Record<string, string> = {
  agreeing: "Sources agree",
  single: "One source",
  conflicting: "Conflict",
  outdated: "Outdated",
  unknown: "Nothing recorded",
};
const STATUSES = ["agreeing", "single", "conflicting", "outdated", "unknown"];
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function CertaintyMethod() {
  const pooled = E.headlines.filter((h) => h.scope === "pooled");
  return (
    <>
      <p className="prose-am">
        Every corner with ramp or kerb evidence gets one of five statuses, decided by a fixed table of rules applied to the sources and their
        observation dates. No probability is estimated and no confidence score is invented: the status says what the records are, not how likely a
        ramp is. Records of different sources are paired by mutual nearest neighbour within {E.radius_m} m; groups that contain two records of one
        source, or are wider than the radius, are excluded as ambiguous and counted. Records observed before {E.stale_before_year} count as old (a
        policy choice; the report gives counts for 2016 and 2020 as well).
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">Decision rules for the evidence status of a corner</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Rule
              </th>
              <th scope="col" className="px-3 py-2 font-normal">
                When
              </th>
              <th scope="col" className="px-3 py-2 font-normal">
                Status
              </th>
              <th scope="col" className="px-3 py-2 font-normal">
                Answer shown
              </th>
            </tr>
          </thead>
          <tbody>
            {E.decision_table.map((r) => (
              <tr key={r.rule} className="border-b border-rule align-top last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-mono font-bold">
                  {r.rule}
                </th>
                <td className="px-3 py-2 text-ink-2">{r.condition}</td>
                <td className="px-3 py-2">{STATUS_LABEL[r.status] ?? r.status}</td>
                <td className="px-3 py-2 text-ink-2">{r.class === "null" ? "none" : r.class}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[680px] text-sm">
          <caption className="px-3 pt-3 text-left text-sm font-bold">Corners by status, per region</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Region
              </th>
              {STATUSES.map((s) => (
                <th key={s} scope="col" className="px-3 py-2 text-right font-normal">
                  {STATUS_LABEL[s]}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Ambiguous, excluded
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {Object.entries(E.regions).map(([id, r]) => (
              <tr key={id} className="border-b border-rule last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  {r.city}: {r.name}
                </th>
                {STATUSES.map((s) => (
                  <td key={s} className="px-3 py-2 text-right">
                    {(r.counts[s] ?? 0).toLocaleString("en-US")}
                  </td>
                ))}
                <td className="px-3 py-2 text-right text-ink-3">{r.ambiguous_excluded.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-lg font-bold">How often does a second source disagree?</h3>
      <p className="text-ink-2">
        Measured only where a second source exists, pooled over Amsterdam Centrum, Seattle and Washington, DC, with 95% Wilson intervals. Those
        corners are not a random sample, so the rates may not carry over to corners with a single source.
      </p>
      <ul className="list-disc space-y-1 pl-6 text-ink-2">
        {pooled.map((h) => (
          <li key={`${h.source}-${h.claim}`}>{h.text}</li>
        ))}
      </ul>

      <h3 className="text-lg font-bold">Are disagreements about age?</h3>
      <ul className="list-disc space-y-1 pl-6 text-ink-2">
        {Object.entries(E.temporal.regions).map(([id, t]) => (
          <li key={id}>
            <strong>{E.regions[id]?.city ?? id}:</strong> the city record is newer than the street imagery at {t.disagreeing.k} of {t.disagreeing.n}{" "}
            disagreeing corners ({pct(t.disagreeing.rate)}) versus {t.agreeing.k.toLocaleString("en-US")} of {t.agreeing.n.toLocaleString("en-US")}{" "}
            agreeing corners ({pct(t.agreeing.rate)}); difference {pct(t.difference)}, block-bootstrap 95% CI{" "}
            {pct(t.difference_ci_block_bootstrap[0])} to {pct(t.difference_ci_block_bootstrap[1])}.{" "}
            {t.associated ? "Disagreement goes with a newer city record." : "No association shown."}
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-3">
        This supports, but does not prove, that many disagreements reflect changes on the ground rather than errors. Rule R5 (trust the newest dated
        record) remains a stated rule; nobody has checked these corners in person.
      </p>
      <details className="text-sm text-ink-2">
        <summary className="cursor-pointer font-bold">All limitations ({E.limitations.length})</summary>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          {E.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
    </>
  );
}
