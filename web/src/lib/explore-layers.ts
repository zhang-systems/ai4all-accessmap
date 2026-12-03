/**
 * Declarative registry of explorer layers. The same table produces the
 * MapLibre paint expressions and the legend, so the two cannot drift apart.
 *
 * Colour semantics follow the design system: blue = documented as step-free /
 * in good condition, orange = documented barrier or problem, grey = unknown.
 * Unknown is drawn hollow or dashed so it never reads as either.
 */

import type { ExpressionSpecification } from "maplibre-gl";

export const C = {
  good: "#1f5fad",
  bad: "#b93d0b",
  unknown: "#8f949b",
  ink: "#14201c",
  ink2: "#3a4742",
  ink3: "#56625d",
  brand: "#0b4f57",
  paper: "#ffffff",
  teal2: "#4f8a8b",
  ochre: "#9a6a12",
  brown: "#6e4a2a",
  violet: "#6b5b95",
} as const;

export type LayerKey = "slope" | "weak" | "evidence" | "entrances" | "disagree" | "survey" | "coverage" | "paths" | "crossings" | "kerbs" | "barriers" | "places" | "ps" | "psStreets" | "ramps" | "sidewalks" | "pmr";

export interface LegendItem {
  label: string;
  color: string;
  shape: "dot" | "ring" | "line" | "dash" | "hex";
}

export interface LayerDef {
  key: LayerKey;
  file: string; // region file (or "pmr" for the Amsterdam segments)
  label: string;
  group: "OpenStreetMap" | "Crowd audits" | "City inventory" | "Municipal survey" | "Analysis";
  description: string;
  defaultOn: boolean;
}

export const LAYERS: LayerDef[] = [
  { key: "weak", file: "weak_links", label: "Weak links", group: "Analysis", description: "Where the documented step-free network hangs on one link, and which steps, raised kerbs or barriers cut the most of it off. Computed from OpenStreetMap; unknown kerbs are kept in the network.", defaultOn: false },
  { key: "evidence", file: "evidence", label: "How sure are we?", group: "Analysis", description: "Every corner with ramp or kerb evidence, by how well it is supported: sources agreeing, a single source, conflicting, outdated, or nothing recorded.", defaultOn: false },
  { key: "disagree", file: "disagreements", label: "Sources disagree", group: "Analysis", description: "Corners where the city inventory, OpenStreetMap and Project Sidewalk contradict each other about the ramp. Worth checking on the ground.", defaultOn: false },
  { key: "survey", file: "survey_targets", label: "Survey priorities", group: "Analysis", description: "Unknown crossings, kerbs and streets that the most sample trips between real places depend on. Bigger = more trips.", defaultOn: false },
  { key: "coverage", file: "coverage", label: "Documentation coverage", group: "Analysis", description: "Share of crossings, path length and places that carry accessibility tags in OpenStreetMap, per hexagon (~0.1 km²).", defaultOn: false },
  { key: "slope", file: "graph", label: "Steepness", group: "OpenStreetMap", description: "Sidewalks and paths coloured by estimated slope (terrain model; approximate).", defaultOn: false },
  { key: "paths", file: "osm_paths", label: "Sidewalks & paths", group: "OpenStreetMap", description: "Pedestrian ways mapped in OpenStreetMap.", defaultOn: true },
  { key: "crossings", file: "osm_points", label: "Crossings (kerb evidence)", group: "OpenStreetMap", description: "Each crossing combines kerb tags on the crossing, its end nodes, or kerbs within 12 m.", defaultOn: true },
  { key: "kerbs", file: "osm_points", label: "Kerbs", group: "OpenStreetMap", description: "Individually mapped kerbs.", defaultOn: false },
  { key: "barriers", file: "osm_points", label: "Barriers & steps", group: "OpenStreetMap", description: "Bollards, gates, turnstiles and other point barriers; steps are shown on the path layer.", defaultOn: false },
  { key: "entrances", file: "osm_points", label: "Entrances", group: "OpenStreetMap", description: "Building entrances, with step counts, door type and wheelchair tags where mapped.", defaultOn: false },
  { key: "places", file: "osm_points", label: "Places (wheelchair tag)", group: "OpenStreetMap", description: "Shops, venues and services with their wheelchair=* tag.", defaultOn: false },
  { key: "ps", file: "ps_labels", label: "Project Sidewalk labels", group: "Crowd audits", description: "Curb ramps and problems labelled by volunteers in street-level imagery. Disputed labels are hidden.", defaultOn: false },
  { key: "psStreets", file: "ps_streets", label: "Audited streets", group: "Crowd audits", description: "Streets that Project Sidewalk volunteers have audited at least once.", defaultOn: false },
  { key: "ramps", file: "ramps", label: "Curb ramps (city)", group: "City inventory", description: "Municipal curb-ramp inventory, including corners recorded without a ramp.", defaultOn: false },
  { key: "sidewalks", file: "sidewalks", label: "Sidewalk condition (city)", group: "City inventory", description: "Municipal sidewalk inventory: assessed condition, width, surface and cross-slope.", defaultOn: false },
  { key: "pmr", file: "pmr", label: "PMR measured network", group: "Municipal survey", description: "Amsterdam's reduced-mobility network with measured widths and curb heights, evaluated with AccessMap's default criteria.", defaultOn: false },
];

