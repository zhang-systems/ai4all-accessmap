# Changelog

All notable changes to AccessMap. Dates are 2026.

## [2.1.0-dev] — unreleased (branch `feature/accessmap-v2`) — map-first, multi-source product

### Refinement milestone 8 (2026-12-03): avoid this
- Anything listed "Along this path" (stairs, raised curbs, barriers, steep stretches,
  crossings with unrecorded curbs, streets without a mapped sidewalk) has an "Avoid" button;
  the trip replans with those edges or nodes forbidden (infinite cost in the preference
  search and its alternatives; other candidates using them are dropped). The choice belongs
  to that start-destination pair and can be cleared. If avoiding leaves no path at all (the
  only way in or out), the paths ignore it and the panel says why.

### Refinement milestone 7 (2026-12-02): How it works
- "How it works" opens with six plain-language cards (sources, unknowns, cross-checks,
  directions, beyond the areas, limits) linking into the technical documentation.
- New sections: how directions are chosen for your needs (preference search, penalty
  alternatives, ranking, entrances, worker), and how OpenStreetMap loads outside the areas.
- Limitations now cover temporary conditions and estimated slopes, and say exactly what
  "best fit for your settings" means; the sources table includes NYC DOT and Columbus.

### Refinement milestone 6 (2026-12-02): saved places and sharing
- Save any place (star on the place card); saved places are kept on this device only, appear
  first in search (and match as you type), and are listed on the home panel.
- Search suggestions are grouped (Saved, Recent, Places with detailed data).
- "Share these directions" copies (or, on phones, shares) a link to the trip.

### Refinement milestone 5 (2026-12-02): entrances, draggable trips, measurements
- Directions go to a mapped step-free entrance when one is within 80 m of the destination
  (`chooseArrival` in `lib/trip.ts`; entrances decoded in the planning worker), and say so;
  when only entrances with steps are mapped, the panel warns instead. Example: Swedish First
  Hill's mapped step-free main entrance is 77 m from the hospital's point.
- Start and destination pins can be dragged; the trip replans and the camera stays put.
- Phones: the camera keeps the map buttons above the sheet clear of the route.
- README screenshots replaced with the current interface.
- Measured (production build, headless Chromium, software WebGL): total blocking time on
  the map's first 12 s is 107–207 ms on a desktop CPU; with a 4x slower CPU (phone-like) it
  is 3.0–4.9 s. A CPU profile attributes it to the map library (module start-up, style
  parsing, label placement, rendering) and framework start-up, not to AccessMap's data code,
  so no data-decoding worker was added.

### Refinement milestone 4 (2026-12-02): route overview and steepness
- Route overview for the chosen path (`routeSteps` in `lib/trip.ts`): stretches grouped by
  the street followed (derived street names), turns from the bearing change 15 m either side
  of each junction, side streets crossed while carrying straight on folded into one step
  ("Continue onto Broadway · crossing East Pine Street, East Pike Street"). An overview, not
  turn-by-turn navigation. Each step can be found on the map.
- "Steepness" map detail: the pedestrian network coloured by estimated grade from the terrain
  model (`lib/slope.ts`), loaded only while switched on; same colours as the elevation chart.
- Problem clusters hide while directions are open, so the route stays legible.

### Refinement milestone 3 (2026-12-02): interaction polish
- Back and Forward step through panels (place, directions, feature, nearby list); camera
  moves never create history entries.
- On phones, dragging the map shrinks the sheet to its lowest height.
- Path cards follow the radio-group keyboard model (arrow keys move the selection; only the
  chosen card is in the tab order).
- Hover labels on desktop say what a feature is in plain words ("Raised curb documented"),
  rendered by an isolated component so hovering never re-renders the workspace.

### Refinement milestone 2 (2026-12-02): coverage
- Sixth detailed area: Columbus, Downtown & Scioto Mile, cross-checked against Project
  Sidewalk and the City of Columbus sidewalk inventory (CC0; new adapter, tests, report in
  `reports/metrics/REGION_COLUMBUS-DOWNTOWN.md`). Two example trips.
- OpenStreetMap details now load automatically outside the detailed areas at street zoom
  (`lib/live-tiles.ts`): zoom-15 tiles, one Overpass request at a time at least 3 s apart, at
  most 60 per session, each tile once, cached on the device for 7 days (IndexedDB,
  `lib/tile-cache.ts`); progress shown; can be switched off in Map details. Measured: dense
  central-Paris tiles take the public Overpass server about 35–45 s each, so the cache and
  incremental display matter.

