"""Experiment X2: can open street features predict crowd-audited sidewalk problems
in a city the model has never seen?

Unit of analysis: a Project Sidewalk *audited* street edge (``audit_count >= 1``).
Target: the edge has at least one non-disputed label cluster of a problem type.

Features are restricted to what is known *before* anyone audits a street:
road class, posted/default speed, mean grade (computed by Project Sidewalk from
elevation data), and street-network geometry (length, intersection degree,
dead ends, sinuosity, local street density). Audit effort (audit/user/label
counts) is never a feature: it is how labels come to exist, so it would leak.
"""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

import numpy as np
import pandas as pd

from accessmap.agreement import expected_calibration_error, local_xy
from accessmap.coverage import line_length_m
from accessmap.sources import project_sidewalk as ps
from accessmap.sources.net import fetch_json

TARGETS = ("SurfaceProblem", "Obstacle", "NoCurbRamp", "any_problem")
WAY_TYPES = (
    "residential",
    "tertiary",
    "secondary",
    "primary",
    "unclassified",
    "living_street",
    "trunk",
)
NUMERIC = (
    "speed_kmh",
    "speed_missing",
    "grade_pct",
    "grade_missing",
    "length_m",
    "deg_min",
    "deg_max",
    "dead_end",
    "sinuosity",
    "density_250m",
)
BLOCK_M = 500.0


# --------------------------------------------------------------------------- data


def _bbox_of(geom: dict[str, Any]) -> tuple[float, float, float, float]:
    rings = (
        geom["coordinates"]
        if geom["type"] == "Polygon"
        else [r for poly in geom["coordinates"] for r in poly]
    )
    pts = np.array([p for ring in rings for p in ring], float)
    return (
        float(pts[:, 0].min()),
        float(pts[:, 1].min()),
        float(pts[:, 0].max()),
        float(pts[:, 1].max()),
    )


def select_areas(
    city: str, *, max_regions: int = 3, min_completion: float = 0.7, max_area_deg2: float = 0.0015
) -> list[dict[str, Any]]:
    """Pick a city's most-audited, nearly complete Project Sidewalk neighbourhoods.

    Neighbourhoods with completion >= ``min_completion`` are ranked by audited
    distance; very large polygons are skipped to keep downloads small.
    """
    body = fetch_json(
        "project_sidewalk", f"{ps.base_url(city)}/regions", params={"filetype": "geojson"}
    )
    cands = []
    for f in body.get("features", []):
        p = f["properties"]
        if (p.get("completion_rate") or 0) < min_completion or not f.get("geometry"):
            continue
        w, s, e, n = _bbox_of(f["geometry"])
        if (e - w) * (n - s) > max_area_deg2:
            continue
        cands.append(
            {
                "name": p["name"],
                "audited_km": round(p["audited_distance_m"] / 1000, 1),
                "completion": round(p["completion_rate"], 3),
                "bbox": (w, s, e, n),
            }
        )
    cands.sort(key=lambda c: -c["audited_km"])
    return cands[:max_regions]


