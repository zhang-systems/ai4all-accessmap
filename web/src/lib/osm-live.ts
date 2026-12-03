/**
 * Live OpenStreetMap mode: fetch pedestrian infrastructure around any point
 * from Overpass and normalise it in the browser with the same rules as the
 * Python pipeline (accessmap/schema.py, accessmap/sources/osm.py). Parity is
 * tested against `__fixtures__/osm_parse_parity.json` (real Overpass data).
 *
 * Only runs on an explicit user action, one query at a time, cached per
 * session. Data © OpenStreetMap contributors, ODbL.
 */

import schema from "./generated/schema.json";
import type { DecodedLayer, Props } from "./layers";

type Tags = Record<string, string>;
export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  nodes?: number[];
  geometry?: Array<{ lat: number; lon: number } | null>;
  tags?: Tags;
}

// ------------------------------------------------------------------ schema parsers (mirror accessmap/schema.py)

const SURFACE_CLASS: Record<string, string> = {};
for (const s of ["asphalt", "concrete", "concrete:plates", "concrete:lanes", "paved", "metal", "rubber", "tartan", "chipseal"]) SURFACE_CLASS[s] = "smooth";
for (const s of ["paving_stones", "paving_stones:30", "paving_stones:lanes", "bricks", "brick", "clay", "grass_paver"]) SURFACE_CLASS[s] = "paving_stones";
for (const s of ["sett", "cobblestone", "unhewn_cobblestone", "cobblestone:flattened"]) SURFACE_CLASS[s] = "sett_cobble";
for (const s of ["unpaved", "gravel", "fine_gravel", "compacted", "dirt", "earth", "ground", "grass", "sand", "mud", "pebblestone", "woodchips", "rock"]) SURFACE_CLASS[s] = "unpaved";

const CROSSING_CONTROL: Record<string, string> = {
  traffic_signals: "traffic_signals",
  uncontrolled: "marked",
  marked: "marked",
  zebra: "marked",
  unmarked: "unmarked",
  no: "unmarked",
};

const NUM = "[-+]?\\d+(?:[.,]\\d+)?";
const num = (s: string) => Number(s.replace(",", "."));
/** Python's round(x, d) for the magnitudes used here. */
const roundTo = (x: number, d: number) => {
  const f = 10 ** d;
  return Math.round(x * f + (x >= 0 ? 1e-9 : -1e-9)) / f;
};

export function surfaceClass(surface: string | undefined | null): string | null {
  if (!surface) return null;
  return SURFACE_CLASS[surface.trim().toLowerCase()] ?? "other";
}

export function parseLengthM(value: string | undefined | null, lo = 0.1, hi = 30): number | null {
  if (value == null) return null;
  const v = value.trim().toLowerCase().replace(/ /g, "");
  let out: number;
  let m = v.match(/^(\d+(?:\.\d+)?)'(?:(\d+(?:\.\d+)?)")?$/);
  if (m) {
    out = Number(m[1]) * 0.3048 + (m[2] ? Number(m[2]) * 0.0254 : 0);
  } else if ((m = v.match(new RegExp(`^(${NUM})(m|cm|mm|ft|feet|in|")?$`)))) {
    const unit = m[2] ?? "m";
    const k: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, feet: 0.3048, in: 0.0254, '"': 0.0254 };
    out = num(m[1]) * k[unit];
  } else return null;
  return lo <= out && out <= hi ? roundTo(out, 3) : null;
}

export function parseKerbHeightM(value: string | undefined | null): number | null {
  if (value == null) return null;
  const v = value.trim().toLowerCase().replace(/ /g, "");
  const m = v.match(new RegExp(`^(${NUM})(m|cm|mm|in|")?$`));
  if (!m) return null;
  const n = num(m[1]);
  const unit = m[2];
  if (unit === undefined && n > 0.5) return null;
  const k: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254, '"': 0.0254 };
  const out = n * (unit === undefined ? 1 : k[unit]);
  return out >= 0 && out <= 0.5 ? roundTo(out, 3) : null;
}

export function parseInclinePct(value: string | undefined | null): number | null {
  if (value == null) return null;
  const v = value.trim().toLowerCase().replace(/ /g, "");
  let out: number;
  let m = v.match(new RegExp(`^(${NUM})%$`));
  if (m) out = num(m[1]);
  else if ((m = v.match(new RegExp(`^(${NUM})(°|deg)$`)))) out = Math.tan((num(m[1]) * Math.PI) / 180) * 100;
  else return null;
  return Math.abs(out) <= 60 ? roundTo(out, 1) : null;
}

export function crossingControl(tags: Tags): string | null {
  if (tags["crossing:signals"] === "yes" || tags.crossing === "traffic_signals") return "traffic_signals";
  const c = CROSSING_CONTROL[tags.crossing ?? ""];
  if (c) return c;
  const markings = tags["crossing:markings"];
  if (markings === "no") return "unmarked";
  if (markings) return "marked";
  return null;
}