export const LAYER_BY_KEY = Object.fromEntries(LAYERS.map((l) => [l.key, l])) as Record<LayerKey, LayerDef>;

// ------------------------------------------------------------------ paths

export type PathColorMode = "kind" | "surface" | "documented";

export const PATH_COLOR_MODES: Array<{ id: PathColorMode; label: string }> = [
  { id: "kind", label: "Type" },
  { id: "surface", label: "Surface" },
  { id: "documented", label: "Width / incline tagged" },
];

const SURFACE_COLORS: Record<string, string> = {
  smooth: C.brand,
  paving_stones: C.teal2,
  sett_cobble: C.ochre,
  unpaved: C.brown,
  other: C.violet,
};

export function pathColor(mode: PathColorMode): ExpressionSpecification {
  if (mode === "surface") {
    return ["match", ["coalesce", ["get", "surface_class"], "none"], ...Object.entries(SURFACE_COLORS).flat(), C.unknown] as unknown as ExpressionSpecification;
  }
  if (mode === "documented") {
    return ["case", ["any", ["!=", ["get", "width_m"], null], ["!=", ["get", "incline_pct"], null]], C.brand, C.unknown];
  }
  return ["match", ["get", "kind"], "steps", C.bad, "crossing", C.ink, "sidewalk", C.ink2, C.ink3];
}

/** Unknown values are dashed (surface mode / documented mode); steps are always dashed. */
export function pathDashed(mode: PathColorMode): ExpressionSpecification {
  if (mode === "surface") return ["==", ["get", "surface_class"], null];
  if (mode === "documented") return ["all", ["==", ["get", "width_m"], null], ["==", ["get", "incline_pct"], null]];
  return ["==", ["get", "kind"], "steps"];
}

export function pathLegend(mode: PathColorMode): LegendItem[] {
  if (mode === "surface")
    return [
      { label: "Smooth (asphalt, concrete)", color: C.brand, shape: "line" },
      { label: "Paving stones / bricks", color: C.teal2, shape: "line" },
      { label: "Sett / cobblestone", color: C.ochre, shape: "line" },
      { label: "Unpaved", color: C.brown, shape: "line" },
      { label: "Other surface", color: C.violet, shape: "line" },
      { label: "Surface not tagged", color: C.unknown, shape: "dash" },
    ];
  if (mode === "documented")
    return [
      { label: "Width or incline tagged", color: C.brand, shape: "line" },
      { label: "Neither tagged", color: C.unknown, shape: "dash" },
    ];
  return [
    { label: "Sidewalk", color: C.ink2, shape: "line" },
    { label: "Footway / path", color: C.ink3, shape: "line" },
    { label: "Crossing", color: C.ink, shape: "line" },
    { label: "Steps", color: C.bad, shape: "dash" },
  ];
}

// ------------------------------------------------------------------ points

