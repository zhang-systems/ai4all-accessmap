"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { buildGeoJson } from "@/components/explorer/segment-map";
import type { LoadedLayers } from "@/components/explore/explore-map";
import { decodeSegments, loadJson, type SegmentsFile, type SegmentStore } from "@/lib/data";
import { loadLayer } from "@/lib/layers";
import { MAX_TILES, MAX_TILES_IN_VIEW, MIN_VIEW_ZOOM, mergeParsed, TileLoader, tilesForBounds, type TileId, type TileState } from "@/lib/live-tiles";
import { toLiveLayers, type Parsed } from "@/lib/osm-live";
import { layerUrl, type RegionMeta } from "@/lib/regions";

export const DATA_FILES = ["osm_paths", "osm_points", "ps_labels", "ps_streets", "ramps", "sidewalks", "coverage", "survey_targets", "disagreements", "evidence", "weak_links"] as const;

export type LoadStatus = "idle" | "loading" | "ready" | "error";

/** Files the map needs first; everything else is loaded only when something on screen needs it. */
const CORE = ["osm_paths", "osm_points"];

/**
 * Layer files of one region (cached by lib/layers), plus Amsterdam's measured network on
 * request. Only the core street data and the files in `wanted` (layers switched on, inputs of
 * an open place summary) are loaded; the region is "ready" once the core is in, and each other
 * file appears as it arrives. Files already loaded stay loaded while the region is shown.
 */
export function useRegionData(region: RegionMeta | null, wanted: readonly string[], wantPmr: boolean, paused = false) {
  const [data, setData] = useState<{ regionId: string | null; layers: LoadedLayers; status: LoadStatus }>({ regionId: null, layers: {}, status: "idle" });
  const [pmr, setPmr] = useState<SegmentStore | null>(null);
  const requested = useRef<{ regionId: string | null; files: Set<string> }>({ regionId: null, files: new Set() });
  const wantKey = [...new Set(wanted)].sort().join(",");
  useEffect(() => {
    // Paused: keep what is loaded, start nothing new (e.g. while a trip is being planned).
    if (!region || paused) return;
    let cancelled = false;
    if (requested.current.regionId !== region.id) {
      requested.current = { regionId: region.id, files: new Set() };
      queueMicrotask(() => !cancelled && setData({ regionId: region.id, layers: {}, status: "loading" }));
    }
    const req = requested.current.files;
    const add = (f: string, l: Awaited<ReturnType<typeof loadLayer>>) => {
      if (cancelled) return;
      setData((d) => {
        const base = d.regionId === region.id ? d : { regionId: region.id, layers: {} as LoadedLayers, status: "loading" as LoadStatus };
        const layers = l ? { ...base.layers, [f]: l } : base.layers;
        const coreIn = CORE.every((c) => !region.files.includes(c) || layers[c]);
        return { regionId: region.id, layers, status: coreIn ? "ready" : base.status };
      });
    };
    const fail = () => !cancelled && setData((d) => (d.regionId === region.id && d.status !== "ready" ? { ...d, status: "error" } : d));
    const core = CORE.filter((f) => region.files.includes(f) && !req.has(f));
    const extra = (wantKey ? wantKey.split(",") : []).filter((f) => (DATA_FILES as readonly string[]).includes(f) && region.files.includes(f) && !CORE.includes(f) && !req.has(f));
    for (const f of [...core, ...extra]) req.add(f);
    // Core first, so large optional layers never hold up the first paint.
    Promise.all(core.map((f) => loadLayer(layerUrl(region.id, f)).then((l) => add(f, l))))
      .then(() => Promise.all(extra.map((f) => loadLayer(layerUrl(region.id, f)).then((l) => add(f, l)))))
      .catch(() => {
        // Allow a retry of whatever failed on the next change.
        for (const f of [...core, ...extra]) req.delete(f);
        fail();
      });
    return () => {
      cancelled = true;
      // A cancelled request may not have delivered; let the next run ask again.
      for (const f of [...core, ...extra]) req.delete(f);
    };
  }, [region, wantKey, paused]);
  const needPmr = wantPmr && !!region?.sources.includes("pmr");
  useEffect(() => {
    if (!needPmr || pmr) return;
    let cancelled = false;
    loadJson<SegmentsFile>("/data/amsterdam/segments.json").then((f) => !cancelled && setPmr(decodeSegments(f)));
    return () => {
      cancelled = true;
    };
  }, [needPmr, pmr]);
  const pmrGeoJson = useMemo(() => (pmr ? buildGeoJson(pmr) : undefined), [pmr]);
  const current = region && data.regionId === region.id;
  return { layers: current ? data.layers : {}, status: current ? data.status : region ? "loading" : ("idle" as LoadStatus), pmr, pmrGeoJson: needPmr ? (pmrGeoJson ?? null) : null };
}

