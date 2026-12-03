# Progress

_Last updated: 2026-12-02 · branch `feature/accessmap-v2`_

## Direction
On 2026-11-29 the owner redirected the project. AccessMap is now a **map-first,
multi-source accessibility-infrastructure product**, not a presentation of the original AI4ALL
research (see CLAUDE.md, "Product direction"). The v1 research and the v2.0 re-evaluation
remain available as a research archive.

## Refinement milestones 2–5 (2026-12-02)
Columbus (sixth area), automatic OpenStreetMap tiles outside the areas (rate-limited,
cached on the device), Back-button history, phone sheet behaviour, keyboard path choice,
hover labels, route overview, steepness layer, draggable trip pins, step-free entrances as
destinations, new README screenshots. Performance: TBT 107–207 ms desktop, 3.0–4.9 s with a
4x CPU slowdown, dominated by the map library and framework start-up (profiled). Next: look at
deferring the basemap's label layers on slow devices; reorganise "How it works".

## Refinement milestone 1 (2026-12-02)
The owner approved the map-first direction and asked for refinement and deeper technology.
Done: clustered problems and a crossing hierarchy (less clutter), plain-language feature
verdicts with expandable evidence, k-d tree spatial index, nearby category search with mapped
access, address names for dropped pins, penalty-method alternatives that keep the person's
preferences, a pace setting, elevation markers, and a map context menu. Planning a trip now
takes 14–69 ms in Node after warm-up (Seattle, DC, NYC presets); both DC presets went from a
single path to three that keep the settings plus the shortest. Tests: Vitest 215, Playwright 36.
Milestone 2: Columbus downtown added (sixth area); OpenStreetMap tiles load automatically
outside the areas, rate-limited and cached on the device. Tests: pytest 671, Vitest 223,
Playwright 36.

## Product-first workspace (2026-12-02)
The owner asked for AccessMap to feel like a real mapping app rather than an interactive
research paper. Done in this milestone:

- `/` is a full-screen map workspace (`web/src/components/map/`): floating search with
  recents, "Your location" (on request) and type-ahead; place cards with an "Around here"
  summary; directions with "Your needs"; plain-language map details with a key; feature
  details; coverage chip; menu with tools and docs. Phones use a bottom sheet.
- Directions (`lib/preferences.ts`, `lib/trip.ts`, `lib/trip.worker.ts`): preferences become
  constraints and costs; a strict search, a relaxed fallback that reports what it breaks,
  the fixed profiles and the multi-objective front give candidates, merged and ranked by the
  same preference cost. Each card says time, distance, climb, steepest part, documented
  barriers, unrecorded crossings and how it goes against the person's settings.
- Measured planning time for the Capitol Hill library → Swedish First Hill trip (Node, one
  run per preset): 150–480 ms in total, of which the trade-off search is 100–330 ms. In the
  browser it runs in a worker; the fast searches are shown first.
- Browser timing (production build, headless Chromium, Capitol Hill trip opened from a link,
  time until the path cards are on screen; `performance.mark` names `am:index`,
  `am:trip-request`, `am:trip-partial`, `am:trip-done`):
  - before: 2.3–11.8 s across runs (all 11 region files decoded at once, every place index
    loaded because the directions fields contained text, the worker's reply stuck behind
    main-thread work);
  - after loading only needed files, pausing map data while a trip is planned, and loading
    place indexes only while typing: 0.65–0.75 s with software WebGL on a warm server
    (2.8 s on the first, cold request) and 1.5–1.7 s without WebGL. Changing "Your needs"
    replans in about 0.2–0.3 s. Software WebGL is far slower than a real GPU, so treat these as
    upper bounds for rendering and as relative evidence only.
- Street names for sidewalks (`accessmap/street_names.py`, derived and stored separately from
  OSM names): 89–97% of sidewalk length now named, so paths read "via Broadway". Method,
  hold-out check and limitations in `reports/metrics/STREET_NAMES.md`.
- Search: type-ahead fixes "capitol hill libr" not finding the library at all.
- Removed the landing page, tour, `/explore` and `/journey` UIs (links redirect).

Tests: pytest 664 · Vitest 205 · Playwright 34 (17 scenarios × desktop/mobile, axe-clean).

Known gaps: the 3D terrain / slope-coloured network view of the old journey page is not in
the workspace yet; README screenshots show the old UI; "Dropped pin" places have no street
name yet.

## Current state (works end to end)

