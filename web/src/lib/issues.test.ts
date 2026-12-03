import { describe, expect, it } from "vitest";

import { collectIssues, issuesGeoJson } from "./issues";
import type { DecodedLayer } from "./layers";

const layer = (name: string, geometry: "point" | "line", rows: Array<[number[], Record<string, unknown>]>): DecodedLayer => ({
  layer: name,
  geometry,
  source: { id: "osm" },
  fields: [],
  props: rows.map((r) => r[1] as never),
  coords: rows.map((r) => Float64Array.from(r[0])),
});

describe("collectIssues", () => {
  const points = layer("osm_points", "point", [
    [[1, 1], { kind: "crossing", kerb_status: "raised" }],
    [[2, 2], { kind: "crossing", kerb_status: "step_free" }],
    [[3, 3], { kind: "crossing", kerb_status: "undocumented" }],
    [[4, 4], { kind: "barrier", barrier: "bollard", wheelchair: null }],
    [[5, 5], { kind: "barrier", barrier: "bollard", wheelchair: "no" }],
    [[6, 6], { kind: "barrier", barrier: "turnstile", wheelchair: null }],
    [[7, 7], { kind: "barrier", barrier: "turnstile", wheelchair: "yes" }],
  ]);
  const paths = layer("osm_paths", "line", [
    [[0, 0, 2, 0, 4, 0], { kind: "steps", ramp_wheelchair: null }],
    [[0, 0, 2, 2], { kind: "steps", ramp_wheelchair: "yes" }],
    [[0, 0, 1, 1], { kind: "sidewalk" }],
  ]);

  it("keeps only documented problems, never unknowns or passable barriers", () => {
    const got = collectIssues({ osm_points: points, osm_paths: paths });
    expect(got.map((g) => `${g.layer}:${g.index}:${g.kind}`)).toEqual(["crossings:0:raised", "barriers:4:barrier", "barriers:5:barrier", "paths:0:stairs"]);
  });

  it("places stairs at the middle of the way", () => {
    const stairs = collectIssues({ osm_paths: paths })[0];
    expect([stairs.lon, stairs.lat]).toEqual([2, 0]);
  });

  it("keeps the layer and row so a click can select the feature", () => {
    const fc = issuesGeoJson(collectIssues({ osm_points: points }));
    expect(fc.features[0].properties).toEqual({ l: "crossings", i: 0, k: "raised" });
  });

  it("handles missing layers", () => expect(collectIssues({})).toEqual([]));
});
