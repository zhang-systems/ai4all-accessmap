/** Wordmark glyph: three network segments in the status palette. */
export function LogoMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path d="M3 18 L10 11" stroke="var(--color-meets)" strokeWidth="3" strokeLinecap="round" />
      <path d="M10 11 L15 15" stroke="var(--color-fails)" strokeWidth="3" strokeLinecap="round" />
      <path
        d="M15 15 L21 6"
        stroke="var(--color-unknown-map)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="2.5 3"
      />
      <circle cx="10" cy="11" r="2.2" fill="var(--color-ink)" />
      <circle cx="15" cy="15" r="2.2" fill="var(--color-ink)" />
    </svg>
  );
}
