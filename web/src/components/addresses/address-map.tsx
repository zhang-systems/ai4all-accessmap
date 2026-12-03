"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type { Map as MlMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { createBaseMap, cssVar, prefersReducedMotion } from "@/lib/basemap";
import type { AddressRecord } from "@/lib/data";

const US_BOUNDS: [[number, number], [number, number]] = [
  [-125, 24],
  [-66.5, 49.5],
];

export function AddressMap({
  records,
  selected,
  onSelect,
}: {
  records: AddressRecord[];
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  });

  useEffect(() => {
    let disposed = false;
    let map: MlMap | null = null;
    const data: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: records.map((r) => ({
        type: "Feature",
        id: r.id,
        geometry: { type: "Point", coordinates: [r.lon, r.lat] },
        properties: { id: r.id, ok: r.sidewalkOk ? 1 : 0 },
      })),
    };
    (async () => {
      if (!container.current) return;
      const handle = await createBaseMap(
        container.current,
        { bounds: US_BOUNDS, fitBoundsOptions: { padding: 16 } },
        (m) => {
          if (!m.getSource("addr")) m.addSource("addr", { type: "geojson", data });
          m.addLayer({
            id: "addr",
            type: "circle",
            source: "addr",
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 2, 10, 5, 15, 8],
              "circle-color": ["case", ["==", ["get", "ok"], 1], cssVar("--color-meets"), cssVar("--color-fails")],
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 3, 0.3, 10, 1.5],
              "circle-opacity": 0.85,
            },
          });
          m.addLayer({
            id: "addr-selected",
            type: "circle",
            source: "addr",
            filter: ["==", ["get", "id"], -1],
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 7, 15, 13],
              "circle-color": "rgba(0,0,0,0)",
              "circle-stroke-color": "#14201c",
              "circle-stroke-width": 3,
            },
          });
          setReady(true);
        },
        () => setFailed(true),
      );
      if (disposed) {
        handle.map.remove();
        return;
      }
      map = handle.map;
      mapRef.current = map;
      map.addControl(new handle.maplibregl.NavigationControl({ showCompass: false }), "top-right");
      map.on("click", "addr", (e) => {
        const id = Number(e.features?.[0]?.properties?.id);
        if (Number.isFinite(id)) onSelectRef.current(id);
      });
      map.on("mouseenter", "addr", () => map && (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "addr", () => map && (map.getCanvas().style.cursor = ""));
    })();
    return () => {
      disposed = true;
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [records]);

  useEffect(() => {
    const m = mapRef.current;
    if (!ready || !m) return;
    m.setFilter("addr-selected", ["==", ["get", "id"], selected ?? -1]);
    if (selected !== null) {
      const r = records[selected];
      m.easeTo({ center: [r.lon, r.lat], zoom: Math.max(m.getZoom(), 11), animate: !prefersReducedMotion() });
    }
  }, [ready, selected, records]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={container}
        className="h-full w-full"
        role="region"
        aria-label="Map of labelled addresses: blue where the crowd judged the sidewalk OK, orange where not. The search results list offers the same information without the map."
      />
      {failed && (
        <p className="absolute left-2 top-2 rounded-md bg-surface/95 px-2 py-1 text-xs text-ink-2 shadow-sm">
          Background map unavailable; points are still shown.
        </p>
      )}
    </div>
  );
}