| Area | State |
|---|---|
| Data platform | `pipeline.build_regions` fetches OSM (Overpass), Project Sidewalk, SDOT and DC GIS for 4 curated regions (Amsterdam ×2, Seattle, Washington DC), normalises them into one schema with evidence types, and writes one layer file per source per region plus H3 coverage and a gazetteer. Runs in ~40 s from cache. |
| Experiments | `pipeline.run_source_experiments`: X1 cross-source agreement (all regions), X2 cross-city prediction (9,469 audited edges, 10 cities). Results in `reports/metrics/SOURCE_EXPERIMENTS.md` and `web/public/data/findings.json`. |
| Signature experiences | Home reveal + destinations + guided tour; `/journey` (4 profiles on pedestrian graphs, slope colouring, 3D terrain, elevation profiles); survey priorities (`pipeline.build_survey`, coverage page + explorer layer). |
| Web app | Routes `/` (product home), `/journey` (incl. Pareto trade-offs), `/survey` (budget simulator), `/explore` (map, details, area analysis, comparison, search, live OSM mode), `/coverage`, `/methodology`, `/about`, plus archive routes `/amsterdam`, `/check`, `/addresses`, `/research`. All static. |
| Tests | pytest 80 incl. doctests (offline source/agreement tests included) · Vitest 160 (layer-codec parity, live-parser parity on real Overpass data, style-spec validation of every map layer, search, analysis, URL state) · Playwright 26 (13 scenarios × desktop/mobile) incl. explore, comparison, coverage, methodology, all axe-clean. |
| CI | Python lint/tests; web lint/typecheck/test/build; e2e. |
| Deployment | Prepared for Vercel (root `web/`, static). **Not deployed.** |

## Milestones (direction change onward)

| Milestone | Commit |
|---|---|
| Multi-source regional data platform | `ad17d7c` |
| Map-first explorer, area analysis, comparison, search, live OSM mode, coverage page | `44e3977` |
| Methodology, X1/X2 experiments, keyboard list of nearby barriers, docs | `b4dc352` (pushed) |
| Signature experiences: story home, tour, journeys, hills | latest commit |

## New results (2026-11-29)
- **Documentation varies enormously.** OSM has kerb information for 76% of crossings in DC
  Downtown, 74% in Seattle Capitol Hill, 36% in Nieuwmarkt and 2% in Osdorp-Midden.
- **X1 sources disagree in instructive ways (10 m matching).**
  - Seattle: OSM and Project Sidewalk agree substantially on ramp presence (κ 0.72). Both
    agree less with the city inventory (κ 0.33 / 0.11).
  - DC: OSM calls 85 of 87 inventory "missing ramp" corners step-free (κ 0.04). The
    inventory is from 2016.
  - Ramp quality barely correlates across sources (Spearman 0.13).
  - Amsterdam: only 0.7% of surveyed crossings have an OSM kerb nearby, and 71% of OSM
    "flush" kerbs measure 6–8 cm in the survey.
- **X2 is mostly negative.** Unseen-city AUC is 0.59–0.65 and mostly explained by street
  length (exposure). Only missing curb ramps beat the length-only baseline (+0.034).
  Calibration is worse than the base rate out of city because prevalence ranges 33–79%.
  Labels also track audit effort (user count alone gives AUC 0.70). **Decision:** no
  predicted probabilities are published on the map.

## Journeys and hills (2026-11-29)
- **Graphs:** pedestrian graphs for 4 regions (Seattle 8,841 nodes / 246 km; DC 8,586 / 267 km),
  each 97–99.8% in one component.
- **Elevation:** AWS Terrain Tiles z15, sampled every ~10 m along edges. Edges under 20 m use
  their street's average grade.
- **Grade validation:** DEM grades vs Project Sidewalk grades give Pearson 0.986 (Seattle,
  n = 812) and 0.949 (DC, n = 845). This shows consistency between elevation pipelines, not
  field accuracy. Amsterdam is flat and within noise, so its grades do not agree.
- **Example trip** (Seattle, First Hill Student Center → Thomas Street Mini Park):
  - Shortest walk: 1.84 km with 29 m of climbing and 1 stair segment.
  - Gentle slopes: 1.99 km with 12 m of climbing.
  - "Only documented step-free": often finds no path, because unknown crossings break every way.

## Survey priorities (2026-11-30)
`pipeline.build_survey` samples about 500 trips per region between named places 300–1,500 m
apart, routes them with the "avoid steps" profile, and greedily orders the unknown elements
they depend on.

| Region | Trips with nothing unknown today | After surveying the top 10 |
|---|---|---|
| Amsterdam Nieuwmarkt | 5% | 29% |
| Osdorp | 23% | 35% |
| Seattle | 62% | 72% |
| New York | 17% | 24% |
| DC | 52% | 60% |

