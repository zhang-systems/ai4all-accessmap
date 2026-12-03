"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";

import {
  assess,
  CURB_STATUS_LABEL,
  DEFAULT_CRITERIA,
  STATUS_LABEL,
  WIDTH_FILL_MEANING,
  type Criteria,
  type CurbStatus,
} from "@/lib/criteria";
import { loadJson } from "@/lib/data";
import { legacyFeatures, LEGACY_FILL, predictForest, type ExportedForest } from "@/lib/forest";

import summary from "../../../public/data/summary.json";
import { CriteriaControls } from "../explorer/criteria-controls";
import { Callout, StatusBadge, StatusIcon } from "../ui";

/** Width categories exactly as they appear in the source data, with the stored value. */
const WIDTH_CATEGORIES = [
  { label: "Under 0.6 m", stored: 0.4 },
  { label: "0.6 – 0.8 m", stored: 0.6 },
  { label: "0.8 – 1.0 m", stored: 0.8 },
  { label: "1.0 – 1.2 m", stored: 1.0 },
  { label: "1.2 – 1.4 m", stored: 1.2 },
  { label: "1.4 – 1.6 m", stored: 1.4 },
  { label: "Over 1.6 m", stored: 1.6 },
] as const;

const WIDTH_SOURCES = [0, 1, 2, 3, 4, 9] as const;
const PROFILES = summary.amsterdam.profiles as Record<string, number>;
const TOTAL = summary.amsterdam.segments;

function tone(s: CurbStatus) {
  return s === "meets" ? "text-meets" : s === "fails" ? "text-fails" : "text-unknown";
}

