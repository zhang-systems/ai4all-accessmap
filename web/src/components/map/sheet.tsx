"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** True at the desktop breakpoint (Tailwind lg). Starts true so the server and first paint agree. */
export function useIsDesktop() {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return desktop;
}

type Snap = "peek" | "half" | "full";
const ORDER: Snap[] = ["peek", "half", "full"];
const frac = (s: Snap, vh: number) => (s === "peek" ? 0.26 * vh : s === "half" ? 0.55 * vh : vh - 72);

/**
 * Phone bottom sheet with three heights. Drag the handle, tap it, or use the arrow keys on it.
 * Reports how much of the map it covers (`onInset`) so the camera and controls stay visible.
 */
export function BottomSheet({
  label,
  children,
  onInset,
  resetKey,
  initialSnap = "half",
  collapseSignal = 0,
}: {
  label: string;
  children: ReactNode;
  onInset: (px: number) => void;
  resetKey: string;
  initialSnap?: Snap;
  /** Increment to shrink the sheet to its lowest height (e.g. when the person drags the map). */
  collapseSignal?: number;
}) {
  const [snap, setSnap] = useState<Snap>(initialSnap);
  const [drag, setDrag] = useState<number | null>(null);
  const [vh, setVh] = useState(800);
  const start = useRef<{ y: number; h: number } | null>(null);
  const el = useRef<HTMLElement>(null);

  const [seenCollapse, setSeenCollapse] = useState(collapseSignal);
  if (seenCollapse !== collapseSignal) {
    setSeenCollapse(collapseSignal);
    setSnap("peek");
  }

  // New content (a place, directions) opens at its natural height again.
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setSnap(initialSnap);
  }

  useEffect(() => {
    const on = () => setVh(window.innerHeight);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const ro = new ResizeObserver(() => onInset(Math.round(node.getBoundingClientRect().height)));
    ro.observe(node);
    return () => {
      ro.disconnect();
      onInset(0);
    };
  }, [onInset]);

  const cycle = (dir: 1 | -1) => setSnap((s) => ORDER[Math.min(2, Math.max(0, ORDER.indexOf(s) + dir))]);
  const height = drag ?? frac(snap, vh);

  return (
    <section
      ref={el}
      aria-label={label}
      style={{ height }}
      className={`absolute inset-x-0 bottom-0 z-30 flex flex-col rounded-t-3xl bg-surface shadow-[0_-8px_30px_-12px_rgba(20,32,28,0.4)] ${drag === null ? "motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out" : ""}`}
    >
      <button
        type="button"
        className="mx-auto flex h-7 w-20 shrink-0 touch-none items-center justify-center"
        aria-label={snap === "full" ? "Shrink panel" : "Expand panel"}
        onPointerDown={(e) => {
          start.current = { y: e.clientY, h: el.current!.getBoundingClientRect().height };
          (e.target as Element).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => start.current && setDrag(Math.max(96, Math.min(vh - 60, start.current.h + (start.current.y - e.clientY))))}
        onPointerUp={(e) => {
          if (!start.current) return;
          const moved = Math.abs(e.clientY - start.current.y);
          const h = drag ?? start.current.h;
          start.current = null;
          setDrag(null);
          if (moved < 6) return cycle(snap === "full" ? -1 : 1);
          setSnap(ORDER.reduce((best, s) => (Math.abs(frac(s, vh) - h) < Math.abs(frac(best, vh) - h) ? s : best)));
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") cycle(1);
          else if (e.key === "ArrowDown") cycle(-1);
          else return;
          e.preventDefault();
        }}
      >
        <span className="h-1.5 w-10 rounded-full bg-rule-strong" aria-hidden="true" />
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </section>
  );
}
