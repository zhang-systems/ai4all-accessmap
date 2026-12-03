import type { Metadata } from "next";

import { AddressExplorer } from "@/components/addresses/address-explorer";

export const metadata: Metadata = {
  title: "US addresses",
  description:
    "Search 6,425 US addresses with crowd-sourced sidewalk judgements. Typo-tolerant hybrid search that says when an address is not covered.",
};

export default function AddressesPage() {
  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-8 px-4 py-10 sm:px-6">
      <header className="max-w-3xl space-y-3">
        <p className="eyebrow">US address search</p>
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">Crowd-labelled US addresses</h1>
        <p className="prose-am text-lg">
          Crowd workers looked at street-level photos of {(6425).toLocaleString("en-US")} addresses and judged whether
          the sidewalk looked wheelchair-friendly. Search reports what they saw, and says plainly when an address is not
          in the data. AccessMap does not predict this label: our tests found no signal once location is held out.
        </p>
      </header>
      <AddressExplorer />
    </div>
  );
}
