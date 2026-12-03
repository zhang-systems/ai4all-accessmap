"""The accessibility divide: comparing Seattle's neighbourhood districts on the
city's own sidewalk and curb-ramp records.

Data: SDOT asset inventory (sidewalks with assessed condition and width, curb
ramps including corners recorded without a ramp), assigned to the 13 greater
neighbourhood districts (Community Reporting Areas, dissolved). Every district is
measured with the same city-collected data, so differences are differences in
the *records*. They say nothing about the people who live there, and assessment
years differ between districts, which is reported alongside every comparison.

Uncertainty: assets close together share contractors, ages and assessments, so
a naive bootstrap over individual assets is too optimistic. Confidence intervals
resample 500 m spatial blocks within each district (block bootstrap).
"""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any

import numpy as np

from accessmap.sources.net import fetch_json

SDOT = "https://services.arcgis.com/ZOyb2t4B0UYuYNYH/ArcGIS/rest/services"
DISTRICTS = f"{SDOT}/Community_Reporting_Areas_Dissolved/FeatureServer/25/query"
SIDEWALKS = f"{SDOT}/Sidewalks_CDL/FeatureServer/0/query"
RAMPS = f"{SDOT}/Curb_Ramps_CDL/FeatureServer/0/query"
BLOCK_M = 500.0
N_BOOT = 1000
POOR = {"POOR", "VERY-POOR"}
CONDITIONS = {"EXCELLENT", "GOOD", "FAIR", "POOR", "VERY-POOR"}


def _paged(url: str, params: dict[str, Any], page: int = 2000) -> list[dict[str, Any]]:
    feats: list[dict[str, Any]] = []
    offset = 0
    while True:
        body = fetch_json(
            "sdot_city",
            url,
            params={
                **params,
                "resultOffset": offset,
                "resultRecordCount": page,
                "orderByFields": "OBJECTID",
                "f": "geojson",
            },
        )
        batch = body.get("features", [])
        feats.extend(batch)
        more = body.get("exceededTransferLimit") or (body.get("properties") or {}).get(
            "exceededTransferLimit"
        )
        if not batch or not more:
            return feats
        offset += len(batch)


def fetch_districts() -> list[dict[str, Any]]:
    return _paged(
        DISTRICTS,
        {
            "where": "1=1",
            "outFields": "NEIGHDIST",
            "outSR": 4326,
            "maxAllowableOffset": 0.0003,
            "geometryPrecision": 6,
        },
    )


def fetch_sidewalks() -> list[dict[str, Any]]:
    return _paged(
        SIDEWALKS,
        {
            "where": "CURRENT_STATUS='INSVC'",
            "outFields": "CONDITION,CONDITION_ASSESSMENT_DATE,SW_WIDTH,SWINCOMPLETEYN",
            "outSR": 4326,
            "maxAllowableOffset": 0.0002,
            "geometryPrecision": 6,
        },
    )


def fetch_ramps() -> list[dict[str, Any]]:
    return _paged(
        RAMPS,
        {
            "where": "1=1",
            "outFields": "CATEGORY,CURRENT_STATUS,CONDITION,DETWARN_EXISTS,ASSESSMENT_DATE",
            "outSR": 4326,
            "geometryPrecision": 6,
        },
    )


