"""Project Sidewalk crowd audits (University of Washington Makeability Lab).

Volunteers label sidewalk features in street-level imagery; other volunteers
validate labels. The v3 API serves *label clusters* (nearby labels of the same
type merged) and audited *streets*. Data licence: CC0 1.0. Imagery is not
included. Citation: Saha et al., CHI 2019.

Privacy: the API exposes pseudonymous user ids per label; they are dropped here
and never written to web artifacts.
"""

from __future__ import annotations

from typing import Any

from accessmap.regions import Region
from accessmap.sources.net import fetch_json

LABEL_TYPES = [
    "CurbRamp",
    "NoCurbRamp",
    "Obstacle",
    "SurfaceProblem",
    "NoSidewalk",
    "Crosswalk",
    "Signal",
    "Occlusion",
    "Other",
]
PROBLEM_TYPES = ["NoCurbRamp", "Obstacle", "SurfaceProblem", "NoSidewalk"]
VALIDATION = ["agreed", "disputed", "unvalidated"]


def base_url(city: str) -> str:
    return f"https://sidewalk-{city}.cs.washington.edu/v3/api"


def validation_status(agree: int, disagree: int) -> str:
    """Agreed if validators agree more than they disagree; unvalidated if nobody voted.

    >>> validation_status(3, 0), validation_status(1, 2), validation_status(0, 0), validation_status(1, 1)
    ('agreed', 'disputed', 'unvalidated', 'disputed')
    """
    if agree == 0 and disagree == 0:
        return "unvalidated"
    return "agreed" if agree > disagree else "disputed"


def fetch_clusters(city: str, bbox: str) -> list[dict[str, Any]]:
    body = fetch_json(
        "project_sidewalk",
        f"{base_url(city)}/labelClusters",
        params={"bbox": bbox, "filetype": "geojson", "inline": "true"},
    )
    out = []
    for f in body.get("features", []):
        p, g = f["properties"], f.get("geometry")
        if not g or p.get("label_type") not in LABEL_TYPES:
            continue
        agree, disagree = int(p.get("agree_count") or 0), int(p.get("disagree_count") or 0)
        out.append(
            {
                "id": p.get("label_cluster_id"),
                "lon": g["coordinates"][0],
                "lat": g["coordinates"][1],
                "label_type": p["label_type"],
                "severity": p.get("median_severity"),
                "agree": agree,
                "disagree": disagree,
                "unsure": int(p.get("unsure_count") or 0),
                "validation": validation_status(agree, disagree),
                "cluster_size": int(p.get("cluster_size") or 1),
                "tags": sorted((p.get("tag_counts") or {}).keys()),
                "image_date": (p.get("avg_image_capture_date") or "")[:10] or None,
                "label_date": (p.get("avg_label_date") or "")[:10] or None,
                "osm_way_id": p.get("osm_way_id"),
                "street_edge_id": p.get("street_edge_id"),
                "region_name": p.get("region_name"),
            }
        )
    return out


def fetch_streets(city: str, bbox: str) -> list[dict[str, Any]]:
    body = fetch_json(
        "project_sidewalk",
        f"{base_url(city)}/streets",
        params={"bbox": bbox, "filetype": "geojson", "inline": "true"},
    )
    out = []
    for f in body.get("features", []):
        p, g = f["properties"], f.get("geometry")
        if not g:
            continue
        lines = (
            [g["coordinates"]]
            if g["type"] == "LineString"
            else g["coordinates"]
            if g["type"] == "MultiLineString"
            else []
        )
        for line in lines:
            if len(line) < 2:
                continue
            out.append(
                {
                    "id": p.get("street_edge_id"),
                    "osm_way_id": p.get("osm_way_id"),
                    "way_type": p.get("way_type"),
                    "max_speed": p.get("max_speed"),
                    "audit_count": int(p.get("audit_count") or 0),
                    "label_count": int(p.get("label_count") or 0),
                    "user_count": int(p.get("user_count") or 0),
                    "mean_grade": p.get("mean_grade"),
                    "outdated": bool(p.get("outdated")),
                    "first_label_date": (p.get("first_label_date") or "")[:10] or None,
                    "last_label_date": (p.get("last_label_date") or "")[:10] or None,
                    "region_name": p.get("region_name"),
                    "geom": [(c[0], c[1]) for c in line],
                }
            )
    return out


def fetch_region(region: Region) -> dict[str, list[dict[str, Any]]]:
    assert region.project_sidewalk, region.id
    bbox = region.lonlat_bbox()
    return {
        "labels": fetch_clusters(region.project_sidewalk, bbox),
        "streets": fetch_streets(region.project_sidewalk, bbox),
    }
