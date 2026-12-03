"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { LogoMark } from "@/components/logo";

import { IBook, IClose, IInfo, ILayers, IWheel } from "./icons";

/**
 * The side menu: settings first, then optional tools, then documentation.
 * Links leaving the workspace are plain page loads: the workspace keeps its URL in sync with
 * history.replaceState, which would cancel a client-side navigation that is still in flight.
 */
export function AppMenu({ open, onClose, onPrefs, onLayers }: { open: boolean; onClose: () => void; onPrefs: () => void; onLayers: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  const item = (href: string, label: string, hint: string) => (
    <li>
      <a href={href} className="block rounded-xl px-3 py-2.5 hover:bg-sunken">
        <span className="block text-[0.95rem] font-bold">{label}</span>
        <span className="block text-xs text-ink-3">{hint}</span>
      </a>
    </li>
  );
  const action = (icon: ReactNode, label: string, onClick: () => void) => (
    <li>
      <button
        type="button"
        onClick={() => {
          onClose();
          onClick();
        }}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[0.95rem] font-bold hover:bg-sunken"
      >
        {icon}
        {label}
      </button>
    </li>
  );
  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 h-dvh max-h-dvh w-[min(86vw,20rem)] max-w-none bg-surface p-0 text-ink shadow-2xl backdrop:bg-ink/30 motion-safe:open:animate-[menu-in_180ms_ease-out]"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 px-4 py-4">
          <LogoMark />
          <span className="text-lg font-bold tracking-tight">AccessMap</span>
          <button type="button" onClick={onClose} aria-label="Close menu" className="ml-auto flex h-10 w-10 items-center justify-center rounded-full hover:bg-sunken">
            <IClose />
          </button>
        </div>
        <nav aria-label="Menu" className="flex-1 overflow-y-auto px-2 pb-4">
          <ul className="space-y-0.5">
            {action(<IWheel className="h-5 w-5 text-brand" />, "Your needs", onPrefs)}
            {action(<ILayers className="h-5 w-5 text-brand" />, "Map details", onLayers)}
          </ul>
          <p className="mt-5 px-3 text-xs font-bold tracking-wide text-ink-3 uppercase">Tools</p>
          <ul className="mt-1 space-y-0.5">
            {item("/survey", "Plan a sidewalk survey", "Which corners to check first, simulated")}
            {item("/coverage", "How complete is the data?", "Coverage of each area, cell by cell")}
            {item("/divide", "Compare neighbourhoods", "Seattle's districts on the city's own records")}
          </ul>
          <p className="mt-5 px-3 text-xs font-bold tracking-wide text-ink-3 uppercase">Learn</p>
          <ul className="mt-1 space-y-0.5">
            <li>
              <a href="/methodology" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.95rem] font-bold hover:bg-sunken">
                <IBook className="h-5 w-5 text-ink-3" />
                How AccessMap works
              </a>
            </li>
            <li>
              <a href="/about" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.95rem] font-bold hover:bg-sunken">
                <IInfo className="h-5 w-5 text-ink-3" />
                About and credits
              </a>
            </li>
          </ul>
        </nav>
        <p className="border-t border-rule px-5 py-3 text-xs leading-relaxed text-ink-3">
          Data © OpenStreetMap contributors and the sources named on each feature. AccessMap shows what is documented; it does not confirm that any place is accessible.
        </p>
      </div>
    </dialog>
  );
}
