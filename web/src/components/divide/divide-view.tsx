"use client";

import { useId, useMemo, useState } from "react";

type CI = [number, number, number] | null;
export interface District {
  name: string;
  sidewalk_km: number;
  corners: number;
  median_assessment_year: number | null;
  rings: number[][][];
  [metric: string]: unknown;
}
export interface DivideData {
  metrics: Record<string, { label: string; unit: string; explain: string }>;
  districts: District[];
  citywide: Record<string, number | null>;
  block_m: number;
  n_boot: number;
}

const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;

/** Single-hue sequential scale (light → dark teal), shared by map and legend. */
function color(v: number, lo: number, hi: number): string {
  const t = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5;
  const a = [0xef, 0xe9, 0xdb];
  const b = [0x0b, 0x4f, 0x57];
  return `rgb(${a.map((x, i) => Math.round(x + t * (b[i] - x))).join(",")})`;
}

type Verdict = "higher" | "lower" | "similar";
function verdict(ci: CI, city: number | null): Verdict {
  if (!ci || city === null) return "similar";
  if (ci[1] > city) return "higher";
  if (ci[2] < city) return "lower";
  return "similar";
}

export function DivideView({ data }: { data: DivideData }) {
  const keys = Object.keys(data.metrics);
  const [metric, setMetric] = useState(keys[0]);
  const [hover, setHover] = useState<string | null>(null);
  const groupId = useId();
  const m = data.metrics[metric];
  const city = data.citywide[metric] ?? null;

  const rows = useMemo(
    () =>
      data.districts
        .map((d) => ({ d, ci: d[metric] as CI }))
        .filter((r) => r.ci)
        .sort((a, b) => b.ci![0] - a.ci![0]),
    [data.districts, metric],
  );
  const lo = Math.min(...rows.map((r) => r.ci![0]));
  const hi = Math.max(...rows.map((r) => r.ci![0]));
  const maxX = Math.max(...rows.map((r) => r.ci![2]), city ?? 0) * 1.08 || 0.1;

  // Map projection (equirectangular, Seattle latitude).
  const all = data.districts.flatMap((d) => d.rings.flat());
  const minLon = Math.min(...all.map((p) => p[0]));
  const maxLon = Math.max(...all.map((p) => p[0]));
  const minLat = Math.min(...all.map((p) => p[1]));
  const maxLat = Math.max(...all.map((p) => p[1]));
  const k = Math.cos((47.6 * Math.PI) / 180);
  const W = 340;
  const sx = W / ((maxLon - minLon) * k);
  const H = Math.round((maxLat - minLat) * sx);
  const path = (rings: number[][][]) =>
    rings.map((ring) => ring.map((p, i) => `${i ? "L" : "M"}${((p[0] - minLon) * k * sx).toFixed(1)},${((maxLat - p[1]) * sx).toFixed(1)}`).join("") + "Z").join("");

  const higher = rows.filter((r) => verdict(r.ci, city) === "higher").map((r) => r.d.name);
  const lower = rows.filter((r) => verdict(r.ci, city) === "lower").map((r) => r.d.name);

  return (
    <div className="space-y-6">
      <div role="radiogroup" aria-labelledby={`${groupId}-l`} className="flex flex-wrap items-center gap-2">
        <span id={`${groupId}-l`} className="mr-1 text-sm font-bold text-ink-2">
          Compare districts by
        </span>
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={metric === key}
            onClick={() => setMetric(key)}
            className="rounded-full border border-rule-strong px-3.5 py-1.5 text-sm aria-checked:border-ink aria-checked:bg-ink aria-checked:text-white"
          >
            {data.metrics[key].label}
          </button>
        ))}
      </div>

      <p className="max-w-3xl text-ink-2" aria-live="polite">
        <strong className="text-ink">{m.label}:</strong> {m.explain} Citywide: <strong className="text-ink">{city === null ? "–" : pct(city)}</strong>.{" "}
        {higher.length > 0 && <>Clearly above the city rate (the whole 95% interval is higher): {higher.join(", ")}. </>}
        {lower.length > 0 && <>Clearly below: {lower.join(", ")}. </>}
        {higher.length + lower.length === 0 && <>No district differs from the city rate beyond the uncertainty. </>}
        The others overlap the city rate.
      </p>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <figure className="space-y-2">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-[340px]" role="img" aria-label={`Map of Seattle's neighbourhood districts shaded by ${m.label.toLowerCase()}; values are listed in the chart.`}>
            {data.districts.map((d) => {
              const ci = d[metric] as CI;
              return (
                <path
                  key={d.name}
                  d={path(d.rings)}
                  fill={ci ? color(ci[0], lo, hi) : "#eeebe3"}
                  stroke={hover === d.name ? "#14201c" : "#ffffff"}
                  strokeWidth={hover === d.name ? 2.2 : 1}
                  onMouseEnter={() => setHover(d.name)}
                  onMouseLeave={() => setHover(null)}
                >
                  <title>{`${d.name}: ${ci ? pct(ci[0]) : "no data"}`}</title>
                </path>
              );
            })}
          </svg>
          <figcaption className="flex items-center gap-2 text-xs text-ink-3">
            <span>{pct(lo, 0)}</span>
            <span className="h-2.5 w-32 rounded-sm" style={{ background: `linear-gradient(90deg, ${color(lo, lo, hi)}, ${color(hi, lo, hi)})` }} aria-hidden="true" />
            <span>{pct(hi, 0)}</span>
          </figcaption>
        </figure>

        <div className="overflow-x-auto" tabIndex={0} aria-label="Districts ranked, with 95% intervals">
          <table className="w-full min-w-[520px] text-sm">
            <caption className="sr-only">
              {m.label} by district with 95% block-bootstrap intervals; citywide {city === null ? "unknown" : pct(city)}.
            </caption>
            <thead>
              <tr className="text-left text-xs text-ink-3">
                <th scope="col" className="py-1.5 pr-3 font-normal">
                  District
                </th>
                <th scope="col" className="py-1.5 font-normal">
                  <span className="sr-only">Estimate and interval</span>
                </th>
                <th scope="col" className="py-1.5 pl-3 text-right font-normal">
                  Estimate [95% CI]
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ d, ci }) => {
                const v = verdict(ci, city);
                const x = (val: number) => `${(val / maxX) * 100}%`;
                return (
                  <tr key={d.name} className={`border-t border-rule/60 ${hover === d.name ? "bg-sunken" : ""}`} onMouseEnter={() => setHover(d.name)} onMouseLeave={() => setHover(null)}>
                    <th scope="row" className="py-2 pr-3 text-left font-normal whitespace-nowrap">
                      {d.name}
                      <span className="block text-xs text-ink-3">
                        {d.sidewalk_km.toLocaleString("en-US")} km sidewalk · {d.corners.toLocaleString("en-US")} corners
                      </span>
                    </th>
                    <td className="w-[45%] py-2" aria-hidden="true">
                      <div className="relative h-5">
                        {city !== null && <span className="absolute inset-y-0 w-px bg-ink-3" style={{ left: x(city) }} />}
                        <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-[#9fbfbc]" style={{ left: x(ci![1]), width: `calc(${x(ci![2])} - ${x(ci![1])})` }} />
                        <span
                          className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${v === "similar" ? "bg-ink-3" : "bg-brand"}`}
                          style={{ left: x(ci![0]) }}
                        />
                      </div>
                    </td>
                    <td className="py-2 pl-3 text-right font-mono text-xs whitespace-nowrap tabular-nums">
                      {pct(ci![0])} <span className="text-ink-3">[{pct(ci![1])}, {pct(ci![2])}]</span>
                      {v !== "similar" && <span className="sr-only"> (clearly {v} than the city rate)</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-ink-3">
            Dot: estimate (teal when the whole interval is above or below the city rate). Bar: 95% interval from resampling {data.block_m} m blocks
            ({data.n_boot.toLocaleString("en-US")} times). Vertical line: citywide rate.
          </p>
        </div>
      </div>
    </div>
  );
}
