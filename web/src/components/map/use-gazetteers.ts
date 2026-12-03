"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { loadLayer } from "@/lib/layers";
import { Gazetteer, gazetteerEntries, type GazEntry } from "@/lib/location-search";
import { layerUrl, type RegionMeta } from "@/lib/regions";

export type Status = "idle" | "loading" | "ready" | "error";

/** Loads every region's gazetteer once; indexes are built lazily and memoised. */
export function useGazetteers(regions: RegionMeta[], activeRegion: string | null, enabled: boolean) {
  const [entries, setEntries] = useState<GazEntry[] | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    // Start once per attempt; status changes must not cancel the in-flight load. Wait for the
    // region list: starting with none would report "ready" with an empty gazetteer, and a query
    // handed over in the URL would then run against nothing.
    if (!enabled || !regions.length || started.current === attempt) return;
    started.current = attempt;
    queueMicrotask(() => mounted.current && setStatus("loading"));
    Promise.all(regions.map((r) => loadLayer(layerUrl(r.id, "gazetteer")).then((l) => (l ? gazetteerEntries(l, r.id) : []))))
      .then((lists) => {
        if (!mounted.current) return;
        setEntries(lists.flat());
        setStatus("ready");
      })
      .catch(() => mounted.current && setStatus("error"));
  }, [enabled, regions, attempt]);

  const named = useMemo(() => (entries ? new Gazetteer(entries.filter((e) => e.kind !== "address")) : null), [entries]);
  const addressCache = useRef(new Map<string, Gazetteer>());
  const addresses = (regionId: string | null): Gazetteer | null => {
    if (!entries) return null;
    const key = regionId ?? "*";
    let g = addressCache.current.get(key);
    if (!g) {
      g = new Gazetteer(entries.filter((e) => e.kind === "address" && (!regionId || e.regionId === regionId)));
      addressCache.current.set(key, g);
    }
    return g;
  };
  return { status, named, addresses, activeRegion, retry: () => setAttempt((a) => a + 1) };
}

