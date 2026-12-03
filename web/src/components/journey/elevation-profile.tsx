"use client";

import { useId, useState } from "react";

import type { Graph, Route } from "@/lib/routing";
import { elevationProfile } from "@/lib/routing";

/** Slope bins (flat to steep): the same colours wherever slope is shown. */
const BINS: Array<[number, string]> = [
  [0.02, "#cfd8c4"],
  [0.05, "#e9cf6b"],
  [0.08, "#e5953d"],
  [0.12, "#c8502c"],
  [Infinity, "#7d1f45"],
];
const gradeColor = (g: number) => BINS.find(([max]) => Math.abs(g) < max)![1];

export interface ProfilePoint {
  d: number;
  z: number;
  lon: number;
  lat: number;
}

/**
 * Elevation along a route as an interactive, accessible SVG chart. Segments are
 * coloured by slope; hovering, touching or using the arrow keys reports a point
 * (distance, elevation, slope) and its location via ``onPoint`` for the map marker.
 */
export function ElevationProfile({
  g,
  route,
  color,
  label,
  onPoint,
}: {
  g: Graph;
  route: Route;
  color: string;
  label: string;
  onPoint?: (p: ProfilePoint | null) => void;
}) {
  const pts: ProfilePoint[] = [];
  elevationProfile(g, route).forEach((p, i) => {
    if (p.z !== null) pts.push({ d: p.d, z: p.z, lon: g.lon[route.nodes[i]], lat: g.lat[route.nodes[i]] });
  });
  return <ElevationChart points={pts} color={color} label={label} onPoint={onPoint} />;
}

/** The chart itself, from precomputed points (e.g. a trip planned in a worker). */
export function ElevationChart({
  points: pts,
  color,
  label,
  onPoint,
  height = 160,
  width = 560,
  markers = [],
}: {
  points: ProfilePoint[];
  color: string;
  label: string;
  onPoint?: (p: ProfilePoint | null) => void;
  height?: number;
  /** Drawing width; match the space it is shown in so text stays legible. */
  width?: number;
  /** Things along the route (distance from start), drawn as dots under the profile. */
  markers?: Array<{ d: number; color: string; ring?: boolean }>;
}) {
  const [active, setActive] = useState<number | null>(null);
  const descId = useId();
  if (pts.length < 2) return <p className="text-sm text-ink-3">No elevation data for this route.</p>;
  const W = width;
  const H = height;
  const pad = { l: 40, r: 10, t: 12, b: 24 };
  const maxD = pts[pts.length - 1].d || 1;
  let lo = Math.min(...pts.map((p) => p.z));
  let hi = Math.max(...pts.map((p) => p.z));
  if (hi - lo < 10) {
    const mid = (hi + lo) / 2;
    lo = mid - 5;
    hi = mid + 5;
  }
  const x = (d: number) => pad.l + (d / maxD) * (W - pad.l - pad.r);
  const y = (z: number) => pad.t + (1 - (z - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.d).toFixed(1)},${y(p.z).toFixed(1)}`).join("");
  const area = `${line}L${x(maxD).toFixed(1)},${H - pad.b}L${x(0).toFixed(1)},${H - pad.b}Z`;
  const grade = (i: number) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, Math.max(1, i))];
    return b.d > a.d ? (b.z - a.z) / (b.d - a.d) : 0;
  };
  const choose = (i: number | null) => {
    setActive(i);
    onPoint?.(i === null ? null : pts[i]);
  };
  const nearest = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const d = (((clientX - r.left) / r.width) * W - pad.l) / (W - pad.l - pad.r) * maxD;
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(p.d - d) < Math.abs(pts[best].d - d)) best = i;
    });
    return best;
  };
  const a = active === null ? null : pts[active];
  const start = pts[0].z;
  const end = pts[pts.length - 1].z;
  return (
    <figure className="space-y-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none outline-offset-2"
        role="slider"
        tabIndex={0}
        aria-label={`Elevation profile, ${label}`}
        aria-describedby={descId}
        aria-valuemin={0}
        aria-valuemax={Math.round(maxD)}
        aria-valuenow={a ? Math.round(a.d) : 0}
        aria-valuetext={a ? `${Math.round(a.d)} m along, ${a.z.toFixed(0)} m above sea level, slope ${Math.round(Math.abs(grade(active!)) * 100)}%` : "Use the arrow keys to move along the route"}
        onPointerMove={(e) => choose(nearest(e.clientX, e.currentTarget))}
        onPointerDown={(e) => choose(nearest(e.clientX, e.currentTarget))}
        onPointerLeave={() => choose(null)}
        onBlur={() => choose(null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 1;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") choose(Math.min(pts.length - 1, (active ?? -1) + step));
          else if (e.key === "ArrowLeft" || e.key === "ArrowDown") choose(Math.max(0, (active ?? 1) - step));
          else if (e.key === "Home") choose(0);
          else if (e.key === "End") choose(pts.length - 1);
          else return;
          e.preventDefault();
        }}
      >
        {[lo, (lo + hi) / 2, hi].map((z) => (
          <g key={z}>
            <line x1={pad.l} x2={W - pad.r} y1={y(z)} y2={y(z)} stroke="#d9d4c7" strokeDasharray="2 3" />
            <text x={pad.l - 6} y={y(z) + 3} textAnchor="end" className="fill-ink-3 text-[10px]">
              {z.toFixed(0)} m
            </text>
          </g>
        ))}
        <path d={area} fill={color} opacity={0.1} />
        {pts.slice(1).map((p, i) => (
          <line
            key={i}
            x1={x(pts[i].d)}
            y1={y(pts[i].z)}
            x2={x(p.d)}
            y2={y(p.z)}
            stroke={p.d - pts[i].d >= 5 ? gradeColor((p.z - pts[i].z) / (p.d - pts[i].d)) : color}
            strokeWidth={3.2}
            strokeLinecap="round"
          />
        ))}
        <path d={line} fill="none" stroke="#14201c" strokeOpacity={0.25} strokeWidth={0.8} />
        {a && (
          <g>
            <line x1={x(a.d)} x2={x(a.d)} y1={pad.t} y2={H - pad.b} stroke="#14201c" strokeWidth={1} />
            <circle cx={x(a.d)} cy={y(a.z)} r={4.5} fill="#fff" stroke="#14201c" strokeWidth={2} />
          </g>
        )}
        {markers.map((mk, i) => (
          <circle key={i} cx={x(Math.min(maxD, Math.max(0, mk.d)))} cy={H - pad.b + 1} r={3.4} fill={mk.ring ? "#ffffff" : mk.color} stroke={mk.ring ? "#14201c" : "#ffffff"} strokeWidth={1.4} />
        ))}
        <text x={pad.l} y={H - 6} className="fill-ink-3 text-[10px]">
          start
        </text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="fill-ink-3 text-[10px]">
          {maxD >= 1000 ? `${(maxD / 1000).toFixed(2)} km` : `${Math.round(maxD)} m`}
        </text>
      </svg>
      <figcaption id={descId} className="flex flex-wrap items-baseline gap-x-3 text-xs text-ink-3">
        {a ? (
          <span className="font-mono text-ink">
            {Math.round(a.d)} m · {a.z.toFixed(0)} m above sea level · slope {Math.round(Math.abs(grade(active!)) * 100)}%
          </span>
        ) : (
          <span>
            {start.toFixed(0)} m to {end.toFixed(0)} m above sea level · colour shows estimated slope
          </span>
        )}
      </figcaption>
    </figure>
  );
}
