import Link from "next/link";

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

import type { RegionMeta } from "@/lib/regions";

interface Target {
  rank: number;
  kind: "crossing" | "kerb" | "street";
  name: string | null;
  lon: number;
  lat: number;
  trips_through: number;
  resolved_share_after: number;
}
interface Survey {
  trips_routed: number;
  trips_with_unknown: number;
  trips_without_route: number;
  baseline_resolved_share: number;
  places: number;
  targets: Target[];
}

const KIND: Record<Target["kind"], string> = {
  crossing: "Crossing with unknown kerbs",
  kerb: "Kerb of unknown type",
  street: "Street without mapped sidewalks",
};

export function readSurvey(regionId: string): Survey | null {
  const p = path.join(process.cwd(), "public", "data", "regions", regionId, "survey.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf-8")) as Survey) : null;
}

/** Share of trips with nothing unknown on their step-free path, after surveying the top k targets. */
function Curve({ s }: { s: Survey }) {
  const W = 300;
  const H = 110;
  const pad = { l: 30, r: 8, t: 8, b: 20 };
  const pts = [{ k: 0, y: s.baseline_resolved_share }, ...s.targets.map((t) => ({ k: t.rank, y: t.resolved_share_after }))];
  const maxK = pts[pts.length - 1].k || 1;
  const x = (k: number) => pad.l + (k / maxK) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v) * (H - pad.t - pad.b);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.k).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full max-w-sm"
      role="img"
      aria-label={`Trips with nothing unknown on their step-free path: ${Math.round(s.baseline_resolved_share * 100)}% today, ${Math.round(last.y * 100)}% after surveying the top ${last.k} places.`}
    >
      {[0, 0.5, 1].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#d9d4c7" strokeDasharray="2 3" />
          <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" className="fill-ink-3 text-[9px]">
            {v * 100}%
          </text>
        </g>
      ))}
      <path d={`${d}L${x(last.k)},${y(0)}L${x(0)},${y(0)}Z`} fill="#0b4f57" opacity={0.1} />
      <path d={d} fill="none" stroke="#0b4f57" strokeWidth={2} />
      <circle cx={x(0)} cy={y(pts[0].y)} r={3} fill="#0b4f57" />
      <circle cx={x(last.k)} cy={y(last.y)} r={3} fill="#0b4f57" />
      <text x={pad.l} y={H - 5} className="fill-ink-3 text-[9px]">
        today
      </text>
      <text x={W - pad.r} y={H - 5} textAnchor="end" className="fill-ink-3 text-[9px]">
        {last.k} places surveyed
      </text>
    </svg>
  );
}

export function SurveyPriority({ region }: { region: RegionMeta }) {
  const s = readSurvey(region.id);
  if (!s || !s.targets.length) return null;
  const t10 = s.targets[Math.min(9, s.targets.length - 1)];
  return (
    <div className="mt-4 border-t border-rule pt-4">
      <h3 className="font-bold">Where would a survey help most?</h3>
      <p className="mt-1 text-sm text-ink-2">
        Of {s.trips_routed.toLocaleString("en-US")} sample trips between real places here, only{" "}
        <strong>{Math.round(s.baseline_resolved_share * 100)}%</strong> have a step-free path with nothing unknown on it. Checking the{" "}
        {t10.rank} places below would raise that to <strong>{Math.round(t10.resolved_share_after * 100)}%</strong>, if what surveyors find can be
        recorded.
      </p>
      <div className="mt-3 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Curve s={s} />
        <ol className="space-y-1 text-sm">
          {s.targets.slice(0, 5).map((t) => (
            <li key={t.rank} className="flex items-baseline gap-2">
              <span className="w-5 shrink-0 font-mono text-xs text-ink-3">{t.rank}.</span>
              <Link
                href={`/explore?region=${region.id}&layers=paths,crossings,survey&at=${t.lon.toFixed(5)},${t.lat.toFixed(5)}&r=150`}
                className="min-w-0 flex-1 underline-offset-2 hover:underline"
              >
                <span className="font-bold">{t.name ?? (t.kind === "street" ? "Unnamed service road or alley" : KIND[t.kind])}</span>
                <span className="block text-xs text-ink-3">
                  {KIND[t.kind]} · on {t.trips_through} sample trips
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
      <p className="mt-2 text-xs text-ink-3">
        Trips: up to {s.trips_routed + s.trips_without_route} pairs of {s.places.toLocaleString("en-US")} named places 300–1,500 m apart, routed with the
        &ldquo;avoid steps&rdquo; profile. A survey removes uncertainty; it may also confirm a barrier.
      </p>
    </div>
  );
}
