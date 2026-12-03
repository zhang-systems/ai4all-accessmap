"use client";

import { AreaReport } from "@/components/explore/area-report";
import type { AreaAnalysis, NearbyItem } from "@/lib/analysis";
import type { RegionMeta, RegionsIndex } from "@/lib/regions";

import { AccessTag, type Access } from "./category";
import { IClose, IDirections, IGlobe, IShare, IStairs, IStar } from "./icons";
import type { LoadStatus } from "./use-map-data";

export interface PlaceView {
  lon: number;
  lat: number;
  name: string | null;
  kind?: string | null;
  detail?: string | null;
}

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const SOURCE_SHORT: Record<string, string> = { osm: "OpenStreetMap", project_sidewalk: "volunteer audits", sdot: "city records", dcgis: "city records", nycdot: "city records", columbusgis: "city records", pmr: "municipal survey" };

export function PlaceCard({
  place,
  index,
  region,
  analysis,
  status,
  radius,
  onRadius,
  live,
  onLoadLive,
  onDirections,
  onShare,
  shared,
  onClose,
  onFocusItem,
  access,
  saved,
  onToggleSave,
}: {
  access?: Access;
  saved: boolean;
  onToggleSave: () => void;
  place: PlaceView;
  index: RegionsIndex;
  region: RegionMeta | null;
  analysis: AreaAnalysis | null;
  status: LoadStatus;
  radius: number;
  onRadius: (r: number) => void;
  live: { active: boolean; status: LoadStatus; onRetry?: () => void };
  onLoadLive: () => void;
  onDirections: () => void;
  onShare: () => void;
  shared: boolean;
  onClose: () => void;
  onFocusItem: (it: NearbyItem) => void;
}) {
  const title = place.name ?? "Dropped pin";
  const coords = `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}`;
  const sub = place.kind === "pin" ? [coords, region?.city].filter(Boolean).join(" · ") : [place.detail, region ? `${region.city} · ${region.name}` : null].filter(Boolean).join(" · ") || coords;
  const covered = !!region;
  return (
    <article aria-labelledby="place-title" className="pb-4">
      <div className="flex items-start gap-2 px-4 pt-4">
        <div className="min-w-0 flex-1">
          <h2 id="place-title" className="text-[1.35rem] leading-tight font-bold">
            {title}
          </h2>
          <p className="mt-0.5 text-sm text-ink-3">{sub}</p>
          {access !== undefined && (
            <p className="mt-1.5">
              <AccessTag access={access} />
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Close place" className="-mt-1 -mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-sunken">
          <IClose />
        </button>
      </div>

      <div className="mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
        <button type="button" onClick={onDirections} className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-meets px-4 text-sm font-bold text-white hover:bg-[#184d8c]">
          <IDirections className="h-[18px] w-[18px]" />
          Directions
        </button>
        <button
          type="button"
          onClick={onToggleSave}
          aria-pressed={saved}
          className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-rule-strong px-4 text-sm font-bold text-meets hover:bg-meets-soft/50 aria-pressed:border-meets aria-pressed:bg-meets-soft"
        >
          <IStar className="h-[18px] w-[18px]" filled={saved} />
          {saved ? "Saved" : "Save"}
        </button>
        <button type="button" onClick={onShare} className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-rule-strong px-4 text-sm font-bold text-meets hover:bg-meets-soft/50">
          <IShare className="h-[18px] w-[18px]" />
          {shared ? "Link copied" : "Share"}
        </button>
      </div>

      {covered ? (
        <p className="mx-4 mt-3 rounded-xl bg-brand-soft/70 px-3 py-2 text-xs text-brand-strong">
          <span className="font-bold">Detailed area.</span> {region!.sources.map((s) => SOURCE_SHORT[s] ?? s).filter((v, i, a) => a.indexOf(v) === i).join(", ")} checked against each other.
        </p>
      ) : (
        <div className="mx-4 mt-3 space-y-2 rounded-xl bg-sunken p-3 text-sm text-ink-2">
          <p>
            <span className="font-bold text-ink">Outside AccessMap&apos;s detailed areas.</span> Detailed, cross-checked data covers {new Set(index.regions.map((r) => r.city)).size} cities so far.
            {live.active ? "" : " You can still see what OpenStreetMap volunteers have mapped here."}
          </p>
          {!live.active && (
            <button type="button" onClick={onLoadLive} className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-bold text-white hover:bg-brand-strong">
              <IGlobe className="h-[18px] w-[18px]" />
              Show OpenStreetMap details around here
            </button>
          )}
          {live.active && live.status === "loading" && <p role="status">Asking OpenStreetMap… this can take up to a minute when its servers are busy.</p>}
          {live.status === "error" && (
            <p className="text-fails">
              OpenStreetMap did not respond.{" "}
              <button type="button" className="font-bold underline" onClick={live.onRetry}>
                Try again
              </button>
            </p>
          )}
          {live.active && live.status === "ready" && <p className="text-xs">Only OpenStreetMap is available here: nothing to cross-check it against. © OpenStreetMap contributors (ODbL)</p>}
        </div>
      )}

      {(covered || live.active) && status === "loading" && (
        <div className="mx-4 mt-4 space-y-2">
          <div className="skeleton h-16" />
          <div className="skeleton h-24" />
        </div>
      )}

      {analysis && <AtAGlance a={analysis} radius={radius} onRadius={onRadius} limitRadius={!covered} onFocusItem={onFocusItem} />}
    </article>
  );
}

function AtAGlance({ a, radius, onRadius, limitRadius, onFocusItem }: { a: AreaAnalysis; radius: number; onRadius: (r: number) => void; limitRadius: boolean; onFocusItem: (it: NearbyItem) => void }) {
  const k = a.crossings.kerbStatus;
  const sf = k.step_free ?? 0;
  const raised = k.raised ?? 0;
  const unknown = Math.max(0, a.crossings.total - sf - raised);
  const stairs = a.steps.count - (a.steps.ramp.yes ?? 0);
  const ent = a.entrances[0];
  const total = Math.max(1, a.crossings.total);
  return (
    <section aria-labelledby="glance-h" className="mt-4 border-t border-rule px-4 pt-4">
      <div className="flex items-center gap-2">
        <h3 id="glance-h" className="text-base font-bold">
          Around here
        </h3>
        <label className="ml-auto flex items-center gap-1.5 text-sm text-ink-3">
          <span className="sr-only">Distance</span>
          within
          <select value={radius} onChange={(e) => onRadius(Number(e.target.value))} className="rounded-lg border border-rule-strong bg-surface px-2 py-1 text-sm text-ink">
            {[150, 300, 500, 800]
              .filter((r) => !limitRadius || r <= 500)
              .map((r) => (
                <option key={r} value={r}>
                  {r} m
                </option>
              ))}
          </select>
        </label>
      </div>

      <div className="mt-3 rounded-xl border border-rule p-3">
        <p className="text-sm">
          <span className="font-bold">{a.crossings.total} crossings</span>
          <span className="text-ink-3"> · curbs at each one</span>
        </p>
        <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden="true">
          <span className="bg-meets" style={{ width: `${(sf / total) * 100}%` }} />
          <span className="bg-fails" style={{ width: `${(raised / total) * 100}%` }} />
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-meets" aria-hidden="true" />
            {sf} step-free
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-fails" aria-hidden="true" />
            {raised} raised
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-unknown bg-white" aria-hidden="true" />
            {unknown} nobody has recorded
          </li>
        </ul>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-rule p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            <IStairs className={`h-4 w-4 ${stairs ? "text-fails" : "text-ink-3"}`} />
            {stairs ? `${stairs} stairway${stairs === 1 ? "" : "s"}` : "No stairs mapped"}
          </p>
          <p className="mt-0.5 text-xs text-ink-3">{stairs ? "without a documented ramp" : "on mapped paths nearby"}</p>
        </div>
        <div className="rounded-xl border border-rule p-3">
          <p className="text-sm font-bold">{ent ? (ent.stepFree === true ? "Step-free entrance" : ent.stepFree === false ? "Entrance has steps" : "Entrance mapped") : "No entrance mapped"}</p>
          <p className="mt-0.5 text-xs text-ink-3">{ent ? `${fmtM(ent.distanceM)} away${ent.stepFree === null ? ", no step information" : ""}` : "within 60 m of this spot"}</p>
        </div>
      </div>

      {a.nearby.length > 0 && (
        <div className="mt-4">
          <h4 className="text-sm font-bold">Nearest things to know about</h4>
          <ul className="mt-1">
            {a.nearby.slice(0, 5).map((it) => (
              <li key={`${it.layer}-${it.index}`}>
                <button type="button" onClick={() => onFocusItem(it)} className="flex w-full items-baseline gap-2 rounded-lg px-1 py-1.5 text-left text-sm hover:bg-sunken">
                  <span className="h-2 w-2 shrink-0 translate-y-[-1px] rounded-full bg-fails" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{it.label}</span>
                  <span className="shrink-0 text-xs text-ink-3 tabular-nums">{fmtM(it.distanceM)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="group mt-4 rounded-xl border border-rule">
        <summary className="cursor-pointer list-none px-3 py-2.5 text-sm font-bold hover:bg-sunken/60">Everything documented within {radius} m</summary>
        <div className="border-t border-rule p-3">
          <AreaReport a={a} title={`Within ${radius} m`} onFocus={onFocusItem} />
        </div>
      </details>
    </section>
  );
}
