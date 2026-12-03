import type { Metadata } from "next";

import { Explorer } from "@/components/explorer/explorer";

export const metadata: Metadata = {
  title: "Amsterdam explorer",
  description:
    "Interactive map of 72,224 measured sidewalk segments in Osdorp-Midden and Nieuwmarkt-Lastage with adjustable, transparent accessibility criteria.",
};

export default function AmsterdamPage() {
  return <Explorer />;
}