export function kerbValue(tags: Tags): string | null {
  const k = tags.kerb;
  if (k) return schema.kerb.includes(k) ? k : "yes";
  if (tags.barrier === "kerb") return "yes";
  return null;
}

export function pick(value: string | undefined | null, vocab: string[]): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  return vocab.includes(v) ? v : null;
}

// ------------------------------------------------------------------ parse (mirror accessmap/sources/osm.py)

const PED = ["footway", "path", "pedestrian", "steps", "corridor", "cycleway", "living_street"];
const POI_KEYS = ["amenity", "shop", "tourism", "leisure", "office", "healthcare", "public_transport", "railway"];
const SKIP_BARRIERS = new Set(["kerb", "fence", "wall", "hedge", "retaining_wall", "guard_rail", "handrail", "city_wall", "ditch", "yes"]);

export function pathKind(tags: Tags): string | null {
  const hw = tags.highway;
  if (!hw || !PED.includes(hw) || hw === "living_street") return null;
  if (tags.area === "yes") return null;
  if (tags.foot === "no" || ((tags.access === "private" || tags.access === "no") && !["yes", "designated", "permissive"].includes(tags.foot ?? ""))) return null;
  if (hw === "steps") return "steps";
  if (tags.footway === "crossing" || tags.path === "crossing" || tags.cycleway === "crossing")
    return hw !== "cycleway" || tags.foot === "yes" || tags.foot === "designated" ? "crossing" : null;
  if (tags.footway === "sidewalk" || tags.path === "sidewalk") return "sidewalk";
  if (hw === "footway" || hw === "pedestrian" || hw === "corridor") return "footway";
  if (hw === "path") return "path";
  if (hw === "cycleway" && (tags.foot === "yes" || tags.foot === "designated")) return "path";
  return null;
}

const wheelchair = (t: Tags) => pick(t.wheelchair, schema.wheelchair);
const poiCategory = (t: Tags) => {
  for (const k of POI_KEYS) if (t[k]) return `${k}=${t[k]}`;
  return null;
};

export interface LivePath extends Props {
  osm: string;
  kind: string;
}
type Rec = Record<string, unknown>;
export interface Parsed {
  paths: Array<Rec & { osm: string; kind: string; nodes: number[]; geom: Array<[number, number]> }>;
  points: Array<Rec & { kind: string; osm: string; id: number | null; lon: number; lat: number }>;
}

function omit(obj: Rec, keys: string[]): Props {
  const out: Props = {};
  for (const [k, v] of Object.entries(obj)) if (!keys.includes(k)) out[k] = v as Props[string];
  return out;
}

export function parseElements(elements: OsmElement[]): Parsed {
  const paths: Parsed["paths"] = [];
  const points: Parsed["points"] = [];
  const seen = new Set<string>();
  for (const el of elements) {
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const tags = el.tags ?? {};
    const osm = `${el.type[0]}${el.id}`;
    if (el.type === "way" && el.geometry) {
      const geom = el.geometry.filter((p): p is { lat: number; lon: number } => !!p).map((p) => [p.lon, p.lat] as [number, number]);
      if (geom.length < 2) continue;
      const kind = pathKind(tags);
      if (kind) {
        paths.push({
          osm,
          kind,
          name: tags.name ?? null,
          surface: tags.surface ?? null,
          surface_class: surfaceClass(tags.surface),
          smoothness: pick(tags.smoothness, schema.smoothness),
          width_m: parseLengthM(tags.width || tags.est_width),
          incline_pct: parseInclinePct(tags.incline),
          wheelchair: wheelchair(tags),
          tactile: pick(tags.tactile_paving, schema.tactile),
          control: kind === "crossing" ? crossingControl(tags) : null,
          kerb: kerbValue(tags),
          ramp_wheelchair: kind === "steps" ? (tags["ramp:wheelchair"] ?? null) : null,
          step_count: /^\d+$/.test(tags.step_count ?? "") ? Number(tags.step_count) : null,
          lit: tags.lit === "yes" || tags.lit === "no" ? tags.lit : null,
          nodes: el.nodes ?? [],
          geom,
        });
      }
      continue; // roads are not used in live mode
    }
    const c = el.lat !== undefined && el.lon !== undefined ? [el.lon, el.lat] : el.center ? [el.center.lon, el.center.lat] : null;
    if (!c) continue;
    let rec: (Rec & { kind: string }) | null = null;
    if (el.type === "node" && (tags.highway === "crossing" || tags.railway === "crossing")) {
      rec = {
        kind: "crossing",
        control: crossingControl(tags),
        tactile: pick(tags.tactile_paving, schema.tactile),
        kerb: kerbValue(tags),
        island: tags["crossing:island"] === "yes" || tags.crossing === "island",
        railway: tags.railway === "crossing",
      };
    } else if (el.type === "node" && kerbValue(tags)) {
      rec = { kind: "kerb", kerb: kerbValue(tags), kerb_height_m: parseKerbHeightM(tags["kerb:height"]), tactile: pick(tags.tactile_paving, schema.tactile) };
    } else if (el.type === "node" && tags.barrier && !SKIP_BARRIERS.has(tags.barrier)) {
      rec = {
        kind: "barrier",
        barrier: schema.barrier_types.includes(tags.barrier) ? tags.barrier : "other",
        wheelchair: wheelchair(tags),
        maxwidth_m: parseLengthM(tags["maxwidth:physical"] || tags.maxwidth),
      };
    } else if (el.type === "node" && tags.highway === "elevator") {
      rec = { kind: "elevator", wheelchair: wheelchair(tags), name: tags.name ?? null };
    } else if (tags.place && tags.name) {
      continue;
    } else if (tags["addr:housenumber"] && tags["addr:street"]) {
      if (!(poiCategory(tags) && tags.name)) continue;
    }
    if (rec === null && (poiCategory(tags) || tags.wheelchair)) {
      const name = tags.name ?? null;
      if (!name && !tags.wheelchair) continue;
      rec = { kind: "place", name, category: poiCategory(tags) ?? tags.building ?? null, wheelchair: wheelchair(tags) };
    }
    if (rec) points.push({ ...rec, osm, id: el.type === "node" ? el.id : null, lon: c[0], lat: c[1] });
  }
  return { paths, points };
}

