import Link from "next/link";

import { LogoMark } from "./logo";
import { NavLinks } from "./nav-links";

/** The map is the product; everything else is an optional tool or documentation. */
export const NAV = [
  { href: "/", label: "Map" },
  { href: "/methodology", label: "How it works" },
  { href: "/about", label: "About" },
] as const;

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-rule bg-paper/95 backdrop-blur supports-[backdrop-filter]:bg-paper/85">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-sm text-ink">
          <LogoMark />
          <span className="text-[1.05rem] font-bold tracking-tight">AccessMap</span>
          <span className="hidden rounded-sm border border-rule-strong px-1.5 py-px font-mono text-[0.65rem] text-ink-3 sm:inline">
            2.0
          </span>
        </Link>
        <NavLinks items={NAV} />
      </div>
    </header>
  );
}
