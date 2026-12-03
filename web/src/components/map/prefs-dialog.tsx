"use client";

import { useEffect, useRef } from "react";

import { INCLINE_CHOICES, PRESETS, presetOf, type MobilityPrefs } from "@/lib/preferences";

import { IClose } from "./icons";

type Choice<T> = { value: T; label: string };

function Segmented<T extends string | number | null>({ legend, hint, value, choices, onChange }: { legend: string; hint?: string; value: T; choices: Choice<T>[]; onChange: (v: T) => void }) {
  const name = legend.replace(/\W+/g, "-").toLowerCase();
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-bold">{legend}</legend>
      {hint && <p className="-mt-0.5 text-xs text-ink-3">{hint}</p>}
      <div className="flex flex-wrap gap-1.5">
        {choices.map((c) => (
          <label key={String(c.value)} className="relative cursor-pointer">
            <input type="radio" name={name} className="peer sr-only" checked={c.value === value} onChange={() => onChange(c.value)} />
            <span className="block rounded-full border border-rule-strong px-3 py-1.5 text-sm text-ink-2 peer-checked:border-ink peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink hover:border-ink">
              {c.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function PrefsDialog({ open, prefs, onChange, onClose }: { open: boolean; prefs: MobilityPrefs; onChange: (p: MobilityPrefs) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  const set = (patch: Partial<MobilityPrefs>) => onChange({ ...prefs, ...patch });
  const preset = presetOf(prefs);
  const avoid: Choice<"avoid" | "allow">[] = [
    { value: "avoid", label: "Avoid" },
    { value: "allow", label: "Fine" },
  ];
  return (
    <dialog
      ref={ref}
      aria-labelledby="prefs-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto max-h-[min(92dvh,46rem)] w-[min(94vw,30rem)] overflow-hidden rounded-3xl bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/35 max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div className="flex items-start gap-3 border-b border-rule px-5 pt-5 pb-4">
          <div className="flex-1">
            <h2 id="prefs-title" className="text-xl font-bold">
              Your needs
            </h2>
            <p className="mt-1 text-sm text-ink-2">Everyone gets around differently. Start from one of these if it helps, then adjust anything. Saved on this device only.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-sunken">
            <IClose />
          </button>
        </div>
        <div className="space-y-5 overflow-y-auto px-5 py-4">
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-bold">Start from</legend>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={preset === p.id}
                  onClick={() => onChange({ ...p.prefs, pace: prefs.pace })}
                  className="rounded-xl border border-rule-strong px-3 py-2 text-left text-sm hover:border-ink aria-pressed:border-meets aria-pressed:bg-meets-soft aria-pressed:font-bold"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>
          <Segmented legend="Stairs" value={prefs.stairs} choices={avoid} onChange={(v) => set({ stairs: v })} />
          <Segmented legend="Raised curbs" hint="Curbs at crossings without a ramp or lowered edge" value={prefs.kerbs} choices={avoid} onChange={(v) => set({ kerbs: v })} />
          <Segmented legend="Barriers" hint="Bollards, gates or turnstiles mapped as not passable by wheelchair" value={prefs.barriers} choices={avoid} onChange={(v) => set({ barriers: v })} />
          <Segmented<number | null> legend="Steepest incline you want to meet" hint="Estimated from terrain data, so treat it as approximate" value={prefs.maxIncline} choices={INCLINE_CHOICES} onChange={(v) => set({ maxIncline: v })} />
          <Segmented
            legend="Climbing"
            value={prefs.hills}
            choices={[
              { value: "avoid", label: "Keep it low" },
              { value: "some", label: "Some is fine" },
              { value: "ignore", label: "Doesn't matter" },
            ]}
            onChange={(v) => set({ hills: v })}
          />
          <Segmented
            legend="Crossings and sidewalks nobody has documented"
            hint="Unknown means unknown: they may be fine, or not"
            value={prefs.unknowns}
            choices={[
              { value: "avoid", label: "Avoid where possible" },
              { value: "minimise", label: "Fewer is better" },
              { value: "accept", label: "Don't mind" },
            ]}
            onChange={(v) => set({ unknowns: v })}
          />
          <Segmented
            legend="Your pace"
            hint="Only changes the time estimates"
            value={prefs.pace}
            choices={[
              { value: "unhurried", label: "Unhurried" },
              { value: "average", label: "Average" },
              { value: "brisk", label: "Brisk" },
            ]}
            onChange={(v) => set({ pace: v })}
          />
          <Segmented
            legend="Rough surfaces"
            hint="Cobblestones, setts and unpaved paths"
            value={prefs.surface}
            choices={[
              { value: "avoid_rough", label: "Avoid" },
              { value: "allow", label: "Fine" },
            ]}
            onChange={(v) => set({ surface: v })}
          />
        </div>
        <div className="border-t border-rule px-5 py-3">
          <button type="button" onClick={onClose} className="h-11 w-full rounded-full bg-ink font-bold text-white hover:bg-brand-strong">
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
