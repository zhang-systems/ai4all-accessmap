"""New experiments on the multi-source regional data (AccessMap 2.0).

X1 — Cross-source agreement. How often do independent sources (OpenStreetMap,
     municipal inventories, Project Sidewalk crowd audits, the Amsterdam PMR
     survey) describe the same kerb / curb ramp / sidewalk the same way?
X2 — Cross-city prediction of crowd-audited sidewalk problems from street
     features, evaluated within city (random and 500 m spatial blocks) and on
     cities the model never saw (leave-one-city-out).

Usage::

    python -m pipeline.run_source_experiments            # X1 + X2 (~5 min with a warm cache)
    python -m pipeline.run_source_experiments --only x1

All downloads go through the cached, rate-limited ``accessmap.sources.net``.
Writes ``reports/metrics/source_experiments.json``, ``SOURCE_EXPERIMENTS.md``
and ``web/public/data/findings.json``.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import Counter, defaultdict
from typing import Any

import numpy as np
import pandas as pd

from accessmap import agreement as A
from accessmap import paths, regions
from accessmap import street_model as SM
from accessmap.sources import inventories as inv
from accessmap.sources import osm
from accessmap.sources import project_sidewalk as ps

SEED = 42
RADII = (5.0, 10.0, 15.0, 20.0)
PRIMARY_R = 10.0
X2_CITIES = (
    "sea",
    "dc",
    "chicago",
    "pittsburgh",
    "columbus",
    "amsterdam",
    "cdmx",
    "newberg",
    "teaneck",
    "burnaby",
)
X2_MODELS = ("base_rate", "way_type_rate", "length_only", "logistic", "hgb")
RAMP_LABELS = ["ramp", "no_ramp"]
PS_RAMP = {"CurbRamp": "ramp", "NoCurbRamp": "no_ramp"}
OSM_RAMP = {"step_free": "ramp", "raised": "no_ramp"}
CONDITION_RANK = {
    "excellent": 0,
    "good": 1,
    "fair": 2,
    "poor": 3,
    "very_poor": 4,
    "non_compliant": 3,
}


def _in(lon, lat, bbox):
    w, s, e, n = bbox
    return w <= lon <= e and s <= lat <= n


# =========================================================================== X1


def _items(
    name: str, recs: list[dict[str, Any]], labels: list[str | None], lat0: float, **extra
) -> dict[str, Any]:
    return {
        "name": name,
        "xy": A.local_xy([r["lon"] for r in recs], [r["lat"] for r in recs], lat0)
        if recs
        else np.zeros((0, 2)),
        "label": labels,
        "recs": recs,
        **extra,
    }


def compare_pair(a: dict[str, Any], b: dict[str, Any], *, mapping: str) -> dict[str, Any]:
    """One-to-one spatial matching at several radii, agreement where both are known."""
    by_radius = []
    primary: dict[str, Any] = {}
    for r in RADII:
        pairs = A.match_one_to_one(a["xy"], b["xy"], r)
        la = [a["label"][i] for i, _, _ in pairs]
        lb = [b["label"][j] for _, j, _ in pairs]
        stats = A.binary_agreement(la, lb, RAMP_LABELS)
        row = {
            "radius_m": r,
            "matched": len(pairs),
            "coverage_a": round(len(pairs) / len(a["label"]), 4) if a["label"] else None,
            "coverage_b": round(len(pairs) / len(b["label"]), 4) if b["label"] else None,
            "n_compared": stats["n"],
            "raw_agreement": stats["raw_agreement"],
            "kappa": stats["kappa"],
            "barrier_recall": stats["barrier_recall"],
            "barrier_precision": stats["barrier_precision"],
            "median_distance_m": round(float(np.median([d for *_, d in pairs])), 2)
            if pairs
            else None,
        }
        by_radius.append(row)
        if r == PRIMARY_R:
            primary = {
                **row,
                "confusion": stats["confusion"],
                "pairs": pairs,
                "unknown_b": sum(1 for x in lb if x is None),
                "unknown_a": sum(1 for x in la if x is None),
            }
    return {
        "a": a["name"],
        "b": b["name"],
        "mapping": mapping,
        "n_a": len(a["label"]),
        "n_b": len(b["label"]),
        "n_a_by_class": dict(Counter(str(x) for x in a["label"])),
        "n_b_by_class": dict(Counter(str(x) for x in b["label"])),
        **{k: v for k, v in primary.items() if k != "pairs"},
        "by_radius": by_radius,
        "_pairs": primary.get("pairs", []),
    }


def osm_kerbs(region: regions.Region) -> list[dict[str, Any]]:
    parsed = osm.parse(osm.fetch(region)[0])
    return [
        p for p in parsed["points"] if p["kind"] == "kerb" and _in(p["lon"], p["lat"], region.bbox)
    ]


def ps_ramp_labels(region: regions.Region, *, agreed_only: bool) -> list[dict[str, Any]]:
    labs = ps.fetch_region(region)["labels"]
    keep = ("agreed",) if agreed_only else ("agreed", "unvalidated")
    return [
        x
        for x in labs
        if x["label_type"] in PS_RAMP
        and x["validation"] in keep
        and _in(x["lon"], x["lat"], region.bbox)
    ]


def x1_inventory_region(region: regions.Region) -> dict[str, Any]:
    inv_name = "sdot" if "sdot" in region.sources else "dcgis"
    ramps = inv.sdot_ramps(region) if inv_name == "sdot" else inv.dc_ramps(region)
    ramps = [r for r in ramps if _in(r["lon"], r["lat"], region.bbox)]
    kerbs = osm_kerbs(region)
    lat0 = region.center[1]
    inv_items = _items(
        inv_name, ramps, ["ramp" if r["presence"] == "present" else "no_ramp" for r in ramps], lat0
    )
    osm_items = _items(
        "osm", kerbs, [OSM_RAMP.get(A.osm_kerb_class(k["kerb"])) for k in kerbs], lat0
    )
    out: dict[str, Any] = {"region_name": region.name, "city": region.city, "pairs": []}
    for agreed_only in (False, True):
        labs = ps_ramp_labels(region, agreed_only=agreed_only)
        P = _items(
            "project_sidewalk" + ("_agreed" if agreed_only else ""),
            labs,
            [PS_RAMP[x["label_type"]] for x in labs],
            lat0,
        )
        if agreed_only:
            res = compare_pair(inv_items, P, mapping="sensitivity: PS agreed-only")
            out["pairs"].append({**res, "id": "inventory_vs_ps_agreed"})
            res = compare_pair(osm_items, P, mapping="sensitivity: PS agreed-only")
            out["pairs"].append({**res, "id": "osm_vs_ps_agreed"})
            continue
        ps_items = P
        out["pairs"].append(
            {
                "id": "inventory_vs_osm",
                **compare_pair(
                    inv_items,
                    osm_items,
                    mapping="inventory ramp present ↔ OSM kerb flush/lowered/no; inventory 'no ramp'/missing ↔ OSM kerb raised/rolled; OSM kerb=yes (type unknown) excluded",
                ),
            }
        )
        out["pairs"].append(
            {
                "id": "inventory_vs_ps",
                **compare_pair(
                    inv_items,
                    P,
                    mapping="inventory ramp present ↔ PS CurbRamp; inventory 'no ramp'/missing ↔ PS NoCurbRamp (non-disputed clusters)",
                ),
            }
        )
        out["pairs"].append(
            {
                "id": "osm_vs_ps",
                **compare_pair(
                    osm_items,
                    P,
                    mapping="OSM step-free kerb ↔ PS CurbRamp; OSM raised/rolled ↔ PS NoCurbRamp",
                ),
            }
        )

    # Quality: inventory condition vs PS CurbRamp severity (1 good .. 3 low quality), on matched pairs
    pairs = next(p for p in out["pairs"] if p["id"] == "inventory_vs_ps")["_pairs"]
    cond, sev = [], []
    for i, j, _ in pairs:
        c, lab = ramps[i]["condition"], ps_items["recs"][j]
        if c in CONDITION_RANK and lab["label_type"] == "CurbRamp" and lab["severity"] is not None:
            cond.append(c)
            sev.append(int(lab["severity"]))
    conds = [
        c for c in ["excellent", "good", "fair", "poor", "very_poor", "non_compliant"] if c in cond
    ]
    out["quality"] = {
        "description": "Inventory ramp condition vs Project Sidewalk CurbRamp severity (1 = good, 3 = low quality), matched within 10 m",
        "n": len(cond),
        "crosstab": {
            "rows": conds,
            "cols": [1, 2, 3],
            "matrix": A.confusion(cond, sev, conds, [1, 2, 3]),
        },
        "spearman": A.spearman([CONDITION_RANK[c] for c in cond], sev),
    }
    # Tactile warnings (Seattle only): SDOT detectable warning vs OSM tactile_paving on the matched kerb
    if inv_name == "sdot":
        opairs = next(p for p in out["pairs"] if p["id"] == "inventory_vs_osm")["_pairs"]
        a_t, b_t = [], []
        for i, j, _ in opairs:
            if ramps[i]["tactile"] in ("yes", "no") and kerbs[j].get("tactile") in ("yes", "no"):
                a_t.append(ramps[i]["tactile"])
                b_t.append(kerbs[j]["tactile"])
        st = A.binary_agreement(a_t, b_t, ["yes", "no"])
        out["tactile"] = {
            "description": "SDOT detectable-warning field vs OSM tactile_paving on the matched kerb node (10 m)",
            "osm_kerbs_with_tactile_tag": sum(1 for k in kerbs if k.get("tactile")),
            **{k: v for k, v in st.items() if k != "barrier_recall"},
        }
        # PS 'missing tactile warning' tag rate by SDOT detectable-warning status
        rate = {}
        for flag in ("yes", "no"):
            labs = [
                ps_items["recs"][j]
                for i, j, _ in pairs
                if ramps[i]["tactile"] == flag and ps_items["recs"][j]["label_type"] == "CurbRamp"
            ]
            rate[flag] = {
                "n": len(labs),
                "share_tagged_missing_tactile": round(
                    sum("missing tactile warning" in x["tags"] for x in labs) / len(labs), 4
                )
                if labs
                else None,
            }
        out["tactile"]["ps_missing_tactile_tag_by_sdot"] = rate
    if inv_name == "dcgis":
        present = [r for r in ramps if r["presence"] == "present"]
        out["dc_condition"] = {
            "ramps": len(ramps),
            "missing": sum(r["presence"] == "missing" for r in ramps),
            "non_compliant_share_of_present": round(
                sum(r["condition"] == "non_compliant" for r in present) / len(present), 4
            )
            if present
            else None,
            "inspected": sorted({r["assessed"] for r in ramps if r["assessed"]}),
        }
    for p in out["pairs"]:
        p.pop("_pairs", None)
    return out


_PMR: Any = None


def _pmr():
    global _PMR
    if _PMR is None:
        from accessmap import pmr

        g = pmr.clean(pmr.load_raw())
        g = g[~g["is_stop"]].copy()
        c = g.geometry.centroid.to_crs(4326)
        g["lon"], g["lat"] = c.x, c.y
        _PMR = g
    return _PMR


def _pmr_curb_class(curb: float | None, mapping: str) -> str | None:
    """M1 (lowest recorded category): ≤ 4 cm ↔ step-free. M2 (v1 rule): ≤ 6 cm ↔ passable."""
    if curb is None or np.isnan(curb):
        return None
    limit = 0.045 if mapping == "M1" else 0.065
    return "ramp" if curb <= limit else "no_ramp"


def x1_pmr_region(region: regions.Region) -> dict[str, Any] | None:
    if not paths.PMR_RAW.exists():
        return None
    from pyproj import Transformer
    from shapely import STRtree, points

    g = _pmr()
    g = g[
        (g["lon"] >= region.bbox[0])
        & (g["lon"] <= region.bbox[2])
        & (g["lat"] >= region.bbox[1])
        & (g["lat"] <= region.bbox[3])
    ]
    cross = g[g["is_crossing"]].reset_index(drop=True)
    walk = g[
        ~g["is_crossing"] & (g["path_type"] == "walk") & g["width_fill"].isin([0, 1])
    ].reset_index(drop=True)
    to_rd = Transformer.from_crs(4326, 28992, always_xy=True)
    kerbs = osm_kerbs(region)
    kx, ky = to_rd.transform([k["lon"] for k in kerbs], [k["lat"] for k in kerbs])
    kpts = points(np.c_[kx, ky]) if kerbs else []
    tree = STRtree(cross.geometry.values)
    curb = cross["curb"].to_numpy(float)

    def nearest(pts, r):
        if len(pts) == 0:
            return {}
        idx, dist = tree.query_nearest(pts, max_distance=r, return_distance=True)
        out = {}
        for a, b, d in zip(idx[0], idx[1], dist, strict=True):
            out.setdefault(int(a), (int(b), float(d)))
        return out

    res: dict[str, Any] = {
        "region_name": region.name,
        "city": region.city,
        "pmr_crossings": len(cross),
        "pmr_crossings_with_curb": int(np.isfinite(curb).sum()),
        "osm_kerbs": len(kerbs),
        "osm_kerbs_by_value": dict(Counter(k["kerb"] for k in kerbs)),
    }
    by_radius = []
    for r in RADII:
        m = nearest(kpts, r)
        covered = {b for b, _ in m.values()}
        by_radius.append(
            {
                "radius_m": r,
                "osm_kerbs_matched": len(m),
                "coverage_osm": round(len(m) / len(kerbs), 4) if kerbs else None,
                "pmr_crossings_with_osm_kerb": len(covered),
                "coverage_pmr": round(len(covered) / len(cross), 4) if len(cross) else None,
            }
        )
    res["kerb_matching_by_radius"] = by_radius

    m = nearest(kpts, PRIMARY_R)
    curb_cols = ["4 cm", "6 cm", "8 cm", "no curb record"]

    def curb_col(v):
        return "no curb record" if np.isnan(v) else f"{round(v * 100)} cm"

    kvals = ["flush", "lowered", "no", "rolled", "raised", "yes"]
    rows = [kerbs[a]["kerb"] for a in m]
    cols = [curb_col(curb[b]) for b, _ in m.values()]
    present_vals = [v for v in kvals if v in rows]
    res["kerb_vs_pmr_curb"] = {
        "description": "Every OSM kerb node matched to the nearest PMR crossing segment within 10 m (one crossing can match two kerbs)",
        "rows": present_vals,
        "cols": curb_cols,
        "matrix": A.confusion(rows, cols, present_vals, curb_cols),
        "mean_pmr_curb_cm_by_osm_value": {
            v: round(
                float(np.nanmean([curb[b] for a, (b, _) in m.items() if kerbs[a]["kerb"] == v]))
                * 100,
                2,
            )
            for v in present_vals
            if np.isfinite([curb[b] for a, (b, _) in m.items() if kerbs[a]["kerb"] == v]).any()
        },
    }
    # crossing level: combine all OSM kerbs matched to the same PMR crossing
    per_cross: dict[int, list[str]] = defaultdict(list)
    for a, (b, _) in m.items():
        per_cross[b].append(kerbs[a]["kerb"])
    status = {b: osm.kerb_status(v) for b, v in per_cross.items()}
    crossing_level = {}
    for mapping in ("M1", "M2"):
        a_l = [_pmr_curb_class(curb[b], mapping) for b in status]
        b_l = [OSM_RAMP.get(s) for s in status.values()]
        crossing_level[mapping] = A.binary_agreement(a_l, b_l, RAMP_LABELS)
    res["crossing_level"] = {
        "description": "PMR crossing (curb = max height on the crossing) vs combined OSM kerb status. M1: PMR ≤ 4 cm ↔ step-free; M2 (v1 rule): PMR ≤ 6 cm ↔ passable. PMR missing curb and OSM kerb-type-unknown are excluded.",
        "crossings_with_osm_kerbs": len(status),
        "osm_status": dict(Counter(status.values())),
        **crossing_level,
    }
    # kerb:height vs PMR curb (numeric)
    hp = [
        (kerbs[a]["kerb_height_m"], curb[b])
        for a, (b, _) in m.items()
        if kerbs[a].get("kerb_height_m") is not None and np.isfinite(curb[b])
    ]
    res["kerb_height_vs_pmr"] = {
        "n": len(hp),
        "mae_cm": round(float(np.mean([abs(x - y) for x, y in hp])) * 100, 2) if hp else None,
        "pairs_cm": [[round(x * 100, 1), round(y * 100, 1)] for x, y in hp][:50],
    }

    # Project Sidewalk CurbRamp / NoCurbRamp vs PMR crossing curb
    labs = ps_ramp_labels(region, agreed_only=False)
    lx, ly = to_rd.transform([x["lon"] for x in labs], [x["lat"] for x in labs])
    lm = nearest(points(np.c_[lx, ly]) if labs else [], PRIMARY_R)
    ps_rows = [labs[a]["label_type"] for a in lm]
    ps_cols = [curb_col(curb[b]) for b, _ in lm.values()]
    res["ps_vs_pmr"] = {
        "description": "Project Sidewalk CurbRamp/NoCurbRamp clusters (non-disputed) matched to the nearest PMR crossing within 10 m",
        "ps_labels": len(labs),
        "matched": len(lm),
        "rows": ["CurbRamp", "NoCurbRamp"],
        "cols": curb_cols,
        "matrix": A.confusion(ps_rows, ps_cols, ["CurbRamp", "NoCurbRamp"], curb_cols),
        **{
            mp: A.binary_agreement(
                [_pmr_curb_class(curb[b], mp) for b, _ in lm.values()],
                [PS_RAMP[labs[a]["label_type"]] for a in lm],
                RAMP_LABELS,
            )
            for mp in ("M1", "M2")
        },
    }

    # OSM sidewalk width vs PMR measured width category
    wpaths = [
        p
        for p in osm.parse(osm.fetch(region)[0])["paths"]
        if p["kind"] in ("sidewalk", "footway") and p["width_m"] is not None
    ]
    from accessmap.coverage import line_midpoint

    mids = [line_midpoint(p["geom"]) for p in wpaths]
    mids = [
        (p, mid) for p, mid in zip(wpaths, mids, strict=True) if _in(mid[0], mid[1], region.bbox)
    ]
    comp = []
    if mids and len(walk):
        wx, wy = to_rd.transform([m_[1][0] for m_ in mids], [m_[1][1] for m_ in mids])
        wtree = STRtree(walk.geometry.values)
        idx, dist = wtree.query_nearest(
            points(np.c_[wx, wy]), max_distance=5.0, return_distance=True
        )
        seen = set()
        for a, b in zip(idx[0], idx[1], strict=True):
            if a in seen:
                continue
            seen.add(a)
            cat = walk["width_category"].iloc[b]
            lo, hi = _width_bin(cat)
            comp.append((mids[a][0]["width_m"], cat, lo, hi))
    res["width_vs_pmr"] = {
        "description": "OSM sidewalk/footway width tag vs PMR measured obstacle-free width category of the nearest walk segment (≤ 5 m). Obstacle-free width should not exceed total width, so OSM ≥ category lower bound is the consistency check.",
        "osm_ways_with_width": len(mids),
        "matched": len(comp),
        "in_category": sum(lo <= w < hi for w, _, lo, hi in comp),
        "osm_at_least_lower_bound": sum(w >= lo for w, _, lo, _ in comp),
        "examples": [{"osm_width_m": w, "pmr_category": c} for w, c, _, _ in comp[:20]],
    }
    return res


def _width_bin(cat: str) -> tuple[float, float]:
    """(lower, upper) metres of a PMR width category label.

    >>> _width_bin("<0.6m"), _width_bin("0.8-1.0m"), _width_bin(">1.6m")
    ((0.0, 0.6), (0.8, 1.0), (1.6, inf))
    """
    c = cat.removesuffix("m")
    if c.startswith("<"):
        return (0.0, float(c[1:]))
    if c.startswith(">"):
        return (float(c[1:]), float("inf"))
    lo, hi = c.split("-")
    return (float(lo), float(hi))


def run_x1() -> dict[str, Any]:
    out = {}
    for r in regions.REGIONS:
        print(f"X1 {r.id}", flush=True)
        if "pmr" in r.sources:
            res = x1_pmr_region(r)
            if res is not None:
                out[r.id] = {"kind": "pmr", **res}
        else:
            out[r.id] = {"kind": "inventory", **x1_inventory_region(r)}
    return out


# =========================================================================== X2


def x2_data() -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    frames, meta = [], []
    for c in X2_CITIES:
        areas = SM.select_areas(c, max_regions=6 if c == "amsterdam" else 3)
        st, lab = SM.fetch_city(c, areas)
        df = SM.edge_table(c, st, lab)
        print(f"X2 {c}: {len(df)} audited edges", flush=True)
        if len(df) < 200:
            continue
        frames.append(df)
        meta.append(
            {
                "city": c,
                "areas": [
                    {
                        "name": a["name"],
                        "audited_km": a["audited_km"],
                        "completion": a["completion"],
                    }
                    for a in areas
                ],
                "edges": len(df),
                "prevalence": {t: round(float(df[t].mean()), 4) for t in SM.TARGETS},
                "mean_audits": round(float(df["audit_count"].mean()), 3),
            }
        )
    return pd.concat(frames, ignore_index=True), meta


def _folds(df: pd.DataFrame, target: str, protocol: str):
    from sklearn.model_selection import GroupKFold, StratifiedKFold

    y = df[target].to_numpy()
    if protocol == "random":
        if y.sum() < 5 or (1 - y).sum() < 5:
            return []
        return list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(df, y))
    groups = SM.spatial_blocks(df)
    if len(np.unique(groups)) < 5 or y.sum() < 5:
        return []
    return list(GroupKFold(5).split(df, y, groups))


def _mean_metrics(rows: list[dict[str, Any]]) -> dict[str, Any]:
    keys = ["auc", "pr_auc", "prevalence", "mean_pred", "brier", "ece"]
    out: dict[str, Any] = {"cities": len(rows)}
    for k in keys:
        vals = [r[k] for r in rows if r.get(k) is not None]
        out[k] = round(float(np.mean(vals)), 4) if vals else None
    vals = [r["auc"] for r in rows if r.get("auc") is not None]
    out["auc_min"] = round(min(vals), 4) if vals else None
    out["auc_max"] = round(max(vals), 4) if vals else None
    return out


def run_x2() -> dict[str, Any]:
    df, meta = x2_data()
    cities = [m["city"] for m in meta]
    results: dict[str, Any] = {}
    loco_by_city: dict[str, Any] = {}
    recal: dict[str, Any] = {}
    single_audit: dict[str, Any] = {}
    for target in SM.TARGETS:
        print(f"X2 target {target}", flush=True)
        per: dict[str, dict[str, list[dict[str, Any]]]] = {
            p: {m: [] for m in X2_MODELS}
            for p in ("random_within_city", "spatial_within_city", "leave_one_city_out")
        }
        loco_by_city[target] = {}
        recal[target] = {m: [] for m in ("logistic", "hgb")}
        single_audit[target] = {m: [] for m in X2_MODELS}
        for c in cities:
            cdf = df[df["city"] == c].reset_index(drop=True)
            for proto, name in (
                ("random", "random_within_city"),
                ("spatial", "spatial_within_city"),
            ):
                folds = _folds(cdf, target, proto)
                if not folds:
                    continue
                for model in X2_MODELS:
                    fold_metrics = []
                    for tr, te in folds:
                        p = SM.fit_predict(model, cdf.iloc[tr], cdf.iloc[te], target, SEED)
                        fold_metrics.append(SM.metrics(cdf[target].to_numpy()[te], p))
                    city_mean = _mean_metrics(fold_metrics)
                    per[name][model].append({"city": c, **city_mean})
            train, test = df[df["city"] != c], cdf
            if test[target].sum() == 0:
                continue
            loco_by_city[target][c] = {}
            for model in X2_MODELS:
                p = SM.fit_predict(model, train, test, target, SEED)
                mt = SM.metrics(test[target].to_numpy(), p)
                per["leave_one_city_out"][model].append({"city": c, **mt})
                loco_by_city[target][c][model] = mt
                one = (test["audit_count"] == 1).to_numpy()
                if (
                    one.sum() >= 50
                    and test[target].to_numpy()[one].min() != test[target].to_numpy()[one].max()
                ):
                    single_audit[target][model].append(
                        {"city": c, **SM.metrics(test[target].to_numpy()[one], p[one])}
                    )
                if model in recal[target]:
                    q = SM.shift_intercept(p, float(test[target].mean()))
                    recal[target][model].append(
                        {
                            "city": c,
                            "ece_before": mt["ece"],
                            "ece_after_prevalence_shift": round(
                                A.expected_calibration_error(test[target].to_numpy(), q), 4
                            ),
                            "brier_before": mt["brier"],
                            "brier_after": round(
                                float(np.mean((q - test[target].to_numpy()) ** 2)), 4
                            ),
                        }
                    )
        results[target] = {
            proto: {m: _mean_metrics(rows) for m, rows in d.items()} for proto, d in per.items()
        }
        results[target]["_per_city"] = {
            proto: {
                m: rows
                for m, rows in d.items()
                if m in ("way_type_rate", "length_only", "logistic", "hgb")
            }
            for proto, d in per.items()
        }

    # Audit effort as a confounder (diagnostic only; never a feature)
    from sklearn.metrics import roc_auc_score

    effort = {}
    for col in ("audit_count", "user_count"):
        aucs = []
        for c in cities:
            cdf = df[df["city"] == c]
            y = cdf["any_problem"].to_numpy()
            if y.min() != y.max() and cdf[col].nunique() > 1:
                aucs.append(roc_auc_score(y, cdf[col]))
        effort[f"auc_{col}_alone_within_city_mean"] = (
            round(float(np.mean(aucs)), 4) if aucs else None
        )
    buckets = pd.cut(df["audit_count"], [0, 1, 2, np.inf], labels=["1", "2", "3+"])
    effort["any_problem_prevalence_by_audit_count"] = {
        str(k): {"edges": int(v.size), "prevalence": round(float(v.mean()), 4)}
        for k, v in df.groupby(buckets, observed=True)["any_problem"]
    }

    # Interpretable model on all cities (any_problem)
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    X, _, names = SM.design_matrix(df)
    lr = LogisticRegression(max_iter=2000).fit(StandardScaler().fit_transform(X), df["any_problem"])
    coefs = sorted(zip(names, lr.coef_[0], strict=True), key=lambda t: -abs(t[1]))
    return {
        "unit": "Project Sidewalk audited street edge (audit_count >= 1)",
        "targets": list(SM.TARGETS),
        "features": list(SM.NUMERIC) + ["way_type (one-hot)"],
        "models": list(X2_MODELS),
        "cities": meta,
        "edges": int(len(df)),
        "results": results,
        "loco_by_city": loco_by_city,
        "loco_prevalence_recalibration": {
            t: {m: rows for m, rows in d.items()} for t, d in recal.items()
        },
        "loco_single_audit_edges": {
            t: {m: _mean_metrics(rows) for m, rows in d.items()} for t, d in single_audit.items()
        },
        "audit_effort": effort,
        "logistic_coefficients_any_problem": [
            {"feature": n, "coef": round(float(c), 4)} for n, c in coefs
        ],
    }


def x2_headline(x2: dict[str, Any]) -> dict[str, Any]:
    """Per target: leave-one-city-out AUC of each model, best model, gain over the
    length-only exposure baseline, and mean ECE before/after a prevalence-only shift."""
    out = {}
    for t in x2["targets"]:
        loco = x2["results"][t]["leave_one_city_out"]
        best = max(("way_type_rate", "logistic", "hgb"), key=lambda m: loco[m]["auc"] or 0)
        rec = x2["loco_prevalence_recalibration"][t]["logistic"]
        out[t] = {
            "loco_auc": {m: loco[m]["auc"] for m in x2["models"]},
            "spatial_within_city_auc": {
                m: x2["results"][t]["spatial_within_city"][m]["auc"] for m in x2["models"]
            },
            "random_within_city_auc": {
                m: x2["results"][t]["random_within_city"][m]["auc"] for m in x2["models"]
            },
            "best_model": best,
            "best_minus_length_only_auc": round(loco[best]["auc"] - loco["length_only"]["auc"], 4),
            "logistic_loco_ece_before": round(float(np.mean([r["ece_before"] for r in rec])), 4),
            "logistic_loco_ece_after_prevalence_shift": round(
                float(np.mean([r["ece_after_prevalence_shift"] for r in rec])), 4
            ),
            "base_rate_loco_ece": loco["base_rate"]["ece"],
        }
    return out


# =========================================================================== reports


def _fmt(v, pct=False):
    if v is None:
        return "–"
    return f"{v:.1%}" if pct else f"{v:.3f}" if isinstance(v, float) else str(v)


def markdown(x1: dict[str, Any] | None, x2: dict[str, Any] | None) -> str:
    L: list[str] = [
        "# AccessMap 2.0 — source experiments (X1, X2)",
        "",
        f"_Generated by `python -m pipeline.run_source_experiments` on {dt.date.today().isoformat()}._",
        "",
    ]
    if x1:
        L += [
            "## X1 — Cross-source agreement",
            "",
            "One-to-one nearest matching in local metres; agreement only where both sources state a class. Primary radius 10 m.",
            "",
        ]
        for rid, r in x1.items():
            L += [f"### {r['city']} — {r['region_name']} (`{rid}`)", ""]
            if r["kind"] == "inventory":
                L += [
                    "| Pair | n A | n B | matched | coverage A | coverage B | compared | agreement | κ | barrier recall (A→B) | barrier precision |",
                    "|---|---|---|---|---|---|---|---|---|---|---|",
                ]
                for p in r["pairs"]:
                    L.append(
                        f"| {p['a']} vs {p['b']} | {p['n_a']} | {p['n_b']} | {p['matched']} | {_fmt(p['coverage_a'], True)} | {_fmt(p['coverage_b'], True)} | {p['n_compared']} | {_fmt(p['raw_agreement'], True)} | {_fmt(p['kappa'])} | {_fmt(p['barrier_recall'], True)} | {_fmt(p['barrier_precision'], True)} |"
                    )
                L += [""]
                for p in r["pairs"]:
                    if "agreed" in p["id"]:
                        continue
                    m = p["confusion"]["matrix"]
                    L.append(
                        f"- **{p['a']} vs {p['b']}** ({p['mapping']}): rows {p['a']} [ramp, no_ramp] × cols {p['b']} → {m}. By radius: "
                        + ", ".join(
                            f"{int(b['radius_m'])} m: matched {b['matched']}, κ {_fmt(b['kappa'])}"
                            for b in p["by_radius"]
                        )
                    )
                q = r["quality"]
                L += [
                    "",
                    f"- Quality ({q['n']} pairs): condition rows {q['crosstab']['rows']} × PS severity 1/2/3 → {q['crosstab']['matrix']}; Spearman {_fmt(q['spearman'])}.",
                ]
                if "tactile" in r:
                    t = r["tactile"]
                    L.append(
                        f"- Tactile: SDOT vs OSM on {t['n']} matched kerbs, agreement {_fmt(t['raw_agreement'], True)}, κ {_fmt(t['kappa'])}, matrix [yes,no] {t['confusion']['matrix']}; PS 'missing tactile warning' tag share by SDOT status: {t['ps_missing_tactile_tag_by_sdot']}."
                    )
                if "dc_condition" in r:
                    d = r["dc_condition"]
                    L.append(
                        f"- DC inventory: {d['ramps']} ramp points, {d['missing']} recorded missing; {_fmt(d['non_compliant_share_of_present'], True)} of present ramps non-compliant (inspected {d['inspected']})."
                    )
            else:
                L += [
                    f"- PMR crossings: {r['pmr_crossings']} ({r['pmr_crossings_with_curb']} with curb height). OSM kerb nodes: {r['osm_kerbs']} {r['osm_kerbs_by_value']}."
                ]
                L.append(
                    "- Kerb matching by radius: "
                    + "; ".join(
                        f"{int(b['radius_m'])} m: {b['osm_kerbs_matched']} kerbs → {b['pmr_crossings_with_osm_kerb']} crossings ({_fmt(b['coverage_pmr'], True)} of PMR crossings)"
                        for b in r["kerb_matching_by_radius"]
                    )
                )
                k = r["kerb_vs_pmr_curb"]
                L.append(
                    f"- OSM kerb value × PMR curb (rows {k['rows']}, cols {k['cols']}): {k['matrix']}; mean PMR curb (cm) by OSM value: {k['mean_pmr_curb_cm_by_osm_value']}."
                )
                cl = r["crossing_level"]
                L.append(
                    f"- Crossing level ({cl['crossings_with_osm_kerbs']} crossings, OSM status {cl['osm_status']}): M1 n={cl['M1']['n']}, agreement {_fmt(cl['M1']['raw_agreement'], True)}, κ {_fmt(cl['M1']['kappa'])}, matrix {cl['M1']['confusion']['matrix']}; M2 n={cl['M2']['n']}, agreement {_fmt(cl['M2']['raw_agreement'], True)}, κ {_fmt(cl['M2']['kappa'])}, matrix {cl['M2']['confusion']['matrix']}."
                )
                h = r["kerb_height_vs_pmr"]
                L.append(f"- kerb:height vs PMR curb: n={h['n']}, MAE {h['mae_cm']} cm.")
                p = r["ps_vs_pmr"]
                L.append(
                    f"- Project Sidewalk vs PMR: {p['matched']}/{p['ps_labels']} labels matched; rows {p['rows']} × cols {p['cols']} → {p['matrix']}; M1 κ {_fmt(p['M1']['kappa'])} (n={p['M1']['n']}), M2 κ {_fmt(p['M2']['kappa'])} (n={p['M2']['n']})."
                )
                w = r["width_vs_pmr"]
                L.append(
                    f"- Width: {w['osm_ways_with_width']} OSM ways with width; {w['matched']} matched a measured PMR walk segment; {w['in_category']} inside the PMR category, {w['osm_at_least_lower_bound']} ≥ its lower bound."
                )
            L.append("")
    if x2:
        L += [
            "## X2 — Predicting crowd-audited problems in an unseen city",
            "",
            f"Unit: {x2['unit']}. {x2['edges']} edges in {len(x2['cities'])} cities.",
            "",
            "| City | areas | edges | SurfaceProblem | Obstacle | NoCurbRamp | any | mean audits |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for c in x2["cities"]:
            pv = c["prevalence"]
            L.append(
                f"| {c['city']} | {', '.join(a['name'] for a in c['areas'])} | {c['edges']} | {_fmt(pv['SurfaceProblem'], True)} | {_fmt(pv['Obstacle'], True)} | {_fmt(pv['NoCurbRamp'], True)} | {_fmt(pv['any_problem'], True)} | {c['mean_audits']} |"
            )
        for t in x2["targets"]:
            L += [
                "",
                f"### Target: {t}",
                "",
                "| Protocol | Model | cities | ROC-AUC (mean, min–max) | PR-AUC | prevalence | mean pred | Brier | ECE |",
                "|---|---|---|---|---|---|---|---|---|",
            ]
            for proto in ("random_within_city", "spatial_within_city", "leave_one_city_out"):
                for m in x2["models"]:
                    r = x2["results"][t][proto][m]
                    L.append(
                        f"| {proto} | {m} | {r['cities']} | {_fmt(r['auc'])} ({_fmt(r['auc_min'])}–{_fmt(r['auc_max'])}) | {_fmt(r['pr_auc'])} | {_fmt(r['prevalence'])} | {_fmt(r['mean_pred'])} | {_fmt(r['brier'])} | {_fmt(r['ece'])} |"
                    )
        L += [
            "",
            "### Headline (leave-one-city-out)",
            "",
            "| Target | best model | AUC best | AUC length-only | gain | logistic ECE | after prevalence shift | base-rate ECE |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for t, h in x2.get("headline", {}).items():
            L.append(
                f"| {t} | {h['best_model']} | {_fmt(h['loco_auc'][h['best_model']])} | {_fmt(h['loco_auc']['length_only'])} | "
                f"{h['best_minus_length_only_auc']:+.3f} | {_fmt(h['logistic_loco_ece_before'])} | "
                f"{_fmt(h['logistic_loco_ece_after_prevalence_shift'])} | {_fmt(h['base_rate_loco_ece'])} |"
            )
        L += [
            "",
            "### Audit effort (diagnostic, not a feature)",
            "",
            f"`{json.dumps(x2['audit_effort'])}`",
            "",
            "### Logistic coefficients (standardised, any_problem, all cities)",
            "",
        ]
        L += [
            f"- {c['feature']}: {c['coef']:+.3f}"
            for c in x2["logistic_coefficients_any_problem"][:10]
        ]
    return "\n".join(L) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["x1", "x2"])
    args = ap.parse_args(argv)
    out_json = paths.METRICS / "source_experiments.json"
    prev = json.loads(out_json.read_text(encoding="utf-8")) if out_json.exists() else {}
    x1 = run_x1() if args.only in (None, "x1") else prev.get("x1")
    x2 = run_x2() if args.only in (None, "x2") else prev.get("x2")
    if x2:
        x2["headline"] = x2_headline(x2)
    result = {
        "generated_at": dt.datetime.now(dt.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "x1": x1,
        "x2": x2,
    }
    paths.METRICS.mkdir(parents=True, exist_ok=True)
    out_json.write_text(
        json.dumps(result, indent=1, allow_nan=False), encoding="utf-8", newline="\n"
    )
    (paths.METRICS / "SOURCE_EXPERIMENTS.md").write_text(
        markdown(x1, x2), encoding="utf-8", newline="\n"
    )
    findings = {**result, "notes": NOTES}
    if findings.get("x2"):
        findings["x2"] = {k: v for k, v in findings["x2"].items()}
        findings["x2"]["results"] = {
            t: {p: m for p, m in r.items() if not p.startswith("_")}
            for t, r in findings["x2"]["results"].items()
        }
    (paths.WEB_DATA / "findings.json").write_text(
        json.dumps(findings, separators=(",", ":"), allow_nan=False), encoding="utf-8", newline="\n"
    )
    print(
        f"[ok] wrote {out_json.relative_to(paths.ROOT)}, SOURCE_EXPERIMENTS.md and web/public/data/findings.json"
    )
    return 0


NOTES = [
    "Agreement is computed only where both sources state a class; coverage reports how often a counterpart exists at all.",
    "OSM kerb=yes (kerb of unknown type) and missing PMR curb heights are excluded from agreement, never treated as accessible or inaccessible.",
    "Inventories record the state at their assessment date (DC: 2016); disagreement can reflect real change over time.",
    "X2 labels exist only where volunteers audited; a missing label is not evidence of no problem.",
    "Audit effort (audit/user counts) is excluded from X2 features because it drives label presence.",
    "X2 includes a length-only baseline: longer edges have more sidewalk on which a problem can be labelled, so street length measures exposure, not condition.",
    "X2 calibration is reported before and after a prevalence-only shift that uses the held-out city's observed prevalence; the shifted numbers are a diagnostic, not a deployable model.",
]


if __name__ == "__main__":
    sys.exit(main())