def fetch_city(
    city: str, areas: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Audited streets (merged per street_edge_id) and label clusters for the chosen areas."""
    streets: dict[int, dict[str, Any]] = {}
    labels: dict[int, dict[str, Any]] = {}
    for a in areas:
        bbox = ",".join(f"{v:.5f}" for v in a["bbox"])
        for s in ps.fetch_streets(city, bbox):
            if s["id"] is None:
                continue
            if s["id"] in streets:
                streets[s["id"]]["lines"].append(s["geom"])
            else:
                streets[s["id"]] = {**s, "lines": [s["geom"]]}
        for lab in ps.fetch_clusters(city, bbox):
            labels[lab["id"]] = lab
    return list(streets.values()), list(labels.values())


def parse_speed_kmh(v: str | None) -> float | None:
    """Speed limit in km/h (mph converted; unitless values are km/h); None if unparseable.

    >>> [parse_speed_kmh(v) for v in ["25 mph", "50", "30 km/h", None, "walk"]]
    [40.2, 50.0, 30.0, None, None]
    """
    if not v:
        return None
    m = re.match(r"\s*(\d+(?:\.\d+)?)\s*(mph|km/h|kmh|kph)?", str(v).lower())
    if not m:
        return None
    x = float(m.group(1))
    return round(x * 1.609344 if m.group(2) == "mph" else x, 1)


def edge_table(
    city: str, streets: list[dict[str, Any]], labels: list[dict[str, Any]]
) -> pd.DataFrame:
    """One row per audited edge: features, targets, audit-effort fields (for diagnostics only)."""
    streets = [s for s in streets if s["audit_count"] >= 1]
    if not streets:
        return pd.DataFrame()

    # endpoints rounded to ~1 m identify shared intersections
    def key(pt):
        return (round(pt[0], 5), round(pt[1], 5))

    ends = []
    deg: dict[tuple[float, float], int] = defaultdict(int)
    for s in streets:
        first, last = s["lines"][0][0], s["lines"][-1][-1]
        ends.append((key(first), key(last)))
        deg[key(first)] += 1
        deg[key(last)] += 1
    mids = np.array(
        [
            s["lines"][len(s["lines"]) // 2][len(s["lines"][len(s["lines"]) // 2]) // 2]
            for s in streets
        ],
        float,
    )
    lat0 = float(mids[:, 1].mean())
    xy = local_xy(mids[:, 0], mids[:, 1], lat0)
    from scipy.spatial import cKDTree

    density = np.array([len(v) - 1 for v in cKDTree(xy).query_ball_point(xy, 250.0)])

    lab_by_edge: dict[int, set[str]] = defaultdict(set)
    for lab in labels:
        if lab["validation"] != "disputed" and lab["street_edge_id"] is not None:
            lab_by_edge[lab["street_edge_id"]].add(lab["label_type"])

    rows = []
    for i, s in enumerate(streets):
        length = sum(line_length_m(line) for line in s["lines"])
        a, b = s["lines"][0][0], s["lines"][-1][-1]
        chord = float(
            np.hypot(
                *(
                    local_xy([a[0], b[0]], [a[1], b[1]], lat0)[1]
                    - local_xy([a[0], b[0]], [a[1], b[1]], lat0)[0]
                )
            )
        )
        d0, d1 = deg[ends[i][0]] - 1, deg[ends[i][1]] - 1
        speed = parse_speed_kmh(s["max_speed"])
        grade = s["mean_grade"]
        types = lab_by_edge.get(s["id"], set())
        rows.append(
            {
                "city": city,
                "edge_id": s["id"],
                "x": xy[i, 0],
                "y": xy[i, 1],
                "way_type": s["way_type"] if s["way_type"] in WAY_TYPES else "other",
                "speed_kmh": speed if speed is not None else np.nan,
                "speed_missing": float(speed is None),
                "grade_pct": abs(float(grade)) * 100 if grade is not None else np.nan,
                "grade_missing": float(grade is None),
                "length_m": length,
                "deg_min": float(min(d0, d1)),
                "deg_max": float(max(d0, d1)),
                "dead_end": float(min(d0, d1) == 0),
                "sinuosity": min(length / chord, 5.0) if chord > 1 else 1.0,
                "density_250m": float(density[i]),
                "audit_count": s["audit_count"],
                "user_count": s["user_count"],
                **{t: int(t in types) for t in TARGETS[:-1]},
                "any_problem": int(bool(types & set(TARGETS[:-1]))),
            }
        )
    return pd.DataFrame(rows)


# --------------------------------------------------------------------------- modelling


def design_matrix(
    df: pd.DataFrame, fill: dict[str, float] | None = None
) -> tuple[np.ndarray, dict[str, float], list[str]]:
    """One-hot road class + numeric features; NaNs filled with training medians."""
    fill = fill or {c: float(np.nanmedian(df[c])) if df[c].notna().any() else 0.0 for c in NUMERIC}
    num = df[list(NUMERIC)].fillna(fill).to_numpy(float)
    cats = [*WAY_TYPES, "other"]
    onehot = np.stack([(df["way_type"] == c).to_numpy(float) for c in cats], axis=1)
    return np.hstack([num, onehot]), fill, [*NUMERIC, *[f"way_type={c}" for c in cats]]


def fit_predict(
    model: str, train: pd.DataFrame, test: pd.DataFrame, target: str, seed: int = 42
) -> np.ndarray:
    y = train[target].to_numpy()
    base = float(y.mean())
    if model == "base_rate" or y.min() == y.max():
        return np.full(len(test), base)
    if model == "way_type_rate":
        # smoothed per-class prevalence (pseudo-count 10 towards the base rate)
        g = train.groupby("way_type")[target].agg(["sum", "count"])
        rate = ((g["sum"] + 10 * base) / (g["count"] + 10)).to_dict()
        return test["way_type"].map(rate).fillna(base).to_numpy(float)
    if model == "length_only":
        # exposure baseline: longer edges have more sidewalk on which a problem can be labelled
        from sklearn.linear_model import LogisticRegression

        xl = np.log1p(train[["length_m"]].to_numpy(float))
        m = LogisticRegression(max_iter=1000).fit(xl, y)
        return m.predict_proba(np.log1p(test[["length_m"]].to_numpy(float)))[:, 1]
    Xtr, fill, _ = design_matrix(train)
    Xte, _, _ = design_matrix(test, fill)
    if model == "logistic":
        from sklearn.linear_model import LogisticRegression
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler

        m = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, C=1.0))
    elif model == "hgb":
        from sklearn.ensemble import HistGradientBoostingClassifier

        m = HistGradientBoostingClassifier(
            max_depth=4, learning_rate=0.05, max_iter=300, l2_regularization=1.0, random_state=seed
        )
    else:
        raise ValueError(model)
    return m.fit(Xtr, y).predict_proba(Xte)[:, 1]


def metrics(y: np.ndarray, p: np.ndarray) -> dict[str, float | None]:
    from sklearn.metrics import average_precision_score, roc_auc_score

    y = np.asarray(y)
    two = y.min() != y.max()
    return {
        "n": int(len(y)),
        "prevalence": round(float(y.mean()), 4),
        "mean_pred": round(float(np.mean(p)), 4),
        "auc": round(float(roc_auc_score(y, p)), 4) if two else None,
        "pr_auc": round(float(average_precision_score(y, p)), 4) if two else None,
        "brier": round(float(np.mean((p - y) ** 2)), 4),
        "ece": round(expected_calibration_error(y, p), 4),
    }


def spatial_blocks(df: pd.DataFrame, size: float = BLOCK_M) -> np.ndarray:
    """Integer id of the square spatial block (``size`` metres) containing each row's x/y.

    >>> spatial_blocks(pd.DataFrame({"x": [0, 499, 501], "y": [0, 0, 0]})).tolist()
    [0, 0, 1]
    """
    bx = np.floor(df["x"].to_numpy() / size).astype(np.int64)
    by = np.floor(df["y"].to_numpy() / size).astype(np.int64)
    _, inv = np.unique(np.c_[bx, by], axis=0, return_inverse=True)
    return inv.ravel()


def shift_intercept(p: np.ndarray, target_mean: float) -> np.ndarray:
    """Shift logits by a constant so the mean prediction equals ``target_mean``
    (a prevalence-only recalibration; ranking and AUC are unchanged).

    >>> q = shift_intercept(np.array([0.1, 0.2, 0.4]), 0.5)
    >>> round(float(q.mean()), 3), bool(np.all(np.diff(q) > 0))
    (0.5, True)
    """
    from scipy.optimize import brentq

    lp = np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6)))
    t = min(max(target_mean, 1e-4), 1 - 1e-4)
    c = brentq(lambda c: float(np.mean(1 / (1 + np.exp(-(lp + c))))) - t, -30, 30)
    return 1 / (1 + np.exp(-(lp + c)))
