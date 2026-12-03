/**
 * Area analysis: what is documented within a radius of a point, per source.
 *
 * Lines contribute the length of each segment whose midpoint lies inside the
 * circle (an approximation that is exact in the limit of short segments).
 * Nothing here infers a value: every count distinguishes documented values
 * from unknown ones.
 */

import type { DecodedLayer, Props } from "./layers";

export type RegionLayers = Partial<Record<"osm_paths" | "osm_points" | "ps_labels" | "ps_streets" | "ramps" | "sidewalks", DecodedLayer>>;

const R = 6_371_008.8;
const rad = Math.PI / 180;

export function distanceM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type Tally = Record<string, number>;

function bump(t: Tally, key: string | null | undefined, by = 1) {
  const k = key ?? "unknown";
  t[k] = (t[k] ?? 0) + by;
}

export interface Share {
  key: string;
  label: string;
  numerator: number;
  denominator: number;
  unit: "count" | "m";
}

export interface AreaAnalysis {
  center: [number, number];
  radiusM: number;
  crossings: { total: number; kerbStatus: Tally; tactile: Tally; control: Tally };
  paths: { totalM: number; byKind: Tally; surfaceClassM: Tally; smoothnessDocM: number; widthDocM: number; inclineDocM: number; narrowM: number };
  steps: { count: number; ramp: Tally };
  barriers: { count: number; byType: Tally };
  places: { count: number; wheelchair: Tally };
  elevators: number;
  ps: null | { labels: Tally; disputed: number; auditedM: number; problemsBySeverity: Tally };
  ramps: null | { presence: Tally; condition: Tally; measured: number; steep: number; noWarning: number };
  sidewalks: null | { totalM: number; conditionM: Tally; narrowM: number };
  documentation: Share[];
  /** Nearest documented barriers and problems, for keyboard access to map features. */
  nearby: NearbyItem[];
  /** Mapped entrances within ENTRANCE_RADIUS_M of the centre, nearest first. */
  entrances: Array<{ index: number; name: string | null; type: string | null; stepFree: boolean | null; steps: number | null; distanceM: number; lon: number; lat: number }>;
}

export interface NearbyItem {
  layer: "crossings" | "paths" | "barriers" | "ps" | "ramps" | "entrances";
  index: number;
  label: string;
  distanceM: number;
  lon: number;
  lat: number;
}

export const NEARBY_LIMIT = 12;
export const ENTRANCE_RADIUS_M = 60;

/** Segment lengths of a flat line whose midpoints fall within the circle. */
function lineLengthWithin(c: Float64Array, lon: number, lat: number, r: number): number {
  let total = 0;
  for (let j = 0; j + 3 < c.length; j += 2) {
    const mx = (c[j] + c[j + 2]) / 2;
    const my = (c[j + 1] + c[j + 3]) / 2;
    if (distanceM(lon, lat, mx, my) <= r) total += distanceM(c[j], c[j + 1], c[j + 2], c[j + 3]);
  }
  return total;
}

/** Cheap bounding-box rejection before exact distances. */
function lineNear(c: Float64Array, lon: number, lat: number, dLon: number, dLat: number): boolean {
  for (let j = 0; j < c.length; j += 2) {
    if (Math.abs(c[j] - lon) <= dLon && Math.abs(c[j + 1] - lat) <= dLat) return true;
  }
  return false;
}

function eachPoint(layer: DecodedLayer | undefined, lon: number, lat: number, r: number, fn: (p: Props, i: number, d: number) => void) {
  if (!layer) return;
  for (let i = 0; i < layer.props.length; i++) {
    const c = layer.coords[i];
    const d = distanceM(lon, lat, c[0], c[1]);
    if (d <= r) fn(layer.props[i], i, d);
  }
}

function eachLine(layer: DecodedLayer | undefined, lon: number, lat: number, r: number, fn: (p: Props, m: number, i: number) => void) {
  if (!layer) return;
  const dLat = (r / R / rad) * 1.2;
  const dLon = dLat / Math.max(0.2, Math.cos(lat * rad));
  for (let i = 0; i < layer.props.length; i++) {
    const c = layer.coords[i];
    if (!lineNear(c, lon, lat, dLon + 0.002, dLat + 0.002)) continue;
    const m = lineLengthWithin(c, lon, lat, r);
    if (m > 0) fn(layer.props[i], m, i);
  }
}

