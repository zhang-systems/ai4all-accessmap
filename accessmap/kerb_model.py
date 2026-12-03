"""X3: can the kerb status of an undocumented OSM crossing be estimated?

Unit: an OSM crossing unit (``accessmap.sources.osm.crossing_units``). Label: its
combined kerb status, ``raised`` (1) or ``step_free`` (0); undocumented crossings
and kerbs of unknown type are unlabelled. ``raised`` is the minority, costly class:
predicting step-free where there is a raised kerb sends a wheelchair user to a
barrier.

Features are restricted to what is known for an *undocumented* crossing:

* static tags: crossing control, tactile paving, island, whether a crossing way is
  mapped, class / speed limit / lanes of the crossed road;
* documentation context: crossings and documented share within 150 m (whether a
  neighbour is documented is known everywhere; its label is not used);
* spatial lag: distance to the nearest *labelled pool* crossing and the raised
  share among its ``K`` nearest. The pool is always restricted to training labels
  (``lag_features``), so test labels never leak into features.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from accessmap import agreement as A
from accessmap.sources import osm

K = 5
DENSITY_M = 150.0
LIGHT_QUERY = """[out:json][timeout:180][bbox:{bbox}];
(
  way[highway~"^(footway|path|cycleway)$"][footway=crossing];
  way[highway~"^(footway|path|cycleway)$"][path=crossing];
  way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|living_street)(_link)?$"];
  node[highway=crossing];
  node[kerb];
  node[barrier=kerb];
)->.n;
.n out body geom qt;
"""
CONTROLS = ["traffic_signals", "marked", "unmarked", "none"]
TACTILE = ["yes", "no", "incorrect", "none"]
ROAD_RANK = {c: i for i, c in enumerate(osm.ROAD_CLASSES)}  # motorway=0 ... living_street=8
NUMERIC = [
    "island",
    "has_way",
    "road_rank",
    "road_missing",
    "maxspeed_kmh",
    "speed_missing",
    "lanes",
    "lanes_missing",
    "n_150",
    "doc_share_150",
]
LAG = ["lag_dist", "lag_raised_share", "lag_mean_dist"]


def parse_speed_kmh(v: str | None) -> float | None:
    """Speed limit in km/h; mph converted; unparseable values give None.

    >>> parse_speed_kmh("25 mph"), parse_speed_kmh("30"), parse_speed_kmh("walk")
    (40.2, 30.0, None)
    """
    import re

    if not v:
        return None
    m = re.match(r"\s*(\d+(?:\.\d+)?)\s*(mph)?", str(v).lower())
    if not m:
        return None
    x = float(m.group(1))
    return round(x * 1.609344 if m.group(2) else x, 1)


def crossing_table(elements: list[dict[str, Any]], city: str, area: str) -> pd.DataFrame:
    """One row per crossing unit with static features, label and local x/y (metres)."""
    parsed = osm.parse(elements)
    units = osm.crossing_units(parsed)
    if not units:
        return pd.DataFrame()
    road_of: dict[int, dict[str, Any]] = {}
    for r in parsed["roads"]:
        for n in r["nodes"]:
            cur = road_of.get(n)
            if cur is None or ROAD_RANK.get(r["highway"], 99) < ROAD_RANK.get(cur["highway"], 99):
                road_of[n] = r
    way_nodes = {p["osm"]: p["nodes"] for p in parsed["paths"] if p["kind"] == "crossing"}
    rows = []
    for u in units:
        ref = u["osm"]
        nodes = [int(ref[1:])] if ref.startswith("n") else way_nodes.get(ref, [])
        road = next((road_of[n] for n in nodes if n in road_of), None)
        speed = parse_speed_kmh(road.get("maxspeed")) if road else None
        lanes = road.get("lanes") if road else None
        try:
            lanes_f = float(str(lanes).split(";")[0]) if lanes else None
        except ValueError:
            lanes_f = None
        st = u["kerb_status"]
        rows.append(
            {
                "city": city,
                "area": area,
                "osm": ref,
                "lon": u["lon"],
                "lat": u["lat"],
                "label": 1.0 if st == "raised" else 0.0 if st == "step_free" else np.nan,
                "documented": st != "undocumented",
                "control": u["control"] or "none",
                "tactile": u["tactile"] or "none",
                "island": float(bool(u["island"])),
                "has_way": float(bool(u["has_way"])),
                "road_rank": float(ROAD_RANK.get(road["highway"], np.nan)) if road else np.nan,
                "maxspeed_kmh": speed if speed is not None else np.nan,
                "lanes": lanes_f if lanes_f is not None else np.nan,
            }
        )
    df = pd.DataFrame(rows)
    xy = A.local_xy(df["lon"].to_numpy(), df["lat"].to_numpy(), float(df["lat"].mean()))
    df["x"], df["y"] = xy[:, 0], xy[:, 1]
    df["road_missing"] = df["road_rank"].isna().astype(float)
    df["speed_missing"] = df["maxspeed_kmh"].isna().astype(float)
    df["lanes_missing"] = df["lanes"].isna().astype(float)
    # Documentation context (uses whether neighbours are documented, never their labels).
    from scipy.spatial import cKDTree

    tree = cKDTree(xy)
    doc = df["documented"].to_numpy()
    n150, share = [], []
    for i, idx in enumerate(tree.query_ball_point(xy, DENSITY_M)):
        others = [j for j in idx if j != i]
        n150.append(len(others))
        share.append(float(np.mean(doc[others])) if others else np.nan)
    df["n_150"] = n150
    df["doc_share_150"] = share
    return df


def lag_features(
    qxy: np.ndarray, pool_xy: np.ndarray, pool_y: np.ndarray, exclude_self: bool = False, k: int = K
) -> np.ndarray:
    """Spatial lag from a labelled pool: [nearest distance, raised share of k nearest, their mean distance].

    With ``exclude_self`` the query points are the pool itself and each point's own
    label is skipped (leave-one-out).

    >>> pool = np.array([[0.0, 0], [10, 0], [20, 0]]); y = np.array([1.0, 0, 0])
    >>> lag_features(np.array([[1.0, 0]]), pool, y, k=2).round(2).tolist()
    [[1.0, 0.5, 5.0]]
    >>> lag_features(pool, pool, y, exclude_self=True, k=1)[:, 1].tolist()
    [0.0, 1.0, 0.0]
    """
    out = np.full((len(qxy), 3), np.nan)
    if len(pool_xy) == 0 or len(qxy) == 0:
        return out
    from scipy.spatial import cKDTree

    kk = min(len(pool_xy), k + (1 if exclude_self else 0))
    d, j = cKDTree(pool_xy).query(qxy, k=kk)
    d = np.atleast_2d(d.reshape(len(qxy), -1))
    j = np.atleast_2d(j.reshape(len(qxy), -1))
    if exclude_self:
        d, j = d[:, 1:], j[:, 1:]
    if d.shape[1] == 0:
        return out
    out[:, 0] = d[:, 0]
    out[:, 1] = pool_y[j].mean(axis=1)
    out[:, 2] = d.mean(axis=1)
    return out


def static_matrix(df: pd.DataFrame) -> np.ndarray:
    cols = [df[c].to_numpy(float) for c in NUMERIC]
    cols += [(df["control"] == c).to_numpy(float) for c in CONTROLS]
    cols += [(df["tactile"] == t).to_numpy(float) for t in TACTILE]
    return np.column_stack(cols)


FEATURE_NAMES = (
    NUMERIC + [f"control={c}" for c in CONTROLS] + [f"tactile={t}" for t in TACTILE] + LAG
)


def design(
    df: pd.DataFrame, lag: np.ndarray, fill: np.ndarray | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Static features + lag; NaNs filled with training medians (returned for reuse)."""
    X = np.column_stack([static_matrix(df), lag])
    if fill is None:
        fill = np.nanmedian(np.where(np.isfinite(X), X, np.nan), axis=0)
        fill = np.where(np.isfinite(fill), fill, 0.0)
    X = np.where(np.isnan(X), fill, X)
    return X, fill


