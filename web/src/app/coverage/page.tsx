import type { Metadata } from "next";
import Link from "next/link";

import { fmtInt } from "@/components/ui";
import { hexPaths, rampColor, readLayer, readRegionsIndex } from "@/lib/coverage-server";
import type { RegionMeta } from "@/lib/regions";

import { SurveyPriority } from "./survey-priority";

export const metadata: Metadata = {
  title: "Data coverage",
  description:
    "How completely each region's sidewalks, crossings and places are documented in OpenStreetMap, crowd audits and city records, and where information is missing.",
};

type Totals = RegionMeta["coverage"];
const share = (t: Totals, num: string, den: string) => ((t[den] as number) > 0 ? (t[num] as number) / (t[den] as number) : null);
const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;

const INDICATORS: Array<{ label: string; num: string; den: string; unit: "count" | "m" }> = [
  { label: "Crossings with kerb information", num: "crossings_kerb", den: "crossings", unit: "count" },
  { label: "Crossings with tactile-paving information", num: "crossings_tactile", den: "crossings", unit: "count" },
  { label: "Path length with surface", num: "path_surface_m", den: "path_m", unit: "m" },
  { label: "Path length with smoothness", num: "path_smoothness_m", den: "path_m", unit: "m" },
  { label: "Path length with width", num: "path_width_m", den: "path_m", unit: "m" },
  { label: "Path length with incline", num: "path_incline_m", den: "path_m", unit: "m" },
  { label: "Named places with wheelchair information", num: "places_wheelchair", den: "places", unit: "count" },
];

function Bar({ value }: { value: number | null }) {
  return (
    <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden="true">
      <span className="block h-full rounded-full bg-brand" style={{ width: `${(value ?? 0) * 100}%` }} />
    </span>
  );
}

function HexMap({ region, metric, label }: { region: RegionMeta; metric: "osm_index" | "kerb"; label: string }) {
  const layer = readLayer(region.id, "coverage");
  const { paths, width, height } = hexPaths(
    layer,
    region.bbox,
    320,
    (p) => (metric === "osm_index" ? (p.osm_index as number | null) : (p.crossings as number) > 0 ? (p.crossings_kerb as number) / (p.crossings as number) : null),
    (p) =>
      metric === "osm_index"
        ? p.osm_index === null
          ? "Nothing to document"
          : `Documentation index ${Math.round((p.osm_index as number) * 100)}%`
        : (p.crossings as number) > 0
          ? `${p.crossings_kerb} of ${p.crossings} crossings with kerb information`
          : "No crossings",
  );
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full rounded-md border border-rule bg-[#f4f1ea]" role="img" aria-label={`${label}, ${region.city} ${region.name}`}>
        {paths.map((h, i) => (
          <path key={i} d={h.d} fill={rampColor(h.value)} stroke={h.value === null ? "#c9c3b4" : "#ffffff"} strokeWidth={h.value === null ? 0.6 : 0.8} strokeDasharray={h.value === null ? "2 2" : undefined}>
            <title>{h.title}</title>
          </path>
        ))}
      </svg>
      <figcaption className="text-xs text-ink-3">{label}</figcaption>
    </figure>
  );
}