export const NARROW_M = 0.9;
const PS_PROBLEMS = new Set(["NoCurbRamp", "Obstacle", "SurfaceProblem", "NoSidewalk"]);
const PS_PROBLEM_LABEL: Record<string, string> = { NoCurbRamp: "Missing curb ramp", Obstacle: "Obstacle", SurfaceProblem: "Surface problem", NoSidewalk: "No sidewalk" };

export function analyzeArea(layers: RegionLayers, lon: number, lat: number, radiusM: number): AreaAnalysis {
  const crossings = { total: 0, kerbStatus: {} as Tally, tactile: {} as Tally, control: {} as Tally };
  const barriers = { count: 0, byType: {} as Tally };
  const places = { count: 0, wheelchair: {} as Tally };
  let elevators = 0;
  const nearby: NearbyItem[] = [];
  const entrances: AreaAnalysis["entrances"] = [];
  const near = (layer: NearbyItem["layer"], index: number, label: string, d: number, c: Float64Array) =>
    nearby.push({ layer, index, label, distanceM: d, lon: c[0], lat: c[1] });
  eachPoint(layers.osm_points, lon, lat, radiusM, (p, i, d) => {
    switch (p.kind) {
      case "crossing":
        crossings.total++;
        bump(crossings.kerbStatus, p.kerb_status as string);
        bump(crossings.tactile, p.tactile as string | null);
        bump(crossings.control, p.control as string | null);
        if (p.kerb_status === "raised") near("crossings", i, "Crossing with a raised kerb", d, layers.osm_points!.coords[i]);
        break;
      case "barrier":
        barriers.count++;
        bump(barriers.byType, p.barrier as string);
        if (p.wheelchair === "no") near("barriers", i, `Barrier (${String(p.barrier).replace(/_/g, " ")}), tagged wheelchair=no`, d, layers.osm_points!.coords[i]);
        break;
      case "place":
        if (p.name) {
          places.count++;
          bump(places.wheelchair, p.wheelchair as string | null);
        }
        break;
      case "elevator":
        elevators++;
        break;
      case "entrance":
        if (d <= Math.min(radiusM, ENTRANCE_RADIUS_M)) {
          const c = layers.osm_points!.coords[i];
          entrances.push({ index: i, name: (p.name as string) ?? null, type: (p.entrance as string) ?? null, stepFree: (p.step_free as boolean | null) ?? null, steps: (p.step_count as number | null) ?? null, distanceM: d, lon: c[0], lat: c[1] });
        }
        break;
    }
  });

  const paths = { totalM: 0, byKind: {} as Tally, surfaceClassM: {} as Tally, smoothnessDocM: 0, widthDocM: 0, inclineDocM: 0, narrowM: 0 };
  const steps = { count: 0, ramp: {} as Tally };
  eachLine(layers.osm_paths, lon, lat, radiusM, (p, m, i) => {
    if (p.kind === "steps") {
      steps.count++;
      bump(steps.ramp, p.ramp_wheelchair as string | null);
      if (p.ramp_wheelchair !== "yes") {
        const c = layers.osm_paths!.coords[i];
        const mid = Float64Array.of(c[Math.floor(c.length / 4) * 2], c[Math.floor(c.length / 4) * 2 + 1]);
        near("paths", i, p.step_count ? `${p.step_count} steps, no documented ramp` : "Steps, no documented ramp", distanceM(lon, lat, mid[0], mid[1]), mid);
      }
      return;
    }
    bump(paths.byKind, p.kind as string, m);
    if (p.kind === "crossing") return; // crossings are counted as points
    paths.totalM += m;
    bump(paths.surfaceClassM, p.surface_class as string | null, m);
    if (p.smoothness) paths.smoothnessDocM += m;
    if (p.width_m != null) {
      paths.widthDocM += m;
      if ((p.width_m as number) < NARROW_M) paths.narrowM += m;
    }
    if (p.incline_pct != null) paths.inclineDocM += m;
  });

  let ps: AreaAnalysis["ps"] = null;
  if (layers.ps_labels) {
    ps = { labels: {}, disputed: 0, auditedM: 0, problemsBySeverity: {} };
    const acc = ps;
    eachPoint(layers.ps_labels, lon, lat, radiusM, (p, i, d) => {
      if (PS_PROBLEMS.has(p.label_type as string) && p.validation === "agreed")
        near("ps", i, `${PS_PROBLEM_LABEL[p.label_type as string]} reported by volunteers${typeof p.severity === "number" && p.severity >= 3 ? " (severe)" : ""}`, d, layers.ps_labels!.coords[i]);
      if (p.validation === "disputed") {
        acc.disputed++;
        return;
      }
      bump(acc.labels, p.label_type as string);
      if (PS_PROBLEMS.has(p.label_type as string)) bump(acc.problemsBySeverity, p.severity == null ? null : String(p.severity));
    });
    eachLine(layers.ps_streets, lon, lat, radiusM, (_p, m) => (acc.auditedM += m));
  }

  let ramps: AreaAnalysis["ramps"] = null;
  if (layers.ramps) {
    ramps = { presence: {}, condition: {}, measured: 0, steep: 0, noWarning: 0 };
    const acc = ramps;
    eachPoint(layers.ramps, lon, lat, radiusM, (p, i, d) => {
      if (p.presence === "missing") near("ramps", i, "Corner without a curb ramp (city record)", d, layers.ramps!.coords[i]);
      bump(acc.presence, p.presence as string);
      if (p.presence === "present") bump(acc.condition, p.condition as string | null);
      if (typeof p.running_slope_pct === "number") {
        acc.measured++;
        if (Math.abs(p.running_slope_pct) > 8.33) acc.steep++;
        if (p.dws === "missing") acc.noWarning++;
      }
    });
  }

  let sidewalks: AreaAnalysis["sidewalks"] = null;
  if (layers.sidewalks) {
    sidewalks = { totalM: 0, conditionM: {}, narrowM: 0 };
    const acc = sidewalks;
    eachLine(layers.sidewalks, lon, lat, radiusM, (p, m) => {
      acc.totalM += m;
      bump(acc.conditionM, p.condition as string | null, m);
      if (p.width_m != null && (p.width_m as number) < NARROW_M) acc.narrowM += m;
    });
  }

  const documented = (t: Tally, total: number) => total - (t.unknown ?? 0);
  const documentation: Share[] = [
    { key: "kerb", label: "Crossings with kerb information", numerator: crossings.total - (crossings.kerbStatus.undocumented ?? 0), denominator: crossings.total, unit: "count" },
    { key: "tactile", label: "Crossings with tactile-paving information", numerator: documented(crossings.tactile, crossings.total), denominator: crossings.total, unit: "count" },
    { key: "surface", label: "Path length with surface", numerator: documented(paths.surfaceClassM, paths.totalM), denominator: paths.totalM, unit: "m" },
    { key: "smoothness", label: "Path length with smoothness", numerator: paths.smoothnessDocM, denominator: paths.totalM, unit: "m" },
    { key: "width", label: "Path length with width", numerator: paths.widthDocM, denominator: paths.totalM, unit: "m" },
    { key: "incline", label: "Path length with incline", numerator: paths.inclineDocM, denominator: paths.totalM, unit: "m" },
    { key: "wheelchair", label: "Named places with wheelchair information", numerator: documented(places.wheelchair, places.count), denominator: places.count, unit: "count" },
  ];

  nearby.sort((a, b) => a.distanceM - b.distanceM);
  return { center: [lon, lat], radiusM, crossings, paths, steps, barriers, places, elevators, ps, ramps, sidewalks, documentation, nearby: nearby.slice(0, NEARBY_LIMIT), entrances: entrances.sort((a, b) => a.distanceM - b.distanceM).slice(0, 8) };
}

/** Side-by-side comparison rows for two analyses (shares are 0–1 or null when undefined). */
export function compareShares(a: AreaAnalysis, b: AreaAnalysis): Array<{ key: string; label: string; a: number | null; b: number | null }> {
  return a.documentation.map((s, i) => {
    const t = b.documentation[i];
    return {
      key: s.key,
      label: s.label,
      a: s.denominator > 0 ? s.numerator / s.denominator : null,
      b: t.denominator > 0 ? t.numerator / t.denominator : null,
    };
  });
}
