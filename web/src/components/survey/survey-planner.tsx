"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import Link from "next/link";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppShell, useSheetInset } from "@/components/app-shell";
import { Skeleton } from "@/components/ui";
import { createBaseMap, prefersReducedMotion } from "@/lib/basemap";
import { loadRegionsIndex, type RegionMeta } from "@/lib/regions";

/**
 * "If you could survey only ten places": a simulation built from
 * pipeline/run_survey_experiment.py. Strategies choose survey targets from
 * training trips; curves are evaluated on held-out trips. Every number shown
 * is read from survey_plans.json; nothing is computed differently here.
 */

interface Target {
  rank: number;
  id: string;
  kind: "crossing" | "kerb" | "street";
  name: string | null;
  lon: number;
  lat: number;
  through_test?: number;
}
interface Strategy {
  label: string;
  description: string;
  uses_trips: boolean;
  targets?: Target[];
  curve_f?: number[];
  curve_f_mean?: number[];
  curve_f_lo?: number[];
  curve_f_hi?: number[];
}
interface Plans {
  region: string;
  assumptions: string[];
  k_max: number;
  trips_test: number;
  strategies: Record<string, Strategy>;
}

const ORDER = ["greedy_fraction", "greedy_f", "frequency", "greedy_coverage", "cost_aware_f", "betweenness", "density"];
const COLOR = "#0b4f57";
const KIND: Record<Target["kind"], string> = {
  crossing: "Crossing with unknown kerbs",
  kerb: "Kerb of unknown type",
  street: "Street without mapped sidewalks",
};
const pct = (x: number | undefined) => (x === undefined ? "–" : `${Math.round(x * 100)}%`);
const EMPTY: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

function Curve({ plans, strategy, k }: { plans: Plans; strategy: string; k: number }) {
  const W = 360;
  const H = 150;
  const pad = { l: 34, r: 8, t: 8, b: 22 };
  const kmax = plans.k_max;
  const x = (i: number) => pad.l + (i / kmax) * (W - pad.l - pad.r);
  const all = Object.values(plans.strategies).flatMap((s) => [...(s.curve_f ?? []), ...(s.curve_f_hi ?? [])]);
  const lo = Math.max(0, Math.min(...all) - 0.03);
  const hi = Math.min(1, Math.max(...all) + 0.03);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const line = (c: number[]) => c.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const rnd = plans.strategies.random;
  const band =
    rnd?.curve_f_lo && rnd.curve_f_hi
      ? `${line(rnd.curve_f_hi)}${rnd.curve_f_lo.map((v, i) => `L${x(rnd.curve_f_lo!.length - 1 - i).toFixed(1)},${y(rnd.curve_f_lo![rnd.curve_f_lo!.length - 1 - i]).toFixed(1)}`).join("")}Z`
      : null;
  const sel = plans.strategies[strategy]?.curve_f ?? [];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label={`Share of held-out trips with nothing unknown, by number of places surveyed. Selected strategy at ${k}: ${pct(sel[k])}; random selection: ${pct(rnd?.curve_f_mean?.[k])}.`}
    >
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#d9d4c7" strokeDasharray="2 3" />
          <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" className="fill-ink-3 text-[9px]">
            {Math.round(v * 100)}%
          </text>
        </g>
      ))}
      {band && <path d={band} fill="#8f949b" opacity={0.25} />}
      {ORDER.filter((s) => s !== strategy && plans.strategies[s]?.curve_f).map((s) => (
        <path key={s} d={line(plans.strategies[s].curve_f!)} fill="none" stroke="#b9b2a2" strokeWidth={1} />
      ))}
      <path d={line(sel)} fill="none" stroke={COLOR} strokeWidth={2.4} />
      <line x1={x(k)} x2={x(k)} y1={pad.t} y2={H - pad.b} stroke="#14201c" strokeWidth={1} strokeDasharray="3 2" />
      <circle cx={x(k)} cy={y(sel[k] ?? 0)} r={4} fill={COLOR} stroke="#fff" strokeWidth={1.5} />
      <text x={pad.l} y={H - 6} className="fill-ink-3 text-[9px]">
        0 places
      </text>
      <text x={W - pad.r} y={H - 6} textAnchor="end" className="fill-ink-3 text-[9px]">
        {kmax} places surveyed
      </text>
    </svg>
  );
}