Figures were refreshed after the high-resolution elevation rebuild (2026-12-01): slopes change
step-free routes, so Amsterdam's top-10 figure moved from 21% to 29%.

Top targets are mostly streets without mapped sidewalks. In Amsterdam these are named historic
lanes; in the US they are unnamed service roads and alleys.

## Neighbourhood comparison (2026-11-30)
Seattle SDOT records citywide: 4,967 km of sidewalk (73% with a condition rating) and 38,140
corners, across 13 districts.
- **Poor-condition sidewalk:** the city rate is 8.1%. Central is clearly higher at 16.4%
  [12.6, 20.0], and so is Northeast. Six districts are clearly lower.
- **North:** only 34% of its sidewalk length is rated, so its rates rest on less data.
- **Timing:** assessments are mostly from 2017 everywhere.
- **Intervals:** spatial block bootstrap (500 m blocks).

## Source disagreements (2026-11-30, robust matching)
Records are linked only as mutual nearest neighbours within 10 m. Corners that chain two
records of one source, or stretch beyond the radius, are excluded as ambiguous.
- **Seattle:** 203 disagreements among 2,311 unambiguous corners (8.8%); 228 ambiguous
  corners excluded.
- **DC:** 89 disagreements among 2,368 corners (3.8%); 162 excluded.
- **Old method:** the first version kept the first record of each chain and reported 299 and
  113 disagreements, overstating Seattle by about a third.
- **Radius sensitivity, 5–20 m:** the disagreement rate is 8.6–8.9% (Seattle) and 3.6–3.8% (DC),
  and the Jaccard overlap of disagreeing records with the 10 m run is at least 0.89.

## X3: estimating undocumented kerbs (2026-12-01)
Kerb status was predicted for 5,813 labelled OSM crossings in 6 cities.
- **Logistic AUC:** 0.92 on random splits, 0.87 on spatial blocks, 0.79 on unseen cities.
- **Nearest-documented baseline (kNN) AUC:** 0.86, 0.75 and 0.75 on the same splits.
- **City check:** at undocumented crossings that have a city ramp record, confident step-free
  predictions were wrong 7.9% of the time, against an 8.2% base rate.
- **Decision:** the pre-registered rule failed (gain 0.043 below the 0.05 required; error above
  5%), so no estimates are published.

## Elevation and entrances (2026-12-01)
- **Elevation:** high-resolution models now drive grades. Pearson correlation with Project
  Sidewalk street grades, terrain tiles → new:

  | Region | Source | Pearson |
  |---|---|---|
  | Seattle | 3DEP | 0.986 → 0.992 |
  | DC | 3DEP | 0.949 → 0.952 |
  | Amsterdam centre | AHN4 | −0.01 → 0.78 |
  | Amsterdam Osdorp | AHN4 | 0.34 → 0.80 |

  Mean-absolute-grade error fell in every region. This shows consistency between elevation
  pipelines, not field accuracy. A first attempt regressed because of a pixel-georeferencing
  bug, which was fixed.
- **New York graph:** 3,171 nodes and 100 km. In the survey, 17% of sample trips have nothing
  unknown today, and 24% would after surveying the top 10 places.
- **Entrances:** few say whether they are step-free (Seattle 17/201, Amsterdam centre 1/78,
  New York 6/60).

## Graph connectivity (2026-12-01)
Synthetic crossing connectors were added where OSM maps a crossing only as a node on the road
with sidewalks on both sides: 173 connectors across five regions (DC 96, Seattle 41, New York 26,
Amsterdam 10). Most such crossings were already connected by a footway through the node. The
connectors barely change routing (detour ratios move by 0.002 or less, with the same
reachability), so the real gap, especially in Amsterdam, is unmapped sidewalks, not missing
crossings. Connector samples for spot checks: `reports/metrics/connector_samples.json`.

## Evidence status, survey planner, trade-offs, weak links (2026-12-01)
- **How sure are we?** (`accessmap/evidence.py`, `pipeline/build_evidence.py`): every corner with
  ramp/kerb evidence gets a status from a fixed decision table (R0–R6): sources agree, one source,
  conflict, outdated (before 2018), nothing recorded. No probabilities. Where a second source
  exists it disagrees with an OSM step-free kerb in 4.7% (95% CI 4.1–5.4%, n = 4,230) and with an
  OSM raised kerb in 23.5% (19.0–28.7%, n = 289), pooled over Amsterdam Centrum, Seattle and DC.
  Seattle disagreements go with a newer city record (difference 44 points, block-bootstrap CI
  32–55); DC shows no association. Explorer layer + Methodology `#certainty`.
