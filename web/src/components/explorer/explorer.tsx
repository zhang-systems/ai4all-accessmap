"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { assessAll, countProfiles, indexSidewalks, summarize, summarizeSidewalk } from "@/lib/aggregate";
import { PRESETS, type Status } from "@/lib/criteria";
import { DISTRICTS, type SegmentStore, type StopsFile } from "@/lib/data";
import { download, segmentsToCsv, segmentsToGeoJson } from "@/lib/export";
import { DEFAULT_STATE, parseState, serializeState, type ExplorerState } from "@/lib/url-state";

import { StackedBar } from "../charts";
import { Callout, Skeleton } from "../ui";
import { CriteriaControls } from "./criteria-controls";
import { SegmentDetail } from "./segment-detail";
import { SegmentMap } from "./segment-map";
import { SegmentTable } from "./segment-table";
import { useAmsterdamData } from "./use-amsterdam-data";

const PATH_LABEL: Record<string, string> = {
  walk: "Sidewalks & footpaths",
  bike: "Bike paths",
  walk_bike_connection: "Walk–bike connections",
};
const STATUS_TEXT: Record<Status, string> = {
  meets: "Meets criteria",
  fails: "Fails criteria",
  unknown: "Insufficient data",
};

export function Explorer() {
  const { state, retry } = useAmsterdamData();

  if (state.kind === "loading") return <ExplorerSkeleton />;
  if (state.kind === "error")
    return (
      <div className="mx-auto max-w-xl p-8">
        <Callout tone="caution" title="The Amsterdam data could not be loaded">
          <p>{state.message}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-3 rounded-md bg-ink px-4 py-2 font-bold text-white"
          >
            Try again
          </button>
        </Callout>
      </div>
    );
  return <ExplorerReady store={state.store} stops={state.stops} />;
}

