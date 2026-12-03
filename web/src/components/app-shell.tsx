"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { IconChevronUp, IconExplore, IconSurvey } from "./icons";

/**
 * Shared layout for the full-screen map apps (Explore, Journeys, Survey planner).
 *
 * Desktop: a fixed-width panel beside the map. Phones: the map fills the screen
 * and the panel is a bottom sheet with three snap heights (peek, half, full),
 * operable by dragging the handle, tapping it, or the keyboard. A mode bar at
 * the top of the panel switches apps while keeping the region in context.
 */

export type AppMode = "explore" | "journey" | "survey";

/** Pixels of map hidden under the bottom sheet (0 on desktop). Maps use it as camera padding. */
const SheetInset = createContext(0);
export const useSheetInset = () => useContext(SheetInset);
export const SheetInsetProvider = SheetInset.Provider;

const MODES: Array<{ id: AppMode; label: string; href: string; Icon: (p: { className?: string }) => ReactNode }> = [
  { id: "explore", label: "Back to the map", href: "/", Icon: IconExplore },
  { id: "survey", label: "Survey planner", href: "/survey", Icon: IconSurvey },
];

export function ModeBar({ mode, region }: { mode: AppMode; region: string | null }) {
  const q = region ? `?region=${encodeURIComponent(region)}` : "";
  // The map workspace takes the region as a camera hint (lib/workspace-state).
  return (
    <nav aria-label="AccessMap tools" className="flex gap-1 rounded-xl bg-sunken p-1">
      {MODES.map(({ id, label, href, Icon }) => (
        <Link
          key={id}
          href={`${href}${q}`}
          aria-current={mode === id ? "page" : undefined}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-bold text-ink-2 transition-colors hover:text-ink aria-[current=page]:bg-surface aria-[current=page]:text-ink aria-[current=page]:shadow-sm"
        >
          <Icon className="h-4 w-4" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}

type Snap = "peek" | "half" | "full";
const SNAP_HEIGHT: Record<Snap, string> = { peek: "34dvh", half: "58dvh", full: "calc(100dvh - 4.5rem)" };
const ORDER: Snap[] = ["peek", "half", "full"];

function useIsDesktop() {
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

export function AppShell({ label, mode, region, panel, map }: { label: string; mode: AppMode; region: string | null; panel: ReactNode; map: ReactNode }) {
  const desktop = useIsDesktop();
  const [snap, setSnap] = useState<Snap>("half");
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; h: number } | null>(null);
  const sheet = useRef<HTMLElement>(null);

  const [inset, setInset] = useState(0);
  useEffect(() => {
    const el = sheet.current;
    if (!el || desktop) {
      queueMicrotask(() => setInset(0));
      return;
    }
    const ro = new ResizeObserver(() => setInset(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [desktop]);

  const cycle = (dir: 1 | -1) => setSnap((s) => ORDER[Math.min(2, Math.max(0, ORDER.indexOf(s) + dir))]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!sheet.current) return;
    start.current = { y: e.clientY, h: sheet.current.getBoundingClientRect().height };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    setDrag(Math.max(120, start.current.h + (start.current.y - e.clientY)));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!start.current) return;
    const moved = Math.abs(e.clientY - start.current.y);
    const h = drag ?? start.current.h;
    start.current = null;
    setDrag(null);
    if (moved < 6) return cycle(snap === "full" ? -1 : 1); // a tap
    const vh = window.innerHeight;
    const targets: Array<[Snap, number]> = [
      ["peek", 0.34 * vh],
      ["half", 0.58 * vh],
      ["full", vh - 72],
    ];
    setSnap(targets.reduce((best, t) => (Math.abs(t[1] - h) < Math.abs(best[1] - h) ? t : best))[0]);
  };

  return (
    <div className="relative h-[calc(100dvh-3.5rem)] overflow-hidden lg:grid lg:grid-cols-[420px_1fr] lg:grid-rows-[minmax(0,1fr)]">
      <div className="absolute inset-0 lg:relative lg:order-2 lg:h-full">
        <SheetInset.Provider value={inset}>{map}</SheetInset.Provider>
      </div>
      <aside
        ref={sheet}
        aria-label={label}
        style={desktop ? undefined : { height: drag !== null ? `${drag}px` : SNAP_HEIGHT[snap] }}
        className={`absolute inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl bg-paper shadow-[0_-8px_30px_-12px_rgba(20,32,28,0.35)] lg:relative lg:order-1 lg:h-full lg:rounded-none lg:border-r lg:border-rule lg:shadow-none ${
          drag === null ? "motion-safe:transition-[height] motion-safe:duration-300" : ""
        }`}
      >
        <div className="shrink-0 px-4 pt-2 pb-3 lg:pt-4">
          <button
            type="button"
            className="mx-auto mb-2 flex h-6 w-16 touch-none items-center justify-center lg:hidden"
            aria-label={snap === "full" ? "Shrink panel" : "Expand panel"}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") cycle(1);
              else if (e.key === "ArrowDown") cycle(-1);
              else return;
              e.preventDefault();
            }}
          >
            <span className="h-1.5 w-12 rounded-full bg-rule-strong" aria-hidden="true" />
            <IconChevronUp className="sr-only" />
          </button>
          <ModeBar mode={mode} region={region} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{panel}</div>
      </aside>
    </div>
  );
}
