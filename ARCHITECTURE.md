# Architecture

## Goals that shaped the design

1. **Honest results.** Every number in the UI must trace back to code that can be re-run.
2. **Free, low-maintenance hosting.** Vercel Hobby for the frontend; no paid inference service.
3. **One source of truth.** Python defines the criteria, normalisation, retrieval and model;
   anything re-implemented in the browser is tested against Python outputs.
4. **Preserve v1.** The notebooks, reports, model artifacts and Streamlit app stay untouched.

## Overview

```
                        ┌──────────────────────────── Python (source of truth) ────────────────────────────┐
 Kaggle (CC BY-NC-SA) ─▶│ pipeline.fetch_data ─▶ data/raw/*.gpkg (sha256-verified, git-ignored)            │
 data/processed (v1) ──▶│ accessmap.{pmr,housing,criteria,retrieval,forest,evaluation}                     │
 data/models (v1)  ────▶│ pipeline.build_web_data ─▶ web/public/data/**  +  web/src/lib/__fixtures__/**     │
                        │ pipeline.run_experiments ─▶ reports/metrics/*  +  web/public/data/research.json   │
                        └──────────────────────────────────────────────────────────────────────────────────┘
                                                     │ static JSON (~1.2 MB gzipped total)
                                                     ▼
                        ┌──────────────────────────── Next.js (static) ────────────────────────────────────┐
                        │ Server components render pages from summary.json / research.json at build time   │
                        │ Client components: MapLibre maps, criteria engine, search engine, RF evaluator    │
                        └──────────────────────────────────────────────────────────────────────────────────┘
```

All routes prerender as static HTML (`○` in `next build`). There is no runtime server
code, database, or authentication.

## Multi-source platform (v2 product)

```
 Overpass (ODbL) ─────────┐
 Project Sidewalk (CC0) ──┤  accessmap.sources.*  ──▶ accessmap.schema (common vocabularies,
 SDOT ArcGIS (PD) ────────┤  (net.fetch_json: disk     evidence types, tag parsers)
 DC GIS ArcGIS (CC BY) ───┤   cache, backoff, 1.5 s        │
 PMR GeoPackage (NC-SA) ──┘   per host)                     ▼
                                     crossing units · H3 coverage · gazetteer · agreement (X1/X2)
                                                            │
                         pipeline.build_regions ─▶ web/public/data/regions/<id>/<source>.json
                                                   (accessmap-layer/1, one file per source+licence)
                                                            │
                     ┌──────────────────── browser ─────────▼────────────────────────────────┐
                     │ layers.ts decode → MapLibre GeoJSON sources (styles + legends from     │
                     │ explore-layers.ts) · analysis.ts (radius summaries, comparison) ·      │
                     │ location-search.ts (coords → gazetteer → Nominatim on demand) ·        │
                     │ osm-live.ts (Overpass on demand → same normaliser → same layers)       │
                     └────────────────────────────────────────────────────────────────────────┘
```

Decisions:

- **Regions are small and curated.** A few km² where independent sources overlap, so they can
  be validated against each other. Live mode covers everywhere else with OSM only. That keeps
  the static bundle small: about 1–2.5 MB raw per region, loaded only when the region is opened.
- **One file per source per region.** Licences (ODbL, CC0, CC BY, public domain, CC BY-NC-SA)
  stay separable, and attribution is exact.
- **Columnar layer format** (`accessmap-layer/1`). Enums become indices, numbers become scaled
  integers, and coordinates become microdegrees (delta-encoded for lines). One generic decoder
  replaces per-dataset parsers, and Python decodes the same files for parity tests.
- **Crossing units** turn OSM's several kerb-tagging conventions into one status per crossing.
  The raw kerbs remain available.
- **No server.** Analysis over a region (≤10k features) is a linear scan taking milliseconds,
  and the gazetteer index is split (global names, plus addresses per region) to keep
  indexing off the critical path. A tile server or API is warranted only when regions grow to
  whole cities.
- **When to add a backend:** city-scale coverage (vector tiles, e.g. PMTiles built by the
  pipeline), scheduled source refreshes, or server-side geocoding beyond Nominatim's policy.

## Key decisions

### Static-first instead of a FastAPI inference service
The workloads are small: 72k segments, 6.4k addresses, a 6,660-node forest. Running them in
the browser is faster than a network round-trip and costs nothing to host.

