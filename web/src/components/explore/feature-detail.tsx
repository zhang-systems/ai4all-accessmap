"use client";

import { assess, DEFAULT_CRITERIA, STATUS_LABEL } from "@/lib/criteria";
import type { Segment } from "@/lib/data";
import type { LayerKey } from "@/lib/explore-layers";
import type { DecodedLayer, Props } from "@/lib/layers";
import { VOCAB } from "@/lib/regions";

import { EvidenceBadge, type Evidence } from "./evidence";

type Row = { label: string; value: string | null; evidence?: Evidence; note?: string };

const KERB_STATUS_TEXT: Record<string, string> = {
  step_free: "Step-free curbs documented",
  raised: "A raised or rolled curb is documented",
  kerb_type_unknown: "A curb is mapped, but its type is not",
  undocumented: "No curb information",
};
const KERB_SOURCE_TEXT: Record<string, string> = {
  tagged: "tagged on the crossing itself",
  way_nodes: "from kerb nodes on the crossing way",
  nearby: "from kerbs mapped within 12 m (less certain)",
};
const KERB_TEXT: Record<string, string> = {
  flush: "Flush (level with the road)",
  lowered: "Lowered (dropped kerb)",
  no: "No kerb",
  rolled: "Rolled (rounded)",
  raised: "Raised",
  yes: "Kerb of unknown type",
};
const PS_TYPE_TEXT: Record<string, string> = {
  CurbRamp: "Curb ramp",
  NoCurbRamp: "Missing curb ramp",
  Obstacle: "Obstacle in path",
  SurfaceProblem: "Surface problem",
  NoSidewalk: "No sidewalk",
  Crosswalk: "Marked crosswalk",
  Signal: "Pedestrian signal",
  Occlusion: "Can't see sidewalk",
  Other: "Other",
};
const CONDITION_TEXT: Record<string, string> = {
  excellent: "Excellent",
  very_good: "Very good",
  good: "Good",
  fair: "Fair",
  poor: "Poor",
  very_poor: "Very poor",
  non_compliant: "Not ADA-compliant (recorded 2016)",
};

const v = (x: unknown) => (x === null || x === undefined || x === "" ? null : String(x));
const m = (x: unknown, digits = 2) => (typeof x === "number" ? `${x.toFixed(digits)} m` : null);
const label = (s: unknown) => (typeof s === "string" ? s.replace(/_/g, " ") : null);

function osmLink(ref: unknown): string | null {
  if (typeof ref !== "string" || !/^[nwr]\d+$/.test(ref)) return null;
  const type = { n: "node", w: "way", r: "relation" }[ref[0]];
  return type ? `https://www.openstreetmap.org/${type}/${ref.slice(1)}` : null;
}

