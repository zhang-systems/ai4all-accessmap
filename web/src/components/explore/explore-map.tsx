"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, LayerSpecification, Map as MlMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { useSheetInset } from "@/components/app-shell";
import { addBuildingLabels, createBaseMap } from "@/lib/basemap";
import { DEFAULT_CRITERIA } from "@/lib/criteria";
import {
  C,
  coverageFill,
  crossingColor,
  kerbColor,
  pathColor,
  pathDashed,
  placeColor,
  psColor,
  rampColor,
  sidewalkColor,
  slopeColor,
  steepRamp,
  EVIDENCE_COLORS,
  type LayerKey,
  type PathColorMode,
} from "@/lib/explore-layers";
import type { DecodedLayer } from "@/lib/layers";
import { toGeoJson } from "@/lib/layers";
import { collectIssues, issuesGeoJson } from "@/lib/issues";
import { statusExpression } from "@/lib/map-style";
import type { RegionMeta } from "@/lib/regions";

export type LoadedLayers = Partial<Record<string, DecodedLayer>>;

export interface ExploreMapProps {
  regions: RegionMeta[];
  region: RegionMeta | null;
  data: LoadedLayers;
  pmrGeoJson: GeoJSON.FeatureCollection | null;
  enabled: Set<LayerKey>;
  pathColorMode: PathColorMode;
  selection: { layer: LayerKey; index: number } | null;
  circles: Array<{ id: "a" | "b" | "live"; center: [number, number]; radiusM: number }>;
  /** "inspect" selects features; "place" sets the analysis centre on click. */
  clickMode: "inspect" | "place";
  onSelect: (sel: { layer: LayerKey; index: number } | null) => void;
  onPlace: (lonLat: [number, number]) => void;
  onRegionClick: (id: string) => void;
  onMoveEnd: (center: [number, number], zoom: number) => void;
  flyTo: { center: [number, number]; zoom?: number; bounds?: [[number, number], [number, number]]; key: number } | null;
  /** Candidate paths of a trip (workspace directions). The selected one is drawn on top. */
  routes?: Array<{ id: string; coords: number[][]; selected: boolean }>;
  /** Points of interest along the selected path (stairs, unknown crossings, steep stretches...). */
  notes?: Array<{ kind: string; lon: number; lat: number }>;
  /** Show clustered problems at city zoom (default true; directions hide them to keep the route legible). */
  showClusters?: boolean;
  /** Estimated slope of the pedestrian network (graph edges with a grade). */
  slope?: GeoJSON.FeatureCollection | null;
  /** Results of a nearby category search. */
  results?: Array<{ lon: number; lat: number }>;
  /** One highlighted point (elevation-profile hover, a focused note). */
  hover?: [number, number] | null;
  /** Place, start and destination pins. */
  pins?: Array<{ id: "place" | "from" | "to" | "me"; lon: number; lat: number; label: string }>;
  /** Camera when the map is created (otherwise the region, otherwise the world). */
  initial?: { center: [number, number]; zoom: number };
  /** Click on the map where there is no feature (inspect mode). */
  onEmptyClick?: (lonLat: [number, number]) => void;
  /** Space covered by floating panels (px), so the camera centres on the visible map. */
  padding?: { top: number; right: number; bottom: number; left: number };
  onRouteClick?: (id: string) => void;
  /** Start and destination pins can be dragged; called with the new position when dropped. */
  onPinDrag?: (id: "from" | "to", lonLat: [number, number]) => void;
  /** Right-click, or a long press on touch screens: a point and where on screen it was. */
  onContextMenu?: (lonLat: [number, number], at: { x: number; y: number }) => void;
  onMapReady?: (map: MlMap) => void;
  /** Pointer over a feature (desktop), with its properties and screen position; null when it leaves. */
  onFeatureHover?: (h: { layer: LayerKey; props: Record<string, unknown>; x: number; y: number } | null) => void;
  /** The person started moving the map (drag, pinch, wheel), not a programmatic camera move. */
  onUserMoveStart?: () => void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const PIN_PLACE = `<svg width="30" height="40" viewBox="0 0 30 40" aria-hidden="true"><path d="M15 39s13-13.2 13-23A13 13 0 0 0 2 16c0 9.8 13 23 13 23z" fill="#b93d0b" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15.5" r="5" fill="#fff"/></svg>`;
const PIN_ME = `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#1f5fad" fill-opacity=".18"/><circle cx="12" cy="12" r="6.5" fill="#1f5fad" stroke="#fff" stroke-width="2.5"/></svg>`;
const PIN_FROM = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="8" fill="#fff" stroke="#14201c" stroke-width="4"/></svg>`;

/** MapLibre layer id → (explorer layer key, source file). */
const INTERACTIVE: Record<string, LayerKey> = {
  "x-paths": "paths",
  "x-paths-dash": "paths",
  "x-sidewalks": "sidewalks",
  "x-sidewalks-dash": "sidewalks",
  "x-pmr": "pmr",
  "x-pmr-dash": "pmr",
  "x-crossings": "crossings",
  "x-kerbs": "kerbs",
  "x-barriers": "barriers",
  "x-places": "places",
  "x-entrances": "entrances",
  "x-evidence": "evidence",
  "x-weak": "weak",
  "x-ps": "ps",
  "x-ramps": "ramps",
  "x-ps-streets": "psStreets",
  "x-coverage": "coverage",
  "x-survey": "survey",
  "x-disagree": "disagree",
};

const SOURCE_OF: Record<LayerKey, string> = {
  slope: "slope",
  weak: "weak_links",
  evidence: "evidence",
  entrances: "osm_points",
  disagree: "disagreements",
  survey: "survey_targets",
  coverage: "coverage",
  paths: "osm_paths",
  crossings: "osm_points",
  kerbs: "osm_points",
  barriers: "osm_points",
  places: "osm_points",
  ps: "ps_labels",
  psStreets: "ps_streets",
  ramps: "ramps",
  sidewalks: "sidewalks",
  pmr: "pmr",
};

const lw = (base: number): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], 13, base * 0.4, 16, base, 19, base * 2.6];
const radius = (base: number): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], 13, base * 0.45, 16, base, 19, base * 2];
/** Zoom interpolation must be top-level in MapLibre, so data-driven sizes multiply inside each stop. */
const zoomScaled = (perZoom: [number, number, number], value: ExpressionSpecification): ExpressionSpecification => [
  "interpolate", ["linear"], ["zoom"], 13, ["*", perZoom[0], value], 16, ["*", perZoom[1], value], 19, ["*", perZoom[2], value],
];
const PS_SIZE: ExpressionSpecification = ["case", ["in", ["get", "label_type"], ["literal", ["NoCurbRamp", "Obstacle", "SurfaceProblem", "NoSidewalk"]]], ["+", 0.8, ["*", 0.25, ["coalesce", ["get", "severity"], 1]]], 1];
/** The pedestrian network is context at city zoom and detail at street zoom. */
const PATH_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 13, 0.3, 15, 0.55, 17, 0.9];
/** Below this zoom, documented problems are clustered and individual crossings are hidden. */
export const ISSUE_ZOOM = 15;
/** Problems read first, unknowns second, documented step-free crossings stay quiet. */
const CROSSING_RADIUS: ExpressionSpecification = [
  "interpolate", ["linear"], ["zoom"],
  15, ["match", ["get", "kerb_status"], "raised", 4.5, "step_free", 2.2, 3.2],
  17, ["match", ["get", "kerb_status"], "raised", 7, "step_free", 3.8, 5.2],
  19, ["match", ["get", "kerb_status"], "raised", 11, "step_free", 6.5, 8.5],
];
/** Trip paths: the selected one in the brand colour on a dark casing, alternatives muted. */
const ROUTE_MAIN = "#1f5fad";
const ROUTE_CASING = "#123d73";
const ROUTE_ALT = "#9fb6cf";
const PATH_KIND_WIDTH: ExpressionSpecification = ["match", ["get", "kind"], "sidewalk", 2.4, "crossing", 2.4, 1.6];

function circlePolygon(center: [number, number], radiusM: number): GeoJSON.Feature {
  const [lon, lat] = center;
  const pts: number[][] = [];
  const dLat = radiusM / 111_320;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * 2 * Math.PI;
    pts.push([lon + dLon * Math.cos(t), lat + dLat * Math.sin(t)]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [pts] } };
}

function regionOutlines(regions: RegionMeta[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: regions.map((r) => {
      const [w, s, e, n] = r.bbox;
      return {
        type: "Feature",
        properties: { id: r.id, name: `${r.city}: ${r.name}` },
        geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
      };
    }),
  };
}

const PMR_STATUS = statusExpression(DEFAULT_CRITERIA);

export function layerSpecs(): LayerSpecification[] {
  const kindFilter = (k: string): ExpressionSpecification => ["==", ["get", "kind"], k];
  return [
    { id: "x-region-fill", type: "fill", source: "regions", maxzoom: 13, paint: { "fill-color": C.brand, "fill-opacity": 0.04 } },
    { id: "x-region-line", type: "line", source: "regions", maxzoom: 13, paint: { "line-color": C.brand, "line-width": 1.5, "line-dasharray": [3, 2] } },
    { id: "x-coverage", type: "fill", source: "coverage", paint: { "fill-color": coverageFill, "fill-opacity": 0.72 } },
    { id: "x-coverage-line", type: "line", source: "coverage", paint: { "line-color": "#ffffff", "line-width": 0.8, "line-opacity": 0.9 } },
    { id: "x-ps-streets", type: "line", source: "ps_streets", paint: { "line-color": C.violet, "line-width": lw(7), "line-opacity": 0.28 } },
    { id: "x-sidewalks", type: "line", source: "sidewalks", filter: ["!=", ["get", "condition"], null], paint: { "line-color": sidewalkColor, "line-width": lw(3) } },
    { id: "x-sidewalks-dash", type: "line", source: "sidewalks", filter: ["==", ["get", "condition"], null], paint: { "line-color": C.unknown, "line-width": lw(2.5), "line-dasharray": [2, 1.5] } },
    { id: "x-pmr", type: "line", source: "pmr", filter: ["!=", PMR_STATUS, "unknown"], paint: { "line-color": ["match", PMR_STATUS, "meets", C.good, C.bad], "line-width": lw(2.6) } },
    { id: "x-pmr-dash", type: "line", source: "pmr", filter: ["==", PMR_STATUS, "unknown"], paint: { "line-color": C.unknown, "line-width": lw(2.2), "line-dasharray": [2, 1.5] } },
    { id: "x-paths", type: "line", source: "osm_paths", paint: { "line-color": C.ink2, "line-width": lw(2.2), "line-opacity": PATH_OPACITY } },
    { id: "x-paths-dash", type: "line", source: "osm_paths", paint: { "line-color": C.unknown, "line-width": lw(2.2), "line-dasharray": [1.6, 1.4], "line-opacity": PATH_OPACITY } },
    { id: "x-slope", type: "line", source: "slope", layout: { "line-cap": "round" }, paint: { "line-color": slopeColor, "line-width": lw(4) } },
    { id: "x-ramps", type: "circle", minzoom: 13.5, source: "ramps", paint: { "circle-radius": radius(4), "circle-color": rampColor, "circle-stroke-color": ["case", ["==", ["get", "presence"], "missing"], C.paper, C.bad], "circle-stroke-width": ["case", ["in", ["get", "condition"], ["literal", ["poor", "very_poor", "non_compliant"]]], 2, steepRamp, 2, ["==", ["get", "presence"], "missing"], 1.2, 0] } },
    { id: "x-kerbs", type: "circle", minzoom: 15, source: "osm_points", filter: kindFilter("kerb"), paint: { "circle-radius": radius(3), "circle-color": kerbColor, "circle-stroke-color": C.paper, "circle-stroke-width": 0.8 } },
    { id: "x-crossings", type: "circle", minzoom: ISSUE_ZOOM, source: "osm_points", filter: kindFilter("crossing"), paint: { "circle-radius": CROSSING_RADIUS, "circle-color": ["case", ["==", ["get", "kerb_status"], "undocumented"], C.paper, crossingColor], "circle-opacity": ["case", ["==", ["get", "kerb_status"], "step_free"], 0.8, 1], "circle-stroke-color": ["case", ["==", ["get", "kerb_status"], "undocumented"], C.unknown, C.paper], "circle-stroke-width": ["case", ["==", ["get", "kerb_status"], "undocumented"], 1.6, ["==", ["get", "kerb_status"], "raised"], 1.6, 0.8] } },
    { id: "x-barriers", type: "circle", minzoom: ISSUE_ZOOM, source: "osm_points", filter: kindFilter("barrier"), paint: { "circle-radius": radius(3.5), "circle-color": ["case", ["==", ["get", "wheelchair"], "no"], C.bad, C.ink], "circle-stroke-color": C.paper, "circle-stroke-width": 1 } },
    { id: "x-places", type: "circle", minzoom: 15, source: "osm_points", filter: ["all", kindFilter("place"), ["!=", ["get", "name"], null]], paint: { "circle-radius": radius(3.6), "circle-color": ["case", ["any", ["==", ["get", "wheelchair"], null], ["==", ["get", "wheelchair"], "limited"]], C.paper, placeColor], "circle-stroke-color": placeColor, "circle-stroke-width": ["case", ["==", ["get", "wheelchair"], null], 1.2, 1.8] } },
    { id: "x-entrances", type: "circle", minzoom: 15, source: "osm_points", filter: kindFilter("entrance"), paint: { "circle-radius": radius(4.2), "circle-color": ["match", ["to-string", ["get", "step_free"]], "true", C.good, "false", C.bad, C.paper], "circle-stroke-color": ["match", ["to-string", ["get", "step_free"]], "true", C.paper, "false", C.paper, C.unknown], "circle-stroke-width": 1.6 } },
    { id: "x-ps", type: "circle", minzoom: 13.5, source: "ps_labels", filter: ["!=", ["get", "validation"], "disputed"], paint: { "circle-radius": zoomScaled([1.44, 3.2, 6.4], PS_SIZE), "circle-color": ["case", ["==", ["get", "validation"], "unvalidated"], C.paper, psColor], "circle-stroke-color": ["case", ["==", ["get", "validation"], "unvalidated"], psColor, C.paper], "circle-stroke-width": 1.4 } },
    { id: "x-survey", type: "circle", source: "survey_targets", paint: { "circle-radius": ["interpolate", ["linear"], ["get", "trips_through"], 1, 6, 20, 11, 80, 18], "circle-color": C.violet, "circle-opacity": 0.85, "circle-stroke-color": C.paper, "circle-stroke-width": 2 } },
    { id: "x-evidence", type: "circle", source: "evidence", paint: { "circle-radius": radius(4.6), "circle-color": ["match", ["get", "status"], "agreeing", EVIDENCE_COLORS.agreeing, "single", EVIDENCE_COLORS.single, "conflicting", EVIDENCE_COLORS.conflicting, "outdated", EVIDENCE_COLORS.outdated, C.paper], "circle-stroke-color": ["match", ["get", "status"], "unknown", EVIDENCE_COLORS.unknown, C.paper], "circle-stroke-width": ["match", ["get", "status"], "unknown", 1.8, 1] } },
    { id: "x-weak", type: "circle", source: "weak_links", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, ["interpolate", ["linear"], ["get", "metres"], 0, 3, 2000, 7], 17, ["interpolate", ["linear"], ["get", "metres"], 0, 6, 2000, 14]], "circle-color": ["match", ["get", "role"], "fix", C.bad, C.ink], "circle-opacity": 0.9, "circle-stroke-color": C.paper, "circle-stroke-width": 1.5 } },
    { id: "x-disagree", type: "circle", source: "disagreements", paint: { "circle-radius": radius(6), "circle-color": C.paper, "circle-stroke-color": C.ink, "circle-stroke-width": 2.6 } },
    { id: "w-route-alt-casing", type: "line", source: "routes", filter: ["!", ["get", "selected"]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 13, 5, 17, 11] } },
    { id: "w-route-alt", type: "line", source: "routes", filter: ["!", ["get", "selected"]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_ALT, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 3, 17, 7] } },
    { id: "w-route-casing", type: "line", source: "routes", filter: ["get", "selected"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_CASING, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 6, 17, 13] } },
    { id: "w-route", type: "line", source: "routes", filter: ["get", "selected"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_MAIN, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 4, 17, 9] } },
    { id: "w-notes", type: "circle", source: "notes", minzoom: 13.5, paint: { "circle-radius": radius(5.5), "circle-color": ["match", ["get", "kind"], "unknown_crossing", C.paper, "steep", "#e5953d", "no_sidewalk", C.unknown, C.bad], "circle-stroke-color": ["match", ["get", "kind"], "unknown_crossing", C.ink, C.paper], "circle-stroke-width": 2 } },
    { id: "w-results", type: "circle", source: "results", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 5, 17, 8], "circle-color": C.brand, "circle-stroke-color": C.paper, "circle-stroke-width": 2 } },
    { id: "w-hover", type: "circle", source: "hover", paint: { "circle-radius": 8, "circle-color": "#ffc83d", "circle-stroke-color": C.ink, "circle-stroke-width": 2.5 } },
    { id: "x-issues-cluster", type: "circle", source: "issues", maxzoom: ISSUE_ZOOM, filter: ["has", "point_count"], paint: { "circle-color": C.bad, "circle-opacity": 0.88, "circle-radius": ["step", ["get", "point_count"], 9, 5, 12, 20, 15, 60, 19], "circle-stroke-color": C.paper, "circle-stroke-width": 2 } },
    { id: "x-issues-point", type: "circle", source: "issues", maxzoom: ISSUE_ZOOM, filter: ["!", ["has", "point_count"]], paint: { "circle-color": C.bad, "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3, 15, 5], "circle-stroke-color": C.paper, "circle-stroke-width": 1.5 } },
    { id: "x-circle-fill", type: "fill", source: "circles", filter: ["!=", ["get", "id"], "live"], paint: { "fill-color": ["match", ["get", "id"], "a", C.brand, C.violet], "fill-opacity": 0.07 } },
    { id: "x-circle-line", type: "line", source: "circles", paint: { "line-color": ["match", ["get", "id"], "a", C.brand, "live", C.ink3, C.violet], "line-width": ["match", ["get", "id"], "live", 1.2, 2], "line-dasharray": [2, 1] } },
    { id: "x-sel-line", type: "line", source: "selection", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#ffc83d", "line-width": lw(7), "line-opacity": 0.95 } },
    { id: "x-sel-line-core", type: "line", source: "selection", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": C.ink, "line-width": lw(2) } },
    { id: "x-sel-point", type: "circle", source: "selection", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": radius(9), "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": C.ink, "circle-stroke-width": 2.5 } },
  ];
}

const VISIBILITY: Record<string, LayerKey | "always"> = {
  "x-region-fill": "always",
  "x-region-line": "always",
  "x-coverage": "coverage",
  "x-coverage-line": "coverage",
  "x-ps-streets": "psStreets",
  "x-sidewalks": "sidewalks",
  "x-sidewalks-dash": "sidewalks",
  "x-pmr": "pmr",
  "x-pmr-dash": "pmr",
  "x-paths": "paths",
  "x-paths-dash": "paths",
  "x-slope": "slope",
  "x-ramps": "ramps",
  "x-kerbs": "kerbs",
  "x-crossings": "crossings",
  "x-barriers": "barriers",
  "x-issues-cluster": "crossings",
  "x-issues-point": "crossings",
  "x-issues-count": "crossings",
  "x-places": "places",
  "x-entrances": "entrances",
  "x-evidence": "evidence",
  "x-weak": "weak",
  "x-ps": "ps",
  "x-survey": "survey",
  "x-disagree": "disagree",
};

const SOURCES = ["slope", "results", "issues", "routes", "notes", "hover", "regions", "weak_links", "evidence", "disagreements", "survey_targets", "coverage", "ps_streets", "sidewalks", "pmr", "osm_paths", "ramps", "osm_points", "ps_labels", "circles", "selection"];

export function ExploreMap(props: ExploreMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const latest = useRef(props);
  const geo = useRef<Record<string, GeoJSON.FeatureCollection>>({});
  const [ready, setReady] = useState(false);
  const sheetInset = useSheetInset();
  const pad = props.padding;
  useEffect(() => {
    // Keep the camera's focus on the part of the map not covered by panels or the mobile sheet.
    const h = mapRef.current?.getContainer().clientHeight ?? 0;
    const bottom = Math.min(Math.max(sheetInset, pad?.bottom ?? 0), h * 0.7);
    mapRef.current?.setPadding({ top: pad?.top ?? 0, left: pad?.left ?? 0, right: pad?.right ?? 0, bottom });
  }, [ready, sheetInset, pad?.top, pad?.left, pad?.right, pad?.bottom]);
  const [basemapFailed, setBasemapFailed] = useState(false);

  useEffect(() => {
    latest.current = props;
  });

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let handle: MlMap | null = null;
    const p = latest.current;
    const start = p.initial ? { center: p.initial.center, zoom: p.initial.zoom } : p.region ? { bounds: [[p.region.bbox[0], p.region.bbox[1]], [p.region.bbox[2], p.region.bbox[3]]] as [[number, number], [number, number]] } : { center: [-40, 45] as [number, number], zoom: 2 };
    createBaseMap(
      container.current!,
      { ...start, maxZoom: 20, minZoom: 1.5 },
      (map) => {
        mapRef.current = map;
        addBuildingLabels(map); // before the data layers, so they draw on top
        for (const id of SOURCES)
          if (!map.getSource(id))
            map.addSource(id, id === "issues" ? { type: "geojson", data: geo.current[id] ?? EMPTY, cluster: true, clusterRadius: 44, clusterMaxZoom: ISSUE_ZOOM - 1 } : { type: "geojson", data: geo.current[id] ?? EMPTY });
        for (const spec of layerSpecs()) if (!map.getLayer(spec.id)) map.addLayer(spec);
        addClusterCounts(map);
        setReady(true);
      },
      () => setBasemapFailed(true),
    ).then(({ map }) => {
      if (cancelled) {
        map.remove();
        return;
      }
      handle = map;
      mapRef.current = map;
      // Development-only handle for browser-automation checks of the camera.
      if (process.env.NODE_ENV !== "production") (window as unknown as { __amMap?: MlMap }).__amMap = map;
      map.on("click", (e: MapMouseEvent) => {
        const cur = latest.current;
        if (cur.clickMode === "place") {
          cur.onPlace([e.lngLat.lng, e.lngLat.lat]);
          return;
        }
        const routeHit = map.getLayer("w-route-alt") ? map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ["w-route-alt"] })[0] : undefined;
        if (routeHit && cur.onRouteClick) {
          cur.onRouteClick(String(routeHit.properties?.id));
          return;
        }
        const near: [[number, number], [number, number]] = [
          [e.point.x - 8, e.point.y - 8],
          [e.point.x + 8, e.point.y + 8],
        ];
        const cluster = map.getLayer("x-issues-cluster") ? map.queryRenderedFeatures(near, { layers: ["x-issues-cluster"] })[0] : undefined;
        if (cluster) {
          const src = map.getSource("issues") as GeoJSONSource;
          src.getClusterExpansionZoom(Number(cluster.properties?.cluster_id)).then((z) => {
            const g = cluster.geometry as GeoJSON.Point;
            map.easeTo({ center: g.coordinates as [number, number], zoom: Math.max(z, map.getZoom() + 1), duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600 });
          });
          return;
        }
        const single = map.getLayer("x-issues-point") ? map.queryRenderedFeatures(near, { layers: ["x-issues-point"] })[0] : undefined;
        if (single) {
          cur.onSelect({ layer: single.properties?.l as LayerKey, index: Number(single.properties?.i) });
          return;
        }
        const pad = 6;
        const box: [[number, number], [number, number]] = [
          [e.point.x - pad, e.point.y - pad],
          [e.point.x + pad, e.point.y + pad],
        ];
        const ids = Object.keys(INTERACTIVE).filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
        const hits = map.queryRenderedFeatures(box, { layers: ids });
        // Points before lines before areas.
        const order = (id: string) => (id.startsWith("x-coverage") ? 3 : id.includes("paths") || id.includes("sidewalks") || id.includes("pmr") || id.includes("streets") ? 2 : 1);
        hits.sort((a, b) => order(a.layer.id) - order(b.layer.id));
        const hit = hits[0];
        if (hit) {
          cur.onSelect({ layer: INTERACTIVE[hit.layer.id], index: Number(hit.properties?._i ?? hit.id) });
          return;
        }
        const regionHit = map.queryRenderedFeatures(e.point, { layers: ["x-region-fill"] })[0];
        if (regionHit && regionHit.properties?.id !== cur.region?.id) cur.onRegionClick(String(regionHit.properties?.id));
        else {
          cur.onSelect(null);
          cur.onEmptyClick?.([e.lngLat.lng, e.lngLat.lat]);
        }
      });
      map.on("contextmenu", (e: MapMouseEvent) => {
        e.preventDefault();
        latest.current.onContextMenu?.([e.lngLat.lng, e.lngLat.lat], { x: e.point.x, y: e.point.y });
      });
      // Long press (touch): no built-in event, so time a still single-finger touch.
      let press: number | null = null;
      const cancelPress = () => {
        if (press !== null) window.clearTimeout(press);
        press = null;
      };
      map.on("touchstart", (e) => {
        cancelPress();
        if (e.points.length !== 1) return;
        const { lngLat, point } = e;
        press = window.setTimeout(() => {
          press = null;
          latest.current.onContextMenu?.([lngLat.lng, lngLat.lat], { x: point.x, y: point.y });
        }, 550);
      });
      map.on("touchmove", cancelPress);
      map.on("touchend", cancelPress);
      map.on("movestart", (e) => {
        cancelPress();
        if ((e as { originalEvent?: Event }).originalEvent) latest.current.onUserMoveStart?.();
      });
      map.on("moveend", () => {
        const c = map.getCenter();
        latest.current.onMoveEnd([c.lng, c.lat], map.getZoom());
      });
      latest.current.onMapReady?.(map);
      // Hover labels: one query per animation frame at most.
      let hoverFrame = 0;
      map.on("mousemove", (e: MapMouseEvent) => {
        if (!latest.current.onFeatureHover || hoverFrame) return;
        hoverFrame = requestAnimationFrame(() => {
          hoverFrame = 0;
          const ids = Object.keys(INTERACTIVE).filter((id) => !id.startsWith("x-coverage") && map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none");
          const hit = map.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], { layers: ids })[0];
          latest.current.onFeatureHover?.(hit ? { layer: INTERACTIVE[hit.layer.id], props: hit.properties ?? {}, x: e.point.x, y: e.point.y } : null);
        });
      });
      map.on("mouseout", () => latest.current.onFeatureHover?.(null));
      for (const id of [...Object.keys(INTERACTIVE), "w-route-alt", "x-issues-cluster", "x-issues-point"]) {
        map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
      }
    });
    return () => {
      cancelled = true;
      handle?.remove();
      mapRef.current = null;
    };
  }, []);

  const setData = (id: string, data: GeoJSON.FeatureCollection) => {
    geo.current[id] = data;
    (mapRef.current?.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  };

  // Region outlines.
  useEffect(() => {
    if (ready) setData("regions", regionOutlines(props.regions));
  }, [ready, props.regions]);

  // Region buttons: HTML markers (keyboard-accessible) that make the study areas findable at
  // world and city zoom; hidden once zoomed in close enough to see the outlines.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let cancelled = false;
    const markers: Array<{ remove: () => void }> = [];
    import("maplibre-gl").then((ml) => {
      if (cancelled) return;
      const mk = (label: string, aria: string, at: [number, number], onClick: () => void, anchor: "center" | "top" | "bottom" = "center") => {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "rounded-full border-2 border-white bg-ink px-3 py-1 text-xs font-bold text-white shadow-lg hover:bg-brand-strong";
        el.textContent = label;
        el.setAttribute("aria-label", aria);
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onClick();
        });
        markers.push(new ml.Marker({ element: el, anchor }).setLngLat(at).addTo(map));
        return el;
      };
      // One button per city when zoomed out (cities with several areas would overlap)...
      const cities = new Map<string, RegionMeta[]>();
      for (const r of props.regions) cities.set(r.city, [...(cities.get(r.city) ?? []), r]);
      const cityEls0 = [...cities.entries()].map(([city, rs]) => {
        const at: [number, number] = [rs.reduce((a, r) => a + r.center[0], 0) / rs.length, rs.reduce((a, r) => a + r.center[1], 0) / rs.length];
        return { city, at, rs };
      });
      // Nearby cities (e.g. New York and Washington) would overlap at world zoom: put the
      // northern label above its point and the southern one below.
      const near = (p: [number, number], q: [number, number]) => Math.abs(p[0] - q[0]) < 10 && Math.abs(p[1] - q[1]) < 8;
      const cityEls = cityEls0.map(({ city, at, rs }) => {
        const others = cityEls0.filter((c) => c.city !== city && near(c.at, at));
        const anchor = !others.length ? "center" : others.some((c) => c.at[1] < at[1]) ? "bottom" : "top";
        return mk(city, `Open ${city}`, at, () => latest.current.onRegionClick(rs[0].id), anchor);
      });
      // ...and one per study area at city zoom.
      const regionEls = props.regions.map((r) => mk(r.name, `Open ${r.city}: ${r.name}`, r.center, () => latest.current.onRegionClick(r.id)));
      const sync = () => {
        const z = map.getZoom();
        for (const el of cityEls) el.style.display = z < 7.5 ? "" : "none";
        for (const el of regionEls) el.style.display = z >= 7.5 && z < 12.5 ? "" : "none";
      };
      sync();
      map.on("zoom", sync);
      markers.push({ remove: () => map.off("zoom", sync) });
    });
    return () => {
      cancelled = true;
      for (const m of markers) m.remove();
    };
  }, [ready, props.regions]);

  // Region data. Layers arrive one by one, so only re-upload sources whose data changed.
  const uploaded = useRef(new Map<string, DecodedLayer | null>());
  useEffect(() => {
    if (!ready) return;
    const d = props.data;
    if (uploaded.current.get("osm_points") !== (d.osm_points ?? null) || uploaded.current.get("osm_paths") !== (d.osm_paths ?? null))
      setData("issues", issuesGeoJson(collectIssues({ osm_points: d.osm_points, osm_paths: d.osm_paths })));
    for (const id of ["coverage", "osm_paths", "osm_points", "ps_labels", "ps_streets", "ramps", "sidewalks", "survey_targets", "disagreements", "evidence", "weak_links"]) {
      const layer = d[id] ?? null;
      if (uploaded.current.has(id) && uploaded.current.get(id) === layer) continue;
      uploaded.current.set(id, layer);
      setData(id, layer ? toGeoJsonCached(layer) : EMPTY);
    }
  }, [ready, props.data]);

  useEffect(() => {
    if (ready) setData("pmr", props.pmrGeoJson ?? EMPTY);
  }, [ready, props.pmrGeoJson]);

  // Visibility and path colouring.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const [id, key] of Object.entries(VISIBILITY)) {
      if (!map.getLayer(id)) continue; // optional layers (e.g. cluster counts need basemap glyphs)
      const on = (key === "always" || props.enabled.has(key)) && !(id.startsWith("x-issues") && props.showClusters === false);
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    }
    const mode = props.pathColorMode;
    const dashed = pathDashed(mode);
    map.setFilter("x-paths", ["!", dashed] as FilterSpecification);
    map.setFilter("x-paths-dash", dashed as FilterSpecification);
    map.setPaintProperty("x-paths", "line-color", pathColor(mode));
    map.setPaintProperty("x-paths-dash", "line-color", mode === "kind" ? C.bad : C.unknown);
    map.setPaintProperty("x-paths", "line-width", mode === "kind" ? zoomScaled([0.4, 1, 2.6], PATH_KIND_WIDTH) : lw(2.6));
  }, [ready, props.enabled, props.pathColorMode, props.showClusters]);

  // Selection highlight.
  useEffect(() => {
    if (!ready) return;
    const sel = props.selection;
    const src = sel ? (sel.layer === "pmr" ? props.pmrGeoJson : props.data[SOURCE_OF[sel.layer]] ? toGeoJsonCached(props.data[SOURCE_OF[sel.layer]]!) : null) : null;
    const f = sel && src ? src.features[sel.index] : null;
    setData("selection", f ? { type: "FeatureCollection", features: [f.geometry.type === "Polygon" ? { ...f, geometry: { type: "LineString", coordinates: (f.geometry as GeoJSON.Polygon).coordinates[0] } } : f] } : EMPTY);
  }, [ready, props.selection, props.data, props.pmrGeoJson]);

  // Analysis circles.
  useEffect(() => {
    if (!ready) return;
    setData("circles", {
      type: "FeatureCollection",
      features: props.circles.map((c) => ({ ...circlePolygon(c.center, c.radiusM), properties: { id: c.id } })),
    });
  }, [ready, props.circles]);

  // Trip paths, notes along the selected one, and the highlighted point.
  useEffect(() => {
    if (!ready) return;
    const routes = [...(props.routes ?? [])].sort((x, y) => Number(x.selected) - Number(y.selected));
    setData("routes", { type: "FeatureCollection", features: routes.map((r) => ({ type: "Feature", properties: { id: r.id, selected: r.selected }, geometry: { type: "LineString", coordinates: r.coords } })) });
  }, [ready, props.routes]);
  useEffect(() => {
    if (!ready) return;
    setData("notes", { type: "FeatureCollection", features: (props.notes ?? []).map((n) => ({ type: "Feature", properties: { kind: n.kind }, geometry: { type: "Point", coordinates: [n.lon, n.lat] } })) });
  }, [ready, props.notes]);
  useEffect(() => {
    if (!ready) return;
    setData("slope", props.slope ?? EMPTY);
  }, [ready, props.slope]);
  useEffect(() => {
    if (!ready) return;
    setData("results", { type: "FeatureCollection", features: (props.results ?? []).map((r, i) => ({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [r.lon, r.lat] } })) });
  }, [ready, props.results]);
  useEffect(() => {
    if (!ready) return;
    const h = props.hover;
    setData("hover", h ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: h } }] } : EMPTY);
  }, [ready, props.hover]);

  // Pins: HTML markers so they read as places, not data.
  const pinKey = JSON.stringify(props.pins ?? []);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const pins = JSON.parse(pinKey) as NonNullable<ExploreMapProps["pins"]>;
    let cancelled = false;
    const markers: Array<{ remove: () => void }> = [];
    import("maplibre-gl").then((ml) => {
      if (cancelled) return;
      for (const p of pins) {
        const el = document.createElement("div");
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", p.label);
        el.innerHTML = p.id === "from" ? PIN_FROM : p.id === "me" ? PIN_ME : PIN_PLACE;
        const draggable = (p.id === "from" || p.id === "to") && !!latest.current.onPinDrag;
        el.style.pointerEvents = draggable ? "auto" : "none";
        if (draggable) {
          el.style.cursor = "grab";
          el.title = "Drag to move";
        }
        const marker = new ml.Marker({ element: el, anchor: p.id === "from" || p.id === "me" ? "center" : "bottom", draggable }).setLngLat([p.lon, p.lat]).addTo(map);
        if (draggable)
          marker.on("dragend", () => {
            const ll = marker.getLngLat();
            latest.current.onPinDrag?.(p.id as "from" | "to", [ll.lng, ll.lat]);
          });
        markers.push(marker);
      }
    });
    return () => {
      cancelled = true;
      for (const m of markers) m.remove();
    };
  }, [ready, pinKey]);

  // Camera.
  useEffect(() => {
    const map = mapRef.current;
    const t = props.flyTo;
    if (!ready || !map || !t) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (t.bounds) map.fitBounds(t.bounds, { padding: 48, maxZoom: 17.5, duration: reduce ? 0 : 900 });
    else map.flyTo({ center: t.center, zoom: t.zoom ?? 17, duration: reduce ? 0 : 900 });
  }, [ready, props.flyTo]);

  // Click mode cursor.
  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = props.clickMode === "place" ? "crosshair" : "";
  }, [props.clickMode, ready]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" role="region" aria-label="Map of accessibility infrastructure. Use the panel to search, choose layers and analyse an area." />
      {basemapFailed && (
        <p className="absolute bottom-10 left-3 rounded-md bg-surface/95 px-3 py-2 text-xs text-ink-2 shadow">
          Basemap unavailable; data layers are still shown.
        </p>
      )}
    </div>
  );
}

/** Cluster counts as text, only when the basemap provides glyphs (the offline fallback style has none). */
function addClusterCounts(map: MlMap) {
  const style = map.getStyle();
  if (!style.glyphs || map.getLayer("x-issues-count")) return;
  const font = style.layers.map((l) => (l.type === "symbol" ? (l.layout?.["text-font"] as string[] | undefined) : undefined)).find((f) => Array.isArray(f)) ?? ["Noto Sans Regular"];
  map.addLayer(
    { id: "x-issues-count", type: "symbol", source: "issues", maxzoom: ISSUE_ZOOM, filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": font, "text-size": 11, "text-allow-overlap": true }, paint: { "text-color": "#ffffff" } },
    "x-circle-fill",
  );
}

const geoCache = new WeakMap<DecodedLayer, GeoJSON.FeatureCollection>();
function toGeoJsonCached(layer: DecodedLayer): GeoJSON.FeatureCollection {
  let g = geoCache.get(layer);
  if (!g) {
    g = toGeoJson(layer, layer.layer === "coverage");
    geoCache.set(layer, g);
  }
  return g;
}
