/**
 * URL state of the map workspace (`/`). Every view is a shareable link:
 *
 *   c=lon,lat,zoom        camera
 *   p=lon,lat & pn=name   selected place
 *   dir=1 & from= fn= to= tn=   directions
 *   layers=a,b            map details shown (omitted = defaults)
 *   sel=layer:index       selected map feature
 *   live=lon,lat          OpenStreetMap loaded on demand outside the curated regions
 *   cat=transit           nearby places of a category (place-index CATEGORIES)
 *   q=text                one-shot search handed over from another page
 *
 * Old /explore and /journey links are translated by `fromLegacy`.
 */

import { TRIP_PRESETS, destinationById } from "./destinations";
import { LAYERS, type LayerKey } from "./explore-layers";

export interface Place {
  lon: number;
  lat: number;
  name: string | null;
}

export interface WorkspaceState {
  cam: { lon: number; lat: number; zoom: number } | null;
  /** region to frame when there is no camera (legacy links) */
  region: string | null;
  place: Place | null;
  dir: boolean;
  from: Place | null;
  to: Place | null;
  layers: LayerKey[];
  sel: { layer: LayerKey; index: number } | null;
  live: [number, number] | null;
  /** nearby category search (lib/place-index CATEGORIES id) */
  cat: string | null;
  q: string | null;
}

export const DEFAULT_LAYERS: LayerKey[] = LAYERS.filter((l) => l.defaultOn).map((l) => l.key);

export const EMPTY_STATE: WorkspaceState = { cam: null, region: null, place: null, dir: false, from: null, to: null, layers: DEFAULT_LAYERS, sel: null, live: null, cat: null, q: null };

const LAYER_KEYS = new Set<string>(LAYERS.map((l) => l.key));

export function parsePoint(v: string | null): [number, number] | null {
  if (!v) return null;
  const [a, b] = v.split(",").map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 180 && Math.abs(b) <= 90 ? [a, b] : null;
}

/** Place names arriving in URLs are plain text and length-limited. */
export const cleanName = (v: string | null) => (v ? v.replace(/[<>]/g, "").trim().slice(0, 80) || null : null);

const place = (p: string | null, n: string | null): Place | null => {
  const pt = parsePoint(p);
  return pt ? { lon: pt[0], lat: pt[1], name: cleanName(n) } : null;
};

export function parseWorkspace(search: string): WorkspaceState {
  const q = new URLSearchParams(search);
  const s: WorkspaceState = { ...EMPTY_STATE, layers: [...DEFAULT_LAYERS] };
  const c = q.get("c")?.split(",").map(Number);
  if (c && c.length === 3 && c.every(Number.isFinite) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90 && c[2] >= 1 && c[2] <= 20) s.cam = { lon: c[0], lat: c[1], zoom: c[2] };
  const region = q.get("region");
  if (region && /^[a-z0-9-]{1,60}$/.test(region)) s.region = region;
  s.place = place(q.get("p"), q.get("pn"));
  s.dir = q.get("dir") === "1";
  s.from = place(q.get("from"), q.get("fn"));
  s.to = place(q.get("to"), q.get("tn"));
  const layers = q.get("layers");
  if (layers !== null) s.layers = layers.split(",").filter((k): k is LayerKey => LAYER_KEYS.has(k));
  const sel = q.get("sel");
  if (sel) {
    const [layer, idx] = sel.split(":");
    const index = Number(idx);
    if (LAYER_KEYS.has(layer) && Number.isInteger(index) && index >= 0) s.sel = { layer: layer as LayerKey, index };
  }
  s.live = parsePoint(q.get("live"));
  const cat = q.get("cat");
  if (cat && /^[a-z]{2,20}$/.test(cat)) s.cat = cat;
  const query = q.get("q");
  if (query) s.q = query.replace(/[<>]/g, "").slice(0, 120);
  return s;
}

const fmt = (x: number) => x.toFixed(5);
const pt = (p: Place) => `${fmt(p.lon)},${fmt(p.lat)}`;

export function serializeWorkspace(s: WorkspaceState): string {
  const q = new URLSearchParams();
  if (s.cam) q.set("c", `${fmt(s.cam.lon)},${fmt(s.cam.lat)},${s.cam.zoom.toFixed(2)}`);
  else if (s.region) q.set("region", s.region);
  if (s.place) {
    q.set("p", pt(s.place));
    if (s.place.name) q.set("pn", s.place.name);
  }
  if (s.dir) {
    q.set("dir", "1");
    if (s.from) {
      q.set("from", pt(s.from));
      if (s.from.name) q.set("fn", s.from.name);
    }
    if (s.to) {
      q.set("to", pt(s.to));
      if (s.to.name) q.set("tn", s.to.name);
    }
  }
  const order = (k: LayerKey) => LAYERS.findIndex((l) => l.key === k);
  const layers = [...s.layers].sort((a, b) => order(a) - order(b)).join(",");
  if (layers !== DEFAULT_LAYERS.join(",")) q.set("layers", layers);
  if (s.sel) q.set("sel", `${s.sel.layer}:${s.sel.index}`);
  if (s.cat) q.set("cat", s.cat);
  if (s.live) q.set("live", `${fmt(s.live[0])},${fmt(s.live[1])}`);
  const out = q.toString().replace(/%2C/g, ",");
  return out ? `?${out}` : "";
}

/** Translate an old /explore or /journey query string into a workspace query string. */
export function fromLegacy(route: "explore" | "journey", search: string): string {
  const q = new URLSearchParams(search);
  const s: WorkspaceState = { ...EMPTY_STATE, layers: [...DEFAULT_LAYERS] };
  const region = q.get("region");
  if (region && /^[a-z0-9-]{1,60}$/.test(region)) s.region = region;
  if (route === "explore") {
    const at = parsePoint(q.get("at"));
    const dest = q.get("dest") ? destinationById(q.get("dest")!) : undefined;
    if (at) s.place = { lon: at[0], lat: at[1], name: dest?.name ?? cleanName(q.get("dn")) };
    const legacy = parseWorkspace(search);
    s.layers = legacy.layers;
    s.sel = legacy.sel;
    s.live = legacy.live;
    s.q = legacy.q;
  } else {
    const preset = TRIP_PRESETS.find((p) => p.id === q.get("preset"));
    const a = parsePoint(q.get("a"));
    const b = parsePoint(q.get("b"));
    s.dir = true;
    if (a && b) {
      s.from = { lon: a[0], lat: a[1], name: cleanName(q.get("an")) };
      s.to = { lon: b[0], lat: b[1], name: cleanName(q.get("bn")) };
    } else {
      const p = preset ?? TRIP_PRESETS.find((x) => x.region === s.region) ?? TRIP_PRESETS[0];
      s.from = { ...p.a };
      s.to = { ...p.b };
      s.region = p.region;
    }
  }
  const out = serializeWorkspace(s);
  return s.q ? `${out}${out ? "&" : "?"}q=${encodeURIComponent(s.q)}` : out;
}