function describe(layer: LayerKey, p: Props): { title: string; rows: Row[] } {
  const doc: Evidence = "documented";
  switch (layer) {
    case "crossings":
      return {
        title: "Pedestrian crossing",
        rows: [
          { label: "Curbs", value: KERB_STATUS_TEXT[p.kerb_status as string], evidence: p.kerb_status === "undocumented" ? undefined : "derived", note: p.kerb_source ? `Combined ${KERB_SOURCE_TEXT[p.kerb_source as string]}.` : undefined },
          { label: "Control", value: label(p.control), evidence: doc },
          { label: "Tactile paving", value: v(p.tactile), evidence: doc },
          { label: "Traffic island", value: p.island ? "yes" : null, evidence: doc },
        ],
      };
    case "kerbs":
      return {
        title: "Kerb",
        rows: [
          { label: "Type", value: KERB_TEXT[p.kerb as string] ?? null, evidence: doc },
          { label: "Height", value: typeof p.kerb_height_m === "number" ? `${Math.round((p.kerb_height_m as number) * 100)} cm` : null, evidence: doc },
          { label: "Tactile paving", value: v(p.tactile), evidence: doc },
        ],
      };
    case "barriers":
      return {
        title: `Barrier: ${label(p.barrier) ?? "unknown type"}`,
        rows: [
          { label: "Wheelchair", value: v(p.wheelchair), evidence: doc },
          { label: "Clear width", value: m(p.maxwidth_m), evidence: doc },
        ],
      };
    case "places":
      return {
        title: (p.name as string) ?? "Place",
        rows: [
          { label: "Category", value: label((p.category as string | null)?.split("=")[1]) },
          { label: "Wheelchair", value: v(p.wheelchair), evidence: doc, note: p.wheelchair === "limited" ? "OSM: partially accessible, e.g. a single step up to 7 cm." : undefined },
        ],
      };
    case "paths": {
      const steps = p.kind === "steps";
      return {
        title: (p.name as string) ?? { sidewalk: "Sidewalk", crossing: "Crossing way", footway: "Footway", steps: "Steps", path: "Path" }[p.kind as string] ?? "Path",
        rows: [
          { label: "Type", value: label(p.kind), evidence: doc },
          { label: "Surface", value: v(p.surface), evidence: doc },
          { label: "Smoothness", value: label(p.smoothness), evidence: doc },
          { label: "Width", value: m(p.width_m), evidence: doc },
          { label: "Incline", value: typeof p.incline_pct === "number" ? `${p.incline_pct}%` : null, evidence: doc },
          { label: "Wheelchair", value: v(p.wheelchair), evidence: doc },
          ...(steps
            ? [
                { label: "Wheelchair ramp", value: v(p.ramp_wheelchair), evidence: doc },
                { label: "Step count", value: v(p.step_count), evidence: doc },
              ]
            : []),
          ...(p.kind === "crossing" ? [{ label: "Kerb (on way)", value: KERB_TEXT[p.kerb as string] ?? null, evidence: doc }] : []),
        ],
      };
    }
    case "ps": {
      const t = p.label_type as string;
      const isQuality = t === "CurbRamp" || t === "Crosswalk";
      return {
        title: PS_TYPE_TEXT[t] ?? t,
        rows: [
          { label: isQuality ? "Quality (1 good – 3 low)" : "Severity (1 low – 3 high)", value: v(p.severity), evidence: "crowd_audit" },
          { label: "Validation", value: `${p.validation}: ${p.agree} agree · ${p.disagree} disagree · ${p.unsure} unsure`, evidence: "crowd_audit" },
          { label: "Labels merged", value: v(p.cluster_size) },
          { label: "Tags", value: Array.isArray(p.tags) && p.tags.length ? p.tags.join(", ") : null },
          { label: "Imagery date", value: v(p.image_date), note: "Conditions may have changed since the imagery was captured." },
        ],
      };
    }
    case "psStreets":
      return {
        title: "Audited street",
        rows: [
          { label: "Audits", value: v(p.audit_count), evidence: "crowd_audit" },
          { label: "Labels", value: v(p.label_count), evidence: "crowd_audit" },
          { label: "Mean grade", value: typeof p.grade_pct === "number" ? `${(p.grade_pct as number).toFixed(1)}%` : null, evidence: "derived", note: "Computed by Project Sidewalk from elevation data along the street." },
          { label: "Last label", value: v(p.last_label_date) },
        ],
      };
    case "ramps":
      return {
        title: p.presence === "missing" ? "Corner without a curb ramp" : "Curb ramp",
        rows: [
          { label: "Presence", value: p.presence === "missing" ? "No ramp recorded at this corner" : "Ramp recorded", evidence: "inventory" },
          { label: "Condition", value: CONDITION_TEXT[p.condition as string] ?? null, evidence: "inventory" },
          { label: "Detectable warning", value: v(p.tactile), evidence: "inventory" },
          { label: "Width", value: m(p.width_m), evidence: "inventory" },
          { label: "Intersection", value: v(p.intersection) },
          ...(typeof p.running_slope_pct === "number" || typeof p.cross_slope_pct === "number" || typeof p.lip_cm === "number"
            ? [
                { label: "Running slope", value: typeof p.running_slope_pct === "number" ? `${Math.abs(p.running_slope_pct as number).toFixed(1)}%` : null, evidence: "inventory" as const, note: "US guidance: at most 8.33% (1:12)." },
                { label: "Cross slope", value: typeof p.cross_slope_pct === "number" ? `${Math.abs(p.cross_slope_pct as number).toFixed(1)}%` : null, evidence: "inventory" as const, note: "US guidance: at most 2%." },
                { label: "Lip at the gutter", value: typeof p.lip_cm === "number" ? `${(p.lip_cm as number).toFixed(1)} cm` : null, evidence: "inventory" as const, note: "A lip over about 0.6 cm (1/4 in) can stop a wheelchair's front wheels." },
                { label: "Warning surface condition", value: v(p.dws), evidence: "inventory" as const },
                { label: "Ponding", value: p.ponding === true ? "yes" : p.ponding === false ? "no" : null, evidence: "inventory" as const },
                { label: "About these numbers", value: "Measured by NYC DOT from street-level imagery; not a compliance finding." },
              ]
            : []),
          { label: "Assessed", value: v(p.assessed) },
        ],
      };
    case "sidewalks":
      return {
        title: (p.description as string) ?? "Sidewalk",
        rows: [
          { label: "Condition", value: CONDITION_TEXT[p.condition as string] ?? null, evidence: "inventory" },
          { label: "Width", value: m(p.width_m), evidence: "inventory" },
          { label: "Surface", value: v(p.surface), evidence: "inventory" },
          { label: "Cross-slope", value: typeof p.cross_slope_pct === "number" ? `${p.cross_slope_pct}%` : null, evidence: "inventory", note: "US accessibility guidance commonly cites 2% as the maximum cross-slope." },
          { label: "Incomplete", value: p.incomplete ? "yes" : null, evidence: "inventory" },
          { label: "Assessed", value: v(p.assessed) },
        ],
      };
    case "weak": {
      const m = typeof p.metres === "number" ? `${Math.round(p.metres as number).toLocaleString("en-US")} m` : null;
      const ELEMENT: Record<string, string> = { steps: "Steps without a documented ramp", raised_kerb: "Raised kerb", barrier: "Barrier that blocks wheelchairs" };
      if (p.role === "fix")
        return {
          title: `${ELEMENT[p.element as string] ?? "Excluded element"}${p.name ? `: ${p.name}` : ""}`,
          rows: [
            { label: "Step-free network it cuts off", value: m, evidence: "derived", note: "Length that would join the largest connected step-free network if this element were step-free (not counting the element itself)." },
            { label: "Rank in this area", value: v(p.rank) },
            { label: "Caveat", value: "Computed from OpenStreetMap tags. A mis-tagged step or kerb changes the result; nobody has checked this on the ground." },
          ],
        };
      return {
        title: `Critical link${p.name ? `: ${p.name}` : ""}`,
        rows: [
          { label: "Step-free network behind it", value: m, evidence: "derived", note: "If this one link were blocked or mis-mapped, this much documented step-free network would be cut off (the smaller side)." },
          { label: "Path type", value: v(p.element) },
          { label: "Rank in this area", value: v(p.rank) },
          { label: "Caveat", value: "A graph bridge in the documented network. Links in a row along one corridor protect the same stretch." },
        ],
      };
    }
    case "evidence": {
      const NAME: Record<string, string> = { osm: "OpenStreetMap", sdot: "Seattle city record", dcgis: "DC city record", nycdot: "NYC DOT survey", columbusgis: "Columbus city record", ps: "Project Sidewalk", project_sidewalk: "Project Sidewalk", crowd: "Project Sidewalk", city: "City record" };
      const claims = typeof p.sources === "string" && p.sources
        ? (p.sources as string).split(";").map((part) => {
            const [who, rest] = part.split("=");
            const [cls, date] = (rest ?? "").split("@");
            return `${NAME[who] ?? who}: ${cls === "ramp" ? "ramp / step-free" : cls === "no_ramp" ? "no ramp / raised" : cls}${date ? ` (${date})` : ""}`;
          })
        : [];
      return {
        title: "Ramp evidence at this corner",
        rows: [
          { label: "Best-supported answer", value: p.class === "ramp" ? "ramp / step-free" : p.class === "no_ramp" ? "no ramp / raised kerb" : null, evidence: "derived" },
          ...claims.map((c, i) => ({ label: i === 0 ? "What each source says" : " ".repeat(i), value: c })),
          { label: "Decision rule", value: v(p.rule), note: "A fixed rule over the sources and their dates decides this status; no probability is invented. See How it works." },
        ],
      };
    }
    case "entrances":
      return {
        title: (p.name as string) ? `Entrance: ${p.name}` : `Entrance (${label(p.entrance) ?? "unspecified"})`,
        rows: [
          { label: "Step-free", value: p.step_free === true ? "yes" : p.step_free === false ? "no" : null, evidence: "documented" },
          { label: "Steps", value: v(p.step_count), evidence: "documented" },
          { label: "Wheelchair", value: v(p.wheelchair), evidence: "documented" },
          { label: "Door", value: label(p.door), evidence: "documented" },
          { label: "Automatic door", value: label(p.automatic_door), evidence: "documented" },
          { label: "Door width", value: m(p.door_width_m), evidence: "documented" },
          { label: "Entrance type", value: label(p.entrance), evidence: "documented" },
        ],
      };
    case "disagree": {
      const say = (c: unknown, yes: string, no: string) => (c === "ramp" ? yes : c === "no_ramp" ? no : null);
      return {
        title: "Sources disagree at this corner",
        rows: [
          { label: "City inventory", value: say(p.city, "ramp recorded", "no ramp recorded"), evidence: "inventory", note: p.city_assessed ? `Assessed ${p.city_assessed}.` : undefined },
          { label: "OpenStreetMap", value: say(p.osm, "step-free kerb", "raised kerb"), evidence: "documented" },
          { label: "Project Sidewalk", value: say(p.crowd, "curb ramp", "missing curb ramp"), evidence: "crowd_audit", note: [p.crowd_validation, p.crowd_image_date ? `imagery ${p.crowd_image_date}` : null].filter(Boolean).join("; ") || undefined },
          { label: "Why it matters", value: "At least one source is wrong or out of date. Worth checking on the ground." },
        ],
      };
    }
    case "survey": {
      const what = { crossing: "Crossing with unknown kerbs", kerb: "Kerb of unknown type", street: "Street without mapped sidewalks" }[p.kind as string] ?? "Unknown element";
      return {
        title: `Survey priority #${p.rank}: ${(p.name as string) ?? what}`,
        rows: [
          { label: "What is unknown", value: what, evidence: "derived" },
          { label: "Sample trips through it", value: v(p.trips_through), evidence: "derived", note: "Trips between named places 300–1,500 m apart, routed with the avoid-steps profile." },
          {
            label: "Trips fully documented after surveying the top " + String(p.rank),
            value: typeof p.resolved_share_after === "number" ? `${Math.round((p.resolved_share_after as number) * 100)}%` : null,
            evidence: "derived",
            note: "A survey removes uncertainty; it may also confirm a barrier.",
          },
        ],
      };
    }
    case "coverage": {
      const pct = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" && b > 0 ? `${Math.round((a / b) * 100)}% (${Math.round(a)} of ${Math.round(b)})` : null);
      return {
        title: "Coverage cell",
        rows: [
          { label: "OSM documentation index", value: typeof p.osm_index === "number" ? `${Math.round((p.osm_index as number) * 100)}%` : null, evidence: "derived" },
          { label: "Crossings with kerb info", value: pct(p.crossings_kerb, p.crossings), evidence: "derived" },
          { label: "Path length with surface", value: pct(p.path_surface_m, p.path_m), evidence: "derived" },
          { label: "Places with wheelchair info", value: pct(p.places_wheelchair, p.places), evidence: "derived" },
          { label: "Audited street length", value: typeof p.ps_audited_m === "number" && p.ps_audited_m > 0 ? `${Math.round(p.ps_audited_m as number)} m` : null, evidence: "derived" },
        ],
      };
    }
    default:
      return { title: "Feature", rows: [] };
  }
}