function RegionCard({ r }: { r: RegionMeta }) {
  const t = r.coverage;
  const gaps = t.cells_with_crossings ? `${t.cells_without_kerb_info} of ${t.cells_with_crossings}` : "0";
  return (
    <article className="rounded-lg border border-rule bg-surface p-5">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-xl font-bold">{r.city}</h2>
        <p className="text-ink-3">{r.name}</p>
        <Link href={`/explore?region=${r.id}&layers=coverage,crossings`} className="ml-auto text-sm font-bold text-brand underline underline-offset-2">
          Open in explorer
        </Link>
      </header>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <HexMap region={r} metric="osm_index" label="OSM documentation index per hexagon (~0.1 km²)" />
        <HexMap region={r} metric="kerb" label="Share of crossings with kerb information" />
      </div>
      <p className="mt-3 text-sm text-ink-2">
        <span className="font-bold text-ink">{gaps}</span> hexagons that contain crossings have no kerb information for any of them.
      </p>
      <ul className="mt-4 space-y-3">
        {INDICATORS.map((ind) => {
          const v = share(t, ind.num, ind.den);
          const den = t[ind.den] as number;
          return (
            <li key={ind.label} className="text-sm">
              <div className="flex items-baseline gap-2">
                <span className="text-ink-2">{ind.label}</span>
                <span className="ml-auto font-mono text-xs tabular-nums">{pct(v)}</span>
              </div>
              <Bar value={v} />
              <span className="text-xs text-ink-3">
                {ind.unit === "m" ? `${km(t[ind.num] as number)} of ${km(den)}` : `${fmtInt(t[ind.num] as number)} of ${fmtInt(den)}`}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-rule pt-4 text-sm sm:grid-cols-3">
        {r.sources.includes("project_sidewalk") && (
          <div>
            <dt className="text-xs text-ink-3">Streets audited (Project Sidewalk)</dt>
            <dd className="font-bold">{km(t.ps_audited_m as number)}</dd>
          </div>
        )}
        {r.sources.includes("project_sidewalk") && (
          <div>
            <dt className="text-xs text-ink-3">Crowd labels</dt>
            <dd className="font-bold">{fmtInt(t.ps_labels as number)}</dd>
          </div>
        )}
        {(t.inv_ramps as number) > 0 && (
          <div>
            <dt className="text-xs text-ink-3">City curb-ramp records</dt>
            <dd className="font-bold">
              {fmtInt(t.inv_ramps as number)} <span className="font-normal text-ink-3">({fmtInt(t.inv_ramps_missing as number)} without ramp)</span>
            </dd>
          </div>
        )}
        {(t.inv_sidewalk_m as number) > 0 && (
          <div>
            <dt className="text-xs text-ink-3">City sidewalk records</dt>
            <dd className="font-bold">{km(t.inv_sidewalk_m as number)}</dd>
          </div>
        )}
        {(t.pmr_m as number) > 0 && (
          <div>
            <dt className="text-xs text-ink-3">Municipal survey, measured width</dt>
            <dd className="font-bold">{km(t.pmr_m as number)}</dd>
          </div>
        )}
      </dl>
      <SurveyPriority region={r} />
    </article>
  );
}

export default function CoveragePage() {
  const index = readRegionsIndex();
  const comps = index.osm_index_components.map((c) => c.label.toLowerCase()).join("; ");
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6">
      <header className="max-w-3xl space-y-3">
        <p className="eyebrow">Data coverage</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Where is accessibility information missing?</h1>
        <p className="prose-am text-lg">
          Before trusting any accessibility map, check how much it actually knows. These panels show what share of each region&apos;s mapped
          infrastructure carries accessibility details in OpenStreetMap, and what crowd audits and city records add. Coverage is not quality: a
          well-documented area can be full of recorded barriers, and an undocumented one is unknown, not inaccessible.
        </p>
        <p className="text-sm text-ink-3">
          The OSM documentation index of a hexagon is the mean of the shares that apply there ({comps}). Hexagons with nothing to document are
          dashed. Grid: H3 resolution {index.coverage_resolution}. OSM data as of {index.regions[0]?.osm_fetched_at?.slice(0, 10) ?? "unknown"}.
        </p>
        <div aria-hidden="true" className="flex items-center gap-2 pt-1 text-xs text-ink-3">
          <span>0%</span>
          <span className="h-3 w-48 rounded-sm" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((v) => rampColor(v)).join(", ")})` }} />
          <span>100% documented</span>
          <span className="ml-3 inline-block h-3 w-3.5 border border-dashed border-[#c9c3b4]" />
          <span>nothing to document</span>
        </div>
      </header>
      <div className="mt-8 grid gap-6 xl:grid-cols-2">
        {index.regions.map((r) => (
          <RegionCard key={r.id} r={r} />
        ))}
      </div>
    </div>
  );
}
