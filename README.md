# AccessMap

**Know what's documented about a sidewalk before you go.**

AccessMap puts curb ramps, crossings, surfaces, barriers and reported problems from open
maps, city records and crowd audits on one map. It checks the sources against each other and
shows where information is missing. Every value names its source and evidence type. Where no
source has recorded anything, AccessMap says "unknown" instead of guessing.

> AccessMap was started by **AI4ALL Ignite Group 13A** (Zheng Zhang, Zaina Nadeem,
> Laxmi Pesara, Ashton Moraes, Amen Bush) in Summer 2026. **Version 2** is an independent
> continuation by Amen Bush in this fork. It turns the research prototype into a multi-source
> product. The original README, notebooks, reports, poster and Streamlit app are preserved:
> see [`docs/v1-README.md`](docs/v1-README.md) and the [original live app](https://accessmap-13a.streamlit.app).

![AccessMap directions in Seattle: three paths from Capitol Hill Branch Library to Swedish First Hill, each with time, distance, climbing and how it goes against the person's settings; the destination is moved to the hospital's mapped step-free main entrance](docs/images/v3-directions.webp)

<table>
<tr>
<td width="50%"><img src="docs/images/v3-place.webp" alt="Place card for Capitol Hill Branch Library: 162 crossings within 300 m (108 step-free, 16 raised, 38 nobody has recorded), 5 stairways without a documented ramp, and the nearest documented problems"><br><sub>A place: what is documented around it</sub></td>
<td width="50%"><img src="docs/images/v3-nearby.webp" alt="Food and coffee near Broadway in Seattle, each with its mapped wheelchair access, pinned on the map"><br><sub>Nearby places with their mapped wheelchair access</sub></td>
</tr>
<tr>
<td><img src="docs/images/v3-city.webp" alt="City-zoom view of Capitol Hill: documented problems clustered into numbered circles over a faded pedestrian network"><br><sub>City zoom: where documented problems concentrate</sub></td>
<td><img src="docs/images/v3-mobile.webp" alt="Phone layout: directions in Washington, DC with the route on the map above a bottom sheet of path cards"><br><sub>On a phone</sub></td>
</tr>
</table>

---

## What it does

| | |
|---|---|
| **The map** (`/`) | AccessMap opens straight onto a full-screen map. Search a place, address or coordinates (type-ahead over a local OpenStreetMap index; worldwide search only when you ask). A place card summarises what is documented around it: crossings with step-free, raised or unrecorded curbs, stairs, the nearest entrance, and the nearest documented problems, with the full report one tap away. Click any feature for its attributes, sources and dates. Phones get a floating search and a bottom sheet. Every view is a shareable link. |
| **Directions for your needs** | Choose a start and destination and set "Your needs" once (stairs, raised curbs, barriers, steepest incline, climbing, unknowns, rough surfaces; presets are only starting points, saved on the device). AccessMap searches the pedestrian network for a path that keeps every setting, plus the classic shortest, gentle-slope and step-free paths and the multi-objective trade-offs between them, then shows a few distinct candidates in plain words: time, distance, climbing, steepest part, documented barriers and crossings nobody has recorded, with what lies along each path and an elevation chart. Planning runs in a Web Worker. Nothing is presented as accessible or safe. |
| **The accessibility divide** (`/divide`) | Seattle's 13 neighbourhood districts compared on the city's own sidewalk and curb-ramp inventory (about 46,000 sidewalk segments and 47,000 ramp records). Measures include poor condition, missing ramps, narrow sidewalks and assessment coverage, each with 95% spatial block-bootstrap intervals. The comparison describes records, not residents. |
| **Survey priorities** (`/coverage`, map detail) | About 500 sample trips per region between real places reveal which unknown crossings and streets matter most, and how much a small survey would resolve. |
| **Survey planner** (`/survey`) | A simulation: pick a budget and a strategy, and see how many held-out sample trips would become fully documented, against random choice. Strategies include exact ranking, greedy and lazy-greedy submodular coverage. |
| **How sure are we?** (map detail) | Each corner's ramp/kerb evidence classified by fixed rules: sources agree, one source, conflict, outdated, or nothing recorded. No invented confidence scores; disagreement rates come with 95% intervals. |
| **Weak links** (map detail) | Where the documented step-free network hangs on a single link, and which steps or raised kerbs cut the most network off (graph bridges and components). |
| **Live mode** | Outside the curated regions, load what OpenStreetMap documents within 600 m of any place. Normalisation runs in the browser with a parser verified against the Python pipeline. |
| **Data coverage** (`/coverage`) | Hexagon maps of how much of each region's infrastructure carries accessibility details. |
| **How it works** (`/methodology`) | Optional documentation: sources, evidence model, algorithms, cross-source agreement and cross-city prediction experiments, and the archive of the original research tools. |

### Curated regions

Small areas where independent sources overlap, so they can be checked against each other:

| Region | Sources |
|---|---|
| Amsterdam: Nieuwmarkt-Lastage, Osdorp-Midden | OpenStreetMap · Project Sidewalk · municipal PMR survey |
| Seattle: Capitol Hill & First Hill | OpenStreetMap · Project Sidewalk · SDOT curb-ramp and sidewalk inventory |
| Washington, DC: Downtown & Shaw | OpenStreetMap · Project Sidewalk · DC GIS ADA curb-ramp inventory |
| New York: Lower East Side & Chinatown | OpenStreetMap · NYC DOT pedestrian ramp survey (measured slopes, widths, curb lips) |
| Columbus: Downtown & Scioto Mile | OpenStreetMap · Project Sidewalk · City of Columbus sidewalk inventory (CC0; sidewalks, not curb ramps) |

Outside these areas, OpenStreetMap details load as you explore at street zoom (Overpass,
one tile at a time, cached on the device for 7 days; can be switched off in Map details).

Adding a region means adding an entry to `accessmap/regions.py` and running
`python -m pipeline.build_regions`.

### What v2 changed about the original findings

v2 first re-tested the original research (still available under `/research`):

- The Amsterdam "100% accuracy" model reproduces its labelling rule. A two-split tree does
  equally well, and without width and curb measurements nothing predicts the label
  (ROC-AUC 0.50 under spatial holdouts).
- US labels follow geography: location-only kNN AUC falls from 0.675 to 0.502 when whole
  states are held out.
- 1,921 Amsterdam crossings with no curb record had been counted as accessible.

Those results motivated the multi-source design: measure how much is documented, check the
sources against each other, and never fill gaps with guesses. The new experiments
(cross-source agreement and cross-city prediction of crowd-audited problems) are summarised on
`/methodology`, with full tables in
[`reports/metrics/SOURCE_EXPERIMENTS.md`](reports/metrics/SOURCE_EXPERIMENTS.md).

New experiments, all with geographic holdouts and stated decision rules:

- **X1:** how far independent sources agree on curb ramps.
- **X2:** whether street features predict crowd-audited problems in an unseen city.
  Mostly no.
- **X3:** whether undocumented kerbs can be estimated. A pre-registered rule failed,
  so no estimates are shown.

Each result shapes the product: unknowns stay unknown, and sources are shown side by side.

---

## Repository layout

```
accessmap/             Python package
  schema.py            common vocabularies, tag parsers, evidence types
  regions.py           curated study regions
  sources/             OSM (Overpass), Project Sidewalk, SDOT + DC inventories, cached HTTP
  layers.py            compact columnar layer format (shared with the web app)
  coverage.py          H3 documentation-coverage grid
  agreement.py         cross-source matching and agreement statistics
  criteria.py, pmr.py, housing.py, retrieval/, forest.py   v2.0 re-evaluation of v1
pipeline/              build_regions · run_source_experiments · build_web_data · run_experiments
tests/                 pytest (offline: synthetic data; real-data tests skip without raw data)
web/                   Next.js 16 + TypeScript + Tailwind 4 + MapLibre (static)
reports/metrics/       generated experiment results (JSON + Markdown)
notebooks/, app.py     original v1 research notebooks and Streamlit app (unchanged)
docs/v1-README.md      original team README
```

## Quick start

```bash
# Python 3.11+ (pipeline, experiments, tests)
python -m venv .venv && . .venv/Scripts/activate      # Windows; use bin/activate elsewhere
pip install -e ".[geo,dev]"
python -m pipeline.build_regions                      # fetch all sources for all regions (cached)
python -m pipeline.run_source_experiments             # cross-source agreement + cross-city prediction
pytest -q --doctest-modules accessmap tests

# Web app (Node 20+)
cd web
npm ci
npm run dev                                           # http://localhost:3000
npm test && npm run lint && npm run typecheck && npm run build
```

The committed artifacts in `web/public/data/` mean the web app runs without the Python
steps. See [DEVELOPMENT.md](DEVELOPMENT.md) for details, [docs/TOOLING.md](docs/TOOLING.md) for optional services (none set up), [ARCHITECTURE.md](ARCHITECTURE.md)
for design decisions and deployment, and [PROGRESS.md](PROGRESS.md) / [ROADMAP.md](ROADMAP.md)
for status.

The original Streamlit app still runs: `pip install -r requirements.txt && streamlit run app.py`.

## Data and licences

| Data | Source | Licence |
|---|---|---|
| OpenStreetMap (regions, live mode, gazetteer) | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors via Overpass | ODbL 1.0; derived region files are released under ODbL |
| Project Sidewalk | University of Washington Makeability Lab ([projectsidewalk.org](https://projectsidewalk.org)) | CC0 1.0 |
| Seattle sidewalks and curb ramps | City of Seattle, SDOT | Public domain (Seattle Open Data policy) |
| Washington, DC ADA curb ramps | DC GIS / Open Data DC | CC BY 4.0 |
| Amsterdam PMR network | Amsterdam Intelligence / City of Amsterdam, [Kaggle](https://www.kaggle.com/datasets/amsintelligence/network-for-persons-with-reduced-mobility) | **CC BY-NC-SA 4.0**. Derived files carry the same licence; non-commercial use only. |
| US housing & accessibility (archive) | CrowdFlower "Data for Everyone", [Kaggle re-upload](https://www.kaggle.com/datasets/peacehegemony/housing-and-accessibility) | CC0 (as listed) |
| Basemap | [OpenFreeMap](https://openfreemap.org), © OpenStreetMap contributors | ODbL (data) |

Each region keeps one file per source, so licences stay separable. See
[`web/public/data/LICENSE.md`](web/public/data/LICENSE.md). **The repository's own source
code has no licence file yet.** Choosing one is a decision for the original team and the fork
owner, so none has been added.

## Limitations

AccessMap describes documentation. It is not a navigation aid, does not recommend routes,
and does not certify that any place is accessible. All sources are snapshots: OSM is
volunteer-mapped and unverified, crowd labels reflect the date of the imagery, and city
records carry assessment dates (DC's inventory is from 2016). Curated regions are small and
not representative of their cities. See `/methodology` for details.

## Acknowledgments

Built on the work of AI4ALL Ignite Group 13A and the AI4ALL program. Data from OpenStreetMap
contributors, Project Sidewalk (Saha et al., CHI 2019), the City of Seattle, the Government of
the District of Columbia, the City of Amsterdam (Amsterdam Intelligence) and
CrowdFlower/Figure Eight. Methods: Breiman (2001), Robertson & Zaragoza (2009, BM25),
Cormack et al. (2009, RRF), Uber H3, Warner et al. (2024, ModernBERT). Typeface: Atkinson
Hyperlegible (Braille Institute).
