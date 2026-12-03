import type { ReactNode } from "react";

import { CURB_STATUS_LABEL, type CurbStatus } from "@/lib/criteria";

const STATUS_STYLE: Record<CurbStatus, string> = {
  meets: "bg-meets-soft text-meets border-meets/30",
  fails: "bg-fails-soft text-fails border-fails/30",
  unknown: "bg-unknown-soft text-unknown border-unknown/30",
  not_applicable: "bg-sunken text-ink-3 border-rule",
};

/** Shape-coded status icon so meaning never depends on colour alone. */
export function StatusIcon({ status, className = "h-4 w-4" }: { status: CurbStatus; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true" focusable="false">
      {status === "meets" && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path d="M4.6 8.3l2.2 2.2 4.6-4.8" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {status === "fails" && (
        <>
          <path d="M8 1l7 13H1z" fill="currentColor" />
          <path d="M8 6v3.6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.8" r="1" fill="#fff" />
        </>
      )}
      {status === "unknown" && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.4 1.8" />
          <path d="M6.3 6.4a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.3" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
          <circle cx="8" cy="11.6" r=".9" fill="currentColor" />
        </>
      )}
      {status === "not_applicable" && <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
    </svg>
  );
}

export function StatusBadge({
  status,
  label,
  size = "md",
}: {
  status: CurbStatus;
  label?: string;
  size?: "sm" | "md" | "lg";
}) {
  const sizes = {
    sm: "gap-1 px-1.5 py-0.5 text-xs",
    md: "gap-1.5 px-2 py-1 text-sm",
    lg: "gap-2 px-3 py-1.5 text-base",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border font-bold ${STATUS_STYLE[status]} ${sizes[size]}`}
    >
      <StatusIcon status={status} className={size === "lg" ? "h-5 w-5" : "h-4 w-4"} />
      {label ?? CURB_STATUS_LABEL[status]}
    </span>
  );
}

export function Callout({
  tone = "note",
  title,
  children,
}: {
  tone?: "note" | "caution" | "finding";
  title: string;
  children: ReactNode;
}) {
  const tones = {
    note: "border-l-brand bg-brand-soft/60",
    caution: "border-l-fails bg-fails-soft/60",
    finding: "border-l-meets bg-meets-soft/60",
  };
  return (
    <aside className={`rounded-r-md border-l-4 px-4 py-3 ${tones[tone]}`}>
      <p className="font-bold text-ink">{title}</p>
      <div className="mt-1 text-[0.95rem] leading-relaxed text-ink-2">{children}</div>
    </aside>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  children,
  id,
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <div className="space-y-2">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2 id={id} className="text-2xl font-bold tracking-tight text-ink sm:text-[1.75rem]">
        {title}
      </h2>
      {children && <div className="prose-am">{children}</div>}
    </div>
  );
}

/** Large figure with a precise caption. Use only for numbers computed from the data. */
export function Figure({ value, label, detail }: { value: string; label: string; detail?: string }) {
  return (
    <div className="border-t-2 border-ink pt-3">
      <p className="font-mono text-3xl font-bold tabular text-ink">{value}</p>
      <p className="mt-1 text-sm font-bold text-ink">{label}</p>
      {detail && <p className="mt-0.5 text-sm text-ink-3">{detail}</p>}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export const fmtInt = (n: number) => n.toLocaleString("en-US");
export const fmtPct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
