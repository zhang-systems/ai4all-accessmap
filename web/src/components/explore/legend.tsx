import type { LegendItem } from "@/lib/explore-layers";

function Swatch({ item }: { item: LegendItem }) {
  const c = item.color;
  switch (item.shape) {
    case "dot":
      return <span className="inline-block h-3 w-3 shrink-0 rounded-full border border-white" style={{ background: c }} />;
    case "ring":
      return <span className="inline-block h-3 w-3 shrink-0 rounded-full border-2 bg-white" style={{ borderColor: c }} />;
    case "line":
      return <span className="inline-block h-1 w-5 shrink-0 rounded-full" style={{ background: c }} />;
    case "dash":
      return <span className="inline-block h-1 w-5 shrink-0" style={{ background: `repeating-linear-gradient(90deg, ${c} 0 5px, transparent 5px 8px)` }} />;
    case "hex":
      return <span className="inline-block h-3 w-3.5 shrink-0 [clip-path:polygon(25%_0,75%_0,100%_50%,75%_100%,25%_100%,0_50%)]" style={{ background: c }} />;
  }
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="mt-1.5 space-y-1 text-xs text-ink-2">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-2">
          <span aria-hidden="true" className="flex w-5 justify-center">
            <Swatch item={it} />
          </span>
          {it.label}
        </li>
      ))}
    </ul>
  );
}
