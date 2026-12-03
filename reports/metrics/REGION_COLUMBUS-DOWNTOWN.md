# Region: columbus-downtown (Downtown & Scioto Mile, Columbus, OH)

Added 2026-12-02. All numbers below come from the generated files
(`web/public/data/regions/index.json`, `regions/columbus-downtown/*.json`,
`web/public/data/{graphs,evidence,survey,network}.json`) or from a one-off cross-check
run on the same cached inputs (method given with each number). Nothing is estimated by hand.

- **Bounding box (W, S, E, N):** -83.0090, 39.9535, -82.9880, 39.9730 (about 1.8 km × 2.2 km, 3.9 km²)
- **Covers:** the downtown grid from the Scioto River to I-71 and from I-70 to the
  North Market / Arena District; Capitol Square, Columbus Commons, the Scioto Mile riverfront,
  the Broad, Town and Rich Street bridges and the west bank (COSI, National Veterans Memorial
  and Museum).

## Why Columbus

Public Project Sidewalk deployments were listed from the Project Sidewalk `cities` API
(47 public deployments, 35 in the US). For the candidate US cities, open municipal curb-ramp
or sidewalk inventories were searched in the ArcGIS Online / ArcGIS Hub catalogues, the
Socrata catalogue and the WPRDC (Pittsburgh) CKAN catalogue.

| City | Project Sidewalk near a dense core | Municipal inventory found | Licence | Decision |
|---|---|---|---|---|
| **Columbus, OH** | "Downtown" neighbourhood 100% audited, 15,925 labels | City sidewalk inventory ("Central Ohio Sidewalks", City of Columbus GIS) | **CC0 1.0** stated on the city's item page | **chosen** |
| Pittsburgh, PA | Central Business District 67% audited, Shadyside 98% | No city ramp/sidewalk inventory on WPRDC; SPC "Curb Ramps" layer has no licence; City Steps (CC BY) is steps only | unclear for ramps | rejected (licence) |
| Tucson, AZ | deployment exists | City "Pedestrian Sidewalk Ramps (2015)", very detailed | only an "as is" disclaimer, no licence | rejected (licence unclear) |
| Gainesville, FL | deployment exists | City "CurbRamp" (Public Works) | disclaimer only ("informational purposes") | rejected (licence unclear) |
| Richmond, VA | deployment exists | City ramp layers | none / "Internal Use Only" | rejected |
| Chicago, IL | large deployment | only regional (CMAP) or third-party layers | none stated | rejected |

Columbus is the only candidate found with both an audited Project Sidewalk core and a
municipal layer under an explicit open licence. Its limitation: the city inventory records
**sidewalks, not curb ramps** (the crosswalk layer references ramp IDs, but no public ramp
layer was found), so curb-ramp evidence here is OSM vs Project Sidewalk only, like Amsterdam.
Terrain is flatter than Seattle or Pittsburgh (elevation 213–242 m in the box), but the
riverbank, bridges, steps down to the Scioto Mile, highway edges and 5.9 km of brick sidewalks
make path comparison non-trivial.

## Sources, licences and fetch times

One file per source; nothing is merged.

| File | Source | Licence / attribution | Fetched (UTC) |
|---|---|---|---|
| `osm_paths.json`, `osm_points.json`, `gazetteer.json`, `graph.json` (topology) | OpenStreetMap via Overpass | ODbL 1.0, © OpenStreetMap contributors | 2026-12-02 16:13 (OSM base 2026-12-02T16:11:22Z) |
| `ps_labels.json`, `ps_streets.json` | Project Sidewalk, `sidewalk-columbus.cs.washington.edu` v3 API (label clusters, streets) | CC0 1.0; Project Sidewalk, Saha et al., CHI 2019. Pseudonymous user IDs dropped by the existing client | 2026-12-02 16:13 |
| `sidewalks.json` | City of Columbus GIS, "Central Ohio Sidewalks" (`maps2.columbus.gov/.../RegionalLayers/MapServer/3`; item d6ef1501f4944c868da7d361862f1124) | CC0 1.0 per the item's licence field; attribution recorded: City of Columbus GIS; digitised for MORPC by TranSystems | 2026-12-02 16:13 |
| `graph.json` (elevation) | USGS 3DEP 1 m bare-earth DEM (3DEPElevation ImageServer), AWS Terrain Tiles as fallback | US public domain / AWS open data | 2026-12-02 |

