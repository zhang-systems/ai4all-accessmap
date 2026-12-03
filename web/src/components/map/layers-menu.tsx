"use client";

import { useEffect, useRef, useState } from "react";

import { Legend } from "@/components/explore/legend";
import {
  BARRIER_LEGEND,
  COVERAGE_LEGEND,
  CROSSING_LEGEND,
  DISAGREE_LEGEND,
  ENTRANCE_LEGEND,
  EVIDENCE_LEGEND,
  KERB_LEGEND,
  pathLegend,
  PLACE_LEGEND,
  PMR_LEGEND,
  PS_LEGEND,
  RAMP_LEGEND,
  SIDEWALK_LEGEND,
  SLOPE_LEGEND,
  SURVEY_LEGEND,
  WEAK_LEGEND,
  type LayerKey,
  type LegendItem,
} from "@/lib/explore-layers";

import { IChevronDown, IClose, ILayers } from "./icons";

export const LEGENDS: Partial<Record<LayerKey, LegendItem[]>> = {
  paths: pathLegend("kind"),
  slope: SLOPE_LEGEND,
  survey: SURVEY_LEGEND,
  disagree: DISAGREE_LEGEND,
  entrances: ENTRANCE_LEGEND,
  evidence: EVIDENCE_LEGEND,
  weak: WEAK_LEGEND,
  coverage: COVERAGE_LEGEND,
  crossings: [{ label: "Numbered: documented problems in this area (zoom in)", color: "#b93d0b", shape: "dot" }, ...CROSSING_LEGEND],
  kerbs: KERB_LEGEND,
  barriers: BARRIER_LEGEND,
  places: PLACE_LEGEND,
  ps: PS_LEGEND,
  ramps: RAMP_LEGEND,
  sidewalks: SIDEWALK_LEGEND,
  pmr: PMR_LEGEND,
};

/** The layer registry (lib/explore-layers) in plain language, grouped by what people want to know. */
export const LAYER_GROUPS: Array<{ title: string; items: Array<{ key: LayerKey; label: string; hint: string }> }> = [
  {
    title: "On the street",
    items: [
      { key: "paths", label: "Sidewalks & paths", hint: "Stairs in red; streets without a mapped sidewalk dashed" },
      { key: "slope", label: "Steepness", hint: "Sidewalks coloured by estimated slope" },
      { key: "crossings", label: "Crossings", hint: "Whether the curbs are step-free, raised or unknown" },
      { key: "barriers", label: "Barriers", hint: "Bollards, gates and similar obstacles" },
      { key: "entrances", label: "Entrances", hint: "Steps and doors at building entrances, where mapped" },
      { key: "places", label: "Places", hint: "Shops and services with their wheelchair access as mapped" },
      { key: "kerbs", label: "Curbs", hint: "Individually mapped curbs" },
    ],
  },
  {
    title: "City and volunteer records",
    items: [
      { key: "ramps", label: "Curb ramps", hint: "The city's own inventory, including corners without a ramp" },
      { key: "sidewalks", label: "Sidewalk condition", hint: "The city's assessed condition, width and slope" },
      { key: "ps", label: "Volunteer audits", hint: "Ramps and problems marked by Project Sidewalk volunteers" },
      { key: "psStreets", label: "Audited streets", hint: "Streets those volunteers have checked" },
      { key: "pmr", label: "Measured sidewalks", hint: "Amsterdam's measured widths and curb heights" },
    ],
  },
  {
    title: "How much is known",
    items: [
      { key: "evidence", label: "How sure are we?", hint: "Corners by how well sources support them" },
      { key: "disagree", label: "Sources disagree", hint: "Corners where records contradict each other" },
      { key: "coverage", label: "Where data is missing", hint: "How much is documented, area by area" },
      { key: "weak", label: "Weak links", hint: "Single links the step-free network depends on" },
      { key: "survey", label: "Where to look next", hint: "Unknowns that many trips depend on" },
    ],
  },
];

export const LAYER_LABEL = Object.fromEntries(LAYER_GROUPS.flatMap((g) => g.items.map((i) => [i.key, i.label]))) as Record<LayerKey, string>;