def fit_predict(
    model: str, Xtr: np.ndarray, ytr: np.ndarray, Xte: np.ndarray, seed: int = 42
) -> np.ndarray:
    if model == "logistic":
        from sklearn.linear_model import LogisticRegression
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler

        m = make_pipeline(
            StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced", C=0.5)
        )
    elif model == "hgb":
        from sklearn.ensemble import HistGradientBoostingClassifier

        m = HistGradientBoostingClassifier(
            max_depth=4,
            learning_rate=0.06,
            max_iter=250,
            class_weight="balanced",
            random_state=seed,
        )
    else:
        raise ValueError(model)
    m.fit(Xtr, ytr)
    p = m.predict_proba(Xte)[:, 1]
    # class_weight="balanced" shifts probabilities; recalibrate to the training prevalence
    # with a single intercept shift so calibration metrics are meaningful.
    p_tr = m.predict_proba(Xtr)[:, 1]
    return shift_to_mean(p, p_tr, float(ytr.mean()))


def shift_to_mean(p: np.ndarray, p_ref: np.ndarray, target: float) -> np.ndarray:
    """Shift logits by one constant so that mean(p_ref) equals ``target``; apply it to ``p``.

    >>> p = np.array([0.5, 0.5]); round(float(shift_to_mean(p, p, 0.2)[0]), 3)
    0.2
    """
    from scipy.optimize import brentq

    eps = 1e-6
    lr = np.log(np.clip(p_ref, eps, 1 - eps) / (1 - np.clip(p_ref, eps, 1 - eps)))
    lp = np.log(np.clip(p, eps, 1 - eps) / (1 - np.clip(p, eps, 1 - eps)))
    target = min(max(target, 1e-4), 1 - 1e-4)

    def f(b):
        return float(np.mean(1 / (1 + np.exp(-(lr + b))))) - target

    b = brentq(f, -30, 30)
    return 1 / (1 + np.exp(-(lp + b)))


