"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { DESTINATIONS } from "@/lib/destinations";
import { formatAddress, KIND_LABEL, parseCoordinates, searchWorld, type LocationResult, type WorldResult } from "@/lib/location-search";
import type { RegionMeta } from "@/lib/regions";

import { IClock, IClose, IGlobe, ILocate, IPin, ISearch, IStar, IStreet } from "./icons";
import { useGazetteers } from "./use-gazetteers";
import { isSaved, useSavedPlaces } from "@/lib/saved-places";

/**
 * The workspace search field. Suggestions come only from AccessMap's own place index
 * (fast, offline-capable, no third-party autocomplete). Worldwide search (Nominatim) runs
 * only when the person asks for it, as its usage policy requires.
 */

export interface PlaceHit {
  lon: number;
  lat: number;
  name: string;
  /** street, place, poi, address, coords, world, me */
  kind: string;
  detail?: string | null;
  zoom?: number;
}

const RECENT_KEY = "accessmap:recent:v1";
const RECENT_MAX = 6;

export function loadRecent(): PlaceHit[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((r): r is PlaceHit => !!r && typeof r.name === "string" && Number.isFinite(r.lon) && Number.isFinite(r.lat))
      .map((r) => ({ lon: r.lon, lat: r.lat, name: r.name.slice(0, 80), kind: typeof r.kind === "string" ? r.kind : "place", detail: typeof r.detail === "string" ? r.detail.slice(0, 80) : null }))
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

export function rememberPlace(p: PlaceHit): void {
  if (p.kind === "me" || p.kind === "coords") return;
  try {
    const rest = loadRecent().filter((r) => r.name !== p.name || Math.abs(r.lon - p.lon) > 1e-5);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify([{ lon: p.lon, lat: p.lat, name: p.name, kind: p.kind, detail: p.detail ?? null }, ...rest].slice(0, RECENT_MAX)));
  } catch {
    // storage unavailable: no history
  }
}

export function clearRecent(): void {
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {}
}

type Option =
  | { key: string; type: "me" }
  | { key: string; type: "coords"; lon: number; lat: number }
  | { key: string; type: "recent"; hit: PlaceHit }
  | { key: string; type: "saved"; hit: PlaceHit }
  | { key: string; type: "example"; hit: PlaceHit }
  | { key: string; type: "local"; r: LocationResult }
  | { key: string; type: "world-search" }
  | { key: string; type: "world"; r: WorldResult };

/** "Library", "Neighbourhood", "Street", or the postcode of an address. */
function describeHit(r: LocationResult): string | null {
  if (r.kind === "address") return r.detail;
  if (r.kind === "poi" && r.detail) {
    const v = (r.detail.split("=")[1] ?? r.detail).replace(/_/g, " ");
    return v.charAt(0).toUpperCase() + v.slice(1);
  }
  return KIND_LABEL[r.kind];
}

const GROUP_HEADING: Partial<Record<Option["type"], string>> = { saved: "Saved", recent: "Recent", example: "Places with detailed data" };

const kindIcon = (kind: string) => (kind === "street" ? IStreet : kind === "recent" ? IClock : IPin);