function ExplorerReady({ store, stops }: { store: SegmentStore; stops: StopsFile }) {
  // ExplorerReady only renders on the client (after the data fetch), so the
  // URL can be read synchronously here without a hydration mismatch.
  const [ui, setUi] = useState<ExplorerState>(() =>
    typeof window === "undefined" ? DEFAULT_STATE : parseState(window.location.search),
  );
  const [view, setView] = useState<"map" | "table">("map");
  const [showStops, setShowStops] = useState(true);
  const [copied, setCopied] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);

  // Keep the URL in sync without adding history entries.
  useEffect(() => {
    const qs = serializeState(ui);
    if (qs !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${qs}`);
  }, [ui]);

  const pathIndex = useCallback((name: string) => store.meta.path_types.indexOf(name), [store]);
  const assessments = useMemo(() => assessAll(store.segments, ui.criteria), [store, ui.criteria]);
  const v1 = useMemo(
    () => assessAll(store.segments, PRESETS.find((p) => p.id === "accessmap_v1")!.criteria),
    [store],
  );
  const profileCounts = useMemo(() => countProfiles(store.segments), [store]);
  const sidewalks = useMemo(() => indexSidewalks(store.segments), [store]);

  const inScope = useCallback(
    (i: number) => {
      const s = store.segments[i];
      if (ui.district !== null && s.district !== ui.district) return false;
      if (ui.pathTypes.length && !ui.pathTypes.includes(pathIndex(s.pathType))) return false;
      return true;
    },
    [store, ui.district, ui.pathTypes, pathIndex],
  );
  const scopeSummary = useMemo(() => summarize(store.segments, assessments, inScope), [store, assessments, inScope]);
  const v1Summary = useMemo(() => summarize(store.segments, v1, inScope), [store, v1, inScope]);
  const visibleIds = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < store.segments.length; i++)
      if (inScope(i) && ui.statuses.includes(assessments[i].status)) out.push(i);
    return out;
  }, [store, assessments, inScope, ui.statuses]);

  const update = (patch: Partial<ExplorerState>) => setUi((u) => ({ ...u, ...patch }));
  const select = (id: number | null) => {
    update({ selected: id });
    if (id !== null) requestAnimationFrame(() => detailRef.current?.focus());
  };

  const selected = ui.selected !== null && ui.selected < store.segments.length ? ui.selected : null;
  // Camera focus is independent of the filter: start on Nieuwmarkt-Lastage (central Amsterdam)
  // because the two districts are 6 km apart and tiny at a city-wide zoom.
  const [focus, setFocus] = useState<{ key: number; target: "all" | 0 | 1 }>(() => ({
    key: 0,
    target: ui.district ?? 1,
  }));
  const fitBounds = focus.target === "all" ? store.bounds : store.districtBounds[focus.target];
  const filter = { district: ui.district, pathTypes: ui.pathTypes, statuses: ui.statuses };

  const toggleStatus = (s: Status) => {
    const has = ui.statuses.includes(s);
    const next = has ? ui.statuses.filter((x) => x !== s) : [...ui.statuses, s];
    update({ statuses: next.length ? next : [s] });
  };

  const deltaUnknown = scopeSummary.status.unknown - v1Summary.status.unknown;
  const deltaMeets = scopeSummary.status.meets - v1Summary.status.meets;

  return (
    <div className="grid min-h-[calc(100dvh-3.5rem)] grid-cols-1 lg:grid-cols-[380px_1fr]">
      {/* ------------------------------------------------------------ controls */}
      <aside className="order-2 space-y-6 border-r border-rule bg-paper p-4 sm:p-5 lg:order-1 lg:max-h-[calc(100dvh-3.5rem)] lg:overflow-y-auto">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">Amsterdam sidewalk network</h1>
          <p className="mt-1 text-sm text-ink-3">
            {store.meta.count.toLocaleString("en-US")} segments in two districts, measured by the City of Amsterdam.
            Colours show a criteria check, not a guarantee of accessibility.
          </p>
        </div>

        <section aria-labelledby="sum-h" className="space-y-3">
          <h2 id="sum-h" className="text-base font-bold text-ink">
            {ui.district === null ? "Both districts" : DISTRICTS[ui.district]}
            {ui.pathTypes.length ? ` · ${ui.pathTypes.map((p) => PATH_LABEL[store.meta.path_types[p]]).join(", ")}` : ""}
          </h2>
          <div aria-live="polite" aria-atomic="true">
            <StackedBar
              label="Segments by criteria status"
              parts={(["meets", "fails", "unknown"] as const).map((k) => ({
                key: k,
                label: STATUS_TEXT[k],
                value: scopeSummary.status[k],
                tone: k,
              }))}
            />
          </div>
          <p className="text-sm text-ink-2">
            Of {scopeSummary.status.fails.toLocaleString("en-US")} failing segments,{" "}
            {scopeSummary.reasons.widthFails.toLocaleString("en-US")} fail on width and{" "}
            {scopeSummary.reasons.curbFails.toLocaleString("en-US")} on curb height (some fail both).
          </p>
          {(deltaUnknown !== 0 || deltaMeets !== 0) && (
            <p className="rounded-md bg-sunken/70 p-2.5 text-sm text-ink-2">
              Compared with the v1 rule: {deltaMeets >= 0 ? "+" : "−"}
              {Math.abs(deltaMeets).toLocaleString("en-US")} meeting, {deltaUnknown >= 0 ? "+" : "−"}
              {Math.abs(deltaUnknown).toLocaleString("en-US")} with insufficient data.
            </p>
          )}
        </section>

        <CriteriaControls value={ui.criteria} onChange={(criteria) => update({ criteria })} />

        <fieldset className="space-y-3">
          <legend className="text-base font-bold text-ink">Filter</legend>
          <div className="space-y-1">
            <label htmlFor="district" className="block text-sm font-bold text-ink">
              District
            </label>
            <select
              id="district"
              value={ui.district ?? ""}
              onChange={(e) => {
                const district = e.target.value === "" ? null : (Number(e.target.value) as 0 | 1);
                update({ district });
                setFocus((f) => ({ key: f.key + 1, target: district ?? "all" }));
              }}
              className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2"
            >
              <option value="">Both districts</option>
              {DISTRICTS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-bold text-ink">Show statuses</p>
            <div className="flex flex-wrap gap-2">
              {(["meets", "fails", "unknown"] as const).map((s) => (
                <label key={s} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-rule bg-surface px-2.5 py-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-brand)]"
                    checked={ui.statuses.includes(s)}
                    onChange={() => toggleStatus(s)}
                  />
                  {STATUS_TEXT[s]}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-bold text-ink">Path types</p>
            <div className="flex flex-wrap gap-2">
              {store.meta.path_types.map((p, i) => (
                <label key={p} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-rule bg-surface px-2.5 py-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-brand)]"
                    checked={ui.pathTypes.length === 0 || ui.pathTypes.includes(i)}
                    onChange={(e) => {
                      const all = store.meta.path_types.map((_, j) => j);
                      const cur = ui.pathTypes.length ? ui.pathTypes : all;
                      const next = e.target.checked ? [...cur, i] : cur.filter((x) => x !== i);
                      update({ pathTypes: next.length === all.length || next.length === 0 ? [] : next.sort() });
                    }}
                  />
                  {PATH_LABEL[p] ?? p}
                </label>
              ))}
            </div>
          </div>
        </fieldset>

        <section aria-labelledby="share-h" className="space-y-2">
          <h2 id="share-h" className="text-base font-bold text-ink">
            Share &amp; download
          </h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-md border border-rule-strong bg-surface px-3 py-2 text-sm font-bold hover:bg-sunken"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? "Link copied" : "Copy link to this view"}
            </button>
            <button
              type="button"
              className="rounded-md border border-rule-strong bg-surface px-3 py-2 text-sm font-bold hover:bg-sunken"
              onClick={() =>
                download(
                  "accessmap-amsterdam-segments.csv",
                  segmentsToCsv(visibleIds, store.segments, assessments, store.coords, ui.criteria),
                  "text/csv",
                )
              }
            >
              CSV ({visibleIds.length.toLocaleString("en-US")} rows)
            </button>
            <button
              type="button"
              className="rounded-md border border-rule-strong bg-surface px-3 py-2 text-sm font-bold hover:bg-sunken"
              onClick={() =>
                download(
                  "accessmap-amsterdam-segments.geojson",
                  segmentsToGeoJson(visibleIds, store.segments, assessments, store.coords),
                  "application/geo+json",
                )
              }
            >
              GeoJSON
            </button>
          </div>
          <p className="sr-only" aria-live="polite">
            {copied ? "Link copied to clipboard" : ""}
          </p>
          <p className="text-xs text-ink-3">
            Downloads contain the filtered segments with their criteria result. Source data © Amsterdam Intelligence,
            CC BY-NC-SA 4.0 — keep the attribution and licence when sharing.
          </p>
        </section>
      </aside>

      {/* ------------------------------------------------------------ map / table */}
      <div className="order-1 flex min-h-[60vh] flex-col lg:order-2 lg:h-[calc(100dvh-3.5rem)]">
        <div className="flex flex-wrap items-center gap-3 border-b border-rule bg-surface px-3 py-2">
          <div role="tablist" aria-label="View" className="inline-flex rounded-md border border-rule-strong p-0.5">
            {(["map", "table"] as const).map((v) => (
              <button
                key={v}
                role="tab"
                type="button"
                aria-selected={view === v}
                aria-controls={`panel-${v}`}
                id={`tab-${v}`}
                onClick={() => setView(v)}
                className="rounded px-3 py-1 text-sm font-bold text-ink-2 aria-selected:bg-ink aria-selected:text-white"
              >
                {v === "map" ? "Map" : `Table (${visibleIds.length.toLocaleString("en-US")})`}
              </button>
            ))}
          </div>
          {view === "map" && (
            <>
              <label className="inline-flex items-center gap-2 text-sm">
                <span className="font-bold text-ink">Colour by</span>
                <select
                  value={ui.colorBy}
                  onChange={(e) => update({ colorBy: e.target.value as ExplorerState["colorBy"] })}
                  className="h-8 rounded-md border border-rule-strong bg-surface px-2"
                >
                  <option value="status">Criteria status</option>
                  <option value="evidence">Width evidence</option>
                  <option value="change">Change vs v1 rule</option>
                </select>
              </label>
              {ui.colorBy === "status" && (
                <label className="inline-flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={showStops} onChange={(e) => setShowStops(e.target.checked)} className="accent-[var(--color-brand)]" />
                  Transit stops
                </label>
              )}
            </>
          )}
          <Legend colorBy={ui.colorBy} showStops={showStops && view === "map" && ui.colorBy === "status"} />
        </div>

        <div className="relative min-h-0 flex-1">
          <div id="panel-map" role="tabpanel" aria-labelledby="tab-map" hidden={view !== "map"} className="absolute inset-0">
            <SegmentMap
              store={store}
              stops={stops}
              criteria={ui.criteria}
              filter={filter}
              colorBy={ui.colorBy}
              selected={selected}
              onSelect={select}
              fitKey={String(focus.key)}
              fitBounds={fitBounds}
              // Stop colours reuse the status palette, so only show them in the status view.
              showStops={showStops && ui.colorBy === "status"}
            />
          </div>
          <div id="panel-table" role="tabpanel" aria-labelledby="tab-table" hidden={view !== "table"} className="absolute inset-0 bg-surface">
            {view === "table" && (
              <SegmentTable
                ids={visibleIds}
                segments={store.segments}
                assessments={assessments}
                selected={selected}
                onSelect={select}
              />
            )}
          </div>

          {view === "map" && (
            <div className="absolute left-3 top-3 flex flex-col gap-1" role="group" aria-label="Move the map to">
              {([1, 0, "all"] as const).map((t) => (
                <button
                  key={String(t)}
                  type="button"
                  onClick={() => setFocus((f) => ({ key: f.key + 1, target: t }))}
                  className={`rounded-md border px-2.5 py-1 text-left text-xs font-bold shadow-sm ${focus.target === t ? "border-ink bg-ink text-white" : "border-rule-strong bg-surface/95 text-ink-2 hover:bg-surface"}`}
                >
                  {t === "all" ? "Both districts" : DISTRICTS[t]}
                </button>
              ))}
            </div>
          )}

          {selected !== null && (
            <div
              ref={detailRef}
              tabIndex={-1}
              className="absolute inset-x-2 bottom-2 max-h-[70%] overflow-y-auto rounded-lg border border-rule bg-paper p-4 shadow-lg outline-none sm:inset-x-auto sm:right-3 sm:top-3 sm:bottom-auto sm:w-[360px] sm:max-h-[calc(100%-1.5rem)]"
            >
              <SegmentDetail
                segment={store.segments[selected]}
                assessment={assessments[selected]}
                criteria={ui.criteria}
                profileCounts={profileCounts}
                coords={store.coords[selected]}
                sidewalk={
                  store.segments[selected].sidewalkId === null
                    ? null
                    : summarizeSidewalk(sidewalks.get(store.segments[selected].sidewalkId!) ?? [], store.segments, assessments)
                }
                onClose={() => update({ selected: null })}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Legend({ colorBy, showStops }: { colorBy: ExplorerState["colorBy"]; showStops: boolean }) {
  const item = (swatch: React.ReactNode, label: string) => (
    <li className="inline-flex items-center gap-1.5">
      {swatch}
      {label}
    </li>
  );
  const line = (color: string, dashed = false, thick = false) => (
    <svg width="22" height="8" aria-hidden="true">
      <line
        x1="1"
        y1="4"
        x2="21"
        y2="4"
        stroke={color}
        strokeWidth={thick ? 4 : 2.5}
        strokeDasharray={dashed ? "3 2.5" : undefined}
        strokeLinecap={dashed ? "butt" : "round"}
      />
    </svg>
  );
  return (
    <ul aria-label="Map legend" className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
      {colorBy === "change" ? (
        <>
          {item(line("#c9c4b6"), "Same status as v1")}
          {item(line("var(--color-ink)", false, true), "Now insufficient data")}
          {item(line("var(--color-fails)", false, true), "Now fails")}
          {item(line("var(--color-meets)", false, true), "Now meets")}
        </>
      ) : colorBy === "status" ? (
        <>
          {item(line("var(--color-meets)"), "Meets")}
          {item(line("var(--color-fails)", false, true), "Fails (thicker)")}
          {item(line("var(--color-unknown-map)", true), "Insufficient data (dashed)")}
        </>
      ) : (
        <>
          {item(line("var(--color-brand)"), "Width calculated")}
          {item(line("#a39e8f"), "Standard / assumed")}
          {item(line("var(--color-fails)"), "Imputed")}
        </>
      )}
      {showStops &&
        item(
          <span className="inline-block h-2.5 w-2.5 rounded-full border border-white bg-meets ring-1 ring-rule" aria-hidden="true" />,
          "Stop: source says accessible / not (orange) / unknown (grey)",
        )}
    </ul>
  );
}

function ExplorerSkeleton() {
  return (
    <div className="grid min-h-[calc(100dvh-3.5rem)] grid-cols-1 lg:grid-cols-[380px_1fr]" aria-busy="true">
      <div className="space-y-4 p-5">
        <p className="sr-only">Loading the Amsterdam segment data…</p>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="mt-6 h-4 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
      <Skeleton className="min-h-[60vh] rounded-none" />
    </div>
  );
}
