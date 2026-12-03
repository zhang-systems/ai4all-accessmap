"use client";

import { CATEGORIES, categoryLabel, type NearbyPlace } from "@/lib/place-index";

export type Access = "yes" | "limited" | "no" | null | undefined;
export type CategoryHit = NearbyPlace & { access: Access };

import { IClose } from "./icons";

const fmtM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);

/** A row of everyday destinations; choosing one lists the nearest of that kind on the map. */
export function CategoryChips({ active, onPick, className = "" }: { active: string | null; onPick: (id: string | null) => void; className?: string }) {
  return (
    <div role="group" aria-label="Find nearby" className={`-my-1 flex gap-2 overflow-x-auto py-1 [scrollbar-width:none] ${className}`}>
      {CATEGORIES.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={active === c.id}
          onClick={() => onPick(active === c.id ? null : c.id)}
          className="h-9 shrink-0 rounded-full bg-surface px-3.5 text-sm font-bold whitespace-nowrap text-ink-2 shadow-[0_1px_6px_-1px_rgba(20,32,28,0.3)] ring-1 ring-black/5 hover:bg-sunken aria-pressed:bg-ink aria-pressed:text-white"
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function CategoryResults({
  catId,
  results,
  loading,
  onPick,
  onHover,
  onClose,
}: {
  catId: string;
  results: CategoryHit[] | null;
  loading: boolean;
  onPick: (r: CategoryHit) => void;
  onHover: (p: [number, number] | null) => void;
  onClose: () => void;
}) {
  const cat = CATEGORIES.find((c) => c.id === catId);
  return (
    <section aria-labelledby="cat-h" className="pb-3">
      <div className="flex items-center gap-2 px-4 pt-4 pb-2">
        <h2 id="cat-h" className="text-lg font-bold">
          {cat?.label ?? "Nearby"} nearby
        </h2>
        <button type="button" onClick={onClose} aria-label="Close results" className="-mr-1 ml-auto flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:bg-sunken">
          <IClose />
        </button>
      </div>
      {loading && (
        <div className="space-y-2 px-4" role="status" aria-label="Finding places">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-14" />
          ))}
        </div>
      )}
      {!loading && results && results.length === 0 && <p className="px-4 text-sm text-ink-2">Nothing of this kind is mapped within 1.5 km of the map centre.</p>}
      {!loading && results && results.length > 0 && (
        <ol className="divide-y divide-rule border-t border-rule">
          {results.map((r) => {
            return (
              <li key={`${r.name}-${r.lon}`}>
                <button
                  type="button"
                  onClick={() => onPick(r)}
                  onMouseEnter={() => onHover([r.lon, r.lat])}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover([r.lon, r.lat])}
                  onBlur={() => onHover(null)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-sunken/60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{r.name}</span>
                    <span className="block text-xs text-ink-3">
                      {categoryLabel(r.detail)} · {fmtM(r.distanceM)}
                    </span>
                  </span>
                  <AccessTag access={r.access} />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {!loading && results && results.length > 0 && <p className="px-4 pt-3 text-xs text-ink-3">Distances are straight-line from the map centre. Wheelchair access is as mapped in OpenStreetMap.</p>}
    </section>
  );
}

export function AccessTag({ access }: { access: Access }) {
  if (access === undefined) return null;
  const [cls, text] =
    access === "yes"
      ? ["bg-meets-soft text-[#16467f]", "Wheelchair: yes"]
      : access === "no"
        ? ["bg-fails-soft text-[#8a2d07]", "Wheelchair: no"]
        : access === "limited"
          ? ["bg-unknown-soft text-ink-2", "Wheelchair: partly"]
          : ["bg-sunken text-ink-3", "Access not mapped"];
  return <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${cls}`}>{text}</span>;
}
