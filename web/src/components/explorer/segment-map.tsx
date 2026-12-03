"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type { ExpressionSpecification, Map as MlMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { createBaseMap, cssVar as css } from "@/lib/basemap";

import { widthQuality, type Criteria, type Status } from "@/lib/criteria";
import type { SegmentStore, StopsFile } from "@/lib/data";
import { changeExpression, emphasisWidth, filterExpression, type SegmentFilter } from "@/lib/map-style";
import { PRESETS } from "@/lib/criteria";

const V1_CRITERIA = PRESETS.find((p) => p.id === "accessmap_v1")!.criteria;
const QUALITY_CODE = { measured: 0, assumed: 1, imputed: 2, missing: 3 } as const;


const lineWidth = (scale = 1): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  12,
  0.5 * scale,
  15,
  1.6 * scale,
  18,
  3.6 * scale,
];

export function buildGeoJson(store: SegmentStore): GeoJSON.FeatureCollection {
  const pathIndex = new Map(store.meta.path_types.map((p, i) => [p, i]));
  return {
    type: "FeatureCollection",
    features: store.segments.map((s, i) => {
      const c = store.coords[i];
      const line: number[][] = [];
      for (let j = 0; j < c.length; j += 2) line.push([c[j], c[j + 1]]);
      return {
        type: "Feature",
        id: i,
        geometry: { type: "LineString", coordinates: line },
        properties: {
          id: i,
          w: s.width ?? -1,
          f: s.widthFill ?? -1,
          x: s.isCrossing ? 1 : 0,
          c: s.curb ?? -1,
          d: s.district,
          p: pathIndex.get(s.pathType) ?? -1,
          q: QUALITY_CODE[widthQuality(s.widthFill)],
        },
      };
    }),
  };
}

export interface SegmentMapProps {
  store: SegmentStore;
  stops: StopsFile;
  criteria: Criteria;
  filter: SegmentFilter;
  colorBy: "status" | "evidence" | "change";
  selected: number | null;
  onSelect: (id: number | null) => void;
  /** Changing this key re-fits the view to `fitBounds`. */
  fitKey: string;
  fitBounds: [[number, number], [number, number]];
  showStops: boolean;
}

const STATUS_LAYERS: Array<{ id: string; status: Status }> = [
  { id: "seg-meets", status: "meets" },
  { id: "seg-unknown", status: "unknown" },
  { id: "seg-fails", status: "fails" },
];

