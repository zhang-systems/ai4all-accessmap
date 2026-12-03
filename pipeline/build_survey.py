"""Rank the unknown crossings, kerbs and streets that matter most for trips.

Usage::

    python -m pipeline.build_survey

Reads each region's ``graph.json`` and ``gazetteer.json`` (built by
``build_graphs`` / ``build_regions``) and writes ``regions/<id>/survey.json`` plus
a summary in ``web/public/data/survey.json``. See ``accessmap/survey.py``.
"""

from __future__ import annotations

import json
import sys
import time

from accessmap import layers as L
from accessmap import paths, regions, survey
from accessmap import routing as R
from pipeline.build_web_data import write_json

N_TRIPS = 500
TOP_K = 25


def places_for(region_id: str) -> list[dict]:
    gaz = L.decode_layer(
        json.loads(
            (paths.WEB_DATA / "regions" / region_id / "gazetteer.json").read_text(encoding="utf-8")
        )
    )
    seen, out = set(), []
    for r in gaz:
        if r["kind"] != "poi" or r["name"].casefold() in seen:
            continue
        seen.add(r["name"].casefold())
        out.append({"name": r["name"], "lon": r["lon"], "lat": r["lat"]})
    return out


TARGET_FIELDS = [
    L.number("rank"),
    L.enum("kind", ["crossing", "kerb", "street"]),
    L.string("name"),
    L.number("trips_through"),
    L.number("resolved_share_after", 10000),
]


def main() -> int:
    summary = {}
    built: list[str] = []
    for region in regions.REGIONS:
        gpath = paths.WEB_DATA / "regions" / region.id / "graph.json"
        if not gpath.exists():
            continue
        t0 = time.time()
        g = R.Graph(json.loads(gpath.read_text(encoding="utf-8")))
        places = places_for(region.id)
        res = survey.analyse(g, places, n_trips=N_TRIPS, top_k=TOP_K)
        res = {
            "format": "accessmap-survey/1",
            "region": region.id,
            "method": survey.__doc__.strip().split("\n\n")[1],
            **res,
        }
        write_json(paths.WEB_DATA / "regions" / region.id / "survey.json", res)
        layer = L.encode_layer(
            "survey_targets",
            res["targets"],
            TARGET_FIELDS,
            "point",
            {
                "id": "accessmap",
                "name": "AccessMap survey priorities (sample trips)",
                "evidence": "derived",
                "method": "accessmap/survey.py",
            },
        )
        write_json(paths.WEB_DATA / "regions" / region.id / "survey_targets.json", layer)
        built.append(region.id)
        summary[region.id] = {k: v for k, v in res.items() if k not in ("targets", "method")}
        top10 = res["targets"][9]["resolved_share_after"] if len(res["targets"]) >= 10 else None
        summary[region.id]["resolved_share_after_10"] = top10
        print(
            f"  {region.id}: {res['trips_routed']} trips, {res['trips_with_unknown']} depend on unknowns, "
            f"baseline {res['baseline_resolved_share']}, after 10 surveys {top10} ({time.time() - t0:.0f} s)"
        )
    # Register the layer file so the explorer offers it for these regions.
    index_path = paths.WEB_DATA / "regions" / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    for r in index["regions"]:
        if r["id"] in built and "survey_targets" not in r["files"]:
            r["files"] = sorted([*r["files"], "survey_targets"])
    write_json(index_path, index)
    write_json(
        paths.WEB_DATA / "survey.json",
        {
            "format": "accessmap-survey-summary/1",
            "n_trips": N_TRIPS,
            "top_k": TOP_K,
            "regions": summary,
        },
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
