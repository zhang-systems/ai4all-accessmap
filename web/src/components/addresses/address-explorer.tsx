"use client";

import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";

import { AddressSearch, MATCH_LABEL, type MatchType, type SearchResult } from "@/lib/address-search";
import { decodeAddresses, haversineKm, loadJson, type AddressesFile, type AddressRecord } from "@/lib/data";

import research from "../../../public/data/research.json";
import summary from "../../../public/data/summary.json";
import { BarList } from "../charts";
import { Callout, Skeleton } from "../ui";
import { AddressMap } from "./address-map";

const EXAMPLES = ["4761 SW Martha St Portland", "Beaverton OR 97007", "4212 Southwest 167th Avenue Beaverton", "Chicago, Illinois"];
const MATCH_TONE: Record<MatchType, string> = {
  exact: "bg-meets-soft text-meets border-meets/30",
  strong: "bg-meets-soft text-meets border-meets/30",
  different_number: "bg-fails-soft text-fails border-fails/30",
  street_level: "bg-brand-soft text-brand-strong border-brand/30",
  weak: "bg-unknown-soft text-unknown border-unknown/30",
};

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; records: AddressRecord[]; engine: AddressSearch };

export function AddressExplorer() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadJson<AddressesFile>("/data/us/addresses.json")
      .then((file) => {
        if (cancelled) return;
        const records = decodeAddresses(file);
        setState({ kind: "ready", records, engine: new AddressSearch(records.map((r) => r.address)) });
      })
      .catch((e: unknown) => !cancelled && setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (state.kind === "loading")
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" aria-busy="true">
        <p className="sr-only">Loading 6,425 addresses…</p>
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
        <Skeleton className="h-[420px] w-full" />
      </div>
    );
  if (state.kind === "error")
    return (
      <Callout tone="caution" title="The address data could not be loaded">
        <p>{state.message}</p>
        <button
          type="button"
          className="mt-3 rounded-md bg-ink px-4 py-2 font-bold text-white"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt((a) => a + 1);
          }}
        >
          Try again
        </button>
      </Callout>
    );
  return <Ready records={state.records} engine={state.engine} />;
}

