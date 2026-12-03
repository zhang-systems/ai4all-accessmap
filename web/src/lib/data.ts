/**
 * Typed loaders/decoders for the static artifacts in `public/data/`
 * (produced by `python -m pipeline.build_web_data`).
 */

import type { SegmentInput } from "./criteria";

export const DISTRICTS = ["Osdorp-Midden", "Nieuwmarkt-Lastage"] as const;
export type DistrictIndex = 0 | 1;

export interface SegmentsFile {
  version: number;
  source: string;
  derivation: string;
  count: number;
  districts: string[];
  path_types: string[];
  crossing_types: string[];
  coord_scale: number;
  columns: {
    district: number[];
    path_type: number[];
    width_cm: number[];
    width_fill: number[];
    crossing: number[];
    crossing_type: number[];
    curb_cm: number[];
    length_dm: number[];
    sidewalk_id: number[];
    walk_bike: number[];
    walk_pt: number[];
    rf_pct: number[];
    v1_label: number[];
  };
  geometry: number[][];
}

/** One decoded segment. Kept as plain fields for fast filtering. */
export interface Segment extends SegmentInput {
  id: number;
  district: DistrictIndex;
  pathType: string;
  crossingType: string | null;
  lengthM: number;
  sidewalkId: number | null;
  walkBike: boolean;
  walkPt: boolean;
  /** Legacy Random Forest P(accessible), 0–1. */
  rfProbability: number;
  /** Original notebook-03 label (1 = accessible). */
  v1Label: 0 | 1;
}

export interface SegmentStore {
  meta: Omit<SegmentsFile, "columns" | "geometry">;
  segments: Segment[];
  /** Flat [lon, lat] arrays per segment. */
  coords: Float64Array[];
  bounds: [[number, number], [number, number]];
  districtBounds: Array<[[number, number], [number, number]]>;
}

const nullIf = (v: number, missing = -1) => (v === missing ? null : v);

export function decodeSegments(file: SegmentsFile): SegmentStore {
  const c = file.columns;
  const scale = file.coord_scale;
  const segments: Segment[] = new Array(file.count);
  const coords: Float64Array[] = new Array(file.count);
  const bounds: [[number, number], [number, number]] = [
    [Infinity, Infinity],
    [-Infinity, -Infinity],
  ];
  const db = [0, 1].map(
    () =>
      [
        [Infinity, Infinity],
        [-Infinity, -Infinity],
      ] as [[number, number], [number, number]],
  );
  for (let i = 0; i < file.count; i++) {
    const width = nullIf(c.width_cm[i]);
    const curb = nullIf(c.curb_cm[i]);
    const district = c.district[i] as DistrictIndex;
    segments[i] = {
      id: i,
      district,
      pathType: file.path_types[c.path_type[i]] ?? "unknown",
      width: width === null ? null : width / 100,
      widthFill: nullIf(c.width_fill[i]),
      isCrossing: c.crossing[i] === 1,
      crossingType: c.crossing_type[i] >= 0 ? file.crossing_types[c.crossing_type[i]] : null,
      curb: curb === null ? null : curb / 100,
      lengthM: c.length_dm[i] / 10,
      sidewalkId: nullIf(c.sidewalk_id[i]),
      walkBike: c.walk_bike[i] === 1,
      walkPt: c.walk_pt[i] === 1,
      rfProbability: c.rf_pct[i] / 100,
      v1Label: c.v1_label[i] as 0 | 1,
    };
    const enc = file.geometry[i];
    const out = new Float64Array(enc.length);
    let x = 0;
    let y = 0;
    for (let j = 0; j < enc.length; j += 2) {
      x += enc[j];
      y += enc[j + 1];
      const lon = x / scale;
      const lat = y / scale;
      out[j] = lon;
      out[j + 1] = lat;
      for (const b of [bounds, db[district]]) {
        if (lon < b[0][0]) b[0][0] = lon;
        if (lat < b[0][1]) b[0][1] = lat;
        if (lon > b[1][0]) b[1][0] = lon;
        if (lat > b[1][1]) b[1][1] = lat;
      }
    }
    coords[i] = out;
  }
  const { columns: _c, geometry: _g, ...meta } = file;
  void _c;
  void _g;
  return { meta, segments, coords, bounds, districtBounds: db };
}

export interface StopsFile {
  count: number;
  stops: Array<{
    name: string;
    type: string;
    wheelchair_accessible: "Yes" | "No" | "Unknown";
    district: DistrictIndex;
    lon: number;
    lat: number;
  }>;
}

export interface AddressesFile {
  version: number;
  source: string;
  embedding_model: string;
  count: number;
  columns: {
    address: string[];
    city: string[];
    state: string[];
    zip: string[];
    country: string[];
    lat: number[];
    lon: number[];
    ok: number[];
    label_confidence: number[];
    house_type: string[];
    golden: number[];
    judgments: number[];
    encoding_issue: number[];
    duplicate: number[];
    semantic_nn: number[][];
    semantic_sim: number[][];
  };
}

export interface AddressRecord {
  id: number;
  address: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  lat: number;
  lon: number;
  sidewalkOk: boolean;
  labelConfidence: number;
  houseType: string;
  golden: boolean;
  judgments: number;
  encodingIssue: boolean;
  duplicate: boolean;
  semanticNeighbours: Array<{ id: number; similarity: number }>;
}

export function decodeAddresses(file: AddressesFile): AddressRecord[] {
  const c = file.columns;
  return c.address.map((address, i) => ({
    id: i,
    address,
    city: c.city[i],
    state: c.state[i],
    zip: c.zip[i],
    country: c.country[i],
    lat: c.lat[i],
    lon: c.lon[i],
    sidewalkOk: c.ok[i] === 1,
    labelConfidence: c.label_confidence[i],
    houseType: c.house_type[i],
    golden: c.golden[i] === 1,
    judgments: c.judgments[i],
    encodingIssue: c.encoding_issue[i] === 1,
    duplicate: c.duplicate[i] === 1,
    semanticNeighbours: c.semantic_nn[i].map((id, j) => ({ id, similarity: c.semantic_sim[i][j] })),
  }));
}

const cache = new Map<string, Promise<unknown>>();

/** Fetch a JSON artifact once per page load. */
export function loadJson<T>(path: string): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(path).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${path} (HTTP ${r.status})`);
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(a));
}
