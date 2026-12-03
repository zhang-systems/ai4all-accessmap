/** Types and loader for `public/data/regions/index.json` (pipeline/build_regions.py). */

import schema from "./generated/schema.json";

export const VOCAB = schema;

export type SourceId = "osm" | "project_sidewalk" | "sdot" | "dcgis" | "nycdot" | "columbusgis" | "pmr";

export interface SourceMeta {
  name: string;
  licence: string;
  licence_url: string;
  attribution: string;
  url: string;
  evidence: keyof typeof schema.evidence;
}

export type CoverageTotals = Record<string, number | null> & {
  cells: number;
  osm_index: number | null;
  crossings: number;
  crossings_kerb: number;
};

export interface RegionMeta {
  id: string;
  name: string;
  city: string;
  country: string;
  bbox: [number, number, number, number];
  center: [number, number];
  notes: string;
  files: string[];
  sources: SourceId[];
  osm_fetched_at: string | null;
  counts: Record<string, Record<string, unknown>>;
  coverage: CoverageTotals;
}

export interface RegionsIndex {
  format: "accessmap-regions/1";
  coverage_resolution: number;
  osm_index_components: Array<{ numerator: string; denominator: string; label: string }>;
  sources: Record<SourceId, SourceMeta>;
  regions: RegionMeta[];
}

export const REGIONS_BASE = "/data/regions";

let indexPromise: Promise<RegionsIndex> | null = null;
export function loadRegionsIndex(): Promise<RegionsIndex> {
  if (!indexPromise) {
    indexPromise = fetch(`${REGIONS_BASE}/index.json`).then((r) => {
      if (!r.ok) throw new Error(`regions index: HTTP ${r.status}`);
      return r.json() as Promise<RegionsIndex>;
    });
    indexPromise.catch(() => (indexPromise = null));
  }
  return indexPromise;
}

export const layerUrl = (regionId: string, file: string) => `${REGIONS_BASE}/${regionId}/${file}.json`;

export function regionContaining(index: RegionsIndex, lon: number, lat: number): RegionMeta | null {
  return index.regions.find(({ bbox: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n) ?? null;
}

export const bboxBounds = (b: RegionMeta["bbox"]): [[number, number], [number, number]] => [
  [b[0], b[1]],
  [b[2], b[3]],
];
