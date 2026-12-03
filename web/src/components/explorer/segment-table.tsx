"use client";

import { useMemo, useState } from "react";

import { CURB_STATUS_LABEL, STATUS_LABEL, type Assessment } from "@/lib/criteria";
import { DISTRICTS, type Segment } from "@/lib/data";

import { StatusIcon } from "../ui";

type SortKey = "id" | "width" | "curb" | "length" | "status";
const PAGE = 50;
const STATUS_ORDER = { fails: 0, unknown: 1, meets: 2 } as const;

/** Keyboard- and screen-reader-accessible alternative to the map. */
export function SegmentTable({
  ids,
  segments,
  assessments,
  selected,
  onSelect,
}: {
  ids: number[];
  segments: Segment[];
  assessments: Assessment[];
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "status", dir: 1 });
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    const val = (id: number): number => {
      const s = segments[id];
      switch (sort.key) {
        case "width":
          return s.width ?? -1;
        case "curb":
          return s.curb ?? -1;
        case "length":
          return s.lengthM;
        case "status":
          return STATUS_ORDER[assessments[id].status];
        default:
          return id;
      }
    };
    return [...ids].sort((a, b) => (val(a) - val(b)) * sort.dir || a - b);
  }, [ids, segments, assessments, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = sorted.slice(current * PAGE, current * PAGE + PAGE);

  const header = (key: SortKey, label: string) => {
    const active = sort.key === key;
    return (
      <th scope="col" aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className="px-3 py-2 text-left">
        <button
          type="button"
          className="inline-flex items-center gap-1 font-bold"
          onClick={() => {
            setPage(0);
            setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }));
          }}
        >
          {label}
          <span aria-hidden="true" className="text-ink-3">
            {active ? (sort.dir === 1 ? "▲" : "▼") : "↕"}
          </span>
        </button>
      </th>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Filtered segments, {sorted.length.toLocaleString("en-US")} rows, page {current + 1} of {pages}. Select a
            row to show its details.
          </caption>
          <thead className="sticky top-0 bg-sunken text-ink">
            <tr>
              {header("id", "Segment")}
              {header("status", "Status")}
              {header("width", "Width")}
              {header("curb", "Curb")}
              {header("length", "Length")}
              <th scope="col" className="px-3 py-2 text-left font-bold">
                District
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((id) => {
              const s = segments[id];
              const a = assessments[id];
              return (
                <tr
                  key={id}
                  className={`border-t border-rule ${selected === id ? "bg-brand-soft" : "hover:bg-sunken/60"}`}
                >
                  <td className="px-3 py-1.5">
                    <button
                      type="button"
                      onClick={() => onSelect(id)}
                      aria-pressed={selected === id}
                      className="font-mono tabular text-brand underline underline-offset-2"
                    >
                      #{id}
                    </button>
                  </td>
                  <td className="px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <StatusIcon
                        status={a.status}
                        className={`h-4 w-4 ${a.status === "meets" ? "text-meets" : a.status === "fails" ? "text-fails" : "text-unknown"}`}
                      />
                      {STATUS_LABEL[a.status]}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono tabular">{s.width === null ? "—" : `${s.width.toFixed(2)} m`}</td>
                  <td className="px-3 py-1.5 font-mono tabular" title={CURB_STATUS_LABEL[a.curbStatus]}>
                    {s.curb !== null ? `${Math.round(s.curb * 100)} cm` : s.isCrossing ? "not recorded" : "n/a"}
                  </td>
                  <td className="px-3 py-1.5 font-mono tabular">{s.lengthM.toFixed(1)} m</td>
                  <td className="px-3 py-1.5">{DISTRICTS[s.district]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="p-6 text-center text-ink-3">No segments match the current filters.</p>
        )}
      </div>
      <nav aria-label="Table pages" className="flex items-center justify-between gap-2 border-t border-rule bg-surface px-3 py-2 text-sm">
        <button
          type="button"
          disabled={current === 0}
          onClick={() => setPage(current - 1)}
          className="rounded-md border border-rule-strong px-3 py-1 font-bold disabled:opacity-40"
        >
          Previous
        </button>
        <span className="tabular text-ink-2">
          Page {current + 1} of {pages.toLocaleString("en-US")}
        </span>
        <button
          type="button"
          disabled={current >= pages - 1}
          onClick={() => setPage(current + 1)}
          className="rounded-md border border-rule-strong px-3 py-1 font-bold disabled:opacity-40"
        >
          Next
        </button>
      </nav>
    </div>
  );
}