- **Survey planner** (`/survey`, `accessmap/survey_strategies.py`,
  `pipeline/run_survey_experiment.py`): seven strategies plus random baselines (200 seeds),
  chosen on training trips and scored on held-out trips (10 splits). Ranking by expected
  resolved fraction (additive, exact) is the most robust at k = 10; greedy gains shrink out of
  sample; proxies that ignore trips mostly do not help. Labelled a simulation throughout.
- **Trade-offs** (`accessmap/pareto.py` ↔ `web/src/lib/pareto.ts`, parity fixture): Martins
  label-setting over (length, climb, barriers, unknowns) with a 1.5× length bound and 8 labels per
  junction. Against the uncapped search, recall is 6–100% and precision 53–100%, stated in the
  UI and Methodology. A display filter (`lib/pareto-display.ts`) merges paths within 10 m/1% and
  1 m climb so the list shows real choices. A* (same bound) matches Dijkstra's costs.
- **Weak links** (`accessmap/network.py`, `pipeline/build_network.py`): bridges and fixes in the
  documented step-free network, as an explorer layer (`weak_links.json`) and Methodology `#paths`.
- CI on `1b8383a` failed: the style-spec test lacked the new `evidence` source. Fixed in the
  next commit, which adds `weak_links` too.

## Performance (2026-11-30, production build, Pixel 7 emulation, 4× CPU throttle, Playwright)

| Page | FCP | LCP | CLS | JS |
|---|---|---|---|---|
| `/` (hero map lazy-loaded) | ~0.8 s (was 2.7 s) | 0.8–2.2 s | 0 | 504 kB, mostly after first paint |
| `/journey` | 0.7 s | 4.9 s (map canvas) | 0 | 446 kB |
| `/explore` | 0.9 s | 4.3 s | 0 | 490 kB |
| `/divide` | 1.2 s | 1.2 s | 0 | 145 kB |

Lighthouse could not be run here: the auto-mode classifier denied running it via npx.

## Important technical decisions
- **Small curated regions + live mode** instead of whole cities: sources can be cross-checked
  where they overlap, the static bundle stays small, and OSM-only live mode covers the rest.
- **One file per source per region** keeps licences separable (ODbL / CC0 / CC BY / PD / NC-SA).
- **Columnar `accessmap-layer/1` format** with one decoder. Python and TypeScript are
  parity-tested.
- **Crossing units** combine OSM's kerb-tagging conventions. Any raised kerb ⇒ raised; no
  evidence ⇒ undocumented.
- **Search:** coordinates → local OSM gazetteer (hybrid trigram/BM25) → Nominatim only on
  explicit request (policy: no autocomplete). ModernBERT was not carried over (no accuracy gain
  in v2.0's benchmark).
- **No server yet.** Revisit for city-scale coverage (vector tiles), scheduled refreshes, or
  heavier geocoding.

## Known issues
- Vitest must run from an upper-case drive path on Windows (see DEVELOPMENT.md).
- Overpass can take 30–60 s for live mode when public servers are busy. Mirrors are tried in turn.
- The OpenFreeMap basemap occasionally times out (6 s). The app falls back to a plain
  background with data layers intact.
- X1 nearest-neighbour matching can pair the wrong corner at complex intersections. OSM and
  Project Sidewalk may not be independent in Seattle.
- X2 features use Project Sidewalk street fields and network geometry only. OSM tags were not
  fetched for the X2 cities.
- The repository has no source-code licence file; that decision belongs to the team and the owner.

## Next steps (highest value first)
1. **Owner decisions** (see docs/TOOLING.md):
   - Vercel preview deployment.
   - A Mapillary token for street-level photos beside features.
   - A read-only GitHub token so CI logs can be read.
   - Allowing Lighthouse runs.
2. **Graph connectivity:** done. The remaining gap is unmapped sidewalks; a street-centreline
   fallback with explicit "sidewalk unknown" costs is already in place.
3. **Scheduled data refresh:** a GitHub Actions workflow that rebuilds sources weekly and opens
   a PR. Needs the owner's OK for automation that opens PRs.
4. **City-scale coverage:** PMTiles built with tippecanoe (needs WSL or Docker), once more
   regions or citywide layers are wanted.
5. **X2 follow-up:** sidewalk-level features and effort-aware labels. (The data-age check is
   done: see "Evidence status" above.)
6. **Pareto in a Web Worker** if long trips on low-end devices show jank (2–32 ms in Node today).
7. ✅ Guided tour now covers evidence status, the survey planner and weak links (8 steps).
