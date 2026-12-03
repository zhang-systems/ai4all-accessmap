/**
 * One area's place index (its gazetteer) with a k-d tree, for questions that are about
 * *where* rather than *what*: naming a dropped pin from the nearest address, and finding
 * places of a category around a point. Loaded per area on demand and cached.
 */

import { KDTree } from "./kdtree";
import { loadLayer } from "./layers";
import { formatAddress, gazetteerEntries, type GazEntry } from "./location-search";
import { layerUrl } from "./regions";
import type { DecodedLayer } from "./layers";

export interface Category {
  id: string;
  label: string;
  /** OSM key=value of places in this category */
  match: RegExp;
}

/** Everyday destinations, in the order the chips appear. */
export const CATEGORIES: Category[] = [
  { id: "transit", label: "Transit", match: /^(public_transport=(station|platform)|railway=(station|subway_entrance|halt|tram_stop)|highway=bus_stop|amenity=bus_station)$/ },
  { id: "food", label: "Food & coffee", match: /^(amenity=(cafe|restaurant|fast_food|ice_cream)|shop=bakery)$/ },
  { id: "health", label: "Health", match: /^(amenity=(hospital|clinic|doctors|dentist|pharmacy)|shop=chemist|healthcare=(?!alternative).+)$/ },
  { id: "groceries", label: "Groceries", match: /^shop=(supermarket|convenience|greengrocer|grocery)$/ },
  { id: "parks", label: "Parks", match: /^leisure=(park|garden|playground)$/ },
  { id: "libraries", label: "Libraries", match: /^amenity=library$/ },
  { id: "toilets", label: "Toilets", match: /^amenity=toilets$/ },
];

export interface PlaceIndex {
  regionId: string;
  entries: GazEntry[];
  tree: KDTree;
}

const cache = new Map<string, Promise<PlaceIndex | null>>();

export function loadPlaceIndex(regionId: string): Promise<PlaceIndex | null> {
  let p = cache.get(regionId);
  if (!p) {
    p = loadLayer(layerUrl(regionId, "gazetteer")).then((layer) => {
      if (!layer) return null;
      const entries = gazetteerEntries(layer, regionId);
      return { regionId, entries, tree: new KDTree(entries.map((e) => e.lon), entries.map((e) => e.lat)) };
    });
    cache.set(regionId, p);
    p.catch(() => cache.delete(regionId));
  }
  return p;
}

/** "1520 Broadway" for a point a few metres from that address, within `maxM`; null if none. */
export function nearestAddress(idx: PlaceIndex, lon: number, lat: number, maxM = 60): { name: string; distanceM: number } | null {
  const hit = idx.tree.nearest(lon, lat, 1, maxM, (i) => idx.entries[i].kind === "address")[0];
  return hit ? { name: idx.entries[hit[0]].name, distanceM: hit[1] } : null;
}

/** A short human label for a dropped pin: the nearest address, else the nearest named place. */
export function describePoint(idx: PlaceIndex, lon: number, lat: number, country?: string): string | null {
  const a = nearestAddress(idx, lon, lat, 45);
  if (a) return a.distanceM < 15 ? formatAddress(a.name, country) : `Near ${formatAddress(a.name, country)}`;
  const any = idx.tree.nearest(lon, lat, 1, 150, (i) => idx.entries[i].kind !== "street")[0];
  return any ? `Near ${idx.entries[any[0]].name}` : null;
}

export interface NearbyPlace extends GazEntry {
  distanceM: number;
}

/**
 * Places of a category nearest to a point (within `radiusM`), one per name so a station's
 * several platforms do not crowd out everything else.
 */
export function nearbyCategory(idx: PlaceIndex, cat: Category, lon: number, lat: number, limit = 20, radiusM = 1500): NearbyPlace[] {
  const seen = new Set<string>();
  const out: NearbyPlace[] = [];
  for (const [i, d] of idx.tree.within(lon, lat, radiusM, (i) => idx.entries[i].kind === "poi" && cat.match.test(idx.entries[i].detail ?? ""))) {
    const e = idx.entries[i];
    const key = e.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...e, distanceM: d });
    if (out.length >= limit) break;
  }
  return out;
}

/** "Library", "Bus stop": the category value of an OSM key=value in plain words. */
export function categoryLabel(detail: string | null): string | null {
  if (!detail || !detail.includes("=")) return null;
  const v = detail.split("=")[1].replace(/_/g, " ");
  const fix: Record<string, string> = { platform: "Transit stop", "stop position": "Transit stop", "subway entrance": "Subway entrance", fast_food: "Fast food", doctors: "Doctor" };
  const s = fix[v] ?? v;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Wheelchair access mapped for a named place: the `wheelchair=*` of the OpenStreetMap place
 * with the same name within `maxM` (gazetteer and map points come from the same OSM extract,
 * but a shop can be a node in one and a building in the other, hence the distance check).
 * Returns undefined when no matching place is found, null when it is found but untagged.
 */
export function mappedAccess(points: DecodedLayer | undefined, name: string, lon: number, lat: number, maxM = 60): "yes" | "limited" | "no" | null | undefined {
  if (!points || !name) return undefined;
  const target = norm(name);
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  let best: { d: number; w: unknown } | null = null;
  points.props.forEach((p, i) => {
    if (p.kind !== "place" || typeof p.name !== "string" || norm(p.name) !== target) return;
    const c = points.coords[i];
    const d = Math.hypot((c[0] - lon) * kx, (c[1] - lat) * 111_320);
    if (d <= maxM && (!best || d < best.d)) best = { d, w: p.wheelchair };
  });
  if (!best) return undefined;
  const w = (best as { w: unknown }).w;
  return w === "yes" || w === "designated" ? "yes" : w === "limited" ? "limited" : w === "no" ? "no" : null;
}
