import { PROFILES } from "@/lib/routing";

import graphs from "../../../public/data/graphs.json";

type RegionStats = {
  nodes: number;
  edges: number;
  length_km: number;
  largest_component_share: number;
  kinds_km: Record<string, number>;
  grade_hist: Record<string, number>;
  elevation_range_m: [number, number];
};
type Validation = { n: number; endpoint_grade: { pearson: number; spearman: number; mae_pct_points: number } };

const NAME: Record<string, string> = {
  "amsterdam-centrum": "Amsterdam · Nieuwmarkt",
  "amsterdam-osdorp": "Amsterdam · Osdorp",
  "seattle-capitol-hill": "Seattle · Capitol Hill",
  "washington-dc-downtown": "Washington, DC · Downtown",
};

export function JourneysMethod() {
  const regions = graphs.regions as unknown as Record<string, RegionStats>;
  const validation = graphs.validation as unknown as Record<string, Validation>;
  return (
    <div className="space-y-4">
      <p className="prose-am">
        <strong>Pedestrian graph.</strong> For each region, OpenStreetMap sidewalks, crossings, footways, paths and steps, plus streets where
        sidewalks are not mapped separately, are split into a graph at every shared node and at every node carrying kerb or barrier information. Only
        the largest connected component is kept. Crossing edges carry the combined kerb status; steps carry whether a wheelchair ramp is tagged;
        streets without mapped sidewalks are marked as unknown.
      </p>
      <p className="prose-am">
        <strong>Slopes.</strong> Elevation comes from high-resolution public terrain models: USGS 3DEP (1 m) in the United States and AHN4
        (0.5 m) in the Netherlands, with AWS Terrain Tiles as a fallback where they have no value. Samples are taken every 5 m along each edge as
        the median within 3 m, which absorbs the few metres by which mapped sidewalk lines can miss the real sidewalk. Edges shorter than 10 m
        take their street&apos;s average grade. The high-resolution model is used only where it agrees with Project Sidewalk&apos;s street grades at
        least as well as the coarser one. A first attempt failed this check because of a georeferencing bug (tiles placed up to ~300 m off), which
        the validation caught. Grades are <em>estimates</em>, shown with that label.
      </p>
      <div className="overflow-x-auto rounded-lg border border-rule bg-surface" tabIndex={0}>
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">Pedestrian graph and elevation statistics by region</caption>
          <thead>
            <tr className="border-b border-rule text-left text-xs text-ink-3">
              <th scope="col" className="px-3 py-2 font-normal">
                Region
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Network
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                In largest component
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Steeper than 8%
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                Grade vs Project Sidewalk (r, n)
              </th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(regions).map(([id, r]) => {
              const steep = (r.grade_hist["8-12%"] ?? 0) + (r.grade_hist[">12%"] ?? 0);
              const v = validation[id];
              return (
                <tr key={id} className="border-b border-rule/60 last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {NAME[id] ?? id}
                  </th>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{r.length_km.toFixed(0)} km</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{(r.largest_component_share * 100).toFixed(1)}%</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{steep.toFixed(1)} km</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{v ? `${v.endpoint_grade.pearson.toFixed(2)} (${v.n})` : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-ink-2">{graphs.validation_note}</p>
      <p className="prose-am">
        <strong>Journey profiles.</strong> Each profile is a cost function over the graph; the journey is the lowest-cost path (Dijkstra). The same
        code runs in Python (reference) and in the browser, tested to give identical paths.
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {PROFILES.map((p) => (
          <li key={p.id} className="rounded-md border border-rule bg-surface p-3 text-sm">
            <span className="flex items-center gap-2 font-bold">
              <span className="h-1.5 w-6 rounded-full" style={{ background: p.color }} aria-hidden="true" />
              {p.label}
            </span>
            <span className="mt-1 block text-ink-2">{p.description}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-2">
        These are comparisons, not recommendations. The networks are incomplete, kerb information is missing at many crossings, temporary
        obstacles and construction are not recorded, and slopes are modelled. When the &ldquo;only documented&rdquo; profile finds no path, that is a
        statement about the data, not the street.
      </p>
    </div>
  );
}
