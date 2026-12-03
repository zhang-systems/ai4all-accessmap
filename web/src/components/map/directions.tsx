"use client";

import { useState } from "react";

import { ElevationChart } from "@/components/journey/elevation-profile";
import { TRIP_PRESETS } from "@/lib/destinations";
import { describePrefs, PACE_MPS, type MobilityPrefs } from "@/lib/preferences";
import type { RegionMeta } from "@/lib/regions";
import { stepText, TAG_LABEL, type Candidate, type NoteKind, type RouteNote, type RouteStep, type TripResult } from "@/lib/trip";
import type { Place } from "@/lib/workspace-state";

import { IBack, IChevronDown, IInfo, IPin, IShare, ISliders, IStairs, ISwap, IWarning, IWheel } from "./icons";
import { PlaceSearch, type PlaceHit } from "./place-search";

export type TripState =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | { status: "ready"; key: string; result: TripResult }
  | { status: "error"; key: string; message: string }
  | { status: "unsupported"; reason: "outside" | "different_regions" };

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
/** Minutes at the person's chosen pace (see PACE_MPS). */
const fmtMin = (m: number, mps: number) => `${Math.max(1, Math.round(m / mps / 60))} min`;

export const NOTE_TEXT: Record<NoteKind, string> = {
  stairs: "Stairs",
  raised_kerb: "Raised curb",
  barrier: "Barrier",
  unknown_crossing: "Crossing with unrecorded curbs",
  steep: "Steep stretch",
  no_sidewalk: "No sidewalk mapped",
};

export function noteDetail(n: RouteNote): string {
  if (n.kind === "steep") return `about ${Math.round((n.grade ?? 0) * 100)}% for ${fmtM(n.lengthM ?? 0)} (estimated from terrain data)`;
  if (n.kind === "no_sidewalk") return `${fmtM(n.lengthM ?? 0)} along a street with no sidewalk in OpenStreetMap`;
  if (n.kind === "unknown_crossing") return "No source records whether these curbs are step-free";
  return "Documented in OpenStreetMap";
}

