"use client";

import { useEffect, useRef } from "react";

/** The menu for a point on the map (right-click, or long press on touch screens). */
export function MapContextMenu({
  at,
  onFrom,
  onTo,
  onWhatsHere,
  onClose,
}: {
  at: { x: number; y: number };
  onFrom: () => void;
  onTo: () => void;
  onWhatsHere: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);
  // Keep the menu on screen.
  const w = 220;
  const h = 150;
  const left = Math.min(at.x, (typeof window === "undefined" ? 1000 : window.innerWidth) - w - 8);
  const top = Math.min(at.y, (typeof window === "undefined" ? 800 : window.innerHeight) - h - 8);
  const item = (label: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        run();
        onClose();
      }}
      className="block w-full px-4 py-2.5 text-left text-sm hover:bg-sunken focus:bg-sunken focus:outline-none"
    >
      {label}
    </button>
  );
  return (
    <div
      ref={ref}
      role="menu"
      aria-label="This point on the map"
      onKeyDown={(e) => {
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
        else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
        else return;
        e.preventDefault();
      }}
      className="absolute z-40 overflow-hidden rounded-xl bg-surface py-1 shadow-[0_8px_28px_-6px_rgba(20,32,28,0.4)] ring-1 ring-black/5 motion-safe:animate-[panel-in_120ms_ease-out]"
      style={{ left, top, width: w }}
    >
      {item("Directions from here", onFrom)}
      {item("Directions to here", onTo)}
      {item("What's here?", onWhatsHere)}
    </div>
  );
}