def metrics(y: np.ndarray, p: np.ndarray, confident: float = 0.1) -> dict[str, Any]:
    """AUC / PR-AUC for ``raised``, Brier, ECE, and the confident-step-free error rate.

    ``confident_step_free_error``: among crossings predicted step-free with
    P(raised) <= ``confident`` (i.e. P(step-free) >= 0.9), the share that is raised.
    """
    from sklearn.metrics import average_precision_score, roc_auc_score

    y = np.asarray(y, float)
    p = np.asarray(p, float)
    both = 0 < y.sum() < len(y)
    conf = p <= confident
    return {
        "n": int(len(y)),
        "positives": int(y.sum()),
        "prevalence": round(float(y.mean()), 4) if len(y) else None,
        "auc": round(float(roc_auc_score(y, p)), 4) if both else None,
        "pr_auc": round(float(average_precision_score(y, p)), 4) if both else None,
        "brier": round(float(np.mean((p - y) ** 2)), 4) if len(y) else None,
        "ece": round(A.expected_calibration_error(y, p), 4) if len(y) else None,
        "confident_step_free_n": int(conf.sum()),
        "confident_step_free_error": round(float(y[conf].mean()), 4) if conf.any() else None,
    }


def spatial_blocks(x: np.ndarray, y: np.ndarray, size: float) -> np.ndarray:
    """Integer block id per point for ``size`` metre squares.

    >>> spatial_blocks(np.array([0.0, 399, 401]), np.array([0.0, 0, 0]), 400).tolist()
    [0, 0, 1]
    """
    bx = np.floor(x / size).astype(np.int64)
    by = np.floor(y / size).astype(np.int64)
    _, inv = np.unique(np.c_[bx, by], axis=0, return_inverse=True)
    return inv.ravel()


def haversine_m(lon1, lat1, lon2, lat2) -> float:
    r = 6_371_008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))
