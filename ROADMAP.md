# Roadmap

Revised 2026-11-29 after the owner's change of direction. AccessMap is a map-first,
multi-source accessibility-infrastructure product. ✅ done · 🔄 in progress · ⏳ planned · 💤 deferred

## Milestones 1–3 (v2.0: foundation, re-evaluation of v1, delivery) ✅
- ✅ Python package, checksum-verified pipeline, three-state criteria, experiment suite
  (rule reconstruction, geographic leakage, retrieval benchmark, bootstrap CIs)
- ✅ Static Next.js app, design system, CI, e2e + axe tests
- ⏳ Vercel preview deployment and Lighthouse pass (need owner approval)

## Milestone 4 — Multi-source data platform ✅
- ✅ Common schema with evidence types; tag parsers; missing values stay unknown
- ✅ Sources: OSM (Overpass, mirrors), Project Sidewalk v3, SDOT ramps + sidewalks, DC GIS ramps,
  Amsterdam PMR; cached, polite HTTP
- ✅ Crossing units (combined kerb evidence); H3 coverage grid; OSM gazetteer
- ✅ Four curated regions; one file per source per region (separable licences)

## Milestone 5 — Map-first product ✅
- ✅ `/explore`: all sources on one map, details with evidence badges, area analysis,
  comparison, shareable URLs, keyboard list of nearby barriers
- ✅ Search: coordinates, local gazetteer (hybrid lexical), explicit Nominatim lookup
- ✅ Live OSM mode anywhere (browser parser, parity-tested)
- ✅ `/coverage`, `/methodology` (incl. research archive), product home page

## Milestone 6 — New experiments ✅ (first round)
- ✅ X1 cross-source agreement (κ, barrier recall/precision, radius sensitivity, quality, tactile)
- ✅ X2 cross-city prediction of crowd-audited problems (random / spatial / leave-one-city-out,
  baselines incl. length-only, calibration, audit-effort analysis). Mostly negative; no estimates
  published.

## Milestone 7 — Signature experiences ✅ (first round)
- ✅ Story-first home page: "typical map vs what is documented" reveal on real data
- ✅ "The last 300 metres": real destinations open a destination-centred summary
- ✅ Guided tour (6 steps, real places, live numbers)
- ✅ "Same destination, different journey": pedestrian graphs (4 regions), 4 profiles,
  Python/TS parity-tested Dijkstra, route metrics, elevation profiles
- ✅ "See the hills": DEM-derived grades (AWS Terrain Tiles), slope colouring, hillshade, 3D terrain;
  grades validated against Project Sidewalk (r 0.99 Seattle, 0.95 DC; not meaningful in flat Amsterdam)
- ✅ "Accessibility divide": Seattle districts on SDOT records with spatial block-bootstrap CIs, coverage and assessment-year caveats
- ✅ Survey priorities: trip-weighted greedy ranking of unknown crossings, kerbs and streets (coverage page + explorer layer + tour)

## Milestone 8 — Depth (next, in priority order)
- ⏳ More regions with authoritative data (NYC ramp survey; Chicago, Pittsburgh)
- ⏳ Derived slope from elevation models (AHN, 3DEP), validated against PS grade and SDOT cross-slope
- ✅ Source-disagreement layer: corners where city records, OSM and Project Sidewalk contradict each other (mutual-NN matching, ambiguous corners excluded; Seattle 203/2,311, DC 89/2,368)
- ✅ X3: estimating undocumented kerbs. A pre-registered rule failed, so no estimates are published.
- ⏳ X2 follow-up with sidewalk-level features and effort-aware labels
- ✅ Evidence status per corner (decision table, no invented confidence) and data-age test
- ✅ Survey planner with held-out evaluation, submodular coverage and random baselines (simulation)
- ✅ Multi-objective (Pareto) trade-offs in journeys; A*; weak links in the step-free network
- ⏳ Data freshness indicators (OSM edit dates, imagery dates) in details and coverage
- ⏳ Web Worker for gazetteer indexing if low-end devices show jank

## Deferred / needs approval
- 💤 Backend (vector tiles / API) — only when regions grow to whole cities
- 💤 Turn-by-turn or recommended "accessible routes" — journey comparison stays an experimental
  comparison of documented data (networks incomplete; X1 shows sources disagree).
- 💤 Public deployment — needs owner approval

## Explicit non-goals
- Route recommendations or "safe route" claims.
- Treating missing data as accessible or inaccessible.
- Merging sources into one opaque score.
