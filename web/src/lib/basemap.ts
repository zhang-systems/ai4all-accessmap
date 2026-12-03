/**
 * Shared MapLibre setup: dynamic import (keeps prerendering working), the
 * self-hosted worker, a quiet basemap, and a plain fallback style if the
 * basemap cannot be fetched (offline, blocked, rate-limited).
 */
import type { ExpressionSpecification, LayerSpecification, Map as MlMap, MapOptions, StyleSpecification } from "maplibre-gl";

export const BASEMAP_URL = "https://tiles.openfreemap.org/styles/positron";
export const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#eeebe3" } }],
};

export type MapLibreModule = typeof import("maplibre-gl");

export interface BaseMapHandle {
  map: MlMap;
  maplibregl: MapLibreModule;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Hide basemap clutter so data layers read first. */
export function quietBasemap(map: MlMap): void {
  for (const layer of map.getStyle().layers) {
    if (/shield|poi|aeroway|housenum|transit/i.test(layer.id)) {
      map.setLayoutProperty(layer.id, "visibility", "none");
    } else if (layer.type === "line" && /road|highway|street|motorway|trunk|primary|secondary/i.test(layer.id)) {
      map.setPaintProperty(layer.id, "line-opacity", 0.55);
    }
  }
}

/** The basemap's vector source (OpenMapTiles schema); absent in the fallback style. */
export const BASEMAP_SOURCE = "openmaptiles";

/** Basemap text in the same expression the basemap uses for street names. */
const BASEMAP_NAME: ExpressionSpecification = ["coalesce", ["get", "name_en"], ["get", "name"]];

/**
 * Labels for buildings, drawn from the basemap's own tiles: the names of mapped
 * places (shops, schools, libraries, hospitals...) on their building from street
 * zoom, and house numbers when zoomed in further. Bus stops are left out (they
 * are not buildings). Kept quiet and grey so AccessMap's data reads first.
 */
export function buildingLabelSpecs(font: string[] = ["Noto Sans Regular"]): LayerSpecification[] {
  return [
    {
      id: "bm-building-name",
      type: "symbol",
      source: BASEMAP_SOURCE,
      "source-layer": "poi",
      minzoom: 16,
      filter: ["all", ["has", "name"], ["!=", ["get", "class"], "bus"]],
      layout: {
        "text-field": BASEMAP_NAME,
        "text-font": font,
        "text-size": ["interpolate", ["linear"], ["zoom"], 16, 10.5, 19, 12.5],
        "text-max-width": 8,
        "text-padding": 4,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 100],
      },
      paint: { "text-color": "#5b5b57", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
    },
    {
      id: "bm-building-number",
      type: "symbol",
      source: BASEMAP_SOURCE,
      "source-layer": "housenumber",
      minzoom: 17.5,
      layout: {
        "text-field": ["to-string", ["get", "housenumber"]],
        "text-font": font,
        "text-size": 9.5,
        "text-padding": 2,
      },
      paint: { "text-color": "#9a9a94", "text-halo-color": "#ffffff", "text-halo-width": 1 },
    },
  ];
}

/** Add building labels under any layers added later; a no-op on the fallback style (no tiles, no glyphs). */
export function addBuildingLabels(map: MlMap): void {
  const style = map.getStyle();
  if (!style.glyphs || !map.getSource(BASEMAP_SOURCE)) return;
  // The basemap's upright font (its first symbol layer is the italic water label).
  const font = style.layers
    .map((l) => (l.type === "symbol" ? (l.layout?.["text-font"] as string[] | undefined) : undefined))
    .find((f) => Array.isArray(f) && f.some((name) => /regular/i.test(name)));
  for (const spec of buildingLabelSpecs(font)) if (!map.getLayer(spec.id)) map.addLayer(spec);
}

let stylePromise: Promise<StyleSpecification | null> | null = null;

/** Fetch the basemap style once per page; null if it is unreachable within 10 s. */
function loadBasemapStyle(): Promise<StyleSpecification | null> {
  if (!stylePromise) {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 10000);
    stylePromise = fetch(BASEMAP_URL, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<StyleSpecification>) : null))
      .catch(() => null)
      .finally(() => window.clearTimeout(timer));
    stylePromise.then((s) => {
      if (!s) stylePromise = null; // allow a retry on the next map
    });
  }
  return stylePromise;
}

/**
 * Create a map. `onStyle` runs after every style load (including the
 * fallback), so it must (re-)add sources and layers idempotently.
 */
export async function createBaseMap(
  container: HTMLElement,
  options: Omit<MapOptions, "container" | "style">,
  onStyle: (map: MlMap) => void,
  onBasemapFailed: () => void,
): Promise<BaseMapHandle> {
  const maplibregl = await import("maplibre-gl");
  // Served from public/vendor (see scripts/copy-maplibre-worker.mjs).
  maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
  const style = await loadBasemapStyle();
  if (!style) onBasemapFailed();
  const map = new maplibregl.Map({
    container,
    style: style ?? FALLBACK_STYLE,
    attributionControl: { compact: true },
    fadeDuration: prefersReducedMotion() ? 0 : 300,
    ...options,
  });
  map.on("style.load", () => {
    quietBasemap(map);
    onStyle(map);
  });
  return { map, maplibregl };
}