export function LayersMenu({
  enabled,
  available,
  onToggle,
  onReset,
  open,
  onOpenChange,
  autoLive,
  onAutoLive,
  className = "",
}: {
  autoLive: boolean;
  onAutoLive: (on: boolean) => void;
  enabled: Set<LayerKey>;
  available: (k: LayerKey) => boolean;
  onToggle: (k: LayerKey) => void;
  onReset: () => void;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false);
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && onOpenChange(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, onOpenChange]);
  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="layers-panel"
        onClick={() => onOpenChange(!open)}
        className="flex h-11 items-center gap-2 rounded-full bg-surface px-4 text-sm font-bold text-ink shadow-[0_2px_10px_-2px_rgba(20,32,28,0.3)] ring-1 ring-black/5 hover:bg-sunken"
      >
        <ILayers className="h-5 w-5" />
        Map details
      </button>
      {open && (
        <div
          id="layers-panel"
          role="dialog"
          aria-label="Map details"
          className="absolute bottom-full left-0 z-40 mb-2 max-h-[min(70dvh,34rem)] w-[min(92vw,22rem)] overflow-y-auto rounded-2xl bg-surface p-4 shadow-[0_10px_34px_-8px_rgba(20,32,28,0.4)] ring-1 ring-black/5"
        >
          <div className="mb-2 flex items-center">
            <h2 className="text-base font-bold">Map details</h2>
            <button type="button" onClick={onReset} className="ml-auto rounded-full px-2.5 py-1 text-xs text-ink-3 underline hover:text-ink">
              Reset
            </button>
            <button type="button" onClick={() => onOpenChange(false)} aria-label="Close map details" className="ml-1 flex h-8 w-8 items-center justify-center rounded-full hover:bg-sunken">
              <IClose className="h-[18px] w-[18px]" />
            </button>
          </div>
          {LAYER_GROUPS.map((g) => {
            const items = g.items.filter((i) => available(i.key));
            if (!items.length) return null;
            return (
              <fieldset key={g.title} className="mt-3">
                <legend className="mb-1 text-xs font-bold tracking-wide text-ink-3 uppercase">{g.title}</legend>
                <ul>
                  {items.map((it) => {
                    const on = enabled.has(it.key);
                    return (
                      <li key={it.key}>
                        <label className="flex cursor-pointer items-start gap-3 rounded-lg px-1 py-1.5 hover:bg-sunken/70">
                          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#0b4f57]" checked={on} onChange={() => onToggle(it.key)} />
                          <span className="min-w-0">
                            <span className="block text-sm font-bold">{it.label}</span>
                            <span className="block text-xs text-ink-3">{it.hint}</span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border-t border-rule px-1 pt-3">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#0b4f57]" checked={autoLive} onChange={(e) => onAutoLive(e.target.checked)} />
            <span>
              <span className="block text-sm font-bold">Load OpenStreetMap details as I explore</span>
              <span className="block text-xs text-ink-3">Outside the detailed areas, when zoomed in. Uses the volunteer-run Overpass service sparingly.</span>
            </span>
          </label>
          <p className="mt-3 text-xs text-ink-3">Sources and licences are listed under each feature you select.</p>
        </div>
      )}
    </div>
  );
}

/** A compact key for what is on the map right now. */
export function MapKey({ keys, className = "" }: { keys: LayerKey[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const shown = keys.filter((k) => LEGENDS[k]);
  if (!shown.length) return null;
  return (
    <div className={`rounded-2xl bg-surface/95 text-ink shadow-[0_2px_10px_-2px_rgba(20,32,28,0.3)] ring-1 ring-black/5 backdrop-blur ${className}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-2 text-xs font-bold">
        Key
        <IChevronDown className={`ml-auto h-4 w-4 transition-transform ${open ? "" : "-rotate-90"}`} />
      </button>
      {open && (
        <div className="max-h-[38dvh] space-y-2.5 overflow-y-auto px-3 pb-3">
          {shown.map((k) => (
            <div key={k}>
              <p className="text-xs font-bold text-ink-2">{LAYER_LABEL[k]}</p>
              <Legend items={LEGENDS[k]!} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
