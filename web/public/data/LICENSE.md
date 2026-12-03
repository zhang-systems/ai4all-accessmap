# Data licences for files in this directory

## `amsterdam/` — CC BY-NC-SA 4.0

Derived from **"Network for Persons With Reduced Mobility"** by Amsterdam
Intelligence (City of Amsterdam), published on Kaggle
(`amsintelligence/network-for-persons-with-reduced-mobility`) under the
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
licence.

Changes made by AccessMap: exact duplicates removed (attributes + geometry),
line geometry simplified with a 0.2 m tolerance, reprojected from EPSG:28992
to EPSG:4326, columns renamed and compacted, and the legacy model's
probability and the v1 label added. These derived files are shared under the
same CC BY-NC-SA 4.0 licence. Non-commercial use only.

`summary.json` (Amsterdam section), `models/rf_pmr.json` and
`research.json` contain statistics and a model computed from this data and
are shared under the same terms.

## `us/` — CC0 1.0

Derived from **"Housing and Wheelchair Accessibility"** (CrowdFlower / Figure
Eight "Data for Everyone"), re-published on Kaggle
(`peacehegemony/housing-and-accessibility`) with a CC0 public-domain
dedication. The 768-dimensional ModernBERT embeddings were reduced to
precomputed nearest-neighbour lists.

## `regions/` — one licence per source file

Each region folder (`regions/<id>/`) holds one file per source. Every file's
`source` field names its licence. Files from different sources are never
merged, so each can be reused under its own terms.

| File | Source | Licence |
|---|---|---|
| `osm_paths.json`, `osm_points.json`, `gazetteer.json` | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). These are Derivative Databases, released under ODbL. |
| `ps_labels.json`, `ps_streets.json` | [Project Sidewalk](https://projectsidewalk.org), University of Washington Makeability Lab (Saha et al., CHI 2019) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Pseudonymous user IDs are removed. |
| `seattle-*/ramps.json`, `seattle-*/sidewalks.json` | City of Seattle, SDOT asset inventory | Public domain under the Seattle Open Data policy |
| `washington-dc-*/ramps.json` | Government of the District of Columbia, DC GIS (ADA curb ramps, inspected 2016) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `columbus-*/sidewalks.json` | City of Columbus GIS, "Central Ohio Sidewalks" (digitised for MORPC by TranSystems; not field-verified) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) as stated on the [city's item page](https://www.arcgis.com/home/item.html?id=d6ef1501f4944c868da7d361862f1124) |
| `coverage.json`, `index.json` | AccessMap statistics computed from the files above | Same terms as the most restrictive input in that region (ODbL; CC BY-NC-SA 4.0 for Amsterdam PMR coverage counts) |

Changes made by AccessMap:

- OSM tags are normalised into a common schema (`accessmap/schema.py`), and crossing kerb evidence is combined into crossing units.
- Inventory and audit records are filtered to the region's bounding box. Removed and planned assets are dropped.
- Coordinates are quantised to 10⁻⁶°.
