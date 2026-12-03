"use client";

import Link from "next/link";
import { useEffect } from "react";

import { fromLegacy } from "@/lib/workspace-state";

/** Old /explore and /journey links open the same view in the map workspace. */
export function LegacyRedirect({ route }: { route: "explore" | "journey" }) {
  useEffect(() => {
    window.location.replace(`/${fromLegacy(route, window.location.search)}`);
  }, [route]);
  return (
    <p className="p-8 text-ink-2" role="status">
      Opening the map… <Link href="/" className="font-bold underline">Open AccessMap</Link>
    </p>
  );
}