def midpoint(geom: dict[str, Any]) -> tuple[float, float] | None:
    """A representative point: the middle vertex of the (first) line, or the point itself.

    >>> midpoint({"type": "LineString", "coordinates": [[0, 0], [1, 1], [2, 2]]})
    (1, 1)
    >>> midpoint({"type": "Point", "coordinates": [3, 4]})
    (3, 4)
    """
    if not geom:
        return None
    t, c = geom["type"], geom["coordinates"]
    if t == "Point":
        return (c[0], c[1])
    line = c if t == "LineString" else c[0] if t == "MultiLineString" and c else None
    if not line:
        return None
    m = line[len(line) // 2]
    return (m[0], m[1])


def geom_length_m(geom: dict[str, Any] | None) -> float:
    """Great-circle length of a (multi)line in metres (layer length fields use projected units)."""
    from accessmap.coverage import line_length_m

    if not geom:
        return 0.0
    if geom["type"] == "LineString":
        return line_length_m(geom["coordinates"])
    if geom["type"] == "MultiLineString":
        return sum(line_length_m(c) for c in geom["coordinates"])
    return 0.0


def block_of(lon: float, lat: float, size_m: float = BLOCK_M) -> tuple[int, int]:
    """Square block id in a local equirectangular projection around Seattle (47.6°N)."""
    k = math.cos(math.radians(47.6))
    return (int(math.floor(lon * 111_320 * k / size_m)), int(math.floor(lat * 110_574 / size_m)))


def block_bootstrap_ratio(
    num: np.ndarray,
    den: np.ndarray,
    blocks: np.ndarray,
    rng: np.random.Generator,
    n_boot: int = N_BOOT,
) -> tuple[float, float, float] | None:
    """Ratio sum(num)/sum(den) with a 95% percentile CI from resampling whole blocks.

    >>> rng = np.random.default_rng(0)
    >>> est, lo, hi = block_bootstrap_ratio(np.array([1.0, 0, 1, 0]), np.ones(4), np.array([0, 0, 1, 1]), rng, 200)
    >>> est, lo <= est <= hi
    (0.5, True)
    """
    if den.sum() <= 0:
        return None
    ub, inv = np.unique(blocks, return_inverse=True)
    bn = np.bincount(inv, weights=num, minlength=len(ub))
    bd = np.bincount(inv, weights=den, minlength=len(ub))
    est = float(bn.sum() / bd.sum())
    if len(ub) < 2:
        return (est, est, est)
    stats = []
    for _ in range(n_boot):
        pick = rng.integers(0, len(ub), len(ub))
        d = bd[pick].sum()
        if d > 0:
            stats.append(bn[pick].sum() / d)
    lo, hi = np.percentile(stats, [2.5, 97.5])
    return (round(est, 4), round(float(lo), 4), round(float(hi), 4))


def _year(ms: Any) -> int | None:
    try:
        v = int(ms)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    return 1970 + int(v // (365.2425 * 86_400_000))


def analyse(
    districts: list[dict[str, Any]],
    sidewalks: list[dict[str, Any]],
    ramps: list[dict[str, Any]],
    seed: int = 42,
) -> dict[str, Any]:
    from shapely import STRtree
    from shapely.geometry import Point, shape

    polys = [shape(d["geometry"]) for d in districts]
    names = [d["properties"]["NEIGHDIST"] for d in districts]
    tree = STRtree(polys)

    def district_of(pt: tuple[float, float] | None) -> int | None:
        if pt is None:
            return None
        p = Point(pt)
        for i in tree.query(p, predicate="intersects"):
            return int(i)
        return None

    rows: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    counts = {
        "sidewalks_outside": 0,
        "ramps_kept": 0,
        "ramps_outside": 0,
        "ramps_removed_or_planned": 0,
    }
    for f in sidewalks:
        pt = midpoint(f.get("geometry"))
        di = district_of(pt)
        if di is None:
            counts["sidewalks_outside"] += 1
            continue
        p = f["properties"]
        length = geom_length_m(f.get("geometry"))
        cond = (p.get("CONDITION") or "").strip().upper()
        width = p.get("SW_WIDTH")
        r = rows[di]
        r["sw_len"].append(length)
        r["sw_assessed"].append(length if cond in CONDITIONS else 0.0)
        r["sw_poor"].append(length if cond in POOR else 0.0)
        r["sw_block"].append(hash(block_of(*pt)))
        w_ok = isinstance(width, (int, float)) and 12 <= width <= 400
        r["sw_width_rec"].append(length if w_ok else 0.0)
        r["sw_narrow"].append(length if w_ok and width < 48 else 0.0)
        yr = _year(p.get("CONDITION_ASSESSMENT_DATE"))
        if yr:
            r["sw_year"].append(yr)
    for f in ramps:
        p = f["properties"]
        cat, status = p.get("CATEGORY"), p.get("CURRENT_STATUS")
        no_ramp = cat == "NORAMP"
        if (no_ramp and status == "REMOVED") or (
            not no_ramp and status not in ("INSVC", "PLNRECON")
        ):
            counts["ramps_removed_or_planned"] += 1
            continue
        pt = midpoint(f.get("geometry"))
        di = district_of(pt)
        if di is None:
            counts["ramps_outside"] += 1
            continue
        counts["ramps_kept"] += 1
        cond = (p.get("CONDITION") or "").strip().upper()
        r = rows[di]
        r["rp_corner"].append(1.0)
        r["rp_missing"].append(1.0 if no_ramp else 0.0)
        r["rp_present"].append(0.0 if no_ramp else 1.0)
        r["rp_poor"].append(1.0 if (not no_ramp and cond == "POOR") else 0.0)
        r["rp_assessed"].append(1.0 if (not no_ramp and cond in CONDITIONS) else 0.0)
        r["rp_block"].append(hash(block_of(*pt)))

    rng = np.random.default_rng(seed)
    out = []
    totals: dict[str, list] = defaultdict(list)
    for di, name in enumerate(names):
        r = rows.get(di, {})
        a = {
            k: np.asarray(v, dtype=float)
            for k, v in r.items()
            if k not in ("sw_block", "rp_block", "sw_year")
        }
        sb = np.asarray(r.get("sw_block", []))
        rb = np.asarray(r.get("rp_block", []))
        for k, v in r.items():
            totals[k].extend(v)
        years = r.get("sw_year", [])

        def ci(num, den, blocks, a=a):
            if num not in a or den not in a:
                return None
            return block_bootstrap_ratio(a[num], a[den], blocks, rng)

        out.append(
            {
                "name": name,
                "sidewalk_km": round(float(a.get("sw_len", np.zeros(1)).sum()) / 1000, 1),
                "corners": int(a.get("rp_corner", np.zeros(0)).sum()),
                "poor_sidewalk_share": ci("sw_poor", "sw_assessed", sb),
                "assessed_sidewalk_share": ci("sw_assessed", "sw_len", sb),
                "narrow_sidewalk_share": ci("sw_narrow", "sw_width_rec", sb),
                "missing_ramp_share": ci("rp_missing", "rp_corner", rb),
                "poor_ramp_share": ci("rp_poor", "rp_assessed", rb),
                "median_assessment_year": int(np.median(years)) if years else None,
                "assessment_years_iqr": [
                    int(np.percentile(years, 25)),
                    int(np.percentile(years, 75)),
                ]
                if years
                else None,
            }
        )
    t = {
        k: np.asarray(v, dtype=float)
        for k, v in totals.items()
        if k not in ("sw_block", "rp_block", "sw_year")
    }

    def city(num, den):
        return (
            round(float(t[num].sum() / t[den].sum()), 4) if den in t and t[den].sum() > 0 else None
        )

    citywide = {
        "poor_sidewalk_share": city("sw_poor", "sw_assessed"),
        "assessed_sidewalk_share": city("sw_assessed", "sw_len"),
        "narrow_sidewalk_share": city("sw_narrow", "sw_width_rec"),
        "missing_ramp_share": city("rp_missing", "rp_corner"),
        "poor_ramp_share": city("rp_poor", "rp_assessed"),
        "sidewalk_km": round(float(t["sw_len"].sum()) / 1000, 1),
        "corners": int(t["rp_corner"].sum()),
        "median_assessment_year": int(np.median(totals["sw_year"]))
        if totals.get("sw_year")
        else None,
    }
    return {
        "districts": out,
        "citywide": citywide,
        "records": {"sidewalks": len(sidewalks), "ramp_records": len(ramps), **counts},
    }
