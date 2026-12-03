import { VOCAB } from "@/lib/regions";

export type Evidence = keyof typeof VOCAB.evidence;

const STYLE: Record<Evidence, string> = {
  documented: "border-ink-3/40 text-ink-2",
  measured: "border-brand/50 text-brand-strong",
  inventory: "border-brand/50 text-brand-strong",
  crowd_audit: "border-[#6b5b95]/50 text-[#4e4270]",
  derived: "border-rule-strong text-ink-3",
  estimated: "border-fails/50 text-fails",
};

const SHORT: Record<Evidence, string> = {
  documented: "OSM",
  measured: "measured",
  inventory: "city record",
  crowd_audit: "crowd audit",
  derived: "derived",
  estimated: "estimate",
};

/** Small tag stating where a value comes from; full definition in the tooltip and title. */
export function EvidenceBadge({ evidence }: { evidence: Evidence }) {
  return (
    <span
      title={VOCAB.evidence[evidence]}
      className={`ml-1 inline-block rounded-sm border px-1 py-px align-middle font-mono text-[0.65rem] leading-tight ${STYLE[evidence]}`}
    >
      {SHORT[evidence]}
      <span className="sr-only">: {VOCAB.evidence[evidence]}</span>
    </span>
  );
}