function SurveyMap({ targets, k, focus, region }: { targets: Target[]; k: number; focus: Target | null; region: RegionMeta | null }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const inset = useSheetInset();
  useEffect(() => {
    let cancelled = false;
    let handle: MlMap | null = null;
    createBaseMap(
      el.current!,
      { center: region?.center ?? [-122.32, 47.615], zoom: 14.3 },
      (map) => {
        mapRef.current = map;
        if (!map.getSource("t")) map.addSource("t", { type: "geojson", data: EMPTY });
        if (!map.getLayer("t-other"))
          map.addLayer({
            id: "t-other",
            type: "circle",
            source: "t",
            filter: ["!", ["get", "chosen"]],
            paint: {
              "circle-radius": 3,
              "circle-color": "#ffffff",
              "circle-stroke-color": "#8f949b",
              "circle-stroke-width": 1.2,
            },
          });
        if (!map.getLayer("t-chosen"))
          map.addLayer({
            id: "t-chosen",
            type: "circle",
            source: "t",
            filter: ["get", "chosen"],
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["get", "rank"], 1, 11, 25, 6],
              "circle-color": COLOR,
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
        setReady(true);
      },
      () => {},
    ).then(({ map }) => {
      if (cancelled) map.remove();
      else handle = map;
    });
    return () => {
      cancelled = true;
      handle?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- create once
  }, []);
  useEffect(() => {
    mapRef.current?.setPadding({ top: 0, left: 0, right: 0, bottom: inset });
  }, [ready, inset]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("t") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: targets.map((t) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [t.lon, t.lat] },
        properties: { rank: t.rank, chosen: t.rank <= k },
      })),
    });
  }, [ready, targets, k]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !region) return;
    map.fitBounds(
      [
        [region.bbox[0], region.bbox[1]],
        [region.bbox[2], region.bbox[3]],
      ],
      { padding: 30, duration: prefersReducedMotion() ? 0 : 700 },
    );
  }, [ready, region]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !focus) return;
    map.flyTo({
      center: [focus.lon, focus.lat],
      zoom: 17.5,
      duration: prefersReducedMotion() ? 0 : 800,
    });
  }, [ready, focus]);
  return (
    <div className="relative h-full w-full">
      <div
        ref={el}
        className="h-full w-full"
        role="region"
        aria-label="Map of simulated survey targets. The list in the panel names each place in order."
      />
      <p className="absolute top-3 left-3 rounded-md bg-ink px-2.5 py-1 text-xs font-bold text-white shadow">Simulation</p>
    </div>
  );
}