### Refinement milestone 1 (2026-12-02): calmer map, nearby search, better alternatives
- Map hierarchy: below zoom 15, documented problems (raised curbs, stairs without a ramp,
  barriers mapped as impassable) are clustered with counts (`lib/issues.ts`, MapLibre
  clustering; click a cluster to zoom in); individual crossings appear from zoom 15 with
  problems large, unknowns medium and documented step-free crossings small and quiet. The
  pedestrian network fades at city zoom.
- Feature panels lead with one plain-language verdict (documented good / documented problem /
  unknown), up to three key facts, and "Sources and evidence" expandable underneath.
- Spatial index: a static k-d tree (`lib/kdtree.ts`, verified against brute force) over each
  area's place index (`lib/place-index.ts`).
- Nearby search: chips for transit, food and coffee, health, groceries, parks, libraries and
  toilets list the nearest places with their mapped wheelchair access and pin them on the
  map; "Search this area" after panning; shareable via `cat=`.
- Dropped pins and points chosen on the map are named from the nearest address ("Near 1513
  Broadway"); US addresses are shown number-first.
- Place cards show the place's own mapped wheelchair access.
- Directions: alternatives by the iterative penalty method that keep the person's
  preferences (at most 70% shared length, at most 30% worse by their preference cost); a
  "Your pace" setting for time estimates (does not change paths); markers for stairs,
  steep stretches and unknown crossings on the elevation chart; right-click or long-press
  the map for "Directions from / to here" and "What's here?".

### Changed (product-first map workspace, 2026-12-02)
- `/` is now the product: a full-screen map workspace instead of a landing page. Floating
  search, place cards, directions, "Your needs" preferences, plain-language "Map details",
  a coverage chip, map controls (location on request, zoom) and a menu for optional tools and
  documentation. Phones: floating search and a three-height bottom sheet.
- Navigation reduced to Map, How it works and About. `/explore` and `/journey` links redirect
  into the workspace with the same place or trip.
- Directions use the person's own preferences (`lib/preferences.ts`): hard constraints in a
  strict search, relaxed to "break as few as possible" with a clear notice when nothing fits;
  candidates from that search, the fixed profiles and the approximate multi-objective front
  are merged (>= 90% shared length) and ranked by the same preference cost (`lib/trip.ts`).
- Trip planning runs in a Web Worker with a fast first answer and the trade-off search after.
- Place search gains type-ahead: every typed word must match, the last may be unfinished.
- Region data loads progressively (street data first); unchanged map sources are not
  re-uploaded; point layers have zoom thresholds.
- Derived street names for sidewalks and crossings (`accessmap/street_names.py`, stored as
  `edges.street`, never overwriting OSM names) so paths can be described "via Broadway".
- Faster first answer for a trip opened from a link (0.65–0.75 s instead of 2.3–11.8 s in
  headless measurements): on-demand region files, map data paused while planning, place
  indexes loaded only while typing.
- Removed: the landing-page demos, the guided tour, and the separate explorer and journey
  pages (their features live in the workspace).

### Added (signature experiences)
- Trade-offs on `/journey`: the Pareto front of each trip (distance, climbing, documented
  barriers, unknowns), computed in the browser with a label-setting search that reproduces the
  Python fronts exactly. Approximations and their measured recall/precision are stated. A*
  for single profiles. Pick a trade-off to see it on the map and in the elevation profile.
- "Weak links" explorer layer: critical links and candidate fixes in the documented step-free
  network (graph bridges, connected components), with Methodology section.
- "How sure are we?" explorer layer: a status per corner from a fixed decision table over
  sources and dates, with Wilson-interval disagreement rates and a data-age test.
- `/survey` planner: a budget slider comparing survey strategies with a random band on
  held-out trips, with the chosen places on the map. Clearly labelled as a simulation.
- Synthetic crossing connectors in the pedestrian graph: 173 across five regions, each flagged
  `synthetic`, with tests. They barely change routing, and the report states this honestly.
- High-resolution elevation for journeys and slopes: USGS 3DEP 1 m in the US and AHN4 0.5 m in the
  Netherlands, with an AWS Terrain Tiles fallback. Samples are taken every 5 m as the median
  within 3 m. The high-resolution model is used only where it validates at least as well as
  terrain tiles against Project Sidewalk. A georeferencing bug in the first attempt (tiles
  misplaced by up to ~300 m) was caught by that validation. New York now has a pedestrian
  graph, and there is a New York journey preset.
- Entrances: OSM entrance nodes (step count, wheelchair, door, automatic door, width) as an
  explorer layer. Destination summaries list entrances within 60 m. Step-free information is
  rare: 17 of 201 entrances in Seattle.
- `docs/TOOLING.md`: optional services and tools for the owner to decide on (none set up).
- X3 experiment (`accessmap/kerb_model.py`, `pipeline/run_kerb_experiment.py`): can the kerb status of
  undocumented OSM crossings be estimated? 5,813 labelled crossings in 6 cities, with random, spatial-block
  and leave-one-city-out splits and a city-inventory check. A decision rule was fixed before running.
  It failed (AUC gain over the nearest-documented baseline 0.043 against 0.05 required; confident
  step-free error 7.9% against 5%), so no estimates are published. Shown on `/methodology`.
- New York region (NYC DOT measured ramp survey), interactive elevation profiles linked to the map,
  and robust corner matching for the disagreement layer.
- Home page "Same trip. Different needs." demo. Visitors pick how they get around (just walk,
  can't use steps, hills wear me out, only trust what's documented). The route on real Seattle
  sidewalks redraws itself with live distance, climbing, stairs and an elevation profile. It
  loads lazily when scrolled into view.
- Search finds places by category ("library", "hospital", "subway station"). Picking a place
  or address opens "The last 300 m to …" with a journey comparison from the nearest rail
  station (within 800 m) or transit stop (80–600 m).
- "Sources disagree" explorer layer (`accessmap/disagreement.py`, `pipeline/build_disagreements.py`).
  City ramp records, OSM kerbs and Project Sidewalk ramp labels are matched into corners. A
  corner is flagged when its sources contradict each other, and the flag shows each source's
  claim, date and validation. Matching uses mutual nearest neighbours. Ambiguous corners
  (two records from one source, or stretched chains) are excluded, and radius sensitivity is
  reported. Counts: Seattle 203 of 2,311 corners, DC 89 of 2,368. A first version overstated
  Seattle by about a third. Links
  that select a feature now open zoomed to it, and OSM links appear only for real OSM refs.
- Performance: the home hero map loads lazily after first paint. Under 4× CPU throttling, mobile
  FCP drops from 2.7 s to 0.8 s with no layout shift. README gallery of the new experiences.
- `/divide`, the accessibility divide (`accessmap/divide.py`, `pipeline/build_divide.py`).
  Compares Seattle's 13 neighbourhood districts on poor sidewalk, missing ramps, poor ramps,
  narrow sidewalk and assessment coverage, with 500 m block-bootstrap intervals, a district
  map and ranked interval plots. Districts are labelled higher or lower only when the whole
  interval excludes the city rate.
- Survey priorities (`accessmap/survey.py`, `pipeline/build_survey.py`). About 500 trips per
  region between real places identify the unknown crossings, kerbs and streets that matter
  most. They are shown as a resolution curve and a ranked list on `/coverage`, as an explorer
  layer, and in the tour.
- Home page rebuilt around the human problem. A draggable "typical map vs what is documented"
  reveal on real Seattle data, real destinations for "the last 300 metres", and signature
  experience cards.
- Guided tour (`/explore?tour=1`): six user-paced steps through real places with live numbers.
- `/journey`: "Same destination, different journey".
  - Pedestrian graphs built from OSM (`accessmap/graph.py`, `pipeline/build_graphs.py`).
  - Four cost profiles in Python (`accessmap/routing.py`) and TypeScript (`web/src/lib/routing.ts`),
    parity-tested on 72 cases.
  - Route metrics: distance, climb, steepest grade, stairs, raised kerbs, unknown crossings.
  - Elevation profiles.
- "See the hills": DEM-derived grades from AWS Terrain Tiles (`accessmap/elevation.py`),
  slope-coloured sidewalks, hillshade and 3D terrain. Grades are validated against Project
  Sidewalk street grades.
- Explorer: destination-centred summaries (`dest=`), and a map-ref race fix.
- Methodology: a "Journeys and slopes" section.

### Added
- Multi-source data platform:
  - `accessmap/schema.py`, `regions.py`, `layers.py`, `coverage.py`.
  - Sources in `accessmap/sources/`: OSM via Overpass, Project Sidewalk, SDOT and DC GIS inventories.
  - Cached, polite HTTP in `sources/net.py`.
  - `pipeline/build_regions.py` builds four curated regions (Amsterdam ×2, Seattle, Washington DC).
- `/explore`:
  - One map for every source, with feature details that carry evidence badges.
  - Area analysis (150–800 m) with a keyboard list of the nearest documented barriers.
  - Comparison of two spots and shareable URL state.
  - Location search: coordinates, OSM gazetteer, explicit Nominatim lookup.
  - Live OSM mode anywhere.
- `/coverage` (static SVG hex maps) and `/methodology` (sources, evidence model, algorithms,
  experiments, research archive).
- Experiments (`pipeline/run_source_experiments.py`, `accessmap/agreement.py`,
  `accessmap/street_model.py`):
  - X1: cross-source agreement.
  - X2: cross-city prediction of crowd-audited problems.
- Tests:
  - Offline source/agreement tests.
  - Layer-codec and live-parser parity fixtures, the latter from real Overpass data.
  - Style-spec validation of all map layers.
  - e2e tests for explore, comparison, coverage and methodology.

### Changed
- The home page and navigation are reorganised around the product (Explore · Data coverage ·
  Methodology · About). The v1 tools moved to the research archive; their URLs are unchanged.
- README, CLAUDE.md, ARCHITECTURE.md, DEVELOPMENT.md, PROGRESS.md and ROADMAP.md now describe
  the new direction.

### Findings
- Kerb documentation in OSM ranges from 2% (Osdorp-Midden) to 76% (DC Downtown) of crossings.
- Sources agree on ramp presence only partly. Examples: κ 0.72 for OSM vs Project Sidewalk
  in Seattle, and κ 0.04 for the DC inventory vs OSM. Quality grades barely correlate.
- Street features do not predict crowd-audited problems in unseen cities beyond street length,
  so no estimates are published.

## [2.0.0-dev] — re-evaluation of v1 (branch `feature/accessmap-v2`)

### Added
- `accessmap` Python package: three-state configurable criteria, PMR and Housing loaders
  that reproduce the v1 notebook cleaning exactly, shared address normalisation, trigram
  TF-IDF and BM25 indexes, reciprocal rank fusion, portable Random Forest export, evaluation
  helpers.
- `pipeline/`: checksum-verified download of the Amsterdam GeoPackage, deterministic web
  artifact builder, experiment suite (P1–P3, H1–H2, R1–R2), real-data preview renderer.
- `reports/metrics/`: generated experiment results (`experiments.json`, `EXPERIMENTS.md`).
- `web/`: Next.js 16 static app with the Amsterdam explorer, segment checker, US address
  search, Research and About pages; design system built on Atkinson Hyperlegible and a
  colour-blind-safe status palette.
- Tests: pytest (criteria semantics, real-data facts, forest parity, retrieval), Vitest
  cross-language parity and unit tests, Playwright end-to-end tests with axe accessibility
  scans on desktop and mobile.
- `pipeline/bootstrap_ci.py`: 95% bootstrap intervals for headline ROC-AUC comparisons
  (fold-wise, group-resampled for geographic holdouts), shown on the Research page.
- Explorer "Change vs v1 rule" view and sidewalk-area context in segment details.
- CI (GitHub Actions), Vercel configuration (not deployed), project documentation,
  README screenshots.

### Changed
- Accessibility is reported as **meets / fails / insufficient data** instead of a binary
  label. 1,921 crossings without curb data are no longer counted as accessible by default.
- Address search accepts free text with typos and explains each match, including when an
  address is not in the dataset (v1 only allowed picking an address from a list).
- The original README moved to `docs/v1-README.md`; a new README describes v2.

### Findings (see Research)
- Reproduced v1 results exactly (Housing 66.8% / 85.0% vs 85.3% baseline; PMR rule
  reconstruction, 99.97% rather than the rounded "100%").
- Geographic leakage confirmed: location-only AUC 0.675 → 0.502 under state holdout.
- No proxy for width/curb: AUC 0.50 on measured sidewalks.
- ModernBERT offers no accuracy gain for address lookup over lexical methods.

### Preserved
- v1 notebooks, reports, poster, model artifacts and the Streamlit `app.py` are unchanged.

## [1.0.0] — Summer 2026 (AI4ALL Ignite Group 13A)
- Notebooks 01–03, Random Forest models, ModernBERT + FAISS address search, Streamlit app,
  reports v1–v3, final presentation and poster.
