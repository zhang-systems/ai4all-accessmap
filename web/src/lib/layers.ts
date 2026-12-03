/**
 * Decoder for `accessmap-layer/1` files (see accessmap/layers.py, the reference
 * encoder). Parity is checked against `__fixtures__/layer_parity.json`.
 */

export type FieldSpec =
  | { name: string; type: "enum"; values: string[] }
  | { name: string; type: "list"; values: string[] }
  | { name: string; type: "number"; scale: number }
  | { name: string; type: "string" }
  | { name: string; type: "bool" };

export interface LayerSource {
  id: string;
  name?: string;
  licence?: string;
  licence_url?: string;
  attribution?: string;
  url?: string;
  evidence?: string;
  fetched_at?: string | null;
  [k: string]: unknown;
}

export interface LayerFile {
  format: "accessmap-layer/1";
  layer: string;
  geometry: "point" | "line";
  count: number;
  coord_scale: number;
  source: LayerSource;
  fields: FieldSpec[];
  columns: Record<string, Array<number | string | null | number[]>>;
  lon?: number[];
  lat?: number[];
  lines?: number[][];
}

export type Value = string | number | boolean | string[] | null;
export type Props = Record<string, Value>;

export interface DecodedLayer {
  layer: string;
  geometry: "point" | "line";
  source: LayerSource;
  fields: FieldSpec[];
  props: Props[];
  /** Points: [lon, lat]. Lines: flat [lon0, lat0, lon1, lat1, ...]. */
  coords: Float64Array[];
}

export function decodeValue(f: FieldSpec, raw: unknown): Value {
  switch (f.type) {
    case "enum":
      return typeof raw === "number" && raw >= 0 ? f.values[raw] : null;
    case "list":
      return Array.isArray(raw) ? raw.map((i) => f.values[i as number]) : [];
    case "number":
      // Same arithmetic as Python's `v / scale`.
      return raw == null ? null : (raw as number) / f.scale;
    case "bool":
      return raw === 1 ? true : raw === 0 ? false : null;
    case "string":
      return (raw as string | null) ?? null;
  }
}

export function decodeLayer(file: LayerFile): DecodedLayer {
  if (file.format !== "accessmap-layer/1") throw new Error(`unsupported layer format ${file.format}`);
  const props: Props[] = new Array(file.count);
  for (let i = 0; i < file.count; i++) {
    const p: Props = {};
    for (const f of file.fields) p[f.name] = decodeValue(f, file.columns[f.name][i]);
    props[i] = p;
  }
  const s = file.coord_scale;
  const coords: Float64Array[] = new Array(file.count);
  if (file.geometry === "point") {
    for (let i = 0; i < file.count; i++) coords[i] = Float64Array.of(file.lon![i] / s, file.lat![i] / s);
  } else {
    for (let i = 0; i < file.count; i++) {
      const flat = file.lines![i];
      const out = new Float64Array(flat.length);
      let x = 0;
      let y = 0;
      for (let j = 0; j < flat.length; j += 2) {
        x += flat[j];
        y += flat[j + 1];
        out[j] = x / s;
        out[j + 1] = y / s;
      }
      coords[i] = out;
    }
  }
  return { layer: file.layer, geometry: file.geometry, source: file.source, fields: file.fields, props, coords };
}

/** GeoJSON for MapLibre. Feature ids are row indices, so feature-state and selection work. */
export function toGeoJson(layer: DecodedLayer, polygon = false): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = layer.props.map((p, i) => {
    const c = layer.coords[i];
    let geometry: GeoJSON.Geometry;
    if (layer.geometry === "point") {
      geometry = { type: "Point", coordinates: [c[0], c[1]] };
    } else {
      const line: number[][] = [];
      for (let j = 0; j < c.length; j += 2) line.push([c[j], c[j + 1]]);
      geometry = polygon ? { type: "Polygon", coordinates: [line] } : { type: "LineString", coordinates: line };
    }
    // MapLibre properties must be scalars: lists are joined.
    const properties: Record<string, string | number | boolean | null> = { _i: i };
    for (const [k, v] of Object.entries(p)) properties[k] = Array.isArray(v) ? v.join(",") : v;
    return { type: "Feature", id: i, geometry, properties };
  });
  return { type: "FeatureCollection", features };
}

const cache = new Map<string, Promise<DecodedLayer | null>>();

/** Fetch + decode once per URL. Resolves null for a 404 (layer absent for that region). */
export function loadLayer(url: string): Promise<DecodedLayer | null> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
        return r.json().then((j: LayerFile) => decodeLayer(j));
      })
      .catch((e) => {
        cache.delete(url);
        throw e;
      });
    cache.set(url, p);
  }
  return p;
}