export const CROSSING_LEGEND: LegendItem[] = [
  { label: "Step-free kerbs documented", color: C.good, shape: "dot" },
  { label: "Raised or rolled kerb documented", color: C.bad, shape: "dot" },
  { label: "Kerb present, type unknown", color: C.unknown, shape: "dot" },
  { label: "No kerb information", color: C.unknown, shape: "ring" },
];

export const crossingColor: ExpressionSpecification = [
  "match", ["get", "kerb_status"], "step_free", C.good, "raised", C.bad, C.unknown,
];

export const KERB_LEGEND: LegendItem[] = [
  { label: "Flush / lowered / no kerb", color: C.good, shape: "dot" },
  { label: "Raised / rolled", color: C.bad, shape: "dot" },
  { label: "Type unknown", color: C.unknown, shape: "dot" },
];

export const kerbColor: ExpressionSpecification = [
  "match", ["get", "kerb"], ["flush", "lowered", "no"], C.good, ["raised", "rolled"], C.bad, C.unknown,
];

export const PLACE_LEGEND: LegendItem[] = [
  { label: "wheelchair=yes / designated", color: C.good, shape: "dot" },
  { label: "wheelchair=limited", color: C.good, shape: "ring" },
  { label: "wheelchair=no", color: C.bad, shape: "dot" },
  { label: "Not tagged", color: C.unknown, shape: "ring" },
];

export const placeColor: ExpressionSpecification = [
  "match", ["get", "wheelchair"], ["yes", "designated", "limited"], C.good, "no", C.bad, C.unknown,
];

export const BARRIER_LEGEND: LegendItem[] = [
  { label: "Point barrier (bollard, gate, …)", color: C.ink, shape: "dot" },
  { label: "Tagged wheelchair=no", color: C.bad, shape: "dot" },
];

export const PS_LEGEND: LegendItem[] = [
  { label: "Curb ramp", color: C.good, shape: "dot" },
  { label: "Problem (missing ramp, obstacle, surface, no sidewalk)", color: C.bad, shape: "dot" },
  { label: "Crosswalk / signal / other", color: C.ink3, shape: "ring" },
  { label: "Not yet validated", color: C.unknown, shape: "ring" },
];

export const psColor: ExpressionSpecification = [
  "match", ["get", "label_type"], "CurbRamp", C.good, ["NoCurbRamp", "Obstacle", "SurfaceProblem", "NoSidewalk"], C.bad, C.ink3,
];

export const RAMP_LEGEND: LegendItem[] = [
  { label: "Ramp in good / fair condition, or measured within the slope guideline", color: C.good, shape: "dot" },
  { label: "Ramp, poor or non-compliant", color: C.bad, shape: "ring" },
  { label: "No ramp at corner", color: C.bad, shape: "dot" },
  { label: "Condition not recorded", color: C.unknown, shape: "dot" },
  { label: "Measured slope over 8.33% (New York)", color: C.bad, shape: "ring" },
];

/** Measured running slope above the 8.33% guideline (NYC DOT survey only). */
export const steepRamp: ExpressionSpecification = [">", ["abs", ["coalesce", ["get", "running_slope_pct"], 0]], 8.33];

export const rampColor: ExpressionSpecification = [
  "case",
  ["==", ["get", "presence"], "missing"], C.bad,
  ["in", ["get", "condition"], ["literal", ["poor", "very_poor", "non_compliant"]]], C.paper,
  [">", ["abs", ["coalesce", ["get", "running_slope_pct"], 0]], 8.33], C.paper,
  ["all", ["==", ["get", "condition"], null], ["==", ["get", "running_slope_pct"], null]], C.unknown,
  C.good,
];

export const SIDEWALK_LEGEND: LegendItem[] = [
  { label: "Excellent / good", color: C.good, shape: "line" },
  { label: "Fair", color: C.teal2, shape: "line" },
  { label: "Poor / very poor", color: C.bad, shape: "line" },
  { label: "Not assessed", color: C.unknown, shape: "dash" },
];