All requests went through `accessmap.sources.net.fetch_json` (cached, sequential, generic
User-Agent); 3DEP tiles through the module's own cached fetcher.

## Key counts (from `index.json`)

| | Columbus | Seattle | DC | NYC | Amsterdam C. | Amsterdam O. |
|---|---|---|---|---|---|---|
| Area (km²) | 3.86 | 5.19 | 5.75 | 1.90 | 2.52 | 3.16 |
| OSM crossing units | 741 | 2,447 | 2,392 | 922 | 311 | 310 |
| … with kerb information | 344 (46.4%) | 1,800 (73.6%) | 1,799 (75.2%) | 520 (56.4%) | 107 (34.4%) | 5 (1.6%) |
| … step-free / raised | 329 / 0 | 1,515 / 278 | 1,776 / 9 | 445 / 28 | 92 / 12 | 5 / 0 |
| OSM kerb nodes | 60 | 2,870 | 2,586 | 811 | 143 | 1 |
| Project Sidewalk labels | 4,996 | 4,628 | 5,527 | – | 186 | 1,070 |
| … validated "agreed" | 3,278 | 3,943 | 972 | – | 122 | 880 |
| Audited PS streets | 312 | 855 | 902 | – | 77 | 280 |
| Inventory records | 2,525 sidewalk segments | 2,420 ramps + 1,864 sidewalks | 2,473 ramps | 1,335 ramps | – (PMR) | – (PMR) |
| OSM index (coverage) | 0.222 | 0.641 | 0.482 | 0.455 | 0.523 | 0.213 |
| Graph nodes / edges | 4,524 / 6,072 | 8,844 / 11,059 | 8,596 / 10,894 | 3,173 / 4,072 | 3,053 / 3,651 | 2,701 / 3,767 |

Project Sidewalk label types in the box: CurbRamp 2,049, Obstacle 1,022, SurfaceProblem 589,
NoSidewalk 424, Signal 366, Crosswalk 299, NoCurbRamp 149, Occlusion 90, Other 8. Validation:
3,278 agreed, 193 disputed, 1,525 unvalidated. Image capture years: mostly 2019 (1,939) and
2020 (954); 2017–2022 cover 4,645 of 4,996 labels; labelling ran 2019–2026.

City inventory in the box (existing sidewalks only): 2,525 segments, 84.1 km of line.
Condition: good 2,115, fair 140, poor 25, very good 9, excellent 1, not recorded 235.
Surface: concrete 2,179, brick 319, asphalt 4, gravel 1, not recorded 22. A further 187
segments (13.0 km) are recorded as *missing sidewalk*; they are not shipped as a layer
(the map would draw them as sidewalks) and are used only in the cross-check below.

## Pipeline results

- **Elevation:** USGS 3DEP 1 m was adopted by the existing decision rule (MAE of mean absolute
  grade vs Project Sidewalk 0.09 percentage points vs 0.13 for Terrain Tiles; n = 299 audited
  streets ≥ 30 m; Pearson 0.981). 826 of 56,410 samples (1.5%) used the Terrain Tiles fallback.
  Grade histogram (km): <2% 140.0, 2–5% 24.7, 5–8% 2.0, 8–12% 0.8, >12% 0.7.
- **Connectivity:** largest component 97.9% of the graph before and after connectors; 30
  crossing connectors added. On the step-free network 9 components, largest 99.4%.
- **Evidence status** (curb ramps, 10 m corners): 2,245 locations — agreeing 31, single 1,797,
  outdated 316, unknown 101, conflicting 0. Single-source locations are almost all Project
  Sidewalk (2,108 vs 5 OSM). Of 31 corners with both OSM and Project Sidewalk, none disagree
  (0/31, 95% CI 0–11.0%). Columbus is not in the pooled rates because OSM states only one class
  here (no raised kerbs).