// ------------------------------------------------------------------ crossing units

const R = 6_371_008.8;
const NEARBY_KERB_M = 12;

export function kerbStatus(values: string[]): string {
  if (!values.length) return "undocumented";
  const flags = values.map((v) => (schema.kerb_step_free as Record<string, boolean | null>)[v] ?? null);
  if (flags.some((f) => f === false)) return "raised";
  if (flags.every((f) => f === true)) return "step_free";
  return "kerb_type_unknown";
}

export interface CrossingUnit {
  osm: string;
  lon: number;
  lat: number;
  control: string | null;
  tactile: string | null;
  island: boolean;
  kerbs: string[];
  kerb_status: string;
  kerb_source: string | null;
  has_way: boolean;
}

export function crossingUnits(parsed: Parsed): CrossingUnit[] {
  const pts = parsed.points;
  const kerbByNode = new Map<number, Parsed["points"][number]>();
  for (const p of pts) if (p.kind === "kerb" && p.id !== null) kerbByNode.set(p.id, p);
  const crossingNodes = pts.filter((p) => p.kind === "crossing" && !p.railway);
  const ways = parsed.paths.filter((p) => p.kind === "crossing");
  const waysByNode = new Map<number, typeof ways>();
  for (const w of ways) for (const n of w.nodes) waysByNode.set(n, [...(waysByNode.get(n) ?? []), w]);

  const kerbs = [...kerbByNode.values()];
  const lat0 = pts.length ? pts.reduce((s, p) => s + p.lat, 0) / pts.length : 0;
  const xy = (lon: number, lat: number) => [((lon * Math.PI) / 180) * R * Math.cos((lat0 * Math.PI) / 180), ((lat * Math.PI) / 180) * R];
  const kxy = kerbs.map((k) => xy(k.lon, k.lat));
  const nearby = (lon: number, lat: number) => {
    const [x, y] = xy(lon, lat);
    const out: string[] = [];
    kxy.forEach(([kx, ky], i) => {
      if (Math.hypot(kx - x, ky - y) <= NEARBY_KERB_M) out.push(kerbs[i].kerb as string);
    });
    return out;
  };

  const unit = (lon: number, lat: number, node: Rec | null, attached: typeof ways, ref: string): CrossingUnit => {
    let values: string[] = [];
    let source: string | null = null;
    for (const src of [node, ...attached]) {
      if (src && src.kerb) {
        values.push(src.kerb as string);
        source = "tagged";
      }
    }
    for (const w of attached) {
      for (const n of w.nodes) {
        const k = kerbByNode.get(n);
        if (k) {
          values.push(k.kerb as string);
          source = source ?? "way_nodes";
        }
      }
    }
    if (!values.length) {
      values = nearby(lon, lat);
      source = values.length ? "nearby" : null;
    }
    const first = (key: string) => {
      for (const s of [node, ...attached]) if (s && s[key]) return s[key] as string;
      return null;
    };
    return { osm: ref, lon, lat, control: first("control"), tactile: first("tactile"), island: Boolean(node && node.island), kerbs: values, kerb_status: kerbStatus(values), kerb_source: source, has_way: attached.length > 0 };
  };

  const units: CrossingUnit[] = [];
  const used = new Set<string>();
  for (const c of crossingNodes) {
    const attached = c.id !== null ? (waysByNode.get(c.id) ?? []) : [];
    for (const w of attached) used.add(w.osm as string);
    units.push(unit(c.lon, c.lat, c, attached, c.osm as string));
  }
  for (const w of ways) {
    if (used.has(w.osm as string)) continue;
    const mid = w.geom[Math.floor(w.geom.length / 2)];
    units.push(unit(mid[0], mid[1], null, [w], w.osm as string));
  }
  return units;
}

