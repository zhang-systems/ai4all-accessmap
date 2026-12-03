"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Full-screen map apps carry their own attribution and disclaimer; the site footer would only make the page scroll. */
const APP_ROUTES = ["/explore", "/journey", "/survey"];

const isApp = (path: string) => path === "/" || APP_ROUTES.some((r) => path === r || path.startsWith(`${r}/`));

export function FooterGate({ children }: { children: ReactNode }) {
  return isApp(usePathname()) ? null : <>{children}</>;
}

/** The map workspace at `/` is full-screen: it has its own menu instead of the site header. */
export function HeaderGate({ children }: { children: ReactNode }) {
  const path = usePathname();
  return path === "/" || path === "/explore" || path === "/journey" ? null : <>{children}</>;
}