function Ready({ records, engine }: { records: AddressRecord[]; engine: AddressSearch }) {
  const id = useId();
  const [query, setQuery] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("q") ?? ""),
  );
  const [selected, setSelected] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const v = Number(new URLSearchParams(window.location.search).get("id"));
    return Number.isInteger(v) && v >= 0 && v < records.length && new URLSearchParams(window.location.search).has("id")
      ? v
      : null;
  });
  const deferred = useDeferredValue(query);
  const results: SearchResult[] = useMemo(() => engine.search(deferred, 8), [engine, deferred]);

  useEffect(() => {
    const q = new URLSearchParams();
    if (query.trim()) q.set("q", query.trim());
    if (selected !== null) q.set("id", String(selected));
    const s = q.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${s ? `?${s}` : ""}`);
  }, [query, selected]);

  const best = results[0];
  const notCovered = deferred.trim().length > 2 && (!best || best.matchType === "weak" || best.matchType === "different_number");

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="space-y-6">
        <form role="search" onSubmit={(e) => e.preventDefault()} className="space-y-2">
          <label htmlFor={`${id}-q`} className="block text-base font-bold text-ink">
            Search {records.length.toLocaleString("en-US")} labelled addresses
          </label>
          <input
            id={`${id}-q`}
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="House number, street, city, state or ZIP"
            className="h-12 w-full rounded-md border-2 border-ink bg-surface px-3 text-lg"
            aria-describedby={`${id}-hint`}
          />
          <p id={`${id}-hint`} className="text-sm text-ink-3">
            Typos, abbreviations and missing punctuation are fine. Try{" "}
            {EXAMPLES.map((ex, i) => (
              <span key={ex}>
                <button type="button" className="font-bold text-brand underline underline-offset-2" onClick={() => setQuery(ex)}>
                  {ex}
                </button>
                {i < EXAMPLES.length - 1 ? ", " : "."}
              </span>
            ))}
          </p>
        </form>

        <div aria-live="polite" className="sr-only">
          {deferred.trim().length > 1 ? `${results.length} results. ${best ? MATCH_LABEL[best.matchType] : ""}` : ""}
        </div>

        {notCovered && (
          <Callout tone="note" title="This address is probably not in the dataset">
            The dataset covers {records.length.toLocaleString("en-US")} addresses chosen by its original crowdsourcing
            project — most addresses in the US are not included, and AccessMap cannot assess them. The closest records
            are listed below for reference only.
          </Callout>
        )}

        {results.length > 0 && (
          <ol className="space-y-2" aria-label="Search results">
            {results.map((r) => {
              const rec = records[r.id];
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(r.id)}
                    aria-pressed={selected === r.id}
                    className={`w-full rounded-md border px-3 py-2.5 text-left ${selected === r.id ? "border-ink bg-surface ring-2 ring-ink" : "border-rule bg-surface hover:border-rule-strong"}`}
                  >
                    <span className="block font-bold text-ink">{rec.address}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-full border px-2 py-0.5 font-bold ${MATCH_TONE[r.matchType]}`}>
                        {MATCH_LABEL[r.matchType]}
                      </span>
                      <span className="text-ink-3">
                        similarity <span className="font-mono tabular">{r.similarity.toFixed(2)}</span>
                      </span>
                      <span className="text-ink-3">
                        crowd label: <strong className={rec.sidewalkOk ? "text-meets" : "text-fails"}>{rec.sidewalkOk ? "sidewalk OK" : "not OK"}</strong>
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {deferred.trim().length > 1 && results.length === 0 && (
          <p className="text-ink-3">No addresses share any words or letter patterns with that query.</p>
        )}

        {selected !== null && <AddressDetail records={records} id={selected} onSelect={setSelected} />}
      </div>

      <div className="space-y-6">
        <div className="h-[420px] overflow-hidden rounded-lg border border-rule lg:sticky lg:top-20 lg:h-[520px]">
          <AddressMap records={records} selected={selected} onSelect={setSelected} />
        </div>
        <ul className="flex flex-wrap gap-4 text-xs text-ink-2" aria-label="Map legend">
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-meets" aria-hidden="true" /> Crowd judged sidewalk OK
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-fails" aria-hidden="true" /> Judged not OK
          </li>
        </ul>
        <Coverage />
      </div>
    </div>
  );
}

