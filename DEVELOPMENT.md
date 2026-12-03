# Development

## Prerequisites

- Python 3.11+ (developed on 3.13)
- Node.js 20+ (developed on 24) and npm
- ~1 GB disk for the optional ModernBERT model (`semantic` extra, experiments only)

## Python: pipeline, experiments, tests

```bash
python -m venv .venv
. .venv/Scripts/activate              # Windows (Git Bash); `source .venv/bin/activate` elsewhere
pip install -e ".[geo,dev]"            # core + GeoPandas + pytest/ruff/mypy
pip install -e ".[semantic]"           # optional: ModernBERT + FAISS for R1 experiments

python -m pipeline.build_regions       # all sources for all curated regions -> web/public/data/regions/**
                                       #   (HTTP responses cached in data/raw/cache/, git-ignored;
                                       #    --refresh re-downloads OSM, --only <region-id> builds one)
python -m pipeline.run_source_experiments  # X1 cross-source agreement, X2 cross-city prediction
                                       #   -> reports/metrics/source_experiments.json, web/public/data/findings.json
python -m pipeline.build_graphs        # pedestrian graphs + DEM grades -> regions/<id>/graph.json
python -m pipeline.build_survey        # survey priorities -> regions/<id>/survey*.json (needs graphs)
python -m pipeline.build_divide        # Seattle neighbourhood comparison -> data/divide/seattle.json
python -m pipeline.build_disagreements # corners where sources contradict -> regions/<id>/disagreements.json
python -m pipeline.fetch_data          # data/raw/accessibility_dataset.gpkg (sha256-checked)
python -m pipeline.build_web_data      # web/public/data/** + web/src/lib/__fixtures__/**
python -m pipeline.run_experiments     # ~15 min on CPU; --no-semantic skips ModernBERT (much faster)
                                       # (re-run bootstrap_ci afterwards: it merges into research.json)
python -m pipeline.bootstrap_ci        # ~7 min; 95% CIs, merged into research.json
python -m pipeline.render_preview      # web/public/images/nieuwmarkt-v2.png

pytest                                  # tests needing the raw GeoPackage skip if it is absent
ruff check accessmap pipeline tests && ruff format --check accessmap pipeline tests
```

`build_web_data` is deterministic: re-running it without changes should produce no diff.
Commit regenerated artifacts together with the code that changed them.

## Web app

```bash
cd web
npm ci
npm run dev          # copies the MapLibre worker, then starts Next.js on :3000
npm test             # Vitest (unit + cross-language parity)
npm run test:e2e     # Playwright smoke + axe accessibility checks (starts its own server)
npm run lint
npm run typecheck
npm run build        # production build; all routes should be static (○)
```

### Windows note: run Vitest from an upper-case drive path
If the shell's working directory starts with a lower-case drive letter (`c:\...`, the VS
Code default), Vitest loads two copies of itself and every suite fails with
`Cannot read properties of undefined (reading 'config')`. Run it from `C:\...`
(e.g. `Set-Location C:\Users\...\web` in PowerShell). This is an environment quirk, not
a code problem; CI on Linux is unaffected.

## Where logic lives (keep these in sync)

| Concern | Python (reference) | TypeScript | Parity check |
|---|---|---|---|
| Criteria | `accessmap/criteria.py` | `web/src/lib/criteria.ts`, `map-style.ts` | `parity.test.ts`, `map-style.test.ts`, `data.test.ts` |
| Address normalisation | `accessmap/retrieval/normalization.json` (edit here only) | copied to `web/src/lib/generated/` | `parity.test.ts` |
| Trigram / BM25 | `accessmap/retrieval/lexical.py` | `web/src/lib/search.ts` | `parity.test.ts` |
| Legacy RF | `accessmap/forest.py` | `web/src/lib/forest.ts` | `test_forest_export.py`, `parity.test.ts` |
| Layer format | `accessmap/layers.py` | `web/src/lib/layers.ts` | `test_sources.py`, `explore.test.ts` (`layer_parity.json`) |
| OSM normalisation + crossing units | `accessmap/schema.py`, `accessmap/sources/osm.py` | `web/src/lib/osm-live.ts` (live mode) | `osm-live.test.ts` (`osm_parse_parity.json`, real Overpass data) |
| Vocabularies / evidence types | `accessmap/schema.py` | `web/src/lib/generated/schema.json` (generated) | — |

After changing any of these, re-run `python -m pipeline.build_web_data` (criteria, search,
forest) or `python -m pipeline.build_regions` (layers, OSM parser) to refresh the fixtures,
then both test suites.

## Adding a region or source
1. Add a `Region` to `accessmap/regions.py` (keep it to a few km² where sources overlap).
2. If the city has an inventory, add a normaliser in `accessmap/sources/` that maps it into
   the schema vocabularies (`accessmap/schema.py`, `inventories.CONDITIONS`), keeps
   assessment dates, and drops removed/planned assets.
3. Add its licence to `SOURCES` in `pipeline/build_regions.py` and `web/public/data/LICENSE.md`.
4. `python -m pipeline.build_regions --only <id>`; check `/coverage` and `/explore`.

## External services etiquette
Pipeline requests go through `accessmap.sources.net.fetch_json`: on-disk cache, ≥1.5 s
between requests per host, exponential backoff honouring `Retry-After`, a generic
User-Agent, and no personal details. The browser calls Nominatim and Overpass only on an
explicit user action.

## Conventions

- Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Never hard-code a statistic in the UI; read it from `summary.json` / `research.json`.
- Status colours (`meets` blue, `fails` orange, `unknown` grey) are reserved for criteria
  status and always paired with an icon or pattern.
- Raw data never enters git (`data/raw/` is ignored). Derived Amsterdam data keeps its
  CC BY-NC-SA 4.0 notice.
