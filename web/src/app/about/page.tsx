import type { Metadata } from "next";
import Link from "next/link";

import { SectionHeading } from "@/components/ui";

export const metadata: Metadata = {
  title: "About",
  description: "Where AccessMap came from, who built what, where the data comes from, and how it may be reused.",
};

const ORIGINAL = [
  "Cleaned and audited the Amsterdam reduced-mobility network and the crowd-labelled US housing dataset, including bias audits",
  "Built Random Forest models on both datasets and a ModernBERT + FAISS semantic address search",
  "Diagnosed the Housing label bias and the PMR rule reconstruction",
  "Wrote the research reports, the final presentation and poster",
  "Shipped the original Streamlit app",
];

const CONTINUATION: Array<[string, string]> = [
  ["Re-evaluation", "Re-ran the original experiments with geographic holdouts, baselines and bootstrap confidence intervals; documented what held and what did not."],
  ["Multi-source data platform", "Pipelines for OpenStreetMap, Project Sidewalk, the Seattle and DC city inventories and the Amsterdam survey, normalised into one schema with evidence types."],
  ["Explorer", "Map of every source with feature details, area analysis, comparison, location search and live OpenStreetMap data anywhere."],
  ["Journeys and slopes", "Pedestrian graphs with kerb and step attributes, elevation-derived grades, four journey profiles, 3D terrain."],
  ["Mapping the unknown", "Documentation coverage, survey priorities from sample trips, and the neighbourhood comparison for Seattle."],
  ["New experiments", "Cross-source agreement and cross-city prediction of crowd-audited problems, including the negative results."],
  ["Engineering", "Python reference implementations mirrored in TypeScript with parity tests, unit and end-to-end tests with accessibility scans, continuous integration."],
];

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-[920px] space-y-14 px-4 py-12 sm:px-6">
      <header className="space-y-3">
        <p className="eyebrow">About</p>
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">About AccessMap</h1>
        <p className="prose-am text-lg">
          AccessMap shows what open data, city records and crowd audits document about sidewalks, crossings and kerbs, checks those sources against
          each other, and is explicit about what nobody has recorded.
        </p>
      </header>

      <section aria-labelledby="history" className="space-y-5">
        <SectionHeading id="history" title="How the project grew">
          <p>
            AccessMap began as a collaborative research project and was later expanded through independent development. The two stages are listed
            separately so that each is credited for its own work.
          </p>
        </SectionHeading>
        <div className="grid gap-5 md:grid-cols-2">
          <article className="rounded-xl border border-rule bg-surface p-5">
            <p className="text-sm font-bold tracking-wide text-brand uppercase">Summer 2026 · original project</p>
            <h3 className="mt-1 text-lg font-bold">AI4ALL Ignite Group 13A</h3>
            <p className="mt-1 text-sm text-ink-2">Zheng Zhang, Zaina Nadeem, Laxmi Pesara, Ashton Moraes and Amen Bush</p>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-ink-2">
              {ORIGINAL.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <p className="mt-3 text-sm">
              <a className="font-bold text-brand underline" href="https://accessmap-13a.streamlit.app/">
                Original app
              </a>{" "}
              ·{" "}
              <a className="font-bold text-brand underline" href="https://github.com/zhang-systems/ai4all-accessmap">
                Team repository
              </a>{" "}
              ·{" "}
              <Link className="font-bold text-brand underline" href="/methodology#archive">
                Research archive
              </Link>
            </p>
          </article>
          <article className="rounded-xl border border-rule bg-surface p-5">
            <p className="text-sm font-bold tracking-wide text-brand uppercase">Since · independent continuation</p>
            <h3 className="mt-1 text-lg font-bold">Version 2, by Amen Bush</h3>
            <p className="mt-1 text-sm text-ink-2">Built in a separate fork; the original notebooks, reports and app are preserved unchanged.</p>
            <dl className="mt-3 space-y-2 text-sm">
              {CONTINUATION.map(([k, v]) => (
                <div key={k}>
                  <dt className="font-bold">{k}</dt>
                  <dd className="text-ink-2">{v}</dd>
                </div>
              ))}
            </dl>
          </article>
        </div>
      </section>

      <section aria-labelledby="data-h" className="space-y-4">
        <SectionHeading id="data-h" title="Data and licences">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>OpenStreetMap</strong>: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, ODbL 1.0. Derived region
              files are released under ODbL.
            </li>
            <li>
              <strong>Project Sidewalk</strong> (University of Washington Makeability Lab): crowd audits, CC0 1.0. Pseudonymous user identifiers are removed.
            </li>
            <li>
              <strong>City of Seattle</strong> (SDOT sidewalk and curb-ramp inventory, Community Reporting Areas): public domain under the Seattle Open
              Data policy.
            </li>
            <li>
              <strong>Government of the District of Columbia</strong> (DC GIS ADA curb ramps, inspected 2016): CC BY 4.0.
            </li>
            <li>
              <strong>City of Amsterdam</strong> (&ldquo;Network for Persons With Reduced Mobility&rdquo;, Amsterdam Intelligence):{" "}
              <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>; derived files carry the same licence, non-commercial use only.
            </li>
            <li>
              <strong>Elevation</strong>: AWS Open Data Terrain Tiles (Mapzen / Tilezen): USGS 3DEP, SRTM and GMTED2010 courtesy of the U.S. Geological
              Survey; Europe from Copernicus EU-DEM.
            </li>
            <li>
              <strong>Research archive</strong>: &ldquo;Housing and Wheelchair Accessibility&rdquo; (CrowdFlower / Figure Eight Data for Everyone), CC0.
            </li>
            <li>
              <strong>Basemap and search</strong>: tiles by <a href="https://openfreemap.org">OpenFreeMap</a>; worldwide search by{" "}
              <a href="https://nominatim.org">Nominatim</a>; live data via the Overpass API.
            </li>
            <li>
              <strong>Typeface</strong>: Atkinson Hyperlegible, designed by the Braille Institute for readers with low vision.
            </li>
          </ul>
          <p>
            Full notices: <code>web/public/data/LICENSE.md</code> in the repository. The project&apos;s own source code has no licence file yet; that
            decision belongs to the original team and the fork owner.
          </p>
        </SectionHeading>
      </section>

      <section aria-labelledby="use-h" className="space-y-4">
        <SectionHeading id="use-h" title="What AccessMap is not">
          <p>
            It is not a navigation aid and does not certify that any sidewalk, crossing or place is safe or accessible. Journey comparisons weigh what
            sources document; they are not directions. Unknown means that no source has recorded something, not that it is fine or that it is a
            barrier. City records and crowd labels are snapshots, and streets change. See the{" "}
            <Link href="/methodology#limits">limitations</Link>.
          </p>
        </SectionHeading>
      </section>

      <section aria-labelledby="refs-h" className="space-y-4">
        <SectionHeading id="refs-h" title="References">
          <ul className="list-disc space-y-1 pl-5">
            <li>Saha, M., et al. (2019). Project Sidewalk: A web-based crowdsourcing tool for collecting sidewalk accessibility data at scale. <em>CHI</em>.</li>
            <li>Cohen, J. (1960). A coefficient of agreement for nominal scales. <em>Educational and Psychological Measurement</em>, 20(1).</li>
            <li>Landis, J. R., &amp; Koch, G. G. (1977). The measurement of observer agreement for categorical data. <em>Biometrics</em>, 33(1).</li>
            <li>Künsch, H. R. (1989). The jackknife and the bootstrap for general stationary observations. <em>Annals of Statistics</em>, 17(3).</li>
            <li>Dijkstra, E. W. (1959). A note on two problems in connexion with graphs. <em>Numerische Mathematik</em>, 1.</li>
            <li>Breiman, L. (2001). Random Forests. <em>Machine Learning</em>, 45(1).</li>
            <li>Robertson, S., &amp; Zaragoza, H. (2009). The probabilistic relevance framework: BM25 and beyond. <em>Foundations and Trends in IR</em>.</li>
            <li>Cormack, G., Clarke, C., &amp; Büttcher, S. (2009). Reciprocal rank fusion outperforms Condorcet and individual rank learning methods. <em>SIGIR</em>.</li>
            <li>Johnson, J., Douze, M., &amp; Jégou, H. (2019). Billion-scale similarity search with GPUs. <em>IEEE Transactions on Big Data</em>.</li>
            <li>Warner, B., et al. (2024). Smarter, better, faster, longer: A modern bidirectional encoder (ModernBERT).</li>
          </ul>
        </SectionHeading>
      </section>
    </div>
  );
}
