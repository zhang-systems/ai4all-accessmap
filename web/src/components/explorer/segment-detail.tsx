"use client";

import { profileKey, type SidewalkSummary } from "@/lib/aggregate";
import {
  CURB_STATUS_LABEL,
  STATUS_LABEL,
  WIDTH_FILL_MEANING,
  widthQuality,
  type Assessment,
  type Criteria,
} from "@/lib/criteria";
import { DISTRICTS, type Segment } from "@/lib/data";
import summary from "../../../public/data/summary.json";

import { StatusBadge, StatusIcon } from "../ui";

const CROSSING_SOURCE: Record<string, string> = {
  curb_height: "generated from curb-height measurements",
  osm: "pedestrian crossing from OpenStreetMap",
  project_sidewalk: "crossing reported via Project Sidewalk",
  traffic_sign: "crossing deduced from zebra-crossing sign locations",
  osm_bike: "bike crossing from OpenStreetMap",
  created_bike: "bike crossing created by the dataset authors",
};

const PATH_LABEL: Record<string, string> = {
  walk: "Sidewalk / footpath",
  bike: "Bike path",
  walk_bike_connection: "Walk–bike connection",
};

export function SegmentDetail({
  segment,
  assessment,
  criteria,
  profileCounts,
  coords,
  sidewalk,
  onClose,
}: {
  sidewalk: SidewalkSummary | null;
  segment: Segment;
  assessment: Assessment;
  criteria: Criteria;
  profileCounts: Map<string, number>;
  coords: Float64Array;
  onClose: () => void;
}) {
  const s = segment;
  const a = assessment;
  const quality = widthQuality(s.widthFill);
  const sameProfile = (profileCounts.get(profileKey(s)) ?? 1) - 1;
  const lon = coords[Math.floor(coords.length / 4) * 2];
  const lat = coords[Math.floor(coords.length / 4) * 2 + 1];
  const rfSays = s.rfProbability >= 0.5 ? "accessible" : "not accessible";

  return (
    <section aria-labelledby="seg-title" className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Segment #{s.id}</p>
          <h2 id="seg-title" className="mt-1 text-lg font-bold text-ink">
            {PATH_LABEL[s.pathType] ?? s.pathType}
            {s.isCrossing ? " · crossing" : ""}
          </h2>
          <p className="text-sm text-ink-3">
            {DISTRICTS[s.district]} · {s.lengthM.toFixed(1)} m long
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-rule-strong px-2.5 py-1 text-sm font-bold text-ink-2 hover:bg-sunken"
        >
          Close<span className="sr-only"> segment details</span>
        </button>
      </div>

      <div aria-live="polite">
        <StatusBadge status={a.status} size="lg" label={STATUS_LABEL[a.status]} />
      </div>

      <dl className="divide-y divide-rule rounded-md border border-rule bg-surface text-sm">
        <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 p-3">
          <dt className="font-bold text-ink">Clear width</dt>
          <dd className="flex items-center gap-1.5 justify-self-end font-bold" title={CURB_STATUS_LABEL[a.widthStatus]}>
            <StatusIcon status={a.widthStatus} className={`h-4 w-4 ${tone(a.widthStatus)}`} />
            <span className="font-mono tabular">{s.width === null ? "missing" : `${s.width.toFixed(2)} m`}</span>
          </dd>
          <dd className="col-span-2 text-ink-3">
            {s.width === null
              ? "No width recorded."
              : `Threshold ≥ ${criteria.minWidthM.toFixed(2)} m → ${CURB_STATUS_LABEL[a.widthStatus].toLowerCase()}.`}{" "}
            Evidence: <strong className="text-ink-2">{quality}</strong>
            {s.widthFill !== null && ` — ${WIDTH_FILL_MEANING[s.widthFill] ?? `code ${s.widthFill}`}`}.
          </dd>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 p-3">
          <dt className="font-bold text-ink">Curb height</dt>
          <dd className="flex items-center gap-1.5 justify-self-end font-bold">
            <StatusIcon status={a.curbStatus} className={`h-4 w-4 ${tone(a.curbStatus)}`} />
            <span className="font-mono tabular">
              {s.curb !== null ? `${Math.round(s.curb * 100)} cm` : s.isCrossing ? "not recorded" : "n/a"}
            </span>
          </dd>
          <dd className="col-span-2 text-ink-3">
            {!s.isCrossing
              ? "Not a crossing, so there is no curb to negotiate."
              : s.curb === null
                ? criteria.unknownCurbPasses
                  ? "No curb height recorded; counted as passable (v1 behaviour)."
                  : "No curb height recorded, so this criterion cannot be checked."
                : `Threshold ≤ ${Math.round(criteria.maxCurbM * 100)} cm → ${CURB_STATUS_LABEL[a.curbStatus].toLowerCase()}.`}
            {s.crossingType && ` Crossing source: ${CROSSING_SOURCE[s.crossingType] ?? s.crossingType}.`}
          </dd>
        </div>
      </dl>

      <div className="space-y-2 rounded-md bg-sunken/70 p-3 text-sm">
        <p className="font-bold text-ink">Legacy model (v1 Random Forest)</p>
        <p className="text-ink-2">
          P(accessible) = <span className="font-mono tabular">{s.rfProbability.toFixed(2)}</span>, i.e. the model
          says <strong>{rfSays}</strong>. The original rule says{" "}
          <strong>{s.v1Label ? "accessible" : "not accessible"}</strong>
          {(s.rfProbability >= 0.5 ? 1 : 0) === s.v1Label ? " — they agree." : " — they disagree."}
        </p>
        <p className="text-xs text-ink-3">
          The model was trained to reproduce the rule, so it adds no independent evidence. Across all{" "}
          {summary.amsterdam.segments.toLocaleString("en-US")} segments it disagrees with the rule on{" "}
          {summary.amsterdam.legacy_model.disagreements}, of which{" "}
          {summary.amsterdam.legacy_model.disagreements_with_missing_width} have a missing width that training filled
          with the median.
        </p>
      </div>

      {sidewalk && (
        <div className="space-y-1.5 rounded-md border border-rule bg-surface p-3 text-sm">
          <p className="font-bold text-ink">Its sidewalk area (#{s.sidewalkId})</p>
          <p className="text-ink-2">
            {sidewalk.segments.toLocaleString("en-US")} segments, {Math.round(sidewalk.lengthM).toLocaleString("en-US")} m in
            total.{" "}
            {sidewalk.failing === 0 ? (
              "No segment on it fails the current criteria."
            ) : (
              <>
                <strong className="text-ink">{sidewalk.failing.toLocaleString("en-US")}</strong> fail (
                {Math.round(sidewalk.failingLengthM).toLocaleString("en-US")} m,{" "}
                {((sidewalk.failingLengthM / Math.max(sidewalk.lengthM, 1e-9)) * 100).toFixed(0)}% of its length).
              </>
            )}
            {sidewalk.unknown > 0 && ` ${sidewalk.unknown.toLocaleString("en-US")} have insufficient data.`}
          </p>
          {sidewalk.failing > 0 && (
            <p className="text-xs text-ink-3">
              Whether a failing stretch can be bypassed within this area depends on the network layout, which
              AccessMap does not analyse.
            </p>
          )}
        </div>
      )}

      <p className="text-sm text-ink-2">
        <span className="font-mono tabular font-bold">{sameProfile.toLocaleString("en-US")}</span> other segments
        share exactly this width, curb, crossing and width-evidence profile.
      </p>

      <p className="text-xs text-ink-3">
        Location {lat.toFixed(5)}, {lon.toFixed(5)} ·{" "}
        <a
          className="underline underline-offset-2"
          href={`https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=19/${lat.toFixed(6)}/${lon.toFixed(6)}`}
          target="_blank"
          rel="noreferrer"
        >
          View on OpenStreetMap<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
    </section>
  );
}

function tone(s: string) {
  return s === "meets" ? "text-meets" : s === "fails" ? "text-fails" : "text-unknown";
}