- **Disagreements:** not built — `build_disagreements` needs a city curb-ramp inventory.
- **Survey priorities:** 493 of 500 sampled step-free trips routed; 312 depend on unknowns;
  resolved share 0.367 at baseline, 0.463 after 10 surveys (simulation).
- **Survey experiment:** test f@10 greedy_f 0.440 vs random 0.387 [0.376, 0.403] (simulation).

## Cross-checks between sources (one-off, method stated)

Distances were measured in a local equirectangular projection; lines were sampled every ~5 m.

1. **City sidewalks vs OSM walkways** (OSM kinds sidewalk/footway/path): 85.3% of city
   sidewalk length lies within 10 m of an OSM walkway (87.2% within 15 m); 68.6% of OSM
   walkway length lies within 10 m of a city sidewalk (71.5% within 15 m). The OSM surplus
   includes park and riverfront paths that are not street sidewalks (OSM walkways 116.3 km vs
   city 84.1 km in the box).
2. **Project Sidewalk "NoSidewalk" vs city "missing sidewalk"**: of 424 NoSidewalk labels,
   261 are within 10 m of a city missing-sidewalk segment and 164 within 10 m of a city
   existing-sidewalk segment (the two sets overlap where both kinds of segment run close
   together, e.g. opposite sides of a narrow street).
3. **Brick sidewalks and Project Sidewalk surface problems**: of 589 SurfaceProblem labels,
   92 are within 10 m of a brick segment (5.9 km of brick) and 525 within 10 m of another
   surface (76.7 km). Counts overlap and are descriptive only; no causal claim.

## Quality and matching issues found

- **OSM kerb nodes are sparse** (60 in the box). OSM kerb information mostly comes from
  crossing-node tags, so only 31 corners could be matched to Project Sidewalk; most curb-ramp
  evidence is single-source Project Sidewalk.
- **No raised kerbs in OSM** here, so OSM is a one-class source for the pooled rates.
- **City inventory has no assessment dates:** `LASTUPDATE` is 2026 for every record (a bulk
  edit) and `CREATED` is empty for most records; `assessed` is left empty. The publisher
  states the segments were digitised for planning and **not field-verified**.
- **Width is a class** (`<4'`, `4'`, `5-7'`, `8+'`, a few free-text feet); it is kept in the
  description and `width_m` is left empty. `ACT_WIDTH` has no documented unit and contradicts
  the class on some records (e.g. 40 with class 5–7 ft), so it is not used.
- **"Very Good" condition** (9 segments) was added to the condition vocabulary as `very_good`
  (appended, so earlier layer files decode unchanged). The web legend/colour expression and
  `CONDITION_TEXT` do not list it yet, so those segments currently draw as "not assessed".
- **Copyright text** on the service names MORPC and TranSystems, while the city's item page
  states CC0. We follow the item page; the owner may want to confirm with the city.
- **Routing check:** "North Market → Capitol Square" has no step-free route on the graph: the
  Capitol Square point (-82.99911, 39.96131) snaps to a node whose only edge is a steps segment
  (Python `routing.snap`, same rule as the web). The shortest route exists (1,433 m, 1 steps
  segment). Snapping to the nearest node regardless of profile is a general limitation, not
  specific to Columbus.

## Limitations

- Project Sidewalk imagery is mostly 2019–2020; 316 locations are "outdated" under the
  2018 stale-year rule.
- The city layer cannot confirm or contradict curb ramps; it only adds sidewalk presence,
  condition and surface.
- Columbus is flatter than Seattle; grades above 8% total 1.5 km of the 179 km graph.
- The OSM index (0.222) is the mean of three shares: crossings with kerb information
  (330/707 in the coverage grid), path length with a surface tag (18.0 of 96.3 km) and named
  places with wheelchair information (9/688). It measures tagging, not whether sidewalks exist.
