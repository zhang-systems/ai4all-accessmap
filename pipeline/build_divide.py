"""Neighbourhood comparison ("the accessibility divide") for Seattle.

Usage::

    python -m pipeline.build_divide

Downloads (cached) the SDOT sidewalk and curb-ramp inventories citywide and the
13 neighbourhood districts, and writes ``web/public/data/divide/seattle.json``.
See ``accessmap/divide.py`` for the method.
"""

from __future__ import annotations

import sys
import time

from accessmap import divide as D
from accessmap import paths
from pipeline.build_web_data import write_json

METRICS = {
    "poor_sidewalk_share": {
        "label": "Sidewalk in poor condition",
        "unit": "share of assessed sidewalk length",
        "explain": "Length of sidewalk the city rated poor or very poor, out of all sidewalk length with a condition rating.",
    },
    "missing_ramp_share": {
        "label": "Corners without a curb ramp",
        "unit": "share of recorded corners",
        "explain": "Corners the city recorded as having no ramp, out of all corners in the ramp inventory.",
    },
    "poor_ramp_share": {
        "label": "Curb ramps in poor condition",
        "unit": "share of assessed ramps",
        "explain": "Existing ramps rated poor, out of ramps with a condition rating.",
    },
    "narrow_sidewalk_share": {
        "label": "Sidewalk narrower than 4 ft",
        "unit": "share of sidewalk length with a recorded width",
        "explain": "Sidewalk length under 48 inches wide, out of sidewalk length with a plausible recorded width.",
    },
    "assessed_sidewalk_share": {
        "label": "Sidewalk with a condition rating",
        "unit": "share of sidewalk length",
        "explain": "How much of the district's sidewalk the inventory has rated at all. Low values mean the other measures rest on less data.",
    },
}


def main() -> int:
    t0 = time.time()
    districts = D.fetch_districts()
    res = D.analyse(districts, D.fetch_sidewalks(), D.fetch_ramps())
    from shapely.geometry import mapping, shape

    shapes = {
        d["properties"]["NEIGHDIST"]: shape(d["geometry"]).simplify(0.0006, preserve_topology=True)
        for d in districts
    }
    for d in res["districts"]:
        g = mapping(shapes[d["name"]])
        polys = [g["coordinates"]] if g["type"] == "Polygon" else list(g["coordinates"])
        d["rings"] = [[[round(x, 5), round(y, 5)] for x, y in poly[0]] for poly in polys]
    out = {
        "format": "accessmap-divide/1",
        "city": "Seattle",
        "generated_at": time.strftime("%Y-%m-%d", time.gmtime()),
        "method": D.__doc__.strip(),
        "block_m": D.BLOCK_M,
        "n_boot": D.N_BOOT,
        "metrics": METRICS,
        "sources": {
            "inventory": {
                "name": "Seattle Department of Transportation asset inventory (sidewalks, curb ramps)",
                "licence": "Public domain (Seattle Open Data policy)",
                "url": "https://data-seattlecitygis.opendata.arcgis.com",
            },
            "districts": {
                "name": "City of Seattle Community Reporting Areas, dissolved to 13 neighbourhood districts",
                "licence": "Public domain (Seattle Open Data policy)",
                "url": "https://data-seattlecitygis.opendata.arcgis.com",
            },
        },
        **res,
    }
    write_json(paths.WEB_DATA / "divide" / "seattle.json", out)
    print(f"  {len(res['districts'])} districts, {res['records']} ({time.time() - t0:.0f} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
