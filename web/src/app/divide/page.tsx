import type { Metadata } from "next";
import Link from "next/link";

import { DivideView, type DivideData } from "@/components/divide/divide-view";

import seattle from "../../../public/data/divide/seattle.json";

export const metadata: Metadata = {
  title: "The accessibility divide",
  description: "Seattle's 13 neighbourhood districts compared on the city's own sidewalk and curb-ramp records, with uncertainty and caveats.",
};

export default function DividePage() {
  const data = seattle as unknown as DivideData & {
    citywide: Record<string, number | null> & { sidewalk_km: number; corners: number; median_assessment_year: number | null };
    records: Record<string, number>;
  };
  const years = data.districts.map((d) => d.median_assessment_year).filter((y): y is number => y !== null);
  const lowCoverage = data.districts
    .filter((d) => {
      const ci = d.assessed_sidewalk_share as [number, number, number] | null;
      return ci !== null && ci[0] < 0.6;
    })
    .map((d) => d.name);
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6">
      <header className="max-w-3xl space-y-3">
        <p className="eyebrow">The accessibility divide</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Is every neighbourhood&apos;s sidewalk in the same shape?</h1>
        <p className="prose-am text-lg">
          Seattle&apos;s inventory records {Math.round(data.citywide.sidewalk_km).toLocaleString("en-US")} km of sidewalk and{" "}
          {data.citywide.corners.toLocaleString("en-US")} street corners. Because one city inventory covers every district, the {data.districts.length} neighbourhood districts can be compared on the
          same terms. The differences below are differences in the city&apos;s records. They do not describe the people who live there.
        </p>
      </header>

      <section className="mt-8">
        <DivideView data={data} />
      </section>

      <section aria-labelledby="careful-h" className="mt-10 grid gap-6 rounded-xl border border-rule bg-surface p-6 md:grid-cols-2">
        <div className="space-y-2">
          <h2 id="careful-h" className="text-lg font-bold">
            Read this carefully
          </h2>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-2">
            <li>
              Condition ratings were mostly made in {Math.min(...years)}
              {Math.max(...years) !== Math.min(...years) ? `–${Math.max(...years)}` : ""} (median assessment year per district). Repairs since then are
              not reflected.
            </li>
            <li>
              Not every district is equally assessed.
              {lowCoverage.length > 0 && ` In ${lowCoverage.join(", ")}, less than 60% of sidewalk length has a condition rating, so their rates rest on less of the network.`}
            </li>
            <li>Districts are large and mix very different streets; a district rate hides block-to-block variation.</li>
            <li>The analysis does not explain why districts differ. Age of the street grid, terrain, development history and maintenance all play a part.</li>
          </ul>
        </div>
        <div className="space-y-2 text-sm text-ink-2">
          <h2 className="text-lg font-bold text-ink">How it was computed</h2>
          <p>
            Each sidewalk segment (by its midpoint) and corner is assigned to a district. Rates are length-weighted for sidewalks and per corner for
            ramps. Intervals come from a block bootstrap: neighbouring assets share ages and assessments, so whole {data.block_m} m blocks are
            resampled, not individual assets. {data.records.sidewalks_outside} sidewalk records and {data.records.ramps_outside} ramp records fell
            outside every district; {data.records.ramps_removed_or_planned.toLocaleString("en-US")} removed or planned ramps were excluded.
          </p>
          <p>
            Data: City of Seattle, SDOT asset inventory and Community Reporting Areas (public domain).{" "}
            <Link href="/methodology" className="font-bold text-brand underline">
              Methodology
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