export function DirectionsPanel({
  regions,
  activeRegion,
  from,
  to,
  onFrom,
  onTo,
  onSwap,
  onClose,
  onExample,
  prefs,
  onEditPrefs,
  trip,
  selected,
  onSelect,
  onHover,
  onFocus,
  pickMode,
  onPickMode,
  onShare,
  shared,
  avoidCount,
  onAvoid,
  onClearAvoid,
}: {
  onShare: () => void;
  shared: boolean;
  avoidCount: number;
  onAvoid: (n: RouteNote) => void;
  onClearAvoid: () => void;
  regions: RegionMeta[];
  activeRegion: string | null;
  from: Place | null;
  to: Place | null;
  onFrom: (p: PlaceHit | null) => void;
  onTo: (p: PlaceHit | null) => void;
  onSwap: () => void;
  onClose: () => void;
  onExample: (id: string) => void;
  prefs: MobilityPrefs;
  onEditPrefs: () => void;
  trip: TripState;
  selected: number;
  onSelect: (i: number) => void;
  onHover: (p: [number, number] | null) => void;
  onFocus: (lon: number, lat: number) => void;
  pickMode: "from" | "to" | null;
  onPickMode: (m: "from" | "to" | null) => void;
}) {
  const result = trip.status === "ready" ? trip.result : null;
  const cands = result?.candidates ?? [];
  const [showAll, setShowAll] = useState(false);
  const visible = showAll || selected >= 3 ? cands : cands.slice(0, 3);
  const pickBtn = (which: "from" | "to") => (
    <button
      type="button"
      aria-pressed={pickMode === which}
      aria-label={which === "from" ? "Choose the start on the map" : "Choose the destination on the map"}
      title="Choose on the map"
      onClick={() => onPickMode(pickMode === which ? null : which)}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-surface hover:text-ink aria-pressed:bg-ink aria-pressed:text-white"
    >
      <IPin className="h-[18px] w-[18px]" />
    </button>
  );

  return (
    <div className="flex flex-col">
      <div className="space-y-2 px-3 pt-3 pb-3">
        <div className="flex items-start gap-1">
          <button type="button" onClick={onClose} aria-label="Close directions" className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-sunken">
            <IBack />
          </button>
          <div className="relative min-w-0 flex-1 space-y-2">
            <h2 className="sr-only">Directions</h2>
            <PlaceSearch
              regions={regions}
              activeRegion={activeRegion}
              value={from?.name ?? (from ? "Point on the map" : null)}
              label="Start"
              placeholder="Choose a starting point"
              onPick={onFrom}
              onClear={() => onFrom(null)}
              offerMyLocation
              compact
              id="dir-from"
              leading={<span className="ml-2 h-3.5 w-3.5 shrink-0 rounded-full border-[3px] border-ink bg-white" aria-hidden="true" />}
              trailing={pickBtn("from")}
            />
            <PlaceSearch
              regions={regions}
              activeRegion={activeRegion}
              value={to?.name ?? (to ? "Point on the map" : null)}
              label="Destination"
              placeholder="Choose a destination"
              onPick={onTo}
              onClear={() => onTo(null)}
              compact
              id="dir-to"
              autoFocus={!!from && !to}
              leading={<IPin className="ml-1.5 h-[18px] w-[18px] shrink-0 text-fails" />}
              trailing={pickBtn("to")}
            />
          </div>
          <button type="button" onClick={onSwap} aria-label="Swap start and destination" className="mt-7 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-sunken">
            <ISwap />
          </button>
        </div>
        <button type="button" onClick={onEditPrefs} className="ml-11 flex w-[calc(100%-2.75rem)] items-center gap-2.5 rounded-xl border border-rule px-3 py-2 text-left hover:border-ink hover:bg-sunken/60">
          <IWheel className="h-5 w-5 shrink-0 text-brand" />
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-ink-3">Your needs</span>
            <span className="block truncate text-sm font-bold">{describePrefs(prefs)}</span>
          </span>
          <ISliders className="h-[18px] w-[18px] shrink-0 text-ink-3" />
          <span className="sr-only">Change</span>
        </button>
      </div>

      <div className="border-t border-rule">
        {(!from || !to) && trip.status === "idle" && (
          <div className="space-y-2 p-4">
            <p className="text-sm text-ink-2">Choose a start and a destination, or try a trip between real places:</p>
            <ul className="space-y-1">
              {TRIP_PRESETS.slice(0, 5).map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => onExample(p.id)} className="w-full rounded-lg px-2 py-1.5 text-left text-sm hover:bg-sunken">
                    <span className="font-bold">{p.label}</span>
                    <span className="block text-xs text-ink-3">{regions.find((r) => r.id === p.region)?.city}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {trip.status === "unsupported" && (
          <div className="space-y-2 p-4 text-sm text-ink-2">
            <p className="font-bold text-ink">{trip.reason === "different_regions" ? "These places are in different areas." : "Path comparison isn't available here yet."}</p>
            <p>
              AccessMap compares paths where it has a checked pedestrian network: {regions.map((r) => `${r.city} (${r.name})`).join(", ")}.{" "}
              {trip.reason === "different_regions" ? "Choose a start and destination in the same area." : "You can still look at what OpenStreetMap documents around a place."}
            </p>
          </div>
        )}

        {trip.status === "loading" && (
          <div className="space-y-2 p-4" role="status">
            <p className="text-sm text-ink-3">Comparing paths…</p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-20" />
            ))}
          </div>
        )}

        {trip.status === "error" && (
          <p className="p-4 text-sm text-fails" role="alert">
            The pedestrian network could not be loaded ({trip.message}). Check your connection and try again.
          </p>
        )}

        {result && result.status !== "ok" && (
          <p className="p-4 text-sm text-ink-2">
            {result.status === "same_point" ? "The start and the destination are at the same spot on the network." : "No connected path was found between these points on the mapped network."}
          </p>
        )}

        {result && result.status === "ok" && (
          <div className="pb-3">
            {result.relaxed && (
              <p className="mx-3 mt-3 flex gap-2 rounded-xl bg-fails-soft p-3 text-sm text-ink">
                <IWarning className="mt-0.5 h-[18px] w-[18px] shrink-0 text-fails" />
                <span>No mapped path keeps all of your settings. The paths below are the ones that break them least. Each card says how.</span>
              </p>
            )}
            {avoidCount > 0 && (
              <p className={`mx-3 mt-3 flex items-center gap-2 rounded-xl p-3 text-sm ${result.avoidIgnored ? "bg-fails-soft text-ink" : "bg-sunken text-ink-2"}`}>
                <span className="flex-1">
                  {result.avoidIgnored
                    ? `No path is left if ${avoidCount === 1 ? "that place is" : "those places are"} avoided (it is the only way in or out), so these paths still use ${avoidCount === 1 ? "it" : "them"}.`
                    : `Avoiding ${avoidCount} ${avoidCount === 1 ? "place" : "places"} you chose on this trip.`}
                </span>
                <button type="button" onClick={onClearAvoid} className="shrink-0 rounded-full px-3 py-1 text-sm font-bold text-brand hover:bg-surface">
                  Clear
                </button>
              </p>
            )}
            {result.arrival?.kind === "step_free_entrance" && (
              <p className="mx-3 mt-3 flex gap-2 rounded-xl bg-meets-soft p-3 text-sm text-ink">
                <IInfo className="mt-0.5 h-[18px] w-[18px] shrink-0 text-meets" />
                <span>
                  Going to the step-free entrance{result.arrival.name ? ` (${result.arrival.name})` : ""}, mapped {fmtM(result.arrival.distanceM)} from the destination point.
                </span>
              </p>
            )}
            {result.arrival?.kind === "entrances_have_steps" && (
              <p className="mx-3 mt-3 flex gap-2 rounded-xl bg-fails-soft p-3 text-sm text-ink">
                <IWarning className="mt-0.5 h-[18px] w-[18px] shrink-0 text-fails" />
                <span>The entrance mapped here has steps, and no step-free entrance is mapped. There may be one that nobody has recorded.</span>
              </p>
            )}
            {Math.max(...result.snapM) > 120 && (
              <p className="mx-3 mt-3 flex gap-2 rounded-xl bg-sunken p-3 text-sm text-ink-2">
                <IInfo className="mt-0.5 h-[18px] w-[18px] shrink-0" />
                <span>
                  The {result.snapM[0] > result.snapM[1] ? "start" : "destination"} is {fmtM(Math.max(...result.snapM))} from the nearest mapped path. The paths begin and end there.
                </span>
              </p>
            )}
            <div
              role="radiogroup"
              aria-label="Paths"
              className="mt-1"
              onKeyDown={(e) => {
                // Radio group keyboard model: arrows move the selection, Tab leaves the group.
                const dir = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
                if (!dir) return;
                e.preventDefault();
                const group = e.currentTarget;
                const next = (selected + dir + visible.length) % visible.length;
                onSelect(next);
                requestAnimationFrame(() => group.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus());
              }}
            >
              {visible.map((c, i) => (
                <RouteCard key={c.id} c={c} on={i === selected} onSelect={() => onSelect(i)} mps={PACE_MPS[prefs.pace]} />
              ))}
            </div>
            {result.partial && (
              <p className="mx-4 mt-2 text-xs text-ink-3" role="status">
                Looking for more trade-offs…
              </p>
            )}
            {cands.length > 3 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="mx-3 mt-1 flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-bold text-brand hover:bg-sunken">
                {showAll ? "Fewer paths" : `${cands.length - 3} more path${cands.length - 3 === 1 ? "" : "s"} with other trade-offs`}
                <IChevronDown className={`h-4 w-4 transition-transform ${showAll ? "rotate-180" : ""}`} />
              </button>
            )}
            {cands[selected] && <RouteDetail c={cands[selected]} onHover={onHover} onFocus={onFocus} onAvoid={onAvoid} />}
            <div className="mx-3 mt-3">
              <button type="button" onClick={onShare} className="flex items-center gap-2 rounded-full border border-rule-strong px-4 py-2 text-sm font-bold text-meets hover:bg-meets-soft/50">
                <IShare className="h-[18px] w-[18px]" />
                {shared ? "Link copied" : "Share these directions"}
              </button>
            </div>
            <p className="mx-4 mt-4 text-xs leading-relaxed text-ink-3">
              These paths compare what sources document. They are not turn-by-turn directions and nothing here confirms a path is accessible: conditions change, and anything
              no source records is shown as unknown. Times use your pace ({PACE_MPS[prefs.pace]} m/s).{" "}
              <a href="/methodology#paths" className="underline">
                How paths are found
              </a>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function RouteCard({ c, on, onSelect, mps }: { c: Candidate; on: boolean; onSelect: () => void; mps: number }) {
  const m = c.metrics;
  const barriers = m.steps_count + m.raised_kerbs + m.barriers;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      onClick={onSelect}
      className={`relative block w-full border-l-4 px-4 py-3 text-left transition-colors ${on ? "border-meets bg-meets-soft/45" : "border-transparent hover:bg-sunken/60"}`}
    >
      <span className="flex items-baseline gap-2">
        <span className={`text-lg font-bold tabular-nums ${c.issues.length ? "text-ink" : "text-meets"}`}>{fmtMin(m.length_m, mps)}</span>
        <span className="text-sm text-ink-2 tabular-nums">{fmtM(m.length_m)}</span>
        <span className="ml-auto text-sm text-ink-2 tabular-nums">↑ {Math.round(m.climb_m)} m</span>
      </span>
      {c.tags.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-1">
          {c.tags.map((t) => (
            <span key={t} className={`rounded-full px-2 py-0.5 text-xs font-bold ${t === "match" ? "bg-meets text-white" : "bg-sunken text-ink-2"}`}>
              {TAG_LABEL[t]}
            </span>
          ))}
        </span>
      )}
      <span className="mt-1.5 block text-sm text-ink-2">
        {c.via ? `via ${c.via} · ` : ""}
        {barriers === 0 ? "No documented stairs, raised curbs or barriers" : `${barriers} documented barrier${barriers === 1 ? "" : "s"}`}
        {m.max_grade !== null && ` · steepest about ${Math.round(m.max_grade * 100)}%`}
      </span>
      {c.issues.length > 0 && (
        <span className="mt-1 flex items-start gap-1.5 text-sm text-fails">
          <IWarning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Against your settings: {c.issues.join(", ")}</span>
        </span>
      )}
      {m.unknown_crossings > 0 && (
        <span className="mt-1 block text-xs text-ink-3">
          {m.unknown_crossings} crossing{m.unknown_crossings === 1 ? "" : "s"} where nobody has recorded the curbs
          {m.street_unknown_m > 20 ? ` · ${fmtM(m.street_unknown_m)} with no sidewalk mapped` : ""}
        </span>
      )}
    </button>
  );
}