function AddressDetail({ records, id, onSelect }: { records: AddressRecord[]; id: number; onSelect: (id: number) => void }) {
  const r = records[id];
  const [tab, setTab] = useState<"geo" | "semantic">("geo");
  const geo = useMemo(() => {
    return records
      .filter((x) => x.id !== id)
      .map((x) => ({ id: x.id, km: haversineKm(r.lat, r.lon, x.lat, x.lon) }))
      .sort((a, b) => a.km - b.km)
      .slice(0, 8);
  }, [records, id, r.lat, r.lon]);
  const r2 = research.retrieval.R2;

  return (
    <section aria-labelledby="addr-title" className="space-y-4 rounded-lg border border-rule bg-surface p-4">
      <div>
        <p className="eyebrow">Selected record #{r.id}</p>
        <h2 id="addr-title" className="mt-1 text-lg font-bold text-ink">
          {r.address}
        </h2>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-ink-3">Crowd label</dt>
          <dd className={`text-base font-bold ${r.sidewalkOk ? "text-meets" : "text-fails"}`}>
            {r.sidewalkOk ? "Sidewalk looked wheelchair-friendly" : "Sidewalk did not look wheelchair-friendly"}
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">Label confidence</dt>
          <dd className="font-mono font-bold tabular text-ink">
            {r.labelConfidence.toFixed(2)}{" "}
            <span className="font-sans text-xs font-normal text-ink-3">({r.judgments} trusted judgments)</span>
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">House type</dt>
          <dd className="text-ink">{r.houseType.replace("_", " ")}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Data quality</dt>
          <dd className="text-ink">
            {[
              r.golden && "gold test question",
              r.duplicate && "duplicate address",
              r.encodingIssue && "text encoding damaged in source",
            ]
              .filter(Boolean)
              .join(", ") || "no flags"}
          </dd>
        </div>
      </dl>
      <p className="text-xs text-ink-3">
        This is a judgement made by crowd workers looking at a street-level photo, not a measurement or a prediction.{" "}
        <a
          className="underline underline-offset-2"
          href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lon}#map=18/${r.lat}/${r.lon}`}
          target="_blank"
          rel="noreferrer"
        >
          Location on OpenStreetMap<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>

      <div>
        <div role="tablist" aria-label="Neighbouring records" className="inline-flex rounded-md border border-rule-strong p-0.5">
          {(
            [
              ["geo", "Nearest by distance"],
              ["semantic", "Most similar text (ModernBERT)"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className="rounded px-2.5 py-1 text-sm font-bold text-ink-2 aria-selected:bg-ink aria-selected:text-white"
            >
              {label}
            </button>
          ))}
        </div>
        <ol role="tabpanel" className="mt-2 divide-y divide-rule text-sm">
          {(tab === "geo"
            ? geo.map((g) => ({ id: g.id, meta: `${g.km < 1 ? `${Math.round(g.km * 1000)} m` : `${g.km.toFixed(1)} km`}` }))
            : r.semanticNeighbours.slice(0, 8).map((n) => ({
                id: n.id,
                meta: `cos ${n.similarity.toFixed(2)} · ${haversineKm(r.lat, r.lon, records[n.id].lat, records[n.id].lon).toFixed(1)} km`,
              }))
          ).map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-3 py-1.5">
              <button type="button" className="truncate text-left text-brand underline underline-offset-2" onClick={() => onSelect(n.id)}>
                {records[n.id].address}
              </button>
              <span className="shrink-0 text-xs text-ink-3">
                <span className={records[n.id].sidewalkOk ? "text-meets" : "text-fails"}>{records[n.id].sidewalkOk ? "OK" : "not OK"}</span>{" "}
                · <span className="font-mono tabular">{n.meta}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-ink-3">
          Across the dataset, a record&apos;s 5 nearest neighbours share its label {(r2.geographic.same_sidewalk_label * 100).toFixed(1)}% of
          the time (ModernBERT neighbours: {(r2.modernbert.same_sidewalk_label * 100).toFixed(1)}%), versus{" "}
          {(r2.chance_same_label * 100).toFixed(1)}% by chance. Neighbours are context, not evidence about this sidewalk.
        </p>
      </div>
    </section>
  );
}

function Coverage() {
  const states = Object.entries(summary.us.states as Record<string, { count: number; ok_rate: number }>);
  const top = states.slice(0, 12);
  const rest = states.slice(12).reduce((a, [, v]) => a + v.count, 0);
  const nonUs = Object.entries(summary.us.countries as Record<string, number>).filter(([c]) => c !== "USA");
  return (
    <section aria-labelledby="cov-h" className="space-y-3 rounded-lg border border-rule bg-surface p-4">
      <h2 id="cov-h" className="text-base font-bold text-ink">
        Coverage
      </h2>
      <p className="text-sm text-ink-2">
        {summary.us.countries.USA.toLocaleString("en-US")} US addresses across {states.length} states, plus{" "}
        {nonUs.reduce((a, [, n]) => a + n, 0)} outside the US. Coverage is uneven: California alone holds{" "}
        {((summary.us.states.CA.count / summary.us.countries.USA) * 100).toFixed(0)}%.
      </p>
      <BarList
        label="Labelled addresses by state"
        bars={[
          ...top.map(([s, v]) => ({ label: s, value: v.count, note: `${((1 - v.ok_rate) * 100).toFixed(0)}% not OK`, tone: "brand" as const })),
          { label: `${states.length - 12} other states`, value: rest, tone: "muted" as const },
        ]}
      />
      <p className="text-xs text-ink-3">“Not OK” rate = share of that state&apos;s records judged not wheelchair-friendly.</p>
    </section>
  );
}