export const sidewalkColor: ExpressionSpecification = [
  "match", ["coalesce", ["get", "condition"], "none"], ["excellent", "very_good", "good"], C.good, "fair", C.teal2, ["poor", "very_poor"], C.bad, C.unknown,
];

export const PMR_LEGEND: LegendItem[] = [
  { label: "Meets default criteria", color: C.good, shape: "line" },
  { label: "Fails default criteria", color: C.bad, shape: "line" },
  { label: "Insufficient data", color: C.unknown, shape: "dash" },
];

// ------------------------------------------------------------------ coverage

/** Certainty palette: deliberately separate from the blue/orange accessibility colours. */
export const EVIDENCE_COLORS: Record<string, string> = {
  agreeing: "#0b4f57",
  single: "#4f8a8b",
  conflicting: "#6b5b95",
  outdated: "#9a6a12",
  unknown: "#8f949b",
};

/** Estimated grade bins (flat to steep); the same colours as the elevation chart. */
export const SLOPE_BINS: Array<[number, string, string]> = [
  [0.02, "#cfd8c4", "Under 2%"],
  [0.05, "#e9cf6b", "2–5%"],
  [0.08, "#e5953d", "5–8% (ramp-steep)"],
  [0.12, "#c8502c", "8–12%"],
  [Infinity, "#7d1f45", "Over 12%"],
];
export const SLOPE_LEGEND: LegendItem[] = SLOPE_BINS.map(([, color, label]) => ({ label, color, shape: "line" as const }));
export const slopeColor: ExpressionSpecification = ["step", ["get", "grade"], SLOPE_BINS[0][1], 0.02, SLOPE_BINS[1][1], 0.05, SLOPE_BINS[2][1], 0.08, SLOPE_BINS[3][1], 0.12, SLOPE_BINS[4][1]];

export const WEAK_LEGEND: LegendItem[] = [
  { label: "Critical link: losing it cuts off 200 m or more", color: C.ink, shape: "dot" },
  { label: "Step, raised kerb or barrier that cuts network off", color: C.bad, shape: "dot" },
];

export const EVIDENCE_LEGEND: LegendItem[] = [
  { label: "Two or more sources agree", color: EVIDENCE_COLORS.agreeing, shape: "dot" },
  { label: "One source only", color: EVIDENCE_COLORS.single, shape: "dot" },
  { label: "Sources conflict", color: EVIDENCE_COLORS.conflicting, shape: "dot" },
  { label: "Evidence is old (before 2018) or superseded", color: EVIDENCE_COLORS.outdated, shape: "dot" },
  { label: "Crossing mapped, nothing recorded", color: EVIDENCE_COLORS.unknown, shape: "ring" },
];

export const ENTRANCE_LEGEND: LegendItem[] = [
  { label: "Step-free entrance documented", color: C.good, shape: "dot" },
  { label: "Steps or wheelchair=no documented", color: C.bad, shape: "dot" },
  { label: "Entrance mapped, access unknown", color: C.unknown, shape: "ring" },
];

export const DISAGREE_LEGEND: LegendItem[] = [{ label: "Sources contradict each other here", color: C.ink, shape: "ring" }];

export const SURVEY_LEGEND: LegendItem[] = [
  { label: "Unknown that sample trips depend on (larger = more trips)", color: C.violet, shape: "dot" },
];

export const COVERAGE_STOPS: Array<[number, string]> = [
  [0, "#efe9db"],
  [0.25, "#cfe0dc"],
  [0.5, "#93bfba"],
  [0.75, "#4a9192"],
  [1, "#0b4f57"],
];

export const coverageFill: ExpressionSpecification = [
  "case",
  ["==", ["get", "osm_index"], null],
  "rgba(0,0,0,0)",
  ["interpolate", ["linear"], ["get", "osm_index"], ...COVERAGE_STOPS.flat()] as ExpressionSpecification,
];

export const COVERAGE_LEGEND: LegendItem[] = [
  ...COVERAGE_STOPS.filter((_, i) => i % 2 === 0).map(([v, color]) => ({ label: `${Math.round(v * 100)}% documented`, color, shape: "hex" as const })),
  { label: "Nothing to document", color: C.unknown, shape: "ring" },
];
