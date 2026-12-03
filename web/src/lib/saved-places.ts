/**
 * Places the person has saved, kept on this device only (localStorage). Components subscribe
 * through `useSavedPlaces`, which follows changes made elsewhere in the page and in other tabs.
 */
"use client";

import { useEffect, useState } from "react";

export interface SavedPlace {
  name: string;
  lon: number;
  lat: number;
  detail?: string | null;
}

const KEY = "accessmap:saved:v1";
const EVENT = "accessmap:saved";
export const MAX_SAVED = 30;

const same = (a: { lon: number; lat: number }, b: { lon: number; lat: number }) => Math.abs(a.lon - b.lon) < 1e-5 && Math.abs(a.lat - b.lat) < 1e-5;

export function parseSaved(raw: unknown): SavedPlace[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is SavedPlace => !!r && typeof r.name === "string" && Number.isFinite(r.lon) && Number.isFinite(r.lat) && Math.abs(r.lon) <= 180 && Math.abs(r.lat) <= 90)
    .map((r) => ({ name: r.name.replace(/[<>]/g, "").slice(0, 80), lon: r.lon, lat: r.lat, detail: typeof r.detail === "string" ? r.detail.slice(0, 80) : null }))
    .slice(0, MAX_SAVED);
}

export function loadSaved(): SavedPlace[] {
  try {
    return parseSaved(JSON.parse(window.localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return [];
  }
}

function store(list: SavedPlace[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_SAVED)));
  } catch {
    // storage unavailable: saving lasts for this page only
  }
  window.dispatchEvent(new Event(EVENT));
}

export const isSaved = (list: SavedPlace[], p: { lon: number; lat: number }) => list.some((s) => same(s, p));

/** Add the place if it is not saved yet, otherwise remove it. */
export function toggleSaved(p: SavedPlace): void {
  const list = loadSaved();
  store(isSaved(list, p) ? list.filter((s) => !same(s, p)) : [{ ...p }, ...list]);
}

export function useSavedPlaces(): SavedPlace[] {
  const [list, setList] = useState<SavedPlace[]>([]);
  useEffect(() => {
    const sync = () => setList(loadSaved());
    queueMicrotask(sync);
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}