export interface LiveTilesState {
  layers: LoadedLayers;
  /** loading: a tile in view is being fetched; ready: at least one tile in view is loaded */
  status: LoadStatus;
  /** the view is zoomed in far enough and small enough to load */
  canLoad: boolean;
  /** every tile in `needed` is loaded */
  covers: (tiles: TileId[]) => boolean;
  budgetLeft: number;
  retry: () => void;
  /** tiles in view (or requested) that are loaded, out of how many */
  progress: { ready: number; total: number };
}

/**
 * OpenStreetMap details outside the curated areas, tile by tile (lib/live-tiles): tiles in
 * view load automatically when `auto` is on; `force` tiles (explicitly requested, e.g. around
 * a place) always load. Disabled entirely while the view is inside a curated area.
 */
export function useLiveTiles(opts: { active: boolean; auto: boolean; bounds: [number, number, number, number] | null; zoom: number; force: TileId[] }): LiveTilesState {
  // A snapshot of tile states is what renders read; the loader itself lives outside rendering.
  const [snap, setSnap] = useState<ReadonlyMap<TileId, TileState>>(() => new Map());
  const [L] = useState(() => {
    const l: TileLoader = new TileLoader(() => setSnap(new Map(l.tiles)));
    return l;
  });
  const inView = useMemo(() => (opts.bounds ? tilesForBounds(opts.bounds) : []), [opts.bounds]);
  const canLoad = opts.active && opts.zoom >= MIN_VIEW_ZOOM && inView.length > 0 && inView.length <= MAX_TILES_IN_VIEW;
  const forceKey = opts.force.join(";");
  useEffect(() => {
    if (!opts.active) return;
    const want = [...(forceKey ? forceKey.split(";") : []), ...(opts.auto && canLoad ? inView : [])];
    L.retain(want);
    L.request(want);
  }, [L, opts.active, opts.auto, canLoad, inView, forceKey]);

  const ready = [...snap.entries()].filter(([, t]) => t.status === "ready");
  const readyKey = ready.map(([id]) => id).join(",");
  const layers = useMemo(() => {
    if (!ready.length) return {} as LoadedLayers;
    return toLiveLayers(mergeParsed(ready.map(([, t]) => (t as { data: Parsed }).data))) as LoadedLayers;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed when the set of loaded tiles changes
  }, [readyKey]);
  const visible = [...inView, ...(forceKey ? forceKey.split(";") : [])];
  const loading = visible.some((id) => snap.get(id)?.status === "loading");
  const failed = visible.some((id) => snap.get(id)?.status === "error");
  const status: LoadStatus = !opts.active ? "idle" : loading ? "loading" : visible.some((id) => snap.get(id)?.status === "ready") ? "ready" : failed ? "error" : "idle";
  return {
    layers: opts.active ? layers : {},
    status,
    canLoad,
    covers: (tiles) => tiles.length > 0 && tiles.every((id) => snap.get(id)?.status === "ready"),
    budgetLeft: MAX_TILES - snap.size,
    progress: { ready: new Set(visible.filter((id) => snap.get(id)?.status === "ready")).size, total: new Set(visible).size },
    retry: () => L.retryFailed(),
  };
}