export function FeatureDetail({
  layer,
  index,
  data,
  pmrSegment,
  onClose,
}: {
  layer: LayerKey;
  index: number;
  data: DecodedLayer | null;
  pmrSegment: Segment | null;
  onClose: () => void;
}) {
  let title: string;
  let rows: Row[];
  let source: DecodedLayer["source"] | null = data?.source ?? null;
  let link: string | null = null;

  if (layer === "pmr") {
    if (!pmrSegment) return null;
    const a = assess(pmrSegment, DEFAULT_CRITERIA);
    title = pmrSegment.isCrossing ? "Surveyed crossing" : "Surveyed path segment";
    rows = [
      { label: "Status (default criteria)", value: STATUS_LABEL[a.status], evidence: "derived" },
      { label: "Width category", value: pmrSegment.width === null ? null : `from ${pmrSegment.width.toFixed(1)} m`, evidence: "measured" },
      { label: "Curb height", value: pmrSegment.curb === null ? null : `${Math.round(pmrSegment.curb * 100)} cm`, evidence: "measured" },
      { label: "Length", value: `${pmrSegment.lengthM.toFixed(0)} m` },
    ];
    source = { id: "pmr", name: "City of Amsterdam PMR network", licence: "CC BY-NC-SA 4.0", evidence: "measured" };
  } else {
    const p = data?.props[index];
    if (!p) return null;
    ({ title, rows } = describe(layer, p));
    link = osmLink(layer === "disagree" ? p.osm_ref : p.osm);
  }

  const known = rows.filter((r) => r.value !== null);
  const unknown = rows.filter((r) => r.value === null);
  const verdictNow = layer === "pmr" ? null : verdict(layer, data?.props[index]);
  // Key facts, minus whatever the verdict already says.
  const facts = known.filter((r) => r.label.trim() && r.value!.length <= 60 && !(verdictNow && SAID_BY_VERDICT.has(r.label))).slice(0, 3);
  const sourceName = source ? (source.name ?? source.id) : null;

  return (
    <section aria-labelledby="feature-title">
      <div className="flex items-start gap-3">
        <h2 id="feature-title" className="text-[1.2rem] leading-snug font-bold">
          {title}
        </h2>
        <button type="button" onClick={onClose} className="-mt-1 -mr-1 ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-sunken" aria-label="Close details">
          <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {verdictNow && (
        <p className={`mt-2 flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-bold ${TONE[verdictNow.tone]}`}>
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[verdictNow.tone]}`} aria-hidden="true" />
          <span>
            {verdictNow.text}
            {verdictNow.sub && <span className="block text-xs font-normal opacity-90">{verdictNow.sub}</span>}
          </span>
        </p>
      )}
      {facts.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {facts.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-ink-3">{r.label}</dt>
              <dd className="font-bold">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <details className="group mt-3 rounded-xl border border-rule">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-bold hover:bg-sunken/60">
          Sources and evidence
          {sourceName && <span className="truncate font-normal text-ink-3">· {sourceName}</span>}
          <svg viewBox="0 0 24 24" className="ml-auto h-4 w-4 shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden="true">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </summary>
        <div className="border-t border-rule px-3 pt-2 pb-3">
          {known.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {known.map((r) => (
                <div key={r.label} className="contents">
                  <dt className="text-ink-3">{r.label}</dt>
                  <dd>
                    <span className="font-bold">{r.value}</span> {r.evidence && <EvidenceBadge evidence={r.evidence} />}
                    {r.note && <span className="mt-0.5 block text-xs text-ink-3">{r.note}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {unknown.length > 0 && (
            <p className="mt-3 text-sm text-ink-3">
              <span className="font-bold text-ink-2">Not recorded:</span> {unknown.map((r) => r.label.toLowerCase()).join(", ")}. Unknown does not mean inaccessible.
            </p>
          )}
          {source && (
            <p className="mt-3 border-t border-rule pt-2 text-xs text-ink-3">
              Source: {source.name ?? source.id}
              {source.licence ? ` · ${source.licence}` : ""}
              {link && (
                <>
                  {" · "}
                  <a className="underline underline-offset-2 hover:text-ink" href={link} target="_blank" rel="noreferrer">
                    View on OpenStreetMap
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      </details>
    </section>
  );
}

/** Rows the verdict already expresses; they stay in "Sources and evidence". */
const SAID_BY_VERDICT = new Set(["Curbs", "Type", "Wheelchair", "Step-free", "Presence", "Wheelchair ramp", "Step count", "Condition", "Decision rule", "Rank in this area", "Labels merged", "Caveat"]);

type Tone = "good" | "bad" | "unknown" | "info";
const TONE: Record<Tone, string> = { good: "bg-meets-soft text-[#16467f]", bad: "bg-fails-soft text-[#8a2d07]", unknown: "bg-unknown-soft text-ink-2", info: "bg-sunken text-ink-2" };
const DOT: Record<Tone, string> = { good: "bg-meets", bad: "bg-fails", unknown: "border-2 border-unknown bg-white", info: "bg-ink-3" };
const ROUGH = ["bad", "very_bad", "horrible", "very_horrible", "impassable"];

/** The one thing to know about a feature, in plain words, and whether it helps, hinders or is unknown. */
export function verdict(layer: LayerKey, p: Props | undefined): { tone: Tone; text: string; sub?: string } | null {
  if (!p) return null;
  const yn = (w: unknown, yes: string, no: string, limited: string, none: string): { tone: Tone; text: string } =>
    w === "yes" || w === "designated" ? { tone: "good", text: yes } : w === "no" ? { tone: "bad", text: no } : w === "limited" ? { tone: "unknown", text: limited } : { tone: "unknown", text: none };
  switch (layer) {
    case "crossings":
      if (p.kerb_status === "step_free") return { tone: "good", text: "Step-free curbs documented", sub: "Mapped in OpenStreetMap; not checked on the ground." };
      if (p.kerb_status === "raised") return { tone: "bad", text: "Raised curb documented", sub: "A wheelchair or stroller may not get across here." };
      if (p.kerb_status === "kerb_type_unknown") return { tone: "unknown", text: "Curb mapped, but not whether it is step-free" };
      return { tone: "unknown", text: "Nobody has recorded these curbs", sub: "They may be step-free, or not." };
    case "kerbs":
      if (["flush", "lowered", "no"].includes(p.kerb as string)) return { tone: "good", text: "Step-free curb documented" };
      if (p.kerb === "raised" || p.kerb === "rolled") return { tone: "bad", text: "Raised curb documented" };
      return { tone: "unknown", text: "Curb type not recorded" };
    case "barriers":
      return yn(p.wheelchair, "Passable by wheelchair (mapped)", "Not passable by wheelchair (mapped)", "Partly passable (mapped)", "Whether a wheelchair can pass is not recorded");
    case "places":
      return yn(p.wheelchair, "Wheelchair accessible (mapped)", "Not wheelchair accessible (mapped)", "Partly accessible (mapped)", "Wheelchair access not recorded");
    case "entrances":
      if (p.step_free === true) return { tone: "good", text: "Step-free entrance (mapped)" };
      if (p.step_free === false) return { tone: "bad", text: `Entrance has ${typeof p.step_count === "number" ? `${p.step_count} step${p.step_count === 1 ? "" : "s"}` : "steps"} (mapped)` };
      return { tone: "unknown", text: "Whether this entrance has steps is not recorded" };
    case "paths":
      if (p.kind === "steps")
        return p.ramp_wheelchair === "yes"
          ? { tone: "good", text: "Stairs with a wheelchair ramp (mapped)" }
          : { tone: "bad", text: `Stairs${typeof p.step_count === "number" ? `: ${p.step_count} steps` : ""}`, sub: p.ramp_wheelchair === "no" ? "Mapped without a ramp." : "No ramp is mapped." };
      if (p.wheelchair === "no") return { tone: "bad", text: "Mapped as not wheelchair accessible" };
      if (ROUGH.includes(p.smoothness as string)) return { tone: "bad", text: "Rough surface (mapped)" };
      if (typeof p.width_m === "number" && p.width_m < 0.9) return { tone: "bad", text: `Narrow: ${p.width_m.toFixed(2)} m (mapped)` };
      return null;
    case "ramps":
      if (p.presence === "missing") return { tone: "bad", text: "No curb ramp at this corner", sub: "City record." };
      if (["poor", "very_poor", "non_compliant"].includes(p.condition as string)) return { tone: "bad", text: "Curb ramp in poor condition", sub: `City record: ${CONDITION_TEXT[p.condition as string] ?? p.condition}.` };
      return { tone: "good", text: "Curb ramp recorded by the city" };
    case "sidewalks":
      if (["poor", "very_poor"].includes(p.condition as string)) return { tone: "bad", text: "Sidewalk in poor condition", sub: "City record." };
      if (["good", "very_good", "excellent"].includes(p.condition as string)) return { tone: "good", text: "Sidewalk in good condition", sub: "City record." };
      return p.condition ? { tone: "info", text: `Condition: ${CONDITION_TEXT[p.condition as string] ?? String(p.condition)}` } : { tone: "unknown", text: "Condition not assessed" };
    case "ps": {
      const t = p.label_type as string;
      const when = p.image_date ? `In street-level imagery from ${p.image_date}; it may have changed.` : undefined;
      if (t === "CurbRamp" || t === "Crosswalk" || t === "Signal") return { tone: "good", text: `${PS_TYPE_TEXT[t]} seen by volunteers`, sub: when };
      return { tone: "bad", text: `${PS_TYPE_TEXT[t] ?? t} reported by volunteers`, sub: when };
    }
    case "evidence":
      if (p.status === "agreeing") return { tone: "good", text: "Sources agree" };
      if (p.status === "conflicting") return { tone: "bad", text: "Sources contradict each other", sub: "Worth checking on the ground." };
      if (p.status === "outdated") return { tone: "unknown", text: "Evidence is old or superseded" };
      if (p.status === "single") return { tone: "info", text: "Only one source" };
      return { tone: "unknown", text: "No source records this corner" };
    case "disagree":
      return { tone: "bad", text: "Sources contradict each other here", sub: "At least one is wrong or out of date." };
    default:
      return null;
  }
}

export const EVIDENCE_TEXT = VOCAB.evidence;