export function SurveyPlanner() {
  const [regions, setRegions] = useState<RegionMeta[] | null>(null);
  const [regionId, setRegionId] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [strategy, setStrategy] = useState("greedy_fraction");
  const [k, setK] = useState(10);
  const [focus, setFocus] = useState<Target | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadRegionsIndex()
      .then((idx) => {
        const rs = idx.regions.filter((r) => r.files.includes("survey_plans"));
        setRegions(rs);
        const q = new URLSearchParams(window.location.search).get("region");
        setRegionId(rs.find((r) => r.id === q)?.id ?? rs.find((r) => r.id === "seattle-capitol-hill")?.id ?? rs[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!regionId) return;
    let cancelled = false;
    window.history.replaceState(null, "", `/survey?region=${regionId}`);
    fetch(`/data/regions/${regionId}/survey_plans.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Plans>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((p) => !cancelled && setPlans(p))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [regionId]);

  const region = regions?.find((r) => r.id === regionId) ?? null;
  const s = plans?.strategies[strategy];
  const targets = useMemo(() => s?.targets ?? [], [s]);
  const base = s?.curve_f?.[0];
  const at = s?.curve_f?.[k];
  const rnd = plans?.strategies.random;

  const panel = (
    <div className="space-y-5 px-4 pb-6">
      <header className="space-y-1">
        <p className="text-sm font-bold tracking-wide text-brand uppercase">If you could survey only a few places</p>
        <h1 className="text-2xl leading-tight font-bold">Where should someone check first?</h1>
        <p className="text-sm text-ink-2">
          Hundreds of sample trips between real places depend on crossings and streets nobody has documented. Choose a budget and a strategy to see
          which places would be surveyed, and how many trips would no longer depend on anything unknown.
        </p>
      </header>
      {error && <p className="text-sm text-fails">Survey plans could not load ({error}).</p>}
      {regions && (
        <label className="block text-sm">
          <span className="font-bold">Area</span>
          <select
            className="mt-1 w-full rounded-md border border-rule-strong bg-surface px-2 py-2"
            value={regionId ?? ""}
            onChange={(e) => {
              setRegionId(e.target.value);
              setFocus(null);
            }}
          >
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.city}: {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!plans && !error && <Skeleton className="h-64" />}
      {plans && s && (
        <>
          <div>
            <label htmlFor="budget" className="flex items-baseline justify-between text-sm font-bold">
              Survey budget <span className="font-mono text-base">{k} places</span>
            </label>
            <input
              id="budget"
              type="range"
              min={1}
              max={plans.k_max}
              value={k}
              onChange={(e) => setK(Number(e.target.value))}
              className="mt-2 w-full accent-[#0b4f57]"
            />
          </div>
          <div aria-live="polite" className="rounded-xl bg-ink p-4 text-white">
            <p className="text-3xl font-bold tabular-nums">
              {pct(base)} → {pct(at)}
            </p>
            <p className="mt-1 text-sm text-white/85">
              of {plans.trips_test.toLocaleString("en-US")} held-out sample trips would have nothing unknown on their step-free path after surveying{" "}
              {k} places chosen by &ldquo;{s.label.toLowerCase()}
              &rdquo;. Picking places at random gets {pct(rnd?.curve_f_mean?.[k])} (95% of random picks: {pct(rnd?.curve_f_lo?.[k])}–
              {pct(rnd?.curve_f_hi?.[k])}).
            </p>
          </div>
          <figure className="space-y-1">
            <Curve plans={plans} strategy={strategy} k={k} />
            <figcaption className="text-xs text-ink-3">Teal: selected strategy. Grey lines: other strategies. Grey band: random choices.</figcaption>
          </figure>
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-bold">Strategy</legend>
            {ORDER.filter((id) => plans.strategies[id]?.curve_f).map((id) => {
              const st = plans.strategies[id];
              return (
                <label key={id} className="flex cursor-pointer gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-sunken has-[:checked]:bg-brand-soft">
                  <input type="radio" name="strategy" className="mt-1 accent-[#0b4f57]" checked={strategy === id} onChange={() => setStrategy(id)} />
                  <span>
                    <span className="font-bold">{st.label}</span> <span className="font-mono text-xs text-ink-3">{pct(st.curve_f?.[k])}</span>
                    <span className="block text-xs text-ink-3">{st.description}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <div>
            <h2 className="mb-1 text-sm font-bold">The {k} places to survey</h2>
            <ol className="divide-y divide-rule text-sm">
              {targets
                .filter((t) => t.rank <= k)
                .map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => setFocus(t)} className="flex w-full items-baseline gap-2 py-1.5 text-left hover:bg-sunken">
                      <span className="w-5 font-mono text-xs text-ink-3">{t.rank}.</span>
                      <span className="flex-1">
                        {t.name ?? (t.kind === "street" ? "Unnamed street or alley" : KIND[t.kind])}
                        <span className="block text-xs text-ink-3">{KIND[t.kind]}</span>
                      </span>
                    </button>
                  </li>
                ))}
            </ol>
          </div>
          <details className="text-sm text-ink-2">
            <summary className="cursor-pointer font-bold">Assumptions (this is a simulation)</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {plans.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
            <p className="mt-2">
              Places are chosen from training trips and scored on different, held-out trips.{" "}
              <Link href="/methodology#survey" className="font-bold text-brand underline">
                How the strategies compare
              </Link>
            </p>
          </details>
        </>
      )}
    </div>
  );

  return (
    <AppShell
      label="Survey planner"
      mode="survey"
      region={regionId}
      panel={panel}
      map={<SurveyMap targets={targets} k={k} focus={focus} region={region} />}
    />
  );
}
