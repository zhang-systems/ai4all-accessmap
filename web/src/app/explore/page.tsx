import type { Metadata } from "next";

import { LegacyRedirect } from "@/components/map/legacy-redirect";

export const metadata: Metadata = { title: "Map", robots: { index: false } };

/** The explorer is now the map workspace at `/`; old links keep working. */
export default function ExplorePage() {
  return <LegacyRedirect route="explore" />;
}
