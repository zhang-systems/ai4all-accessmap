"use client";

import { StackedBar } from "@/components/charts";
import { fmtInt } from "@/components/ui";
import type { AreaAnalysis, NearbyItem, Share, Tally } from "@/lib/analysis";

const n = (t: Tally, ...keys: string[]) => keys.reduce((s, k) => s + (t[k] ?? 0), 0);
const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

function ShareRow({ s }: { s: Share }) {
  const has = s.denominator > 0;
  const pct = has ? s.numerator / s.denominator : 0;
  return (
    <li className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 text-sm">
      <span className="text-ink-2">{s.label}</span>
      <span className="font-mono text-xs tabular-nums">{has ? `${Math.round(pct * 100)}%` : "n/a"}</span>
      <span className="col-span-2 mt-1 block h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden="true">
        <span className="block h-full rounded-full bg-brand" style={{ width: `${pct * 100}%` }} />
      </span>
      <span className="col-span-2 text-xs text-ink-3">
        {has ? `${s.unit === "m" ? km(s.numerator) : fmtInt(s.numerator)} of ${s.unit === "m" ? km(s.denominator) : fmtInt(s.denominator)}` : "nothing of this kind mapped here"}
      </span>
    </li>
  );
}

function Fact({ value, label, tone = "neutral" }: { value: string; label: string; tone?: "bad" | "good" | "neutral" }) {
  const color = tone === "bad" ? "text-fails" : tone === "good" ? "text-meets" : "text-ink";
  return (
    <div className="border-t border-rule pt-2 pb-1">
      <div className={`text-lg font-bold tabular-nums ${color}`}>{value}</div>
      <div className="text-xs leading-snug text-ink-3">{label}</div>
    </div>
  );
}