| Concern | Decision |
|---|---|
| Criteria on 72k segments | Evaluated as **MapLibre style expressions** (`web/src/lib/map-style.ts`), so threshold changes restyle without re-uploading geometry. Summaries use the TS criteria engine. Both are tested against Python on a 280-case fixture × 5 criteria sets. |
| Legacy Random Forest | Exported to JSON (`accessmap/forest.py`, 173 kB / 29 kB gz) and evaluated in TS with float32 input rounding, matching `predict_proba` to 1e-5 on 500 fixture rows. Avoids shipping scikit-learn (and its version-pinned pickles) to production. |
| Address search | Trigram TF-IDF + BM25 with reciprocal-rank fusion, implemented in both languages from a shared JSON normalisation table. Chosen by experiment R1: ModernBERT is no more accurate for lookup and needs a ~600 MB model. |
| ModernBERT neighbours | Precomputed (12 per address) from the committed v1 embeddings; the 19.7 MB embedding matrix never ships to the browser. |

**When a backend would be justified:** free-text *semantic* queries (encoding new text with
ModernBERT), or datasets too large for the client. Neither is needed today, and R1/R2 show
semantic search adds no accuracy for this corpus. If one is added, it should be a separate
FastAPI service on a container host (Hugging Face Spaces, Fly.io, Render free tiers), with the
frontend treating it as an optional enhancement, not as a Vercel Python function: torch +
sentence-transformers exceed Vercel's function size limits.

### Data encoding
- `segments.json`: columnar attributes plus delta-encoded integer microdegree coordinates
  (4.3 MB raw, **565 kB gzipped**). Geometry is simplified at 0.2 m in RD New before reprojection.
- `addresses.json`: columnar records plus neighbour lists (2.7 MB raw, 645 kB gzipped).
- Static files are served with long-lived caching (see `web/vercel.json`).

### Three-state criteria
`meets / fails / unknown` replaces the v1 binary label. "Unknown" arises when a required
measurement is missing (e.g. crossings without curb data) or excluded by the width-evidence
setting. Presets are tied to citable sources (v1 notebook rule; Amsterdam route-planner README).

### Map stack
MapLibre GL JS 6 with OpenFreeMap's Positron style (no API key, OSM attribution). The style
JSON is fetched with a timeout; if it fails, maps fall back to a plain background and keep
working. MapLibre's module worker is copied into `public/vendor/` by `scripts/copy-maplibre-worker.mjs`
(Turbopack cannot resolve the worker URL that maplibre-gl's ESM build constructs).

### Next.js 16 specifics
`cacheComponents` + `partialPrefetching` are enabled (scaffold defaults). Interactive pages
render a static shell; components that need data fetch it on the client and read URL state
only after data loads, so no `useSearchParams` Suspense boundaries are needed.

## Accessibility

- Status is never colour-only: icons (✓ / ⚠ / dashed ?), labels, and on the map line weight
  (fails thicker) and dash pattern (unknown dashed). Palette validated for CVD separation
  (ΔE ≥ 17 deutan).
- The map has a keyboard/screen-reader alternative: a sortable, paginated table with the same
  filters; selecting a row opens the same detail panel (focus moves to it).
- Global high-visibility focus ring, skip link, `prefers-reduced-motion` honoured (map
  animations, skeleton shimmer), live regions for result counts and summaries.
- Typeface: Atkinson Hyperlegible Next / Mono.

## Deployment (Vercel) — prepared, not deployed

| Item | Status |
|---|---|
| Framework | Next.js, root directory `web/`, build `npm run build` (runs the worker copy via `prebuild`) |
| Runtime | No serverless functions: every route is static |
| Environment variables | None required |
| Data size | ~17.8 MB raw JSON in `public/data` (~3.3 MB gzipped); each page loads only its region's files, lazily |
| Third-party calls from the browser | OpenFreeMap basemap tiles, AWS Terrain Tiles (journeys), Nominatim (explicit worldwide search only), Overpass (explicit live mode only). All free and keyless, with usage policies respected. No API keys are shipped |
| Node | `engines.node >= 20` in `web/package.json` |
| Cold starts / timeouts | Not applicable (static) |
| Costs | Vercel Hobby (free) is sufficient; the Hobby plan is non-commercial, which matches the CC BY-NC-SA licence of the Amsterdam data |
| Python | Not needed at deploy time; artifacts are committed |

Pre-deploy checklist: `npm ci && npm run lint && npm run typecheck && npm test && npm run build`
(all routes `○` static), `npm run test:e2e` against `next start`, and check that `public/vendor/`
is produced by `prebuild` (it is git-ignored).

Steps (when approved): import the GitHub repo in Vercel → set **Root Directory = `web`** →
deploy the `feature/accessmap-v2` branch as a preview first. Production deployment should
wait for an explicit decision.

The v1 Streamlit app is unaffected and still deploys from `app.py` + `requirements.txt`.