export function PlaceSearch({
  regions,
  activeRegion,
  value,
  placeholder = "Search a place, address or coordinates",
  label,
  onPick,
  onClear,
  leading,
  trailing,
  initialQuery = null,
  offerMyLocation = false,
  autoFocus = false,
  compact = false,
  id,
}: {
  regions: RegionMeta[];
  activeRegion: string | null;
  /** text shown when not editing (the chosen place's name) */
  value?: string | null;
  placeholder?: string;
  label: string;
  onPick: (p: PlaceHit) => void;
  onClear?: () => void;
  leading?: ReactNode;
  trailing?: ReactNode;
  initialQuery?: string | null;
  offerMyLocation?: boolean;
  autoFocus?: boolean;
  compact?: boolean;
  id?: string;
}) {
  const [q, setQ] = useState(initialQuery ?? value ?? "");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [world, setWorld] = useState<{ query: string; status: "loading" | "ready" | "error"; results: WorldResult[] } | null>(null);
  const [recent, setRecent] = useState<PlaceHit[]>([]);
  const saved = useSavedPlaces();
  const [locating, setLocating] = useState<"idle" | "busy" | "denied">("idle");
  // Load the place index only when someone is searching: a field that merely shows a chosen
  // place (directions) must not pull ~3 MB of names and build search indexes on the main thread.
  const gaz = useGazetteers(regions, activeRegion, focused || !!initialQuery);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const ranInitial = useRef(false);
  const autoId = useId();
  const inputId = id ?? autoId;

  // Show the chosen place's name when it changes from outside (map click, swap, example trip).
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    setQ(value ?? "");
  }

  useEffect(() => {
    if (focused) queueMicrotask(() => setRecent(loadRecent()));
  }, [focused]);

  const coord = parseCoordinates(q);
  const editing = q.trim().length >= 2 && q !== value;
  const results: LocationResult[] = useMemo(() => {
    if (!gaz.named || !editing || coord) return [];
    const named = gaz.named.search(q, 6);
    const addr = /\d/.test(q) ? (gaz.addresses(activeRegion)?.search(q, 6) ?? []) : [];
    return [...addr, ...named].sort((a, b) => b.score - a.score).slice(0, 7);
  }, [gaz, q, coord, activeRegion, editing]);

  const options: Option[] = useMemo(() => {
    const out: Option[] = [];
    const savedHits: PlaceHit[] = saved.map((p) => ({ lon: p.lon, lat: p.lat, name: p.name, kind: "saved", detail: p.detail ?? null }));
    if (!editing) {
      if (offerMyLocation) out.push({ key: "me", type: "me" });
      for (const h of savedHits.slice(0, 5)) out.push({ key: `saved-${h.name}-${h.lon}`, type: "saved", hit: h });
      for (const r of recent) if (!isSaved(saved, r)) out.push({ key: `recent-${r.name}-${r.lon}`, type: "recent", hit: r });
      if (!recent.length && !saved.length)
        for (const d of DESTINATIONS.slice(0, 5)) out.push({ key: `ex-${d.id}`, type: "example", hit: { lon: d.lon, lat: d.lat, name: d.name, kind: "poi", detail: `${d.kind} · ${d.city}` } });
      return out;
    }
    if (coord) out.push({ key: "coords", type: "coords", lon: coord.lon, lat: coord.lat });
    const ql = q.trim().toLowerCase();
    for (const h of savedHits) if (h.name.toLowerCase().includes(ql)) out.push({ key: `saved-${h.name}-${h.lon}`, type: "saved", hit: h });
    results.forEach((r, i) => out.push({ key: `l-${i}-${r.name}`, type: "local", r }));
    if (!coord && q.trim().length >= 3) {
      if (world?.query === q.trim() && world.status === "ready") world.results.forEach((r, i) => out.push({ key: `w-${i}`, type: "world", r }));
      else out.push({ key: "world-search", type: "world-search" });
    }
    return out;
  }, [editing, offerMyLocation, recent, saved, coord, results, q, world]);

  const countryOf = (id: string) => regions.find((x) => x.id === id)?.country;
  const regionName = (id: string) => {
    const r = regions.find((x) => x.id === id);
    return r ? `${r.city}` : id;
  };

  const finish = (hit: PlaceHit) => {
    onPick(hit);
    rememberPlace(hit);
    setQ(hit.name);
    setShownValue(hit.name);
    setFocused(false);
    setWorld(null);
    setActive(-1);
    inputRef.current?.blur();
  };

  const runWorld = () => {
    const query = q.trim();
    if (query.length < 3) return;
    setWorld({ query, status: "loading", results: [] });
    searchWorld(query)
      .then((res) => setWorld({ query, status: "ready", results: res }))
      .catch(() => setWorld({ query, status: "error", results: [] }));
  };

  const locate = () => {
    if (!("geolocation" in navigator)) return setLocating("denied");
    setLocating("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating("idle");
        finish({ lon: pos.coords.longitude, lat: pos.coords.latitude, name: "Your location", kind: "me", zoom: 17 });
      },
      () => setLocating("denied"),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  };

  const choose = (o: Option) => {
    switch (o.type) {
      case "me":
        return locate();
      case "coords":
        return finish({ lon: o.lon, lat: o.lat, name: `${o.lat.toFixed(5)}, ${o.lon.toFixed(5)}`, kind: "coords", zoom: 17 });
      case "recent":
      case "saved":
      case "example":
        return finish(o.hit);
      case "local":
        return finish({ lon: o.r.lon, lat: o.r.lat, name: o.r.kind === "address" ? formatAddress(o.r.name, countryOf(o.r.regionId)) : o.r.name, kind: o.r.kind, detail: describeHit(o.r), zoom: o.r.kind === "place" ? 16 : 17.5 });
      case "world-search":
        return runWorld();
      case "world":
        return finish({ lon: o.r.lon, lat: o.r.lat, name: o.r.name.split(",")[0], kind: "world", detail: o.r.name.split(",").slice(1, 3).join(",").trim() || null, zoom: 16 });
    }
  };

  // A query handed over in the URL: go straight to a confident match, otherwise show suggestions.
  useEffect(() => {
    if (ranInitial.current || !initialQuery || gaz.status !== "ready") return;
    ranInitial.current = true;
    queueMicrotask(() => {
      if (coord) choose({ key: "coords", type: "coords", lon: coord.lon, lat: coord.lat });
      else if (results[0] && results[0].match !== "partial") choose({ key: "l", type: "local", r: results[0] });
      else {
        setFocused(true);
        inputRef.current?.focus();
      }
    });
  });

  const submit = () => {
    if (active >= 0 && options[active]) return choose(options[active]);
    if (coord) return choose({ key: "coords", type: "coords", lon: coord.lon, lat: coord.lat });
    if (results[0] && results[0].match !== "partial") return choose({ key: "l", type: "local", r: results[0] });
    runWorld();
  };

  const renderOption = (o: Option, i: number) => {
              const sel = i === active;
              const cls = `flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left text-sm ${sel ? "bg-sunken" : "hover:bg-sunken/70"}`;
              const common = { id: optId(i), role: "option" as const, "aria-selected": sel, onMouseDown: (e: React.MouseEvent) => e.preventDefault(), onClick: () => choose(o), className: cls };
              if (o.type === "me")
                return (
                  <li key={o.key} {...common}>
                    <Bubble tone="blue">
                      <ILocate className="h-[18px] w-[18px]" />
                    </Bubble>
                    <span>
                      <span className="block font-bold text-meets">{locating === "busy" ? "Finding your location…" : "Your location"}</span>
                      {locating === "denied" && <span className="block text-xs text-fails">Location is unavailable or was not allowed.</span>}
                    </span>
                  </li>
                );
              if (o.type === "coords")
                return (
                  <li key={o.key} {...common}>
                    <Bubble>
                      <IPin className="h-[18px] w-[18px]" />
                    </Bubble>
                    <span>
                      <span className="block font-bold">Go to coordinates</span>
                      <span className="block text-xs text-ink-3">
                        {o.lat.toFixed(5)}, {o.lon.toFixed(5)}
                      </span>
                    </span>
                  </li>
                );
              if (o.type === "recent" || o.type === "example" || o.type === "saved") {
                const Icon = o.type === "recent" ? IClock : o.type === "saved" ? IStar : kindIcon(o.hit.kind);
                return (
                  <li key={o.key} {...common}>
                    <Bubble>
                      <Icon className="h-[18px] w-[18px]" />
                    </Bubble>
                    <span className="min-w-0">
                      <span className="block truncate font-bold">{o.hit.name}</span>
                      {o.hit.detail && <span className="block truncate text-xs text-ink-3">{o.hit.detail}</span>}
                    </span>
                  </li>
                );
              }
              if (o.type === "local") {
                const Icon = kindIcon(o.r.kind);
                return (
                  <li key={o.key} {...common}>
                    <Bubble>
                      <Icon className="h-[18px] w-[18px]" />
                    </Bubble>
                    <span className="min-w-0">
                      <span className="block truncate font-bold">
                        <Highlight text={o.r.kind === "address" ? formatAddress(o.r.name, countryOf(o.r.regionId)) : o.r.name} q={q} />
                        {o.r.match === "different_number" && <span className="ml-2 rounded bg-fails-soft px-1 text-xs font-normal text-fails">different house number</span>}
                      </span>
                      <span className="block truncate text-xs text-ink-3">
                        {KIND_LABEL[o.r.kind]}
                        {o.r.detail && o.r.kind !== "address" ? ` · ${o.r.detail.replace(/^[a-z_]+=/, "").replace(/_/g, " ")}` : o.r.detail ? ` · ${o.r.detail}` : ""} · {regionName(o.r.regionId)}
                      </span>
                    </span>
                  </li>
                );
              }
              if (o.type === "world-search")
                return (
                  <li key={o.key} {...common}>
                    <Bubble>
                      <IGlobe className="h-[18px] w-[18px]" />
                    </Bubble>
                    <span>
                      <span className="block font-bold">Search everywhere for “{q.trim()}”</span>
                      <span className="block text-xs text-ink-3">{world?.status === "error" ? "Worldwide search is unavailable right now. Try again." : "Uses OpenStreetMap Nominatim"}</span>
                    </span>
                  </li>
                );
              return (
                <li key={o.key} {...common}>
                  <Bubble>
                    <IGlobe className="h-[18px] w-[18px]" />
                  </Bubble>
                  <span className="min-w-0">
                    <span className="block truncate font-bold">{o.r.name.split(",")[0]}</span>
                    <span className="block truncate text-xs text-ink-3">{o.r.name.split(",").slice(1).join(",").trim()}</span>
                  </span>
                </li>
              );
              };

  const open = focused && (options.length > 0 || (editing && gaz.status === "loading") || world?.status === "loading");
  const optId = (i: number) => `${listId}-o${i}`;

  return (
    <div className="relative">
      <form
        role="search"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={`flex items-center gap-1 ${compact ? "h-11 rounded-xl bg-sunken px-2" : "h-12 px-1.5"}`}
      >
        {leading}
        {!leading && <ISearch className="ml-1.5 h-5 w-5 shrink-0 text-ink-3" />}
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          aria-expanded={!!open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          spellCheck={false}
          placeholder={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent px-2 text-[0.98rem] text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(-1);
            setWorld(null);
          }}
          onFocus={(e) => {
            setFocused(true);
            e.currentTarget.select();
          }}
          onBlur={() => window.setTimeout(() => setFocused(false), 160)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setFocused(true);
              setActive((i) => Math.min(options.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(-1, i - 1));
            } else if (e.key === "Escape") {
              if (open) {
                e.stopPropagation();
                setFocused(false);
              }
            }
          }}
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-sunken hover:text-ink"
            onClick={() => {
              setQ("");
              setWorld(null);
              onClear?.();
              inputRef.current?.focus();
            }}
          >
            <IClose className="h-[18px] w-[18px]" />
          </button>
        )}
        {trailing}
      </form>

      {open && (
        <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-2xl bg-surface shadow-[0_8px_28px_-6px_rgba(20,32,28,0.35)] ring-1 ring-black/5">
          <ul id={listId} role="listbox" aria-label="Suggestions" className="max-h-[min(60vh,26rem)] overflow-y-auto py-1.5">
            {options.map((o, i) => {
              const heading = GROUP_HEADING[o.type] && o.type !== options[i - 1]?.type ? GROUP_HEADING[o.type] : null;
              const row = renderOption(o, i);
              return heading ? (
                <Fragment key={o.key}>
                  <li role="presentation" className="px-4 pt-2 pb-1 text-xs font-bold text-ink-3">
                    {heading}
                  </li>
                  {row}
                </Fragment>
              ) : (
                row
              );
            })}
            {editing && gaz.status === "loading" && !results.length && <li className="px-4 py-2.5 text-sm text-ink-3">Loading place names…</li>}
            {world?.status === "loading" && <li className="px-4 py-2.5 text-sm text-ink-3">Searching everywhere…</li>}
            {world?.status === "ready" && world.query === q.trim() && !world.results.length && <li className="px-4 py-2.5 text-sm text-ink-3">No places found for “{world.query}”.</li>}
          </ul>
          {world?.status === "ready" && world.results.length > 0 && (
            <p className="border-t border-rule px-4 py-1.5 text-[0.7rem] text-ink-3">
              Worldwide results by <a className="underline" href="https://nominatim.org" target="_blank" rel="noreferrer">Nominatim</a>, © OpenStreetMap contributors (ODbL)
            </p>
          )}
        </div>
      )}
      {gaz.status === "error" && (
        <p className="px-3 pb-2 text-xs text-fails">
          Place names failed to load.{" "}
          <button type="button" className="underline" onClick={gaz.retry}>
            Retry
          </button>
        </p>
      )}
    </div>
  );
}

function Bubble({ children, tone }: { children: ReactNode; tone?: "blue" }) {
  return <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tone === "blue" ? "bg-meets-soft text-meets" : "bg-sunken text-ink-2"}`}>{children}</span>;
}

/** Bold the part of a suggestion that matches what was typed. */
function Highlight({ text, q }: { text: string; q: string }) {
  const i = text.toLowerCase().indexOf(q.trim().toLowerCase());
  if (i < 0 || !q.trim()) return <>{text}</>;
  const j = i + q.trim().length;
  return (
    <>
      <span className="font-normal">{text.slice(0, i)}</span>
      {text.slice(i, j)}
      <span className="font-normal">{text.slice(j)}</span>
    </>
  );
}