export function SegmentMap(props: SegmentMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [basemapFailed, setBasemapFailed] = useState(false);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // Create the map once.
  useEffect(() => {
    let disposed = false;
    let map: MlMap | null = null;
    (async () => {
      if (!container.current) return;
      const data = buildGeoJson(latest.current.store);
      const stopsGeo: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: latest.current.stops.stops.map((s, i) => ({
          type: "Feature",
          id: i,
          geometry: { type: "Point", coordinates: [s.lon, s.lat] },
          properties: { name: s.name, wa: s.wheelchair_accessible, d: s.district },
        })),
      };
      const handle = await createBaseMap(
        container.current,
        { bounds: latest.current.fitBounds, fitBoundsOptions: { padding: 32 } },
        (m) => addDataLayers(m, data, stopsGeo),
        () => setBasemapFailed(true),
      );
      const created = handle.map;
      if (disposed) {
        created.remove();
        return;
      }
      map = created;
      mapRef.current = created;
      created.addControl(new handle.maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      created.addControl(new handle.maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

      function addDataLayers(m: MlMap, data: GeoJSON.FeatureCollection, stopsGeo: GeoJSON.FeatureCollection) {
        if (!m.getSource("segments")) m.addSource("segments", { type: "geojson", data, promoteId: "id" });
        if (!m.getSource("stops")) m.addSource("stops", { type: "geojson", data: stopsGeo });
        const before = m.getStyle().layers.find((l) => l.type === "symbol")?.id;

        m.addLayer(
          {
            id: "seg-evidence",
            type: "line",
            source: "segments",
            layout: { visibility: "none", "line-cap": "round" },
            paint: {
              "line-width": lineWidth(1.2),
              "line-color": [
                "match",
                ["get", "q"],
                0,
                css("--color-brand"),
                1,
                "#a39e8f",
                2,
                css("--color-fails"),
                "#5d636b",
              ],
            },
          },
          before,
        );
        m.addLayer(
          {
            id: "seg-change",
            type: "line",
            source: "segments",
            layout: { visibility: "none", "line-cap": "round" },
            paint: { "line-width": lineWidth(1), "line-color": "#c9c4b6" },
          },
          before,
        );
        for (const { id, status } of STATUS_LAYERS) {
          m.addLayer(
            {
              id,
              type: "line",
              source: "segments",
              layout: { "line-cap": status === "unknown" ? "butt" : "round" },
              paint: {
                "line-width": lineWidth(status === "fails" ? 1.4 : 1),
                "line-color":
                  status === "meets"
                    ? css("--color-meets")
                    : status === "fails"
                      ? css("--color-fails")
                      : css("--color-unknown-map"),
                ...(status === "unknown" ? { "line-dasharray": [1.5, 1.2] } : {}),
              },
            },
            before,
          );
        }
        m.addLayer({
          id: "seg-selected-casing",
          type: "line",
          source: "segments",
          filter: ["==", ["get", "id"], -1],
          paint: { "line-width": lineWidth(4), "line-color": "#14201c" },
        });
        m.addLayer({
          id: "seg-selected",
          type: "line",
          source: "segments",
          filter: ["==", ["get", "id"], -1],
          paint: { "line-width": lineWidth(2.2), "line-color": css("--color-focus") },
        });
        m.addLayer({
          id: "stops",
          type: "circle",
          source: "stops",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3, 17, 7],
            "circle-color": [
              "match",
              ["get", "wa"],
              "Yes",
              css("--color-meets"),
              "No",
              css("--color-fails"),
              css("--color-unknown-map"),
            ],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        });
        setReady(true);
        applyAll(m, latest.current);
      }

      const clickable = [...STATUS_LAYERS.map((l) => l.id), "seg-evidence", "seg-change"];
      created.on("click", (e) => {
        if (!map) return;
        const pad = 6;
        const hits = map.queryRenderedFeatures(
          [
            [e.point.x - pad, e.point.y - pad],
            [e.point.x + pad, e.point.y + pad],
          ],
          { layers: clickable.filter((id) => map!.getLayer(id)) },
        );
        latest.current.onSelect(hits.length ? Number(hits[0].properties?.id) : null);
      });
      created.on("mousemove", (e) => {
        if (!map) return;
        const hits = map.queryRenderedFeatures(
          [
            [e.point.x - 4, e.point.y - 4],
            [e.point.x + 4, e.point.y + 4],
          ],
          { layers: clickable.filter((id) => map!.getLayer(id)) },
        );
        map.getCanvas().style.cursor = hits.length ? "pointer" : "";
      });
    })();
    return () => {
      disposed = true;
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  // Restyle when criteria / filters / mode change.
  useEffect(() => {
    if (ready && mapRef.current) applyAll(mapRef.current, props);
  }, [ready, props]);

  // Re-fit when the district focus changes.
  const { fitKey, fitBounds } = props;
  useEffect(() => {
    const m = mapRef.current;
    if (!ready || !m) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    m.fitBounds(fitBounds, { padding: 32, animate: !reduce, duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the key changes
  }, [ready, fitKey]);

  // Fly to a newly selected segment if it is off-screen.
  const { selected, store } = props;
  useEffect(() => {
    const m = mapRef.current;
    if (!ready || !m || selected === null) return;
    const c = store.coords[selected];
    if (!c) return;
    const lon = c[Math.floor(c.length / 4) * 2];
    const lat = c[Math.floor(c.length / 4) * 2 + 1];
    const b = m.getBounds();
    if (!b.contains([lon, lat]) || m.getZoom() < 15) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      m.easeTo({ center: [lon, lat], zoom: Math.max(m.getZoom(), 17), animate: !reduce, duration: 600 });
    }
  }, [ready, selected, store]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={container}
        // maplibre-gl.css sets position:relative on this element, so size it explicitly.
        className="h-full w-full"
        role="region"
        aria-label="Map of Amsterdam sidewalk segments coloured by criteria status. Use the table view for a keyboard and screen-reader accessible list."
      />
      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-sunken/70" aria-hidden="true">
          <p className="rounded-md bg-surface px-3 py-2 text-sm text-ink-2 shadow-sm">Drawing 72,224 segments…</p>
        </div>
      )}
      {basemapFailed && (
        <p className="absolute left-3 top-3 max-w-xs rounded-md bg-surface/95 px-3 py-2 text-xs text-ink-2 shadow-sm">
          The background map could not be loaded, so streets and labels are hidden. Segment data is unaffected.
        </p>
      )}
    </div>
  );
}

function applyAll(m: MlMap, p: SegmentMapProps) {
  const statusMode = p.colorBy === "status";
  for (const { id, status } of STATUS_LAYERS) {
    if (!m.getLayer(id)) continue;
    m.setLayoutProperty(id, "visibility", statusMode ? "visible" : "none");
    m.setFilter(id, filterExpression(p.criteria, p.filter, status));
  }
  if (m.getLayer("seg-change")) {
    const changeMode = p.colorBy === "change";
    m.setLayoutProperty("seg-change", "visibility", changeMode ? "visible" : "none");
    const change = changeExpression(p.criteria, V1_CRITERIA);
    m.setPaintProperty("seg-change", "line-color", [
      "match",
      change,
      "to_unknown",
      css("--color-ink"),
      "to_fails",
      css("--color-fails"),
      "to_meets",
      css("--color-meets"),
      "#c9c4b6",
    ]);
    m.setPaintProperty("seg-change", "line-width", emphasisWidth(["!=", change, "same"]));
    const parts: ExpressionSpecification[] = [["boolean", true]];
    if (p.filter.district !== null) parts.push(["==", ["get", "d"], p.filter.district]);
    if (p.filter.pathTypes.length) parts.push(["in", ["get", "p"], ["literal", p.filter.pathTypes]]);
    m.setFilter("seg-change", ["all", ...parts]);
  }
  if (m.getLayer("seg-evidence")) {
    m.setLayoutProperty("seg-evidence", "visibility", p.colorBy === "evidence" ? "visible" : "none");
    const parts: ExpressionSpecification[] = [["boolean", true]];
    if (p.filter.district !== null) parts.push(["==", ["get", "d"], p.filter.district]);
    if (p.filter.pathTypes.length) parts.push(["in", ["get", "p"], ["literal", p.filter.pathTypes]]);
    m.setFilter("seg-evidence", ["all", ...parts]);
  }
  const sel: ExpressionSpecification = ["==", ["get", "id"], p.selected ?? -1];
  if (m.getLayer("seg-selected")) {
    m.setFilter("seg-selected", sel);
    m.setFilter("seg-selected-casing", sel);
  }
  if (m.getLayer("stops")) {
    m.setLayoutProperty("stops", "visibility", p.showStops ? "visible" : "none");
    m.setFilter(
      "stops",
      p.filter.district === null ? ["boolean", true] : ["==", ["get", "d"], p.filter.district],
    );
  }
}
