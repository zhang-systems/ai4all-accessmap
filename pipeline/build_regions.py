"""Fetch every source for every curated region and write the web layers.

Usage::

    python -m pipeline.build_regions            # uses the on-disk HTTP cache
    python -m pipeline.build_regions --refresh  # re-download OSM (other sources stay cached)

Writes ``web/public/data/regions/index.json`` and, per region,
``web/public/data/regions/<id>/{osm_paths,osm_points,ps_labels,ps_streets,
ramps,sidewalks,coverage,gazetteer}.json``. Each file carries its source's
licence; sources are never merged into one file, so licences stay separable.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from accessmap import coverage as cov
from accessmap import layers as L
from accessmap import paths, regions
from accessmap import schema as S
from accessmap.sources import inventories as inv
from accessmap.sources import osm
from accessmap.sources import project_sidewalk as ps
from pipeline.build_web_data import write_json

OUT = paths.WEB_DATA / "regions"

SOURCES: dict[str, dict[str, Any]] = {
    "osm": {
        "name": "OpenStreetMap",
        "licence": "ODbL 1.0",
        "licence_url": "https://opendatacommons.org/licenses/odbl/1-0/",
        "attribution": "© OpenStreetMap contributors",
        "url": "https://www.openstreetmap.org/copyright",
        "evidence": "documented",
    },
    "project_sidewalk": {
        "name": "Project Sidewalk (University of Washington Makeability Lab)",
        "licence": "CC0 1.0",
        "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "attribution": "Project Sidewalk; Saha et al., CHI 2019",
        "url": "https://projectsidewalk.org",
        "evidence": "crowd_audit",
    },
    "sdot": {
        "name": "Seattle Department of Transportation asset inventory",
        "licence": "Public domain (Seattle Open Data policy)",
        "licence_url": "https://data.seattle.gov",
        "attribution": "City of Seattle, SDOT",
        "url": "https://data-seattlecitygis.opendata.arcgis.com",
        "evidence": "inventory",
    },
    "dcgis": {
        "name": "DC GIS ADA curb ramp inventory",
        "licence": "CC BY 4.0",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "attribution": "Government of the District of Columbia, DC GIS",
        "url": "https://opendata.dc.gov",
        "evidence": "inventory",
    },
    "nycdot": {
        "name": "NYC DOT pedestrian ramp survey",
        "licence": "NYC Open Data Terms of Use",
        "licence_url": "https://opendata.cityofnewyork.us/overview/#termsofuse",
        "attribution": "New York City Department of Transportation (measurements from Cyclomedia imagery)",
        "url": "https://data.cityofnewyork.us/Transportation/Pedestrian-Ramp-Locations/ufzp-rrqu",
        "evidence": "inventory",
    },
    "columbusgis": {
        "name": "City of Columbus sidewalk inventory (Central Ohio Sidewalks)",
        "licence": "CC0 1.0",
        "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "attribution": "City of Columbus GIS; digitised for the Mid-Ohio Regional Planning Commission by TranSystems",
        "url": "https://www.arcgis.com/home/item.html?id=d6ef1501f4944c868da7d361862f1124",
        "evidence": "inventory",
    },
    "pmr": {
        "name": "City of Amsterdam PMR network",
        "licence": "CC BY-NC-SA 4.0",
        "licence_url": "https://creativecommons.org/licenses/by-nc-sa/4.0/",
        "attribution": "City of Amsterdam / Amsterdam Intelligence",
        "url": "https://www.kaggle.com/datasets/amsintelligence/network-for-persons-with-reduced-mobility",
        "evidence": "measured",
    },
}

# Inventories that record curb ramps (the Columbus inventory records sidewalks only).
RAMP_INVENTORIES = ("sdot", "dcgis", "nycdot")

OSM_PATH_FIELDS = [
    L.enum("kind", S.PATH_KINDS),
    L.string("name"),
    L.string("surface"),
    L.enum("surface_class", S.SURFACE_CLASSES),
    L.enum("smoothness", S.SMOOTHNESS),
    L.number("width_m", 100),
    L.number("incline_pct", 10),
    L.enum("wheelchair", S.WHEELCHAIR),
    L.enum("tactile", S.TACTILE),
    L.enum("control", S.CROSSING_CONTROL),
    L.enum("kerb", S.KERB),
    L.enum("ramp_wheelchair", ["yes", "no", "separate"]),
    L.number("step_count"),
    L.string("osm"),
]
OSM_POINT_FIELDS = [
    L.enum("kind", S.POINT_KINDS),
    L.enum("kerb_status", S.CROSSING_KERB_STATUS),
    L.enum("kerb_source", ["tagged", "way_nodes", "nearby"]),
    L.enum("control", S.CROSSING_CONTROL),
    L.enum("tactile", S.TACTILE),
    L.boolean("island"),
    L.enum("kerb", S.KERB),
    L.number("kerb_height_m", 1000),
    L.enum("barrier", S.BARRIER_TYPES),
    L.number("maxwidth_m", 100),
    L.enum("wheelchair", S.WHEELCHAIR),
    L.string("name"),
    L.string("category"),
    L.enum("entrance", S.ENTRANCE_TYPES),
    L.number("step_count"),
    L.boolean("step_free"),
    L.string("door"),
    L.string("automatic_door"),
    L.number("door_width_m", 100),
    L.string("osm"),
]
RAMP_FIELDS = [
    L.enum("presence", inv.RAMP_PRESENCE),
    L.enum("condition", inv.CONDITIONS),
    L.enum("tactile", S.TACTILE),
    L.number("width_m", 100),
    L.string("style"),
    L.string("assessed"),
    L.string("intersection"),
    L.string("id"),
    # Measured ramp geometry (NYC DOT survey; null elsewhere)
    L.number("running_slope_pct", 10),
    L.number("cross_slope_pct", 10),
    L.number("lip_cm", 10),
    L.string("dws"),
    L.boolean("ponding"),
]
SIDEWALK_FIELDS = [
    L.enum("condition", inv.CONDITIONS),
    L.number("width_m", 100),
    L.string("surface"),
    L.enum("surface_class", S.SURFACE_CLASSES),
    L.number("cross_slope_pct", 10),
    L.boolean("incomplete"),
    L.string("assessed"),
    L.string("description"),
    L.string("id"),
]
PS_STREET_FIELDS = [
    L.number("audit_count"),
    L.number("label_count"),
    L.number("grade_pct", 10),
    L.string("way_type"),
    L.boolean("outdated"),
    L.string("last_label_date"),
]
GAZ_KINDS = ["place", "street", "poi", "address"]
GAZ_FIELDS = [L.enum("kind", GAZ_KINDS), L.string("name"), L.string("detail")]


def ps_label_fields(labels: list[dict[str, Any]]) -> list[L.Field]:
    tag_vocab = sorted({t for lab in labels for t in lab["tags"]})
    return [
        L.enum("label_type", ps.LABEL_TYPES),
        L.number("severity"),
        L.enum("validation", ps.VALIDATION),
        L.number("agree"),
        L.number("disagree"),
        L.number("unsure"),
        L.number("cluster_size"),
        L.listof("tags", tag_vocab),
        L.string("image_date"),
        L.string("label_date"),
    ]


def in_bbox(lon: float, lat: float, bbox) -> bool:
    w, s, e, n = bbox
    return w <= lon <= e and s <= lat <= n


def clip_lines(recs, bbox):
    """Keep lines with at least one vertex inside the bbox."""
    return [r for r in recs if any(in_bbox(x, y, bbox) for x, y in r["geom"])]


def street_gazetteer(parsed) -> list[dict[str, Any]]:
    by_name: dict[str, list[tuple[float, float]]] = {}
    for rec in parsed["roads"] + parsed["paths"]:
        if rec.get("name"):
            by_name.setdefault(rec["name"], []).extend(rec["geom"])
    out = []
    for name, pts in by_name.items():
        arr = np.asarray(pts)
        med = np.median(arr, axis=0)
        lon, lat = arr[np.argmin(((arr - med) ** 2).sum(axis=1))]
        out.append(
            {"kind": "street", "name": name, "lon": float(lon), "lat": float(lat), "detail": None}
        )
    return out


def pmr_segments(region: regions.Region):
    """PMR segments for an Amsterdam region as (geom, measured) pairs, or [] if raw data is absent."""
    if "pmr" not in region.sources or not paths.PMR_RAW.exists():
        return []
    from accessmap import pmr

    gdf = pmr.clean(pmr.load_raw())
    gdf = gdf[~gdf["is_stop"]].to_crs(4326)
    out = []
    for geom, fill in zip(gdf.geometry, gdf["width_fill"], strict=True):
        coords = (
            list(geom.coords)
            if geom.geom_type == "LineString"
            else [c for g in geom.geoms for c in g.coords]
        )
        if coords and any(in_bbox(x, y, region.bbox) for x, y in coords):
            out.append({"geom": coords, "measured": fill in (0, 1)})
    return out


def build_region(region: regions.Region, refresh: bool) -> dict[str, Any]:
    print(f"\n== {region.id}")
    out_dir = OUT / region.id
    elements, osm_meta = osm.fetch(region, refresh=refresh)
    parsed = osm.parse(elements)
    units = osm.crossing_units(parsed)
    bbox = region.bbox
    files: dict[str, Any] = {}
    counts: dict[str, Any] = {}

    def src(sid: str, **extra) -> dict[str, Any]:
        return {"id": sid, **SOURCES[sid], **extra}

    osm_src = src("osm", fetched_at=osm_meta and osm_meta.get("osm_base"))

    # OSM paths and points (crossing nodes are replaced by derived crossing units)
    opaths = clip_lines(parsed["paths"], bbox)
    files["osm_paths"] = L.encode_layer("osm_paths", opaths, OSM_PATH_FIELDS, "line", osm_src)
    pts = [
        p for p in parsed["points"] if p["kind"] != "crossing" and in_bbox(p["lon"], p["lat"], bbox)
    ]
    pts += [{"kind": "crossing", **u} for u in units if in_bbox(u["lon"], u["lat"], bbox)]
    pts += [
        e
        for e in osm.parse_entrances(osm.fetch_entrances(region, refresh=refresh))
        if in_bbox(e["lon"], e["lat"], bbox)
    ]
    files["osm_points"] = L.encode_layer("osm_points", pts, OSM_POINT_FIELDS, "point", osm_src)
    counts["osm"] = {
        "paths": dict(Counter(p["kind"] for p in opaths)),
        "points": dict(Counter(p["kind"] for p in pts)),
        "crossing_kerb_status": dict(
            Counter(u["kerb_status"] for u in units if in_bbox(u["lon"], u["lat"], bbox))
        ),
    }

    grid = cov.Grid()
    for u in units:
        if in_bbox(u["lon"], u["lat"], bbox):
            grid.add_point(
                u["lon"],
                u["lat"],
                crossings=1,
                crossings_kerb=u["kerb_status"] != "undocumented",
                crossings_step_free=u["kerb_status"] == "step_free",
                crossings_raised=u["kerb_status"] == "raised",
                crossings_tactile=u["tactile"] is not None,
            )
    for p in opaths:
        if p["kind"] in ("sidewalk", "footway", "path"):
            grid.add_line(
                p["geom"],
                path_m=True,
                path_surface_m=p["surface"] is not None,
                path_smoothness_m=p["smoothness"] is not None,
                path_width_m=p["width_m"] is not None,
                path_incline_m=p["incline_pct"] is not None,
            )
        elif p["kind"] == "steps":
            grid.add_point(*cov.line_midpoint(p["geom"]), steps=1)
    for p in pts:
        if p["kind"] == "barrier":
            grid.add_point(p["lon"], p["lat"], barriers=1)
        elif p["kind"] == "place" and p.get("name"):
            grid.add_point(
                p["lon"], p["lat"], places=1, places_wheelchair=p["wheelchair"] is not None
            )

    # Project Sidewalk
    if region.project_sidewalk:
        psd = ps.fetch_region(region)
        labels = [x for x in psd["labels"] if in_bbox(x["lon"], x["lat"], bbox)]
        streets = [s for s in clip_lines(psd["streets"], bbox) if s["audit_count"] > 0]
        for s in streets:
            s["grade_pct"] = None if s["mean_grade"] is None else 100 * float(s["mean_grade"])
            grid.add_line(s["geom"], ps_audited_m=True)
        for x in labels:
            grid.add_point(
                x["lon"], x["lat"], ps_labels=1, ps_problems=x["label_type"] in ps.PROBLEM_TYPES
            )
        ps_src = src(
            "project_sidewalk",
            deployment=f"https://sidewalk-{region.project_sidewalk}.cs.washington.edu",
        )
        files["ps_labels"] = L.encode_layer(
            "ps_labels", labels, ps_label_fields(labels), "point", ps_src
        )
        files["ps_streets"] = L.encode_layer(
            "ps_streets", streets, PS_STREET_FIELDS, "line", ps_src
        )
        counts["project_sidewalk"] = {
            "labels": dict(Counter(x["label_type"] for x in labels)),
            "validation": dict(Counter(x["validation"] for x in labels)),
            "audited_streets": len(streets),
        }

    # Municipal inventories
    ramps, sidewalks, inv_id = [], [], None
    if "sdot" in region.sources:
        ramps, sidewalks, inv_id = inv.sdot_ramps(region), inv.sdot_sidewalks(region), "sdot"
    elif "dcgis" in region.sources:
        ramps, inv_id = inv.dc_ramps(region), "dcgis"
    elif "nycdot" in region.sources:
        ramps, inv_id = inv.nyc_ramps(region), "nycdot"
    elif "columbusgis" in region.sources:  # sidewalks only: no public curb-ramp inventory
        sidewalks, inv_id = inv.columbus_sidewalks(region), "columbusgis"
    ramps = [r for r in ramps if in_bbox(r["lon"], r["lat"], bbox)]
    sidewalks = clip_lines(sidewalks, bbox)
    if inv_id in RAMP_INVENTORIES:
        files["ramps"] = L.encode_layer("ramps", ramps, RAMP_FIELDS, "point", src(inv_id))
        for r in ramps:
            grid.add_point(
                r["lon"], r["lat"], inv_ramps=1, inv_ramps_missing=r["presence"] == "missing"
            )
        counts[inv_id] = {
            "ramps": dict(Counter(r["presence"] for r in ramps)),
            "ramp_condition": dict(Counter(str(r["condition"]) for r in ramps)),
        }
    elif inv_id:
        counts[inv_id] = {}
    if inv_id and sidewalks:
        files["sidewalks"] = L.encode_layer(
            "sidewalks", sidewalks, SIDEWALK_FIELDS, "line", src(inv_id)
        )
        for s in sidewalks:
            grid.add_line(s["geom"], inv_sidewalk_m=True)
        counts[inv_id]["sidewalks"] = len(sidewalks)
        counts[inv_id]["sidewalk_condition"] = dict(Counter(str(s["condition"]) for s in sidewalks))

    # PMR (Amsterdam): coverage only; the segments themselves ship in amsterdam/segments.json
    pmr = pmr_segments(region)
    for seg in pmr:
        grid.add_line(seg["geom"], pmr_m=seg["measured"])
    if pmr:
        counts["pmr"] = {"segments": len(pmr), "measured": sum(s["measured"] for s in pmr)}

    cells = grid.records(bbox)
    cov_fields = (
        [L.string("cell")] + [L.number(m, 1) for m in cov.METRICS] + [L.number("osm_index", 1000)]
    )
    files["coverage"] = L.encode_layer(
        "coverage",
        cells,
        cov_fields,
        "line",
        {"id": "accessmap", "evidence": "derived", "resolution": cov.RESOLUTION},
    )

    gaz = parsed["gazetteer"] + street_gazetteer(parsed)
    seen, entries = set(), []
    for g in gaz:
        if not in_bbox(g["lon"], g["lat"], bbox):
            continue
        key = (g["kind"], g["name"].casefold(), g.get("detail"))
        if key not in seen:
            seen.add(key)
            entries.append(g)
    files["gazetteer"] = L.encode_layer("gazetteer", entries, GAZ_FIELDS, "point", osm_src)
    counts["gazetteer"] = dict(Counter(g["kind"] for g in entries))

    for name, obj in files.items():
        write_json(out_dir / f"{name}.json", obj)

    present = (
        ["osm"]
        + (["project_sidewalk"] if region.project_sidewalk else [])
        + ([inv_id] if inv_id else [])
        + (["pmr"] if pmr else [])
    )
    return {
        "id": region.id,
        "name": region.name,
        "city": region.city,
        "country": region.country,
        "bbox": list(region.bbox),
        "center": list(region.center),
        "notes": region.notes,
        # survey_targets.json is written by pipeline.build_survey (after build_graphs)
        "files": sorted(
            [
                *files,
                *(
                    x
                    for x in (
                        "survey_targets",
                        "disagreements",
                        "evidence",
                        "weak_links",
                        "survey_plans",
                    )
                    if (out_dir / f"{x}.json").exists()
                ),
            ]
        ),
        "sources": present,
        "osm_fetched_at": osm_src.get("fetched_at"),
        "counts": counts,
        "coverage": cov.totals(cells),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="re-download OpenStreetMap data")
    ap.add_argument("--only", nargs="*", help="region ids")
    args = ap.parse_args(argv)
    chosen = [r for r in regions.REGIONS if not args.only or r.id in args.only]
    index_path = OUT / "index.json"
    previous: dict[str, Any] = {}
    if args.only and index_path.exists():
        import json

        previous = {
            r["id"]: r for r in json.loads(index_path.read_text(encoding="utf-8"))["regions"]
        }
    built = {r.id: build_region(r, args.refresh) for r in chosen}
    ordered = [built.get(r.id) or previous.get(r.id) for r in regions.REGIONS]
    write_json(
        index_path,
        {
            "format": "accessmap-regions/1",
            "coverage_resolution": cov.RESOLUTION,
            "osm_index_components": [
                {"numerator": n, "denominator": d, "label": lab}
                for n, d, lab in cov.OSM_INDEX_COMPONENTS
            ],
            "sources": SOURCES,
            "vocabularies": S.vocabularies(),
            "regions": [r for r in ordered if r],
        },
    )
    write_json(paths.ROOT / "web" / "src" / "lib" / "generated" / "schema.json", S.vocabularies())
    write_layer_fixture()
    write_osm_parse_fixture()
    return 0


def write_osm_parse_fixture(radius_m: float = 100.0) -> None:
    """Raw Overpass elements around two real points plus the Python parse, for the TS port (live mode)."""
    import math

    cases = []
    for region_id, (lon0, lat0) in (
        ("seattle-capitol-hill", (-122.3195, 47.6150)),
        ("amsterdam-centrum", (4.9005, 52.3725)),
    ):
        elements, _ = osm.fetch(regions.get(region_id))

        def near(el, lon0=lon0, lat0=lat0):
            pts = [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p] or (
                [(el["lon"], el["lat"])]
                if "lat" in el
                else [(el["center"]["lon"], el["center"]["lat"])]
                if "center" in el
                else []
            )
            return any(cov.haversine_m((lon0, lat0), q) <= radius_m for q in pts)

        subset = [el for el in elements if near(el)]
        # Drop address-only and place-only elements (live mode does not query them).
        subset = [
            el
            for el in subset
            if not (
                (el.get("tags") or {}).get("addr:housenumber")
                and not any(k in (el.get("tags") or {}) for k in osm.POI_KEYS)
                and not (el.get("tags") or {}).get("wheelchair")
            )
        ]
        parsed = osm.parse(subset)
        units = osm.crossing_units(parsed)
        cases.append(
            {
                "region": region_id,
                "center": [lon0, lat0],
                "elements": subset,
                "paths": [{**p, "geom": [list(g) for g in p["geom"]]} for p in parsed["paths"]],
                "points": parsed["points"],
                "units": units,
            }
        )
        assert math.isfinite(lon0)
    write_json(paths.WEB_FIXTURES / "osm_parse_parity.json", {"cases": cases})


def write_layer_fixture() -> None:
    """Encoded layers plus Python's decoding, for the TypeScript parity test."""
    import json

    cases = []
    for region_id, name in (
        ("amsterdam-centrum", "osm_points"),
        ("seattle-capitol-hill", "osm_paths"),
        ("washington-dc-downtown", "ps_labels"),
    ):
        f = OUT / region_id / f"{name}.json"
        if not f.exists():
            continue
        full = json.loads(f.read_text(encoding="utf-8"))
        n = 40
        sliced = {**full, "count": n, "columns": {k: v[:n] for k, v in full["columns"].items()}}
        for key in ("lon", "lat", "lines"):
            if key in full:
                sliced[key] = full[key][:n]
        decoded = L.decode_layer(sliced)
        for r in decoded:
            if "geom" in r:
                r["geom"] = [list(p) for p in r["geom"]]
        cases.append({"encoded": sliced, "decoded": decoded})
    write_json(paths.WEB_FIXTURES / "layer_parity.json", {"cases": cases})


if __name__ == "__main__":
    sys.exit(main())


__all__ = ["main", "build_region", "Path"]
