"use client";

import type { Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { SheetInsetProvider } from "@/components/app-shell";
import { ExploreMap } from "@/components/explore/explore-map";
import { FeatureDetail, verdict } from "@/components/explore/feature-detail";
import { LogoMark } from "@/components/logo";
import { analyzeArea, distanceM, type NearbyItem, type RegionLayers } from "@/lib/analysis";
import { TRIP_PRESETS } from "@/lib/destinations";
import { LAYERS, type LayerKey } from "@/lib/explore-layers";
import { tilesForCircle } from "@/lib/live-tiles";
import { DEFAULT_PREFS, describePrefs, loadPrefs, savePrefs, type MobilityPrefs } from "@/lib/preferences";
import { bboxBounds, loadRegionsIndex, regionContaining, type RegionMeta, type RegionsIndex } from "@/lib/regions";
import { isSaved, toggleSaved, useSavedPlaces, type SavedPlace } from "@/lib/saved-places";
import { planTripAsync, warmTrips } from "@/lib/trip-client";
import { DEFAULT_LAYERS, parseWorkspace, serializeWorkspace, type Place, type WorkspaceState } from "@/lib/workspace-state";

import { CATEGORIES, describePoint, loadPlaceIndex, mappedAccess, nearbyCategory } from "@/lib/place-index";

import { AppMenu } from "./app-menu";
import { CategoryChips, CategoryResults, type CategoryHit } from "./category";
import { MapContextMenu } from "./context-menu";
import { DirectionsPanel, type TripState } from "./directions";
import { IChevronRight, IDirections, ILocate, IMenu, IMinus, IPlus, IStar, IWheel } from "./icons";
import { LayersMenu, MapKey } from "./layers-menu";
import { PlaceCard, type PlaceView } from "./place-card";
import { PlaceSearch, type PlaceHit } from "./place-search";
import { PrefsDialog } from "./prefs-dialog";
import { BottomSheet, useIsDesktop } from "./sheet";
import { useLiveTiles, useRegionData } from "./use-map-data";

/**
 * AccessMap's single map workspace: search, places, directions, map details and feature
 * details on one full-screen map. Desktop: floating panel on the left. Phones: floating search
 * and a bottom sheet. All state that a link should carry lives in the URL (lib/workspace-state).
 */

const HOME_VIEW = { center: [-122.3205, 47.6155] as [number, number], zoom: 14.6 };
const CAM_KEY = "accessmap:camera:v1";
const AUTO_LIVE_KEY = "accessmap:autolive:v1";
const PANEL_W = 408;

type Fly = { center: [number, number]; zoom?: number; bounds?: [[number, number], [number, number]]; key: number };

/** What the panel shows; changes to it create history entries. */
const panelKey = (x: WorkspaceState) => JSON.stringify([x.place ? [x.place.lon, x.place.lat] : null, x.dir, x.sel, x.cat]);

function lastCamera(): { center: [number, number]; zoom: number } | null {
  try {
    const c = JSON.parse(window.localStorage.getItem(CAM_KEY) ?? "null") as { center: [number, number]; zoom: number } | null;
    return c && Number.isFinite(c.center?.[0]) && Number.isFinite(c.center?.[1]) && Number.isFinite(c.zoom) ? c : null;
  } catch {
    return null;
  }
}

export function Workspace() {
  const [index, setIndex] = useState<RegionsIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    loadRegionsIndex()
      .then((i) => {
        performance.mark?.("am:index");
        if (!cancelled) setIndex(i);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  if (error && !index)
    return (
      <div className="mx-auto max-w-lg p-8">
        <h1 className="text-xl font-bold">AccessMap could not load its list of areas.</h1>
        <p className="mt-2 text-ink-2">{error}</p>
        <button
          type="button"
          className="mt-4 rounded-full bg-ink px-5 py-2.5 font-bold text-white"
          onClick={() => {
            setError(null);
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!index) return <div className="h-dvh w-full bg-sunken" aria-busy="true" aria-label="Loading the map" />;
  return <WorkspaceReady index={index} />;
}

function WorkspaceReady({ index }: { index: RegionsIndex }) {
  const desktop = useIsDesktop();
  const [s, setS] = useState<WorkspaceState>(() => parseWorkspace(window.location.search));
  const update = useCallback((patch: Partial<WorkspaceState>) => setS((x) => ({ ...x, ...patch })), []);
  const [prefs, setPrefsState] = useState<MobilityPrefs>(DEFAULT_PREFS);
  const [prefsKnown, setPrefsKnown] = useState(false);
  useEffect(() => {
    queueMicrotask(() => {
      const p = loadPrefs();
      if (p) setPrefsState(p);
      setPrefsKnown(!!p);
    });
  }, []);
  const setPrefs = (p: MobilityPrefs) => {
    setPrefsState(p);
    setPrefsKnown(true);
    savePrefs(p);
  };
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [placeMeta, setPlaceMeta] = useState<{ kind?: string; detail?: string | null } | null>(null);
  const [radius, setRadius] = useState(300);
  const [cam, setCam] = useState<{ center: [number, number]; zoom: number } | null>(null);
  const [flyTo, setFlyTo] = useState<Fly | null>(null);
  const [pickMode, setPickMode] = useState<"from" | "to" | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [routeSelId, setRouteSelId] = useState<string | null>(null);
  const [trip, setTrip] = useState<TripState>({ status: "idle" });
  const [shared, setShared] = useState(false);
  const [me, setMe] = useState<[number, number] | null>(null);
  const [homeOpen, setHomeOpen] = useState(true);
  const [catResults, setCatResults] = useState<{ key: string; hits: CategoryHit[] } | null>(null);
  const [catCenter, setCatCenter] = useState<[number, number] | null>(null);
  const savedPlaces = useSavedPlaces();
  const [ctxMenu, setCtxMenu] = useState<{ p: [number, number]; at: { x: number; y: number } } | null>(null);
  const [sheetInset, setSheetInset] = useState(0);
  const [mapDragged, setMapDragged] = useState(0);
  const showTip = useRef<((t: Tip | null) => void) | null>(null);
  const [bounds, setBounds] = useState<[number, number, number, number] | null>(null);
  const [autoLive, setAutoLiveState] = useState(true);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        if (window.localStorage.getItem(AUTO_LIVE_KEY) === "0") setAutoLiveState(false);
      } catch {}
    });
  }, []);
  const setAutoLive = (on: boolean) => {
    setAutoLiveState(on);
    try {
      window.localStorage.setItem(AUTO_LIVE_KEY, on ? "1" : "0");
    } catch {}
  };
  const mapRef = useRef<MlMap | null>(null);

  // Initial camera: the link's camera, else what the link is about, else where the visitor last was.
  const [initial] = useState(() => {
    if (s.cam) return { center: [s.cam.lon, s.cam.lat] as [number, number], zoom: s.cam.zoom };
    const focus = s.dir ? (s.from && s.to ? { lon: (s.from.lon + s.to.lon) / 2, lat: (s.from.lat + s.to.lat) / 2 } : (s.to ?? s.from)) : s.place;
    if (focus) return { center: [focus.lon, focus.lat] as [number, number], zoom: 16 };
    const r = s.region ? index.regions.find((x) => x.id === s.region) : null;
    if (r) return { center: r.center, zoom: 14.5 };
    return lastCamera() ?? HOME_VIEW;
  });
  const framedRegion = useRef(false);
  useEffect(() => {
    if (framedRegion.current || s.cam || s.place || s.dir || !s.region) return;
    framedRegion.current = true;
    const r = index.regions.find((x) => x.id === s.region);
    if (r) queueMicrotask(() => setFlyTo({ center: r.center, bounds: bboxBounds(r.bbox), key: Date.now() }));
  }, [s.cam, s.place, s.dir, s.region, index]);

  // History: opening or closing a panel (place, directions, feature, nearby list) is a new
  // history entry, so the Back button closes it as people expect; camera moves only replace.
  const lastPanel = useRef(panelKey(s));
  const popping = useRef(false);
  useEffect(() => {
    const qs = serializeWorkspace(s);
    const url = `${window.location.pathname}${qs}`;
    const k = panelKey(s);
    if (k !== lastPanel.current && !popping.current) window.history.pushState(window.history.state, "", url);
    else if (qs !== window.location.search) window.history.replaceState(window.history.state, "", url);
    lastPanel.current = k;
    popping.current = false;
  }, [s]);
  useEffect(() => {
    const onPop = () => {
      popping.current = true;
      const next = parseWorkspace(window.location.search);
      setS((x) => ({ ...next, cam: x.cam }));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Which area's data to show: where the camera is, else what the panel is about.
  const viewC = cam?.center ?? initial.center;
  const viewZ = cam?.zoom ?? initial.zoom;
  const camRegion = viewZ >= 11 ? regionContaining(index, viewC[0], viewC[1]) : null;
  const focusPt: Place | null = s.dir ? (s.to ?? s.from) : s.place;
  const focusRegion = focusPt ? regionContaining(index, focusPt.lon, focusPt.lat) : null;
  const region: RegionMeta | null = camRegion ?? focusRegion ?? (viewZ >= 11 && s.region ? (index.regions.find((r) => r.id === s.region) ?? null) : null);
  const enabled = useMemo(() => new Set(s.layers), [s.layers]);
  // Load only what is on screen: switched-on layers, plus the inputs of an open place summary.
  const wanted = useMemo(() => {
    const files = s.layers.map((k) => LAYERS.find((l) => l.key === k)?.file).filter((f): f is string => !!f);
    if (s.place) files.push("ps_labels", "ramps", "sidewalks");
    if (s.sel) files.push(LAYERS.find((l) => l.key === s.sel!.layer)?.file ?? "");
    return files;
  }, [s.layers, s.place, s.sel]);
  // Paths first: decoding map data competes with the worker's reply for the main thread, so new
  // map data waits while a trip is being planned (measured: ~1-2 s sooner on a fresh load).
  // Pace only changes time estimates, so it is not part of what makes a new plan.
  // Places the person asked to avoid belong to one start-destination pair.
  const endpoints = s.dir && s.from && s.to ? [s.from.lon, s.from.lat, s.to.lon, s.to.lat].join() : null;
  const [avoidState, setAvoidState] = useState<{ key: string; edges: number[]; nodes: number[] } | null>(null);
  const avoid = useMemo(() => (endpoints && avoidState?.key === endpoints ? { edges: avoidState.edges, nodes: avoidState.nodes } : { edges: [], nodes: [] }), [endpoints, avoidState]);
  const tripKey = s.dir && s.from && s.to ? JSON.stringify([s.from.lon, s.from.lat, s.to.lon, s.to.lat, { ...prefs, pace: null }, avoid]) : null;
  const planning = !!tripKey && (trip.status === "idle" || trip.status === "loading" || (trip.status === "ready" && trip.key !== tripKey));
  const regionData = useRegionData(region, wanted, enabled.has("pmr"), planning);

  // Steepness map detail: the area's pedestrian graph, loaded only while the layer is on.
  const [slope, setSlope] = useState<{ regionId: string; fc: GeoJSON.FeatureCollection } | null>(null);
  const slopeRegion = enabled.has("slope") && region ? region.id : null;
  useEffect(() => {
    if (!slopeRegion) return;
    let cancelled = false;
    Promise.all([import("@/lib/routing"), import("@/lib/slope")])
      .then(([{ loadGraph }, { slopeGeoJson }]) => loadGraph(slopeRegion).then((g) => !cancelled && setSlope({ regionId: slopeRegion, fc: slopeGeoJson(g) })))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slopeRegion]);
  // Outside the curated areas: OpenStreetMap tiles, loaded as people explore (lib/live-tiles),
  // plus the tiles around a place when someone explicitly asks for them.
  const liveForce = useMemo(() => (s.live ? tilesForCircle(s.live[0], s.live[1], 500) : []), [s.live]);
  const live = useLiveTiles({ active: !region, auto: autoLive, bounds, zoom: viewZ, force: liveForce });
  const hasLive = !region && Object.keys(live.layers).length > 0;
  const layers = region ? regionData.layers : live.layers;
  const status = region ? regionData.status : live.status;

  // A link that selects a feature (and carries no camera) opens zoomed to that feature.
  const flewToSel = useRef(false);
  const [linkHadCamera] = useState(() => !!s.cam);
  useEffect(() => {
    if (flewToSel.current || !s.sel || linkHadCamera || status !== "ready") return;
    const file = LAYERS.find((l) => l.key === s.sel!.layer)?.file;
    const c = file ? layers[file]?.coords[s.sel.index] : undefined;
    if (!c) return;
    flewToSel.current = true;
    queueMicrotask(() => setFlyTo({ center: [c[0], c[1]], zoom: 18, key: Date.now() }));
  }, [s.sel, linkHadCamera, status, layers]);

  const placeRegion = s.place ? regionContaining(index, s.place.lon, s.place.lat) : null;
  const placeInLive = !!(s.place && !placeRegion && live.covers(tilesForCircle(s.place.lon, s.place.lat, Math.min(radius, 500))));
  const analysis = useMemo(() => {
    if (!s.place || status !== "ready") return null;
    if (placeRegion ? placeRegion.id !== region?.id : !placeInLive) return null;
    return analyzeArea(layers as RegionLayers, s.place.lon, s.place.lat, placeRegion ? radius : Math.min(radius, 500));
  }, [s.place, status, placeRegion, region, placeInLive, layers, radius]);

  // ------------------------------------------------------------ trip planning (Web Worker)
  useEffect(() => {
    if (!tripKey || !s.from || !s.to) {
      queueMicrotask(() => setTrip({ status: "idle" }));
      return;
    }
    const ra = regionContaining(index, s.from.lon, s.from.lat);
    const rb = regionContaining(index, s.to.lon, s.to.lat);
    if (!ra || !rb || ra.id !== rb.id) {
      queueMicrotask(() => setTrip({ status: "unsupported", reason: !ra || !rb ? "outside" : "different_regions" }));
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setTrip({ status: "loading", key: tripKey });
      setRouteSelId(null);
    });
    planTripAsync(ra.id, [s.from.lon, s.from.lat], [s.to.lon, s.to.lat], prefs, { avoid, onPartial: (partial) => !cancelled && setTrip({ status: "ready", key: tripKey, result: partial }) })
      .then((result) => !cancelled && setTrip({ status: "ready", key: tripKey, result }))
      .catch((e: Error) => !cancelled && setTrip({ status: "error", key: tripKey, message: e.message }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key captures from, to and prefs
  }, [tripKey, index]);

  // Unnamed points (dropped pins, points chosen on the map) are named from the nearest address.
  const pinName = usePointLabel(index, s.place);
  const fromLabel = usePointLabel(index, s.dir ? s.from : null);
  const toLabel = usePointLabel(index, s.dir ? s.to : null);

  // Nearby category search around where the person is looking when they ask.
  const catRegion = s.cat ? (regionContaining(index, (catCenter ?? viewC)[0], (catCenter ?? viewC)[1]) ?? region) : null;
  const catKey = s.cat && catRegion ? `${s.cat}|${catRegion.id}|${(catCenter ?? viewC).join()}` : null;
  useEffect(() => {
    if (!catKey || !catRegion || !s.cat) return;
    const cat = CATEGORIES.find((c) => c.id === s.cat);
    if (!cat) return;
    let cancelled = false;
    const [lon, lat] = catCenter ?? viewC;
    loadPlaceIndex(catRegion.id).then((idx) => {
      if (cancelled || !idx) return;
      const pts = layers.osm_points;
      setCatResults({ key: catKey, hits: nearbyCategory(idx, cat, lon, lat).map((r) => ({ ...r, access: mappedAccess(pts, r.name, r.lon, r.lat) })) });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by category, area and search centre; access fills in when map data arrives
  }, [catKey, layers.osm_points]);
  const hits = catResults && catResults.key === catKey ? catResults.hits : null;
  const pickCategory = (id: string | null) => {
    update({ cat: id, place: null, sel: null });
    setCatCenter(id ? viewC : null);
  };
  const movedFromSearch = !!(s.cat && catCenter && distanceM(catCenter[0], catCenter[1], viewC[0], viewC[1]) > 400);

  // Fetch the region's network in the worker as soon as a trip becomes likely.
  const warmRegion = s.dir || s.place ? (focusRegion?.id ?? null) : null;
  useEffect(() => {
    if (warmRegion) warmTrips(warmRegion);
  }, [warmRegion]);

  // Frame each new set of paths once.
  const framed = useRef<string | null>(null);
  /** a pin was just dragged: the person is looking where they want, so do not move the camera */
  const pinDragged = useRef(false);
  useEffect(() => {
    if (trip.status !== "ready" || framed.current === trip.key || !trip.result.candidates.length) return;
    framed.current = trip.key;
    if (pinDragged.current) {
      pinDragged.current = false;
      return;
    }
    const pts = trip.result.candidates.flatMap((c) => c.coords);
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    queueMicrotask(() =>
      setFlyTo({
        center: [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2],
        bounds: [
          [Math.min(...lons), Math.min(...lats)],
          [Math.max(...lons), Math.max(...lats)],
        ],
        key: Date.now(),
      }),
    );
  }, [trip]);

  const cands = useMemo(() => (trip.status === "ready" ? trip.result.candidates : []), [trip]);
  const routeSel = Math.max(0, cands.findIndex((c) => c.id === routeSelId));
  const chosen = cands[routeSel] ?? null;
  const setRouteSel = (i: number) => setRouteSelId(cands[i]?.id ?? null);
  const routes = useMemo(() => (s.dir ? cands.map((c, i) => ({ id: String(i), coords: c.coords, selected: i === routeSel })) : []), [s.dir, cands, routeSel]);
  const notes = useMemo(() => (s.dir && chosen ? chosen.notes.map((n) => ({ kind: n.kind, lon: n.lon, lat: n.lat })) : []), [s.dir, chosen]);

  const pins = useMemo(() => {
    const out: Array<{ id: "place" | "from" | "to" | "me"; lon: number; lat: number; label: string }> = [];
    if (me) out.push({ id: "me", lon: me[0], lat: me[1], label: "Your location" });
    if (s.dir) {
      if (s.from) out.push({ id: "from", lon: s.from.lon, lat: s.from.lat, label: `Start: ${s.from.name ?? "point on the map"}` });
      if (s.to) out.push({ id: "to", lon: s.to.lon, lat: s.to.lat, label: `Destination: ${s.to.name ?? "point on the map"}` });
    } else if (s.place) out.push({ id: "place", lon: s.place.lon, lat: s.place.lat, label: s.place.name ?? "Dropped pin" });
    return out;
  }, [s.dir, s.from, s.to, s.place, me]);

  // ------------------------------------------------------------ actions
  const fly = (center: [number, number], zoom?: number) => setFlyTo({ center, zoom, key: Date.now() });
  const asPlace = (h: PlaceHit): Place => ({ lon: h.lon, lat: h.lat, name: h.kind === "coords" ? null : h.name });

  const pickPlace = (h: PlaceHit) => {
    update({ place: asPlace(h), sel: null, dir: false, live: null });
    setPlaceMeta({ kind: h.kind, detail: h.detail ?? null });
    setHomeOpen(true);
    if (h.kind === "me") setMe([h.lon, h.lat]);
    fly([h.lon, h.lat], h.zoom ?? 17);
  };
  const openDirections = (to: Place | null) => {
    update({ dir: true, to, from: s.from ?? (me ? { lon: me[0], lat: me[1], name: "Your location" } : null), sel: null });
  };
  const closeDirections = () => {
    update({ dir: false, sel: null });
    setPickMode(null);
    setHover(null);
  };
  const share = async () => {
    const url = window.location.href;
    try {
      if (!desktop && navigator.share) await navigator.share({ title: s.place?.name ?? "AccessMap", url });
      else {
        await navigator.clipboard.writeText(url);
        setShared(true);
        window.setTimeout(() => setShared(false), 2000);
      }
    } catch {
      // cancelled or clipboard blocked: nothing to do
    }
  };
  const locateMe = () => {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setMe([p.coords.longitude, p.coords.latitude]);
        fly([p.coords.longitude, p.coords.latitude], 16.5);
      },
      () => {},
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  };
  const toggleLayer = (k: LayerKey) => update({ layers: enabled.has(k) ? s.layers.filter((x) => x !== k) : [...s.layers, k] });
  const available = (k: LayerKey) => {
    if (!region) return hasLive ? ["paths", "crossings", "kerbs", "barriers", "places"].includes(k) : false;
    if (k === "slope") return true; // every curated area has a pedestrian graph with elevation
    const file = LAYERS.find((l) => l.key === k)!.file;
    return file === "pmr" ? region.sources.includes("pmr") : region.files.includes(file);
  };
  const focusItem = (it: NearbyItem) => {
    update({ sel: { layer: it.layer, index: it.index } });
    fly([it.lon, it.lat], 18.5);
  };

  // Keyboard: "/" focuses search; Escape backs out of the current mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        (document.getElementById(s.dir ? "dir-to" : "main-search") as HTMLInputElement | null)?.focus();
      } else if (e.key === "Escape" && !typing) {
        if (pickMode) setPickMode(null);
        else if (s.sel) update({ sel: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickMode, s.sel, s.dir, update]);

  const selFile = s.sel ? LAYERS.find((l) => l.key === s.sel!.layer)?.file : undefined;
  const selData = s.sel && s.sel.layer !== "pmr" && selFile ? (layers[selFile] ?? null) : null;
  const placeView: PlaceView | null = s.place ? { ...s.place, name: s.place.name ?? pinName, kind: placeMeta?.kind ?? (s.place.name ? undefined : "pin"), detail: placeMeta?.detail } : null;
  const placeAccess = s.place?.name && placeRegion?.id === region?.id ? mappedAccess(layers.osm_points, s.place.name, s.place.lon, s.place.lat) : undefined;

  // ------------------------------------------------------------ panel content
  let body: ReactNode = null;
  if (s.sel) {
    body = (
      <div className="p-4">
        <FeatureDetail layer={s.sel.layer} index={s.sel.index} data={selData} pmrSegment={s.sel.layer === "pmr" && regionData.pmr ? (regionData.pmr.segments[s.sel.index] ?? null) : null} onClose={() => update({ sel: null })} />
      </div>
    );
  } else if (s.dir) {
    body = (
      <DirectionsPanel
        regions={index.regions}
        activeRegion={region?.id ?? null}
        from={s.from && { ...s.from, name: s.from.name ?? fromLabel }}
        to={s.to && { ...s.to, name: s.to.name ?? toLabel }}
        onFrom={(h) => {
          update({ from: h ? asPlace(h) : null });
          if (h?.kind === "me") setMe([h.lon, h.lat]);
        }}
        onTo={(h) => update({ to: h ? asPlace(h) : null })}
        onSwap={() => update({ from: s.to, to: s.from })}
        onClose={closeDirections}
        onExample={(id) => {
          const p = TRIP_PRESETS.find((x) => x.id === id);
          if (p) update({ from: { ...p.a }, to: { ...p.b } });
        }}
        prefs={prefs}
        onEditPrefs={() => setPrefsOpen(true)}
        trip={trip}
        selected={routeSel}
        onSelect={setRouteSel}
        onHover={setHover}
        onFocus={(lon, lat) => fly([lon, lat], 18.5)}
        pickMode={pickMode}
        onPickMode={setPickMode}
        avoidCount={avoid.edges.length + avoid.nodes.length}
        onAvoid={(n) => {
          if (!endpoints) return;
          const base = avoidState?.key === endpoints ? avoidState : { key: endpoints, edges: [] as number[], nodes: [] as number[] };
          setAvoidState({ key: endpoints, edges: [...base.edges, ...(n.edges ?? [])], nodes: n.node !== undefined ? [...base.nodes, n.node] : base.nodes });
          setHover(null);
        }}
        onClearAvoid={() => setAvoidState(null)}
        onShare={share}
        shared={shared}
      />
    );
  } else if (placeView) {
    body = (
      <PlaceCard
        place={placeView}
        index={index}
        region={placeRegion}
        analysis={analysis}
        status={status}
        radius={radius}
        onRadius={setRadius}
        live={{ active: placeInLive || (!!s.live && !!s.place && distanceM(s.live[0], s.live[1], s.place.lon, s.place.lat) < 50), status: live.status, onRetry: live.retry }}
        onLoadLive={() => update({ live: [s.place!.lon, s.place!.lat] })}
        onDirections={() => openDirections(s.place)}
        onShare={share}
        shared={shared}
        onClose={() => update({ place: null })}
        onFocusItem={focusItem}
        access={placeAccess}
        saved={isSaved(savedPlaces, placeView)}
        onToggleSave={() => placeView && toggleSaved({ name: placeView.name ?? `${placeView.lat.toFixed(5)}, ${placeView.lon.toFixed(5)}`, lon: placeView.lon, lat: placeView.lat, detail: placeView.detail ?? null })}
      />
    );
  } else if (s.cat) {
    body = (
      <>
        {movedFromSearch && (
          <div className="flex justify-center pt-3">
            <button type="button" onClick={() => setCatCenter(viewC)} className="rounded-full bg-ink px-4 py-2 text-sm font-bold text-white shadow hover:bg-brand-strong">
              Search this area
            </button>
          </div>
        )}
        <CategoryResults
          catId={s.cat}
          results={hits}
          loading={!hits && !!catRegion}
          onPick={(r) => {
            update({ place: { lon: r.lon, lat: r.lat, name: r.name } });
            setPlaceMeta({ kind: "poi", detail: r.detail ? (r.detail.split("=")[1] ?? "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : null });
            setHover(null);
            fly([r.lon, r.lat], 17.5);
          }}
          onHover={setHover}
          onClose={() => pickCategory(null)}
        />
        {!catRegion && <p className="px-4 pb-4 text-sm text-ink-2">Move the map to one of the detailed areas to find places nearby.</p>}
      </>
    );
  } else if (homeOpen) {
    body = (
      <HomeBody
        index={index}
        prefs={prefs}
        prefsKnown={prefsKnown}
        onPrefs={() => setPrefsOpen(true)}
        onDirections={() => openDirections(null)}
        onRegion={(r) => setFlyTo({ center: r.center, bounds: bboxBounds(r.bbox), key: Date.now() })}
        onClose={desktop ? () => setHomeOpen(false) : undefined}
        saved={savedPlaces}
        onSaved={(p) => {
          update({ place: { lon: p.lon, lat: p.lat, name: p.name }, sel: null, dir: false, cat: null });
          setPlaceMeta({ kind: "saved", detail: p.detail ?? null });
          fly([p.lon, p.lat], 17);
        }}
      />
    );
  }

  const searchBar = (
    <div className="rounded-2xl bg-surface shadow-[0_2px_12px_-2px_rgba(20,32,28,0.28)] ring-1 ring-black/5">
      <PlaceSearch
        regions={index.regions}
        activeRegion={region?.id ?? null}
        value={s.place?.name ?? null}
        label="Search AccessMap"
        placeholder="Search a place or address"
        onPick={pickPlace}
        onClear={() => update({ place: null })}
        initialQuery={s.q}
        offerMyLocation
        id="main-search"
        leading={
          <button type="button" onClick={() => setMenuOpen(true)} aria-label="Menu" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-sunken">
            <IMenu />
          </button>
        }
        trailing={
          <button
            type="button"
            onClick={() => openDirections(s.place)}
            aria-label="Directions"
            title="Directions"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-meets hover:bg-meets-soft"
          >
            <IDirections className="h-6 w-6" />
          </button>
        }
      />
    </div>
  );

  const keyLayers = s.layers.filter((k) => available(k));
  const mapPadding = desktop ? { top: 40, left: body || s.dir ? PANEL_W + 12 : 0, right: 56, bottom: 64 } : { top: 116, left: 0, right: 0, bottom: sheetInset + 72 }; // phones: keep the map buttons above the sheet clear too

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-sunken">
      <h1 className="sr-only">AccessMap: sidewalk accessibility map</h1>
      <SheetInsetProvider value={desktop ? 0 : sheetInset}>
        <div className="absolute inset-0">
          <ExploreMap
            regions={index.regions}
            region={region}
            data={layers}
            pmrGeoJson={regionData.pmrGeoJson}
            enabled={enabled}
            pathColorMode="kind"
            selection={s.sel}
            circles={s.place && analysis && !s.dir ? [{ id: "a", center: [s.place.lon, s.place.lat], radiusM: analysis.radiusM }] : []}
            clickMode={pickMode ? "place" : "inspect"}
            onSelect={(sel) => update({ sel })}
            onPlace={(p) => {
              if (pickMode === "from") update({ from: { lon: p[0], lat: p[1], name: null } });
              else if (pickMode === "to") update({ to: { lon: p[0], lat: p[1], name: null } });
              setPickMode(null);
            }}
            onEmptyClick={(p) => {
              if (s.sel || s.dir) return;
              if (s.place) update({ place: null });
              else {
                update({ place: { lon: p[0], lat: p[1], name: null } });
                setPlaceMeta(null);
              }
            }}
            onRegionClick={(id) => {
              const r = index.regions.find((x) => x.id === id);
              if (r) setFlyTo({ center: r.center, bounds: bboxBounds(r.bbox), key: Date.now() });
            }}
            onMoveEnd={(c, z) => {
              const b = mapRef.current?.getBounds();
              if (b) setBounds([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
              setCam({ center: c, zoom: z });
              update({ cam: { lon: c[0], lat: c[1], zoom: z } });
              try {
                window.localStorage.setItem(CAM_KEY, JSON.stringify({ center: c, zoom: z }));
              } catch {}
            }}
            flyTo={flyTo}
            initial={initial}
            routes={routes}
            notes={notes}
            results={s.cat && !s.place && !s.dir && hits ? hits : undefined}
            slope={slopeRegion && slope?.regionId === slopeRegion ? slope.fc : null}
            showClusters={!s.dir}
            hover={hover}
            pins={pins}
            padding={mapPadding}
            onRouteClick={(id) => setRouteSel(Number(id))}
            onContextMenu={(p, at) => setCtxMenu({ p, at })}
            onPinDrag={(id, p) => {
              pinDragged.current = true;
              update(id === "from" ? { from: { lon: p[0], lat: p[1], name: null } } : { to: { lon: p[0], lat: p[1], name: null } });
            }}
            onUserMoveStart={() => !desktop && setMapDragged((n) => n + 1)}
            onFeatureHover={(h) => {
              if (!desktop) return;
              const v = h ? verdict(h.layer, h.props as never) : null;
              showTip.current?.(h && v ? { text: v.text, tone: v.tone, x: h.x, y: h.y } : null);
            }}
            onMapReady={(m) => (mapRef.current = m)}
          />
        </div>
      </SheetInsetProvider>

      {/* Coverage chip: says what kind of data the map is showing here. */}
      <CoverageChip region={camRegion} zoom={viewZ} loading={status === "loading"} live={hasLive || live.status === "loading"} liveReady={live.canLoad && autoLive} autoLive={autoLive} progress={live.progress} className={desktop ? "top-3 left-1/2 -translate-x-1/2" : "top-[6.9rem] left-1/2 -translate-x-1/2"} desktopOffset={desktop && (!!body || s.dir) ? PANEL_W / 2 : 0} />

      {!ctxMenu && <HoverTip register={(fn) => (showTip.current = fn)} />}

      {pickMode && (
        <p role="status" className="absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm font-bold text-white shadow-lg" style={desktop ? { marginLeft: PANEL_W / 2 } : { top: "6.9rem" }}>
          Click the map to set the {pickMode === "from" ? "start" : "destination"} · Esc to cancel
        </p>
      )}

      {desktop ? (
        <div className="pointer-events-none absolute inset-y-0 left-0 z-20 flex flex-col gap-2 p-3" style={{ width: PANEL_W + 24 }}>
          {!s.dir && <div className="pointer-events-auto shrink-0">{searchBar}</div>}
          {!s.dir && !s.sel && (region || s.cat) && <CategoryChips active={s.cat} onPick={pickCategory} className="pointer-events-auto -mx-3 shrink-0 px-3 pb-1" />}
          {body && (
            <div className="pointer-events-auto min-h-0 overflow-y-auto overscroll-contain rounded-2xl bg-surface shadow-[0_2px_12px_-2px_rgba(20,32,28,0.28)] ring-1 ring-black/5 motion-safe:animate-[panel-in_160ms_ease-out]">{body}</div>
          )}
        </div>
      ) : (
        <>
          {!s.dir && (
            <div className="absolute inset-x-2 top-2 z-30 space-y-2">
              {searchBar}
              {!s.sel && (region || s.cat) && <CategoryChips active={s.cat} onPick={pickCategory} className="-mx-2 px-2 pb-1" />}
            </div>
          )}
          {body && (
            <BottomSheet label={s.dir ? "Directions" : s.place ? "Place" : s.sel ? "Map feature" : "Explore"} onInset={setSheetInset} resetKey={`${s.dir}-${!!s.place}-${!!s.sel}`} initialSnap="half" collapseSignal={mapDragged}>
              {body}
            </BottomSheet>
          )}
        </>
      )}

      {/* Map controls (hidden on phones while the sheet covers most of the screen) */}
      <div className="absolute right-3 z-20 flex flex-col items-end gap-2" style={{ bottom: desktop ? 28 : Math.max(sheetInset, 0) + 12, display: !desktop && sheetInset > window.innerHeight * 0.6 ? "none" : undefined }}>
        <MapButton label="Show your location" onClick={locateMe}>
          <ILocate />
        </MapButton>
        <div className="flex flex-col overflow-hidden rounded-2xl bg-surface shadow-[0_2px_10px_-2px_rgba(20,32,28,0.3)] ring-1 ring-black/5">
          <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()} className="flex h-11 w-11 items-center justify-center hover:bg-sunken">
            <IPlus />
          </button>
          <span className="mx-2 h-px bg-rule" aria-hidden="true" />
          <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()} className="flex h-11 w-11 items-center justify-center hover:bg-sunken">
            <IMinus />
          </button>
        </div>
      </div>

      <div
        className="absolute z-20 flex flex-col items-start gap-2"
        style={desktop ? { left: body || s.dir ? PANEL_W + 36 : 12, bottom: 28 } : { left: 12, bottom: Math.max(sheetInset, 0) + 12, display: sheetInset > window.innerHeight * 0.6 ? "none" : undefined }}
      >
        {desktop && keyLayers.length > 0 && <MapKey keys={keyLayers} className="w-60" />}
        {(region || hasLive || viewZ >= 13) && (
          <LayersMenu
            enabled={enabled}
            available={available}
            onToggle={toggleLayer}
            onReset={() => update({ layers: [...DEFAULT_LAYERS] })}
            open={layersOpen}
            onOpenChange={setLayersOpen}
            autoLive={autoLive}
            onAutoLive={setAutoLive}
          />
        )}
      </div>

      {ctxMenu && (
        <MapContextMenu
          at={ctxMenu.at}
          onClose={() => setCtxMenu(null)}
          onFrom={() => update({ dir: true, from: { lon: ctxMenu.p[0], lat: ctxMenu.p[1], name: null }, to: s.dir ? s.to : (s.place ?? s.to), sel: null })}
          onTo={() => update({ dir: true, to: { lon: ctxMenu.p[0], lat: ctxMenu.p[1], name: null }, from: s.dir ? s.from : (s.from ?? (me ? { lon: me[0], lat: me[1], name: "Your location" } : null)), sel: null })}
          onWhatsHere={() => {
            update({ place: { lon: ctxMenu.p[0], lat: ctxMenu.p[1], name: null }, dir: false, sel: null, cat: null });
            setPlaceMeta(null);
          }}
        />
      )}

      <PrefsDialog open={prefsOpen} prefs={prefs} onChange={setPrefs} onClose={() => setPrefsOpen(false)} />
      <AppMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onPrefs={() => setPrefsOpen(true)}
        onLayers={() => {
          if (!region) {
            const r = index.regions[0];
            setFlyTo({ center: r.center, bounds: bboxBounds(r.bbox), key: Date.now() });
          }
          setLayersOpen(true);
        }}
      />
    </div>
  );
}

function usePointLabel(index: RegionsIndex, p: Place | null): string | null {
  const [state, setState] = useState<{ key: string; label: string | null } | null>(null);
  const key = p && !p.name ? `${p.lon},${p.lat}` : null;
  useEffect(() => {
    if (!key || !p) return;
    const r = regionContaining(index, p.lon, p.lat);
    if (!r) return;
    let cancelled = false;
    loadPlaceIndex(r.id).then((idx) => !cancelled && setState({ key, label: idx ? describePoint(idx, p.lon, p.lat, r.country) : null }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the point's position
  }, [key, index]);
  return key && state?.key === key ? state.label : null;
}

type Tip = { text: string; tone: string; x: number; y: number };

/** Hover label for map features (desktop). Owns its state so hovering never re-renders the workspace. */
function HoverTip({ register }: { register: (fn: (t: Tip | null) => void) => void }) {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => register(setTip), [register]);
  if (!tip) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute z-30 max-w-[16rem] rounded-lg bg-ink/90 px-2.5 py-1.5 text-xs font-bold text-white shadow" style={{ left: tip.x + 14, top: tip.y + 14 }}>
      <span className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${tip.tone === "good" ? "bg-[#7fb0ea]" : tip.tone === "bad" ? "bg-[#f08a5d]" : "bg-white/60"}`} />
      {tip.text}
    </div>
  );
}

function MapButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-ink-2 shadow-[0_2px_10px_-2px_rgba(20,32,28,0.3)] ring-1 ring-black/5 hover:bg-sunken hover:text-ink">
      {children}
    </button>
  );
}

function CoverageChip({
  region,
  zoom,
  loading,
  live,
  liveReady,
  autoLive,
  progress,
  className,
  desktopOffset,
}: {
  progress: { ready: number; total: number };
  region: RegionMeta | null;
  zoom: number;
  loading: boolean;
  live: boolean;
  liveReady: boolean;
  autoLive: boolean;
  className: string;
  desktopOffset: number;
}) {
  let text: string | null = null;
  if (region) text = loading ? `Loading ${region.city} details…` : `${region.city} · ${region.name}`;
  else if (loading) text = progress.total > 1 ? `Loading OpenStreetMap details · ${progress.ready} of ${progress.total} areas` : "Loading OpenStreetMap details…";
  else if (live && liveReady) text = "OpenStreetMap details · not cross-checked here";
  else if (zoom >= 13) text = autoLive ? "Zoom in to see OpenStreetMap details" : "No detailed data here · details loading is off";
  if (!text) return null;
  return (
    <p
      role="status"
      className={`pointer-events-none absolute z-10 max-w-[calc(100vw-2rem)] truncate rounded-full bg-surface/95 px-3.5 py-1.5 text-xs font-bold text-ink-2 shadow-[0_1px_6px_-1px_rgba(20,32,28,0.3)] backdrop-blur ${className}`}
      style={desktopOffset ? { marginLeft: desktopOffset } : undefined}
    >
      {region && !loading && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-brand align-middle" aria-hidden="true" />}
      {text}
    </p>
  );
}

function HomeBody({
  index,
  prefs,
  prefsKnown,
  onPrefs,
  onDirections,
  onRegion,
  onClose,
  saved,
  onSaved,
}: {
  saved: SavedPlace[];
  onSaved: (p: SavedPlace) => void;
  index: RegionsIndex;
  prefs: MobilityPrefs;
  prefsKnown: boolean;
  onPrefs: () => void;
  onDirections: () => void;
  onRegion: (r: RegionMeta) => void;
  onClose?: () => void;
}) {
  return (
    <div className="p-4">
      <div className="flex items-start gap-3">
        <LogoMark />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-bold">Find your way around, step by step</h2>
          <p className="mt-1 text-sm text-ink-2">See what is known about the sidewalks, crossings, curbs and slopes around a place, and compare paths for how you get around.</p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Hide this panel" className="-mt-1 -mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-sunken">
            <IChevronRight className="h-5 w-5 rotate-180" />
          </button>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onDirections} className="flex items-center gap-2 rounded-xl bg-meets px-3 py-3 text-left text-sm font-bold text-white hover:bg-[#184d8c]">
          <IDirections className="h-5 w-5 shrink-0" />
          Compare paths
        </button>
        <button type="button" onClick={onPrefs} className="flex items-center gap-2 rounded-xl border border-rule-strong px-3 py-3 text-left text-sm font-bold hover:border-ink">
          <IWheel className="h-5 w-5 shrink-0 text-brand" />
          {prefsKnown ? "Your needs" : "Set your needs"}
        </button>
      </div>
      {prefsKnown && <p className="mt-2 truncate text-xs text-ink-3">Paths are compared for: {describePrefs(prefs)}</p>}

      {saved.length > 0 && (
        <>
          <h3 className="mt-5 text-xs font-bold tracking-wide text-ink-3 uppercase">Saved places</h3>
          <ul className="mt-1.5 space-y-0.5">
            {saved.slice(0, 6).map((p) => (
              <li key={`${p.lon},${p.lat}`}>
                <button type="button" onClick={() => onSaved(p)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-meets-soft text-meets" aria-hidden="true">
                    <IStar className="h-[18px] w-[18px]" filled />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{p.name}</span>
                    {p.detail && <span className="block truncate text-xs text-ink-3">{p.detail}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="mt-5 text-xs font-bold tracking-wide text-ink-3 uppercase">Areas with detailed data</h3>
      <ul className="mt-1.5 space-y-0.5">
        {index.regions.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onRegion(r)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-bold text-brand-strong" aria-hidden="true">
                {r.city
                  .split(/[ ,]+/)
                  .map((w) => w[0])
                  .join("")
                  .slice(0, 2)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{r.city}</span>
                <span className="block truncate text-xs text-ink-3">
                  {r.name} · {r.sources.length} source{r.sources.length === 1 ? "" : "s"}
                </span>
              </span>
              <IChevronRight className="h-4 w-4 text-ink-3" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-3">Anywhere else, search a place to see what OpenStreetMap volunteers have mapped there.</p>
    </div>
  );
}

