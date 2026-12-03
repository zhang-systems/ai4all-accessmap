/**
 * Minimal, accessible SVG/HTML charts. Each chart renders real text labels
 * and values (no information only in colour or only in the graphic) and
 * exposes a list/table structure to assistive technology.
 */

export interface Bar {
  label: string;
  value: number;
  /** Optional secondary text, e.g. a percentage. */
  note?: string;
  tone?: "meets" | "fails" | "unknown" | "brand" | "muted";
}

const TONE: Record<NonNullable<Bar["tone"]>, string> = {
  meets: "bg-meets",
  fails: "bg-fails",
  unknown: "bg-unknown-map",
  brand: "bg-brand",
  muted: "bg-rule-strong",
};

export function BarList({
  bars,
  max,
  label,
  format = (v) => v.toLocaleString("en-US"),
}: {
  bars: Bar[];
  max?: number;
  label: string;
  format?: (v: number) => string;
}) {
  const m = max ?? Math.max(1, ...bars.map((b) => b.value));
  return (
    <ul aria-label={label} className="space-y-2">
      {bars.map((b) => (
        <li key={b.label} className="grid grid-cols-[minmax(7rem,11rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate text-ink-2" title={b.label}>
            {b.label}
          </span>
          <span className="h-3 rounded-sm bg-sunken" aria-hidden="true">
            <span
              className={`block h-3 rounded-sm ${TONE[b.tone ?? "brand"]}`}
              style={{ width: `${Math.max(0.5, (b.value / m) * 100)}%` }}
            />
          </span>
          <span className="min-w-[4.5rem] text-right font-mono tabular text-ink">
            {format(b.value)}
            {b.note && <span className="ml-1 text-ink-3">{b.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface StackPart {
  key: string;
  label: string;
  value: number;
  tone: "meets" | "fails" | "unknown" | "brand" | "muted";
}

/** 100% stacked bar with a legend that repeats every value as text. */
export function StackedBar({ parts, label }: { parts: StackPart[]; label: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <figure className="space-y-2">
      <figcaption className="sr-only">{label}</figcaption>
      <div className="flex h-4 w-full overflow-hidden rounded-sm bg-sunken" aria-hidden="true">
        {parts.map((p) => (
          <span
            key={p.key}
            className={`${TONE[p.tone]} ${p.tone === "unknown" ? "bg-[repeating-linear-gradient(135deg,var(--color-unknown-map)_0_4px,#c5c8cc_4px_7px)]" : ""}`}
            style={{ width: `${(p.value / total) * 100}%` }}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-[2px] ${TONE[p.tone]}`} aria-hidden="true" />
            <span className="text-ink-2">{p.label}</span>
            <span className="font-mono tabular text-ink">
              {p.value.toLocaleString("en-US")} ({((p.value / total) * 100).toFixed(1)}%)
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export interface DotRow {
  label: string;
  /** Optimistic evaluation (e.g. random split). Drawn as a hollow ring. */
  a?: number | null;
  /** Stricter evaluation (e.g. geographic holdout). Drawn as a filled dot. */
  b?: number | null;
  sub?: string;
}

/**
 * Dumbbell / dot chart on a shared axis, laid out in HTML so rows, labels and
 * values stay aligned at any width. Shape (ring vs filled dot) carries series
 * identity, so it never depends on colour; every value is printed in its row.
 */
export function DotChart({
  rows,
  domain = [0.4, 1],
  ticks = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
  reference,
  aLabel,
  bLabel,
  caption,
  format = (v: number) => v.toFixed(3),
}: {
  rows: DotRow[];
  domain?: [number, number];
  ticks?: number[];
  reference?: { value: number; label: string };
  aLabel?: string;
  bLabel?: string;
  caption: string;
  format?: (v: number) => string;
}) {
  const pct = (v: number) =>
    `${((Math.min(Math.max(v, domain[0]), domain[1]) - domain[0]) / (domain[1] - domain[0])) * 100}%`;
  const grid = (
    <>
      {ticks.map((t) => (
        <span key={t} className="absolute inset-y-0 w-px bg-rule" style={{ left: pct(t) }} aria-hidden="true" />
      ))}
      {reference && (
        <span className="absolute inset-y-0 w-[1.5px] bg-ink-2" style={{ left: pct(reference.value) }} aria-hidden="true" />
      )}
    </>
  );
  return (
    <figure className="space-y-3">
      <figcaption className="text-sm font-bold text-ink">{caption}</figcaption>
      {(aLabel || bLabel) && (
        <ul className="flex flex-wrap gap-4 text-xs text-ink-2" aria-label="Legend">
          {aLabel && (
            <li className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full border-2 border-ink-2 bg-surface" aria-hidden="true" />
              {aLabel}
            </li>
          )}
          {bLabel && (
            <li className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-brand" aria-hidden="true" />
              {bLabel}
            </li>
          )}
          {reference && (
            <li className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-[2px] bg-ink-2" aria-hidden="true" />
              {reference.label}
            </li>
          )}
        </ul>
      )}
      <div role="table" aria-label={caption} className="text-sm">
        <div role="rowgroup">
          {rows.map((r) => {
            const hasA = r.a != null;
            const hasB = r.b != null;
            const lo = hasA && hasB ? Math.min(r.a!, r.b!) : 0;
            const hi = hasA && hasB ? Math.max(r.a!, r.b!) : 0;
            return (
              <div
                role="row"
                key={r.label}
                className="grid grid-cols-[minmax(7rem,13rem)_1fr_7.5rem] items-center gap-x-4 py-1.5"
              >
                <div role="rowheader" className="leading-tight">
                  <span className="text-ink">{r.label}</span>
                  {r.sub && <span className="block text-xs text-ink-3">{r.sub}</span>}
                </div>
                <div role="cell" className="relative h-7" aria-hidden="true">
                  {grid}
                  {hasA && hasB && (
                    <span
                      className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-rule-strong"
                      style={{ left: pct(lo), width: `calc(${pct(hi)} - ${pct(lo)})` }}
                    />
                  )}
                  {hasA && (
                    <span
                      title={`${aLabel ?? "value"}: ${format(r.a!)}`}
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-2 bg-surface"
                      style={{ left: pct(r.a!) }}
                    />
                  )}
                  {hasB && (
                    <span
                      title={`${bLabel ?? "value"}: ${format(r.b!)}`}
                      className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand ring-2 ring-surface"
                      style={{ left: pct(r.b!) }}
                    />
                  )}
                </div>
                <div role="cell" className="whitespace-nowrap text-right font-mono tabular text-ink">
                  {hasA && <span className="sr-only">{aLabel}: </span>}
                  {hasA ? format(r.a!) : ""}
                  {hasA && hasB && <span className="px-1 text-ink-3" aria-hidden="true">→</span>}
                  {hasB && <span className="sr-only">{bLabel}: </span>}
                  {hasB ? <strong>{format(r.b!)}</strong> : ""}
                </div>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-[minmax(7rem,13rem)_1fr_7.5rem] gap-x-4" aria-hidden="true">
          <span />
          <div className="relative h-5">
            {ticks.map((t) => (
              <span key={t} className="absolute -translate-x-1/2 text-[11px] text-ink-3" style={{ left: pct(t) }}>
                {t.toFixed(1)}
              </span>
            ))}
          </div>
          <span />
        </div>
      </div>
    </figure>
  );
}
