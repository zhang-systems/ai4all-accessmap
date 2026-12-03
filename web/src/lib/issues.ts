/**
 * "Things to know" on the map: documented features that can stop or slow someone down.
 * At city zoom they are clustered (MapLibre supercluster) so the map shows where problems
 * concentrate instead of thousands of overlapping dots; zoomed in, the full layers take over.
 *
 * Only documented evidence counts: a raised curb at a crossing, stairs without a wheelchair
 * ramp, and barriers mapped as impassable by wheelchair (or of a type that is, such as a
 * turnstile). Unknown is not a problem and is never included here.
 */

import type { DecodedLayer } from "./layers";

export type IssueKind = "raised" | "stairs" | "barrier";

export interface Issue {
  /** explorer layer key and row index, so a click selects the underlying feature */
  layer: "crossings" | "paths" | "barriers";
  index: number;
  kind: IssueKind;
  lon: number;
  lat: number;
}

/** Barrier types that a wheelchair cannot pass unless the mapper says otherwise. */
const BLOCKING = new Set(["stile", "turnstile", "full-height_turnstile", "kissing_gate", "step", "kerb"]);

function midpoint(flat: ArrayLike<number>): [number, number] {
  const n = flat.length / 2;
  const i = Math.floor((n - 1) / 2);
  if (n % 2 === 1) return [flat[2 * i], flat[2 * i + 1]];
  return [(flat[2 * i] + flat[2 * i + 2]) / 2, (flat[2 * i + 1] + flat[2 * i + 3]) / 2];
}

export function collectIssues(layers: { osm_points?: DecodedLayer; osm_paths?: DecodedLayer }): Issue[] {
  const out: Issue[] = [];
  const pts = layers.osm_points;
  if (pts)
    pts.props.forEach((p, i) => {
      const c = pts.coords[i];
      if (p.kind === "crossing" && p.kerb_status === "raised") out.push({ layer: "crossings", index: i, kind: "raised", lon: c[0], lat: c[1] });
      else if (p.kind === "barrier" && (p.wheelchair === "no" || (p.wheelchair !== "yes" && typeof p.barrier === "string" && BLOCKING.has(p.barrier))))
        out.push({ layer: "barriers", index: i, kind: "barrier", lon: c[0], lat: c[1] });
    });
  const paths = layers.osm_paths;
  if (paths)
    paths.props.forEach((p, i) => {
      if (p.kind !== "steps" || p.ramp_wheelchair === "yes") return;
      const [lon, lat] = midpoint(paths.coords[i]);
      out.push({ layer: "paths", index: i, kind: "stairs", lon, lat });
    });
  return out;
}

export function issuesGeoJson(issues: Issue[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: issues.map((s) => ({ type: "Feature", properties: { l: s.layer, i: s.index, k: s.kind }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } })),
  };
}
