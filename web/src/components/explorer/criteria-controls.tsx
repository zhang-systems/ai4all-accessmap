"use client";

import { useId } from "react";

import summary from "../../../public/data/summary.json";
import { CURB_STEPS, matchPreset, PRESETS, WIDTH_STEPS, type Criteria, type WidthEvidence } from "@/lib/criteria";

const EVIDENCE_OPTIONS: Array<{ value: WidthEvidence; label: string; hint: string }> = [
  { value: "any", label: "Use every stored width", hint: "Matches the source data and the original rule." },
  {
    value: "exclude_imputed",
    label: "Ignore imputed widths",
    hint: "Widths copied from neighbours or set to the smallest category count as unknown.",
  },
  {
    value: "measured_only",
    label: "Calculated widths only",
    hint: "Standard, assumed and imputed widths all count as unknown.",
  },
];

export function CriteriaControls({ value, onChange }: { value: Criteria; onChange: (c: Criteria) => void }) {
  const id = useId();
  const active = matchPreset(value);

  return (
    <fieldset className="space-y-4">
      <legend className="text-base font-bold text-ink">Accessibility criteria</legend>

      <div role="radiogroup" aria-label="Criteria preset" className="grid gap-1.5">
        {PRESETS.map((p) => {
          const checked = active?.id === p.id;
          return (
            <label
              key={p.id}
              className={`flex cursor-pointer gap-2.5 rounded-md border px-3 py-2 text-sm ${checked ? "border-brand bg-brand-soft" : "border-rule bg-surface hover:border-rule-strong"}`}
            >
              <input
                type="radio"
                name={`${id}-preset`}
                className="mt-1 accent-[var(--color-brand)]"
                checked={checked}
                onChange={() => onChange(p.criteria)}
              />
              <span>
                <span className="block font-bold text-ink">{p.label}</span>
                <span className="block text-ink-3">{p.source}</span>
              </span>
            </label>
          );
        })}
        {!active && <p className="px-1 text-sm font-bold text-brand-strong">Custom criteria</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor={`${id}-w`} className="block text-sm font-bold text-ink">
            Minimum clear width
          </label>
          <select
            id={`${id}-w`}
            value={value.minWidthM}
            onChange={(e) => onChange({ ...value, minWidthM: Number(e.target.value) })}
            className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2 font-mono tabular"
          >
            {WIDTH_STEPS.map((w) => (
              <option key={w} value={w}>
                {w.toFixed(2)} m
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-c`} className="block text-sm font-bold text-ink">
            Maximum curb height
          </label>
          <select
            id={`${id}-c`}
            value={value.maxCurbM}
            onChange={(e) => onChange({ ...value, maxCurbM: Number(e.target.value) })}
            className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2 font-mono tabular"
          >
            {CURB_STEPS.map((c) => (
              <option key={c} value={c}>
                {Math.round(c * 100)} cm
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-ink-3">
        Widths are stored as category lower bounds (0.8–1.0 m is stored as 0.8 m), so 0.9 m behaves like 1.0 m.
        Curb heights only take the values 4, 6 and 8 cm, and only crossings have one.
      </p>

      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 accent-[var(--color-brand)]"
          checked={value.unknownCurbPasses}
          onChange={(e) => onChange({ ...value, unknownCurbPasses: e.target.checked })}
        />
        <span>
          <span className="block font-bold text-ink">Treat crossings with no curb data as passable</span>
          <span className="block text-ink-3">
            The v1 rule did this.{" "}
            {(summary.amsterdam.crossings - summary.amsterdam.crossings_with_curb).toLocaleString("en-US")} crossings
            have no recorded curb height.
          </span>
        </span>
      </label>

      <div className="space-y-1">
        <label htmlFor={`${id}-ev`} className="block text-sm font-bold text-ink">
          Width evidence
        </label>
        <select
          id={`${id}-ev`}
          value={value.widthEvidence}
          aria-describedby={`${id}-ev-hint`}
          onChange={(e) => onChange({ ...value, widthEvidence: e.target.value as WidthEvidence })}
          className="h-10 w-full rounded-md border border-rule-strong bg-surface px-2"
        >
          {EVIDENCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <p id={`${id}-ev-hint`} className="text-xs text-ink-3">
          {EVIDENCE_OPTIONS.find((o) => o.value === value.widthEvidence)?.hint}
        </p>
      </div>
    </fieldset>
  );
}
