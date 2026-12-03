"""Write the "sources disagree" layer for regions with a city ramp inventory.

Usage::

    python -m pipeline.build_disagreements

For each region with SDOT or DC GIS ramps, links city records, OpenStreetMap
kerbs and Project Sidewalk ramp labels into corners with mutual-nearest-neighbour
matching (see ``accessmap/disagreement.py``), keeps only unambiguous corners, and
writes ``regions/<id>/disagreements.json`` (a layer file). Matching statistics
and the radius sensitivity are stored in ``regions/index.json`` under
``counts.disagreements``.
"""

from __future__ import annotations

import json
import sys
from collections import Counter

from accessmap import agreement as A
from accessmap import disagreement as D
from accessmap import layers as L
from accessmap import paths, regions
from accessmap.sources import inventories as inv
from pipeline.build_web_data import write_json
from pipeline.run_source_experiments import (
    OSM_RAMP,
    PS_RAMP,
    _in,
    _items,
    osm_kerbs,
    ps_ramp_labels,
)

RADIUS = 10.0
RADII = (5.0, 10.0, 15.0, 20.0)
CLASSES = ["ramp", "no_ramp"]
FIELDS = [
    L.enum("city", CLASSES),
    L.enum("osm", CLASSES),
    L.enum("crowd", CLASSES),
    L.string("pattern"),
    L.number("diameter_m", 10),
    L.string("city_assessed"),
    L.string("crowd_image_date"),
    L.string("crowd_validation"),
    L.string("osm_ref"),
]


def sources_for(region: regions.Region):
    inv_name = next(s for s in ("sdot", "dcgis", "nycdot") if s in region.sources)
    ramps = {"sdot": inv.sdot_ramps, "dcgis": inv.dc_ramps, "nycdot": inv.nyc_ramps}[inv_name](
        region
    )
    ramps = [r for r in ramps if _in(r["lon"], r["lat"], region.bbox)]
    kerbs = osm_kerbs(region)
    labs = ps_ramp_labels(region, agreed_only=False) if region.project_sidewalk else []
    lat0 = region.center[1]
    src = {
        "city": _items(
            "city",
            ramps,
            ["ramp" if r["presence"] == "present" else "no_ramp" for r in ramps],
            lat0,
        ),
        "osm": _items(
            "osm", kerbs, [OSM_RAMP.get(A.osm_kerb_class(k["kerb"])) for k in kerbs], lat0
        ),
        "crowd": _items("crowd", labs, [PS_RAMP[x["label_type"]] for x in labs], lat0),
    }
    return inv_name, src


def build(region: regions.Region) -> dict:
    inv_name, src = sources_for(region)
    corners = D.corners(src, radius=RADIUS)
    recs, patterns = [], Counter()
    for c in corners:
        if c["status"] != "ok":
            patterns[f"ambiguous: {c['status']}"] += 1
            continue
        m = c["members"]
        if D.classify(m, src) != "disagree":
            patterns["agree"] += 1
            continue
        stated = {n: src[n]["label"][i] for n, i in m.items()}
        pattern = (
            "+".join(sorted(n for n, lab in stated.items() if lab == "no_ramp")) + " say no ramp"
        )
        patterns[pattern] += 1
        city = src["city"]["recs"][m["city"]] if "city" in m else None
        crowd = src["crowd"]["recs"][m["crowd"]] if "crowd" in m else None
        kerb = src["osm"]["recs"][m["osm"]] if "osm" in m else None
        recs.append(
            {
                "lon": sum(src[n]["recs"][i]["lon"] for n, i in m.items()) / len(m),
                "lat": sum(src[n]["recs"][i]["lat"] for n, i in m.items()) / len(m),
                "city": stated.get("city"),
                "osm": stated.get("osm"),
                "crowd": stated.get("crowd"),
                "pattern": pattern,
                "diameter_m": c["diameter"],
                "city_assessed": city and city.get("assessed"),
                "crowd_image_date": crowd and crowd.get("image_date"),
                "crowd_validation": crowd
                and f"{crowd['validation']} ({crowd['agree']} agree, {crowd['disagree']} disagree)",
                "osm_ref": kerb and kerb.get("osm"),
            }
        )
    source = {
        "id": "accessmap",
        "name": "AccessMap cross-source comparison (city inventory, OpenStreetMap, Project Sidewalk)",
        "evidence": "derived",
        "method": "accessmap/disagreement.py (mutual nearest neighbours, ambiguous corners excluded)",
        "inputs": [inv_name, "osm", *(["project_sidewalk"] if region.project_sidewalk else [])],
        "radius_m": RADIUS,
    }
    write_json(
        paths.WEB_DATA / "regions" / region.id / "disagreements.json",
        L.encode_layer("disagreements", recs, FIELDS, "point", source),
    )
    ok = sum(c["status"] == "ok" for c in corners)
    return {
        "radius_m": RADIUS,
        "corners_compared": ok,
        "ambiguous": len(corners) - ok,
        "disagreements": len(recs),
        "patterns": dict(patterns),
        "sensitivity": D.sensitivity(src, radii=RADII, reference=RADIUS),
    }


def main() -> int:
    index_path = paths.WEB_DATA / "regions" / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    for region in regions.REGIONS:
        if not ({"sdot", "dcgis", "nycdot"} & set(region.sources)):
            continue
        res = build(region)
        print(f"  {region.id}: {json.dumps({k: v for k, v in res.items() if k != 'sensitivity'})}")
        for s in res["sensitivity"]:
            print(
                f"     r={s['radius_m']:>4}: ok {s['ok']}, dup {s['duplicate_source']}, stretched {s['stretched']}, "
                f"disagree {s['disagreements']} ({s['disagreement_rate']}), jaccard {s['jaccard_vs_reference']}"
            )
        for r in index["regions"]:
            if r["id"] == region.id:
                r["files"] = sorted({*r["files"], "disagreements"})
                r.setdefault("counts", {})["disagreements"] = res
    write_json(index_path, index)
    return 0


if __name__ == "__main__":
    sys.exit(main())