export function AreaReport({ a, title, onFocus }: { a: AreaAnalysis; title: string; onFocus?: (item: NearbyItem) => void }) {
  const k = a.crossings.kerbStatus;
  const stepsNoRamp = a.steps.count - n(a.steps.ramp, "yes");
  const psProblems = a.ps ? n(a.ps.labels, "NoCurbRamp", "Obstacle", "SurfaceProblem", "NoSidewalk") : 0;
  return (
    <section aria-label={title} className="space-y-4">
      <div>
        <h3 className="text-sm font-bold uppercase tracking-wide text-ink-3">{title}</h3>
        <p className="text-xs text-ink-3">
          Within {a.radiusM} m of {a.center[1].toFixed(5)}, {a.center[0].toFixed(5)}
        </p>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-bold">Crossings ({fmtInt(a.crossings.total)})</h4>
        {a.crossings.total > 0 ? (
          <StackedBar
            label="Kerb evidence at crossings"
            parts={[
              { key: "sf", label: "Step-free documented", value: n(k, "step_free"), tone: "meets" },
              { key: "r", label: "Raised kerb documented", value: n(k, "raised"), tone: "fails" },
              { key: "u", label: "Kerb type unknown or no information", value: n(k, "kerb_type_unknown", "undocumented"), tone: "unknown" },
            ]}
          />
        ) : (
          <p className="text-sm text-ink-3">No crossings mapped in this area.</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-3">
        <Fact value={fmtInt(a.steps.count)} label={`stairways mapped${a.steps.count ? `, ${fmtInt(stepsNoRamp)} without a documented ramp` : ""}`} tone={stepsNoRamp > 0 ? "bad" : "neutral"} />
        <Fact value={fmtInt(a.barriers.count)} label="point barriers (bollards, gates…)" />
        <Fact value={km(a.paths.totalM)} label="sidewalks & paths mapped" />
        <Fact value={`${fmtInt(n(a.places.wheelchair, "yes", "designated"))} / ${fmtInt(a.places.count)}`} label="named places tagged wheelchair=yes" tone="good" />
        {a.paths.narrowM > 0 && <Fact value={km(a.paths.narrowM)} label="tagged narrower than 0.9 m" tone="bad" />}
        {a.elevators > 0 && <Fact value={fmtInt(a.elevators)} label="elevators" />}
      </div>

      {a.ps && (
        <div>
          <h4 className="mb-1 text-sm font-bold">Project Sidewalk audits</h4>
          {a.ps.auditedM > 0 || psProblems > 0 ? (
            <div className="grid grid-cols-2 gap-x-5 gap-y-3">
              <Fact value={km(a.ps.auditedM)} label="street length audited" />
              <Fact value={fmtInt(psProblems)} label="problems labelled (not disputed)" tone={psProblems ? "bad" : "neutral"} />
              <Fact value={fmtInt(n(a.ps.labels, "CurbRamp"))} label="curb ramps labelled" tone="good" />
              <Fact value={fmtInt(n(a.ps.labels, "NoCurbRamp"))} label="missing curb ramps labelled" tone={n(a.ps.labels, "NoCurbRamp") ? "bad" : "neutral"} />
            </div>
          ) : (
            <p className="text-sm text-ink-3">No audited streets here yet.</p>
          )}
        </div>
      )}

      {a.ramps && (
        <div>
          <h4 className="mb-1 text-sm font-bold">City curb-ramp inventory</h4>
          <div className="grid grid-cols-2 gap-x-5 gap-y-3">
            <Fact value={fmtInt(n(a.ramps.presence, "present"))} label="ramps recorded" tone="good" />
            <Fact value={fmtInt(n(a.ramps.presence, "missing"))} label="corners recorded without a ramp" tone={n(a.ramps.presence, "missing") ? "bad" : "neutral"} />
            <Fact value={fmtInt(n(a.ramps.condition, "poor", "very_poor", "non_compliant"))} label="ramps poor or non-compliant" tone="bad" />
          </div>
        </div>
      )}

      {a.sidewalks && a.sidewalks.totalM > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-bold">City sidewalk inventory ({km(a.sidewalks.totalM)})</h4>
          <StackedBar
            label="Sidewalk condition by length"
            parts={[
              { key: "g", label: "Excellent / good", value: Math.round(n(a.sidewalks.conditionM, "excellent", "good")), tone: "meets" },
              { key: "p", label: "Poor / very poor", value: Math.round(n(a.sidewalks.conditionM, "poor", "very_poor")), tone: "fails" },
              { key: "f", label: "Fair", value: Math.round(n(a.sidewalks.conditionM, "fair")), tone: "brand" },
              { key: "u", label: "Not assessed", value: Math.round(n(a.sidewalks.conditionM, "unknown")), tone: "unknown" },
            ]}
          />
        </div>
      )}

      {onFocus && (
        <div>
          <h4 className="mb-1 text-sm font-bold">Entrances within 60 m</h4>
          {a.entrances.length ? (
            <ul className="divide-y divide-rule rounded-md border border-rule bg-surface">
              {a.entrances.map((e) => (
                <li key={e.index}>
                  <button
                    type="button"
                    onClick={() => onFocus({ layer: "entrances", index: e.index, label: "", distanceM: e.distanceM, lon: e.lon, lat: e.lat })}
                    className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-sunken"
                  >
                    <span className={e.stepFree === true ? "text-meets" : e.stepFree === false ? "text-fails" : "text-ink-3"} aria-hidden="true">
                      {e.stepFree === null ? "○" : "●"}
                    </span>
                    <span className="flex-1">
                      {e.name ?? `${e.type === "main" ? "Main entrance" : "Entrance"}`}:{" "}
                      {e.stepFree === true ? "step-free documented" : e.stepFree === false ? (e.steps ? `${e.steps} step${e.steps === 1 ? "" : "s"}` : "not step-free") : "access not recorded"}
                    </span>
                    <span className="font-mono text-xs text-ink-3">{Math.round(e.distanceM)} m</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">No entrances are mapped here. Whether the door is step-free is unknown.</p>
          )}
        </div>
      )}

      {onFocus && (
        <div>
          <h4 className="mb-1 text-sm font-bold">Nearest documented barriers</h4>
          {a.nearby.length ? (
            <ul className="divide-y divide-rule rounded-md border border-rule bg-surface">
              {a.nearby.map((it) => (
                <li key={`${it.layer}-${it.index}`}>
                  <button type="button" onClick={() => onFocus(it)} className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-sunken">
                    <span className="text-fails" aria-hidden="true">
                      ●
                    </span>
                    <span className="flex-1">{it.label}</span>
                    <span className="font-mono text-xs text-ink-3">{Math.round(it.distanceM)} m</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-3">No barriers are documented in this area. That is not the same as none existing.</p>
          )}
        </div>
      )}

      <div>
        <h4 className="mb-2 text-sm font-bold">How well is this area documented in OpenStreetMap?</h4>
        <ul className="space-y-2.5">
          {a.documentation.map((s) => (
            <ShareRow key={s.key} s={s} />
          ))}
        </ul>
      </div>
    </section>
  );
}