// ------------------------------------------------------------------ layers for the explorer

const OSM_SOURCE = {
  id: "osm",
  name: "OpenStreetMap (live)",
  licence: "ODbL 1.0",
  licence_url: "https://opendatacommons.org/licenses/odbl/1-0/",
  attribution: "© OpenStreetMap contributors",
  evidence: "documented",
};

/** Same shapes as the pipeline's osm_paths / osm_points layers, so the explorer and analysis reuse everything. */
export function toLiveLayers(parsed: Parsed): { osm_paths: DecodedLayer; osm_points: DecodedLayer } {
  const units = crossingUnits(parsed);
  const pathProps = parsed.paths.map((p) => omit(p, ["nodes", "geom", "lit"]));
  const pts: Array<Rec & { lon: number; lat: number }> = [...parsed.points.filter((p) => p.kind !== "crossing"), ...units.map((u) => ({ kind: "crossing", ...u }))];
  return {
    osm_paths: {
      layer: "osm_paths",
      geometry: "line",
      source: { ...OSM_SOURCE, fetched_at: new Date().toISOString() },
      fields: [],
      props: pathProps,
      coords: parsed.paths.map((p) => Float64Array.from(p.geom.flat())),
    },
    osm_points: {
      layer: "osm_points",
      geometry: "point",
      source: { ...OSM_SOURCE, fetched_at: new Date().toISOString() },
      fields: [],
      props: pts.map((p) => omit(p, ["lon", "lat", "id", "kerbs", "railway"])),
      coords: pts.map((p) => Float64Array.of(p.lon, p.lat)),
    },
  };
}

// ------------------------------------------------------------------ fetch

export const LIVE_RADIUS_M = 600;
const ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
const POI_RE = POI_KEYS.join("|");

export function liveQuery(lon: number, lat: number, r = LIVE_RADIUS_M): string {
  return areaQuery(`(around:${r},${lat.toFixed(6)},${lon.toFixed(6)})`);
}

/** The same query for a bounding box (south, west, north, east), used for map tiles. */
export function bboxQuery(s: number, w: number, n: number, e: number): string {
  return areaQuery(`(${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)})`);
}

function areaQuery(a: string): string {
  return `[out:json][timeout:60][maxsize:67108864];
(
  way${a}[highway~"^(footway|path|pedestrian|steps|corridor|cycleway|living_street)$"];
  node${a}[highway~"^(crossing|elevator)$"];
  node${a}[railway=crossing];
  node${a}[kerb]; node${a}[barrier]; node${a}[tactile_paving];
)->.net;
.net out body geom qt;
(
  nwr${a}[wheelchair][!highway][!barrier];
  node${a}[name][~"^(${POI_RE})$"~"."];
  way${a}[name][~"^(${POI_RE})$"~"."];
)->.ctx;
.ctx out tags center qt;`;
}

const liveCache = new Map<string, Promise<Parsed>>();

/** One request per call, trying mirrors in turn; cached per rounded location for the session. */
export function fetchLive(lon: number, lat: number, signal?: AbortSignal): Promise<Parsed> {
  return fetchQuery(`${lon.toFixed(4)},${lat.toFixed(4)}`, liveQuery(lon, lat), signal);
}

/** Fetch one query (cached by `key` for the session), trying the Overpass mirrors in turn. */
export function fetchQuery(key: string, query: string, signal?: AbortSignal): Promise<Parsed> {
  const hit = liveCache.get(key);
  if (hit) return hit;
  const body = new URLSearchParams({ data: query });
  const attempt = async (): Promise<Parsed> => {
    let last: unknown = null;
    for (const url of ENDPOINTS) {
      try {
        const r = await fetch(url, { method: "POST", body, signal });
        if (!r.ok) {
          last = new Error(`HTTP ${r.status}`);
          continue;
        }
        const json = (await r.json()) as { elements: OsmElement[]; remark?: string };
        if (json.remark && /runtime error/i.test(json.remark)) {
          last = new Error(json.remark);
          continue;
        }
        return parseElements(json.elements);
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error("Overpass unavailable");
  };
  const p = attempt();
  liveCache.set(key, p);
  p.catch(() => liveCache.delete(key));
  return p;
}