export function Checker() {
  const id = useId();
  const [widthIdx, setWidthIdx] = useState<number | null>(2);
  const [isCrossing, setIsCrossing] = useState(true);
  const [curb, setCurb] = useState<number | null>(0.04);
  const [widthFill, setWidthFill] = useState<number>(0);
  const [lengthM, setLengthM] = useState("2.0");
  const [criteria, setCriteria] = useState<Criteria>(DEFAULT_CRITERIA);
  const [forest, setForest] = useState<ExportedForest | null>(null);
  const [forestError, setForestError] = useState(false);

  useEffect(() => {
    loadJson<ExportedForest>("/data/models/rf_pmr.json")
      .then(setForest)
      .catch(() => setForestError(true));
  }, []);

  const width = widthIdx === null ? null : WIDTH_CATEGORIES[widthIdx].stored;
  const effectiveCurb = isCrossing ? curb : null;
  const result = assess({ width, widthFill, isCrossing, curb: effectiveCurb }, criteria);

  const parsedLength = Number(lengthM);
  const lengthValid = lengthM.trim() !== "" && Number.isFinite(parsedLength) && parsedLength >= 0 && parsedLength <= 500;

  const model = useMemo(() => {
    if (!forest || !lengthValid) return null;
    const x = legacyFeatures({
      lengthM: parsedLength,
      // The legacy pipeline could not represent a missing width; it used the median.
      widthM: width ?? 1.6,
      isCrossing,
      widthFill,
      curbM: effectiveCurb,
    });
    return predictForest(forest, x);
  }, [forest, lengthValid, parsedLength, width, isCrossing, widthFill, effectiveCurb]);

  const profileKey = `${width === null ? -1 : Math.round(width * 100)}|${effectiveCurb === null ? -1 : Math.round(effectiveCurb * 100)}|${isCrossing ? 1 : 0}`;
  const sameProfile = PROFILES[profileKey] ?? 0;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,420px)_1fr]">
      {/* ------------------------------------------------------------ inputs */}
      <form className="space-y-6" onSubmit={(e) => e.preventDefault()} aria-describedby={`${id}-formhelp`}>
        <p id={`${id}-formhelp`} className="text-sm text-ink-3">
          Results update as you change any field.
        </p>
        <fieldset className="space-y-4 rounded-lg border border-rule bg-surface p-4">
          <legend className="px-1 text-base font-bold text-ink">Segment measurements</legend>

          <div className="space-y-1">
            <label htmlFor={`${id}-width`} className="block text-sm font-bold text-ink">
              Obstacle-free width
            </label>
            <select
              id={`${id}-width`}
              value={widthIdx ?? "none"}
              onChange={(e) => setWidthIdx(e.target.value === "none" ? null : Number(e.target.value))}
              className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2"
            >
              {WIDTH_CATEGORIES.map((w, i) => (
                <option key={w.label} value={i}>
                  {w.label}
                </option>
              ))}
              <option value="none">Not recorded</option>
            </select>
            <p className="text-xs text-ink-3">The source data records width in these categories, not exact values.</p>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${id}-fill`} className="block text-sm font-bold text-ink">
              How the width was obtained
            </label>
            <select
              id={`${id}-fill`}
              value={widthFill}
              onChange={(e) => setWidthFill(Number(e.target.value))}
              className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2"
            >
              {WIDTH_SOURCES.map((f) => (
                <option key={f} value={f}>
                  {WIDTH_FILL_MEANING[f]}
                </option>
              ))}
            </select>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-bold text-ink">Is this segment a street crossing?</legend>
            <div className="flex gap-2">
              {[true, false].map((v) => (
                <label
                  key={String(v)}
                  className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-bold ${isCrossing === v ? "border-brand bg-brand-soft text-brand-strong" : "border-rule-strong"}`}
                >
                  <input
                    type="radio"
                    name={`${id}-crossing`}
                    className="accent-[var(--color-brand)]"
                    checked={isCrossing === v}
                    onChange={() => setIsCrossing(v)}
                  />
                  {v ? "Yes" : "No"}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-1">
            <label htmlFor={`${id}-curb`} className={`block text-sm font-bold ${isCrossing ? "text-ink" : "text-ink-3"}`}>
              Maximum curb height at the crossing
            </label>
            <select
              id={`${id}-curb`}
              disabled={!isCrossing}
              value={curb ?? "none"}
              onChange={(e) => setCurb(e.target.value === "none" ? null : Number(e.target.value))}
              className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2 disabled:bg-sunken disabled:text-ink-3"
              aria-describedby={`${id}-curb-help`}
            >
              <option value={0.04}>4 cm</option>
              <option value={0.06}>6 cm</option>
              <option value={0.08}>8 cm</option>
              <option value="none">Not recorded</option>
            </select>
            <p id={`${id}-curb-help`} className="text-xs text-ink-3">
              {isCrossing
                ? "The data only contains 4, 6 and 8 cm."
                : "Only crossings have a curb in this dataset."}
            </p>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${id}-len`} className="block text-sm font-bold text-ink">
              Segment length (m)
            </label>
            <input
              id={`${id}-len`}
              inputMode="decimal"
              value={lengthM}
              onChange={(e) => setLengthM(e.target.value)}
              aria-invalid={!lengthValid}
              aria-describedby={`${id}-len-help`}
              className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2 font-mono tabular aria-[invalid=true]:border-fails"
            />
            <p id={`${id}-len-help`} className={`text-xs ${lengthValid ? "text-ink-3" : "font-bold text-fails"}`}>
              {lengthValid
                ? "Used only by the legacy model; the criteria do not depend on length."
                : "Enter a length between 0 and 500 metres."}
            </p>
          </div>
        </fieldset>

        <div className="rounded-lg border border-rule bg-surface p-4">
          <CriteriaControls value={criteria} onChange={setCriteria} />
        </div>
      </form>

      {/* ------------------------------------------------------------ results */}
      <section aria-labelledby={`${id}-result`} className="space-y-6">
        <div className="rounded-lg border-2 border-ink bg-surface p-5" aria-live="polite" aria-atomic="true">
          <p className="eyebrow">Criteria check</p>
          <h2 id={`${id}-result`} className="sr-only">
            Result
          </h2>
          <div className="mt-2">
            <StatusBadge status={result.status} size="lg" label={STATUS_LABEL[result.status]} />
          </div>
          <ul className="mt-4 space-y-2 text-sm">
            <li className="flex gap-2">
              <StatusIcon status={result.widthStatus} className={`mt-0.5 h-4 w-4 shrink-0 ${tone(result.widthStatus)}`} />
              <span>
                <strong className="text-ink">Width: {CURB_STATUS_LABEL[result.widthStatus].toLowerCase()}.</strong>{" "}
                <span className="text-ink-2">
                  {width === null
                    ? "No width recorded."
                    : result.widthStatus === "unknown"
                      ? "This width source is excluded by your width-evidence setting."
                      : `Stored value ${width.toFixed(2)} m against a minimum of ${criteria.minWidthM.toFixed(2)} m.`}
                </span>
              </span>
            </li>
            <li className="flex gap-2">
              <StatusIcon status={result.curbStatus} className={`mt-0.5 h-4 w-4 shrink-0 ${tone(result.curbStatus)}`} />
              <span>
                <strong className="text-ink">Curb: {CURB_STATUS_LABEL[result.curbStatus].toLowerCase()}.</strong>{" "}
                <span className="text-ink-2">
                  {!isCrossing
                    ? "Not a crossing."
                    : effectiveCurb === null
                      ? criteria.unknownCurbPasses
                        ? "Not recorded; counted as passable because of your setting."
                        : "Not recorded, so it cannot be checked."
                      : `${Math.round(effectiveCurb * 100)} cm against a maximum of ${Math.round(criteria.maxCurbM * 100)} cm.`}
                </span>
              </span>
            </li>
          </ul>
          <p className="mt-4 border-t border-rule pt-3 text-xs text-ink-3">
            A criteria check compares recorded measurements with thresholds. It does not observe the real sidewalk and
            ignores surface, slope, obstacles and temporary works.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-base font-bold text-ink">How the outcome changes with width</h3>
          <p className="text-sm text-ink-3">Same crossing and curb settings, every width category in the data.</p>
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
            {WIDTH_CATEGORIES.map((w, i) => {
              const r = assess({ width: w.stored, widthFill, isCrossing, curb: effectiveCurb }, criteria);
              return (
                <li
                  key={w.label}
                  className={`rounded-md border p-2 text-sm ${i === widthIdx ? "border-ink ring-2 ring-ink" : "border-rule"} bg-surface`}
                >
                  <span className="block font-bold text-ink">{w.label}</span>
                  <span className={`mt-1 flex items-center gap-1 ${tone(r.status)}`}>
                    <StatusIcon status={r.status} />
                    <span className="text-xs font-bold">{STATUS_LABEL[r.status]}</span>
                  </span>
                  {i === widthIdx && <span className="sr-only"> (selected)</span>}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="rounded-lg border border-rule bg-surface p-4 text-sm">
          <h3 className="text-base font-bold text-ink">In the Amsterdam data</h3>
          <p className="mt-1 text-ink-2">
            <span className="font-mono text-lg font-bold tabular text-ink">{sameProfile.toLocaleString("en-US")}</span>{" "}
            of {TOTAL.toLocaleString("en-US")} segments ({((sameProfile / TOTAL) * 100).toFixed(1)}%) have this exact
            width, curb and crossing combination.
            {sameProfile === 0 && " This combination does not occur in the data — for example, every crossing was assigned the standard width (over 1.6 m)."}
          </p>
          <p className="mt-2 text-ink-3">
            Only {Object.keys(PROFILES).length} distinct combinations exist, which is why similarity search over these
            attributes can group segments but not rank them.{" "}
            <Link href="/amsterdam" className="font-bold text-brand underline underline-offset-2">
              Explore them on the map
            </Link>
            .
          </p>
        </div>

        <div className="rounded-lg bg-sunken/70 p-4 text-sm">
          <h3 className="text-base font-bold text-ink">Legacy model (v1 Random Forest, for comparison)</h3>
          {forestError ? (
            <p className="mt-1 text-fails">The model file could not be loaded.</p>
          ) : !lengthValid ? (
            <p className="mt-1 text-ink-3">Enter a valid length to run the legacy model.</p>
          ) : model === null ? (
            <p className="mt-1 text-ink-3">Loading model…</p>
          ) : (
            <>
              <p className="mt-1 text-ink-2">
                P(accessible) ={" "}
                <span className="font-mono font-bold tabular text-ink">{model.probability.toFixed(2)}</span>;{" "}
                {Math.round(model.treeAgreement * 200)} of 200 trees lean “accessible”. Run in your browser from the
                exported model.
              </p>
              {width === null && (
                <p className="mt-2 text-ink-2">
                  The model cannot represent a missing width: the original pipeline substituted the median (1.6 m),
                  which is how a segment with no width measurement could be predicted “accessible”.
                </p>
              )}
              {effectiveCurb === null && isCrossing && (
                <p className="mt-2 text-ink-2">
                  A missing curb was filled with the median ({Math.round(LEGACY_FILL.curbHeightMax * 100)} cm) plus a
                  “missing” flag.
                </p>
              )}
            </>
          )}
          <p className="mt-2 text-xs text-ink-3">
            The model was trained to reproduce the v1 rule from the same two measurements, so it adds no independent
            evidence. A two-split decision tree does equally well — see{" "}
            <Link className="underline underline-offset-2" href="/research#amsterdam">
              Research
            </Link>
            .
          </p>
        </div>

        {result.status === "unknown" && (
          <Callout title="Why “insufficient data” matters" tone="note">
            Reporting unknowns separately keeps the map honest: the v1 rule would have called crossings without a curb
            measurement accessible.
          </Callout>
        )}
      </section>
    </div>
  );
}
