import type { Metadata } from "next";

import { LegacyRedirect } from "@/components/map/legacy-redirect";

export const metadata: Metadata = { title: "Directions", robots: { index: false } };

/** Journey comparison now lives in the map workspace's directions; old links keep working. */
export default function JourneyPage() {
  return <LegacyRedirect route="journey" />;
}
