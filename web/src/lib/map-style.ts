/**
 * MapLibre style expressions that evaluate the accessibility criteria on the
 * GPU-side data pipeline, so changing a threshold restyles ~72k segments
 * without re-uploading geometry. `map-style.test.ts` evaluates these
 * expressions with MapLibre's own evaluator and checks them against
 * `assess()` on the shared Python fixture.
 *
 * Feature properties (numbers; -1 = missing):
 *   w width (m) · f width_fill code · x crossing (0/1) · c curb (m)
 *   d district · p path-type index · q width quality (0 measured, 1 assumed, 2 imputed, 3 missing)
 */
import type { ExpressionSpecification } from "maplibre-gl";

import type { Criteria } from "./criteria";

const EPS = 1e-9;

export function widthStatusExpression(c: Criteria): ExpressionSpecification {
  const missing: ExpressionSpecification = ["==", ["get", "w"], -1];
  let unknown: ExpressionSpecification = missing;
  if (c.widthEvidence === "exclude_imputed") {
    unknown = ["any", missing, ["in", ["get", "f"], ["literal", [2, 3]]]];
  } else if (c.widthEvidence === "measured_only") {
    unknown = ["any", missing, ["!", ["in", ["get", "f"], ["literal", [0, 1]]]]];
  }
  return [
    "case",
    unknown,
    "unknown",
    [">=", ["+", ["get", "w"], EPS], c.minWidthM],
    "meets",
    "fails",
  ];
}

export function curbStatusExpression(c: Criteria): ExpressionSpecification {
  return [
    "case",
    ["==", ["get", "c"], -1],
    ["case", ["==", ["get", "x"], 0], "not_applicable", c.unknownCurbPasses ? "meets" : "unknown"],
    ["<=", ["get", "c"], c.maxCurbM + EPS],
    "meets",
    "fails",
  ];
}

export function statusExpression(c: Criteria): ExpressionSpecification {
  return [
    "let",
    "ws",
    widthStatusExpression(c),
    "cs",
    curbStatusExpression(c),
    [
      "case",
      ["any", ["==", ["var", "ws"], "fails"], ["==", ["var", "cs"], "fails"]],
      "fails",
      ["any", ["==", ["var", "ws"], "unknown"], ["==", ["var", "cs"], "unknown"]],
      "unknown",
      "meets",
    ],
  ];
}

export interface SegmentFilter {
  /** null = both districts */
  district: 0 | 1 | null;
  /** path-type indices to include; empty = all */
  pathTypes: number[];
  /** statuses to include */
  statuses: Array<"meets" | "fails" | "unknown">;
}

export function filterExpression(
  c: Criteria,
  f: SegmentFilter,
  status: "meets" | "fails" | "unknown",
): ExpressionSpecification {
  const parts: ExpressionSpecification[] = [["==", statusExpression(c), status]];
  if (!f.statuses.includes(status)) parts.push(["boolean", false]);
  if (f.district !== null) parts.push(["==", ["get", "d"], f.district]);
  if (f.pathTypes.length) parts.push(["in", ["get", "p"], ["literal", f.pathTypes]]);
  return ["all", ...parts];
}

export type ChangeClass = "same" | "to_unknown" | "to_fails" | "to_meets";

/**
 * Classifies each segment by how its status under `current` differs from
 * `baseline` (e.g. the v1 rule): unchanged, or now unknown / fails / meets.
 */
export function changeExpression(current: Criteria, baseline: Criteria): ExpressionSpecification {
  return [
    "let",
    "now",
    statusExpression(current),
    "was",
    statusExpression(baseline),
    [
      "case",
      ["==", ["var", "now"], ["var", "was"]],
      "same",
      ["==", ["var", "now"], "unknown"],
      "to_unknown",
      ["==", ["var", "now"], "fails"],
      "to_fails",
      "to_meets",
    ],
  ];
}

/** Zoom-scaled line width; `emphasise` picks the wider scale per feature. */
export function emphasisWidth(emphasise: ExpressionSpecification, base = 0.8, strong = 2.2): ExpressionSpecification {
  const stops: Array<[number, number]> = [
    [12, 0.5],
    [15, 1.6],
    [18, 3.6],
  ];
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    ...stops.flatMap(([z, w]) => [z, ["case", emphasise, w * strong, w * base] as ExpressionSpecification]),
  ] as ExpressionSpecification;
}