function RouteDetail({ c, onHover, onFocus, onAvoid }: { c: Candidate; onHover: (p: [number, number] | null) => void; onFocus: (lon: number, lat: number) => void; onAvoid: (n: RouteNote) => void }) {
  const groups = (["stairs", "raised_kerb", "barrier", "steep", "unknown_crossing", "no_sidewalk"] as NoteKind[]).map((k) => ({ k, items: c.notes.filter((n) => n.kind === k) })).filter((g) => g.items.length);
  return (
    <section aria-label="About the chosen path" className="mx-3 mt-3 space-y-4 rounded-2xl border border-rule p-3">
      {c.elevation.length > 1 && (
        <div>
          <h3 className="mb-1 text-sm font-bold">Elevation</h3>
          <ElevationChart
            points={c.elevation}
            color="#1f5fad"
            label="chosen path"
            height={130}
            width={340}
            onPoint={(p) => onHover(p ? [p.lon, p.lat] : null)}
            markers={c.notes
              .filter((n) => n.kind !== "no_sidewalk")
              .map((n) => ({ d: n.atM + (n.lengthM ?? 0) / 2, color: n.kind === "steep" ? "#e5953d" : "#b93d0b", ring: n.kind === "unknown_crossing" }))}
          />
        </div>
      )}
      {c.steps.length > 1 && <RouteOverview c={c} onFocus={onFocus} onHover={onHover} />}
      <div>
        <h3 className="text-sm font-bold">Along this path</h3>
        {groups.length === 0 ? (
          <p className="mt-1 text-sm text-ink-2">Nothing documented that would get in the way, and every crossing&apos;s curbs are recorded. Conditions on the ground can still differ.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {groups.map(({ k, items }) => (
              <li key={k}>
                <details className="group rounded-lg">
                  <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg px-1 py-1.5 hover:bg-sunken">
                    <NoteIcon kind={k} />
                    <span className="flex-1 text-sm">
                      <span className="font-bold">{items.length}</span> × {NOTE_TEXT[k].toLowerCase()}
                    </span>
                    <IChevronDown className="h-4 w-4 text-ink-3 transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="mb-1 ml-8 space-y-0.5">
                    {items.slice(0, 12).map((n, i) => (
                      <li key={i} className="flex items-start gap-1">
                        <button
                          type="button"
                          className="min-w-0 flex-1 rounded px-2 py-1 text-left text-xs text-ink-2 hover:bg-sunken"
                          onMouseEnter={() => onHover([n.lon, n.lat])}
                          onMouseLeave={() => onHover(null)}
                          onFocus={() => onHover([n.lon, n.lat])}
                          onBlur={() => onHover(null)}
                          onClick={() => onFocus(n.lon, n.lat)}
                        >
                          {fmtM(n.atM)} from the start: {noteDetail(n)}
                        </button>
                        {(n.edges?.length || n.node !== undefined) && (
                          <button
                            type="button"
                            onClick={() => onAvoid(n)}
                            aria-label={`Avoid this: ${NOTE_TEXT[n.kind].toLowerCase()} ${fmtM(n.atM)} from the start`}
                            className="shrink-0 rounded-full border border-rule-strong px-2 py-0.5 text-xs font-bold text-ink-2 hover:border-ink hover:text-ink"
                          >
                            Avoid
                          </button>
                        )}
                      </li>
                    ))}
                    {items.length > 12 && <li className="px-2 text-xs text-ink-3">and {items.length - 12} more</li>}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const TURN_ANGLE: Record<string, number> = { straight: 0, slight_left: -45, left: -90, sharp_left: -135, slight_right: 45, right: 90, sharp_right: 135 };

function StepIcon({ s }: { s: RouteStep }) {
  const box = "flex h-7 w-7 shrink-0 items-center justify-center rounded-full";
  if (s.turn === "start") return <span className={`${box} border-[3px] border-ink bg-white`} aria-hidden="true" />;
  if (s.kind === "stairs")
    return (
      <span className={`${box} bg-fails text-white`} aria-hidden="true">
        <IStairs className="h-4 w-4" />
      </span>
    );
  if (s.kind === "crossing")
    return (
      <span className={`${box} bg-sunken`} aria-hidden="true">
        <svg viewBox="0 0 16 16" className="h-4 w-4">
          {[3, 6.5, 10].map((x) => (
            <rect key={x} x={x} y="3" width="2.2" height="10" rx="0.6" fill="currentColor" />
          ))}
        </svg>
      </span>
    );
  return (
    <span className={`${box} bg-sunken`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-4 w-4" style={{ transform: `rotate(${TURN_ANGLE[s.turn] ?? 0}deg)` }}>
        <path d="M12 20V5M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** A written overview of the chosen path (not turn-by-turn navigation). */
function RouteOverview({ c, onFocus, onHover }: { c: Candidate; onFocus: (lon: number, lat: number) => void; onHover: (p: [number, number] | null) => void }) {
  const [all, setAll] = useState(false);
  const steps = all ? c.steps : c.steps.slice(0, 6);
  return (
    <div>
      <h3 className="text-sm font-bold">Route overview</h3>
      <ol className="mt-1">
        {steps.map((s, i) => (
          <li key={i}>
            <button
              type="button"
              className="flex w-full items-start gap-2.5 rounded-lg px-1 py-1.5 text-left hover:bg-sunken"
              onClick={() => onFocus(s.lon, s.lat)}
              onMouseEnter={() => onHover([s.lon, s.lat])}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover([s.lon, s.lat])}
              onBlur={() => onHover(null)}
            >
              <StepIcon s={s} />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block">{stepText(s, c.startHeading)}</span>
                <span className="block text-xs text-ink-3">
                  {fmtM(s.lengthM)}
                  {s.crosses?.length ? ` · crossing ${s.crosses.join(", ")}` : ""}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {c.steps.length > 6 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-0.5 rounded-lg px-1 py-1 text-sm font-bold text-brand hover:bg-sunken">
          {all ? "Show less" : `Show all ${c.steps.length} steps`}
        </button>
      )}
    </div>
  );
}

export function NoteIcon({ kind }: { kind: NoteKind }) {
  if (kind === "stairs") return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-fails text-white" aria-hidden="true"><IStairs className="h-4 w-4" /></span>;
  if (kind === "unknown_crossing") return <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-white text-xs font-bold" aria-hidden="true">?</span>;
  if (kind === "steep") return <span className="h-6 w-6 shrink-0 rounded-full bg-[#e5953d]" aria-hidden="true" />;
  if (kind === "no_sidewalk") return <span className="h-6 w-6 shrink-0 rounded-full bg-unknown" aria-hidden="true" />;
  return <span className="h-6 w-6 shrink-0 rounded-full bg-fails" aria-hidden="true" />;
}
