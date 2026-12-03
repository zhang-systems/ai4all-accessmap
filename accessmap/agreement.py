"""Cross-source agreement: spatial matching and agreement statistics.

Used by ``pipeline/run_source_experiments.py`` (experiment X1) to measure how
often independent sources (OpenStreetMap, municipal inventories, Project
Sidewalk crowd audits, the Amsterdam PMR survey) describe the same piece of
infrastructure in the same way.

Everything here is a pure function on arrays so it can be unit-tested offline.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import numpy as np

from accessmap import schema as S


def local_xy(lon: Sequence[float], lat: Sequence[float], lat0: float) -> np.ndarray:
    """Equirectangular projection to metres around ``lat0`` (adequate for < 10 km).

    >>> xy = local_xy([0.0, 0.001], [52.0, 52.0], 52.0)
    >>> round(float(xy[1, 0] - xy[0, 0]), 1)
    68.5
    """
    r = 6_371_008.8
    lon_a, lat_a = np.asarray(lon, float), np.asarray(lat, float)
    return np.c_[np.radians(lon_a) * r * np.cos(np.radians(lat0)), np.radians(lat_a) * r]


def match_one_to_one(
    a_xy: np.ndarray, b_xy: np.ndarray, radius: float
) -> list[tuple[int, int, float]]:
    """Greedy one-to-one matching: closest pairs first, each item used at most once.

    Returns ``[(i, j, distance_m)]`` sorted by ``i``.

    >>> a = np.array([[0.0, 0.0], [10.0, 0.0]])
    >>> b = np.array([[1.0, 0.0], [2.0, 0.0], [50.0, 0.0]])
    >>> match_one_to_one(a, b, 15.0)
    [(0, 0, 1.0), (1, 1, 8.0)]
    """
    if len(a_xy) == 0 or len(b_xy) == 0:
        return []
    from scipy.spatial import cKDTree

    tree = cKDTree(b_xy)
    cand: list[tuple[float, int, int]] = []
    for i, js in enumerate(tree.query_ball_point(a_xy, radius)):
        for j in js:
            cand.append((float(np.hypot(*(a_xy[i] - b_xy[j]))), i, j))
    cand.sort()
    used_a, used_b, out = set(), set(), []
    for d, i, j in cand:
        if i in used_a or j in used_b:
            continue
        used_a.add(i)
        used_b.add(j)
        out.append((i, j, round(d, 2)))
    return sorted(out)


def nearest_within(
    a_xy: np.ndarray, b_xy: np.ndarray, radius: float
) -> list[tuple[int, int, float]]:
    """Each ``a`` item's nearest ``b`` within ``radius`` (``b`` may be reused).

    >>> nearest_within(np.array([[0.0, 0.0], [3.0, 0.0]]), np.array([[1.0, 0.0]]), 5.0)
    [(0, 0, 1.0), (1, 0, 2.0)]
    """
    if len(a_xy) == 0 or len(b_xy) == 0:
        return []
    from scipy.spatial import cKDTree

    d, j = cKDTree(b_xy).query(a_xy, distance_upper_bound=radius)
    return [
        (i, int(jj), round(float(dd), 2))
        for i, (dd, jj) in enumerate(zip(d, j, strict=True))
        if np.isfinite(dd)
    ]


def confusion(
    a: Sequence[Any], b: Sequence[Any], labels_a: Sequence[Any], labels_b: Sequence[Any]
) -> list[list[int]]:
    """Counts with rows = ``labels_a`` and columns = ``labels_b``; pairs with other values are ignored.

    >>> confusion(["x", "x", "y"], ["p", "q", "q"], ["x", "y"], ["p", "q"])
    [[1, 1], [0, 1]]
    """
    ia = {v: k for k, v in enumerate(labels_a)}
    ib = {v: k for k, v in enumerate(labels_b)}
    m = [[0] * len(labels_b) for _ in labels_a]
    for x, y in zip(a, b, strict=True):
        if x in ia and y in ib:
            m[ia[x]][ib[y]] += 1
    return m


def cohen_kappa(matrix: Sequence[Sequence[int]]) -> float | None:
    """Cohen's kappa for a square confusion matrix; None when undefined.

    >>> cohen_kappa([[20, 5], [10, 15]])
    0.4
    >>> cohen_kappa([[10, 0], [0, 0]]) is None   # one class only: chance agreement is 1
    True
    """
    m = np.asarray(matrix, float)
    n = m.sum()
    if n == 0 or m.shape[0] != m.shape[1]:
        return None
    po = np.trace(m) / n
    pe = float((m.sum(axis=0) * m.sum(axis=1)).sum() / n**2)
    if pe >= 1.0:
        return None
    return round(float((po - pe) / (1 - pe)), 4)


def binary_agreement(a: Sequence[Any], b: Sequence[Any], labels: Sequence[Any]) -> dict[str, Any]:
    """Raw agreement, kappa and the confusion matrix for two raters on the same label set.

    ``labels[0]`` is the "positive" (accessible) class and ``labels[1]`` the barrier class.
    ``barrier_recall`` = share of ``a``'s barrier items that ``b`` also calls barriers;
    ``barrier_precision`` = share of ``b``'s barrier items that ``a`` confirms. With rare
    barriers, kappa and these two shares are more informative than raw agreement.

    >>> r = binary_agreement(["ok", "ok", "bad", "bad"], ["ok", "bad", "bad", "ok"], ["ok", "bad"])
    >>> r["n"], r["raw_agreement"], r["kappa"], r["barrier_recall"], r["barrier_precision"]
    (4, 0.5, 0.0, 0.5, 0.5)
    """
    m = confusion(a, b, labels, labels)
    n = int(np.sum(m))
    barrier_a = m[1][0] + m[1][1]
    barrier_b = m[0][1] + m[1][1]
    return {
        "n": n,
        "confusion": {"labels": list(labels), "matrix": m},
        "raw_agreement": round((m[0][0] + m[1][1]) / n, 4) if n else None,
        "kappa": cohen_kappa(m),
        "barrier_recall": round(m[1][1] / barrier_a, 4) if barrier_a else None,
        "barrier_precision": round(m[1][1] / barrier_b, 4) if barrier_b else None,
    }


def osm_kerb_class(kerb: str | None) -> str | None:
    """OSM ``kerb=*`` → ``step_free`` / ``raised``; unknown type or missing → None.

    >>> [osm_kerb_class(k) for k in ["lowered", "flush", "no", "raised", "rolled", "yes", None]]
    ['step_free', 'step_free', 'step_free', 'raised', 'raised', None, None]
    """
    flag = S.KERB_STEP_FREE.get(kerb) if kerb else None
    if flag is None:
        return None
    return "step_free" if flag else "raised"


def expected_calibration_error(y: np.ndarray, p: np.ndarray, bins: int = 10) -> float:
    """Equal-width-bin ECE: Σ_b (n_b/N)·|mean(y_b) − mean(p_b)|.

    >>> round(expected_calibration_error(np.array([0, 1, 0, 1]), np.array([0.5, 0.5, 0.5, 0.5])), 4)
    0.0
    >>> round(expected_calibration_error(np.array([0, 0, 0, 0]), np.array([0.9, 0.9, 0.1, 0.1])), 4)
    0.5
    """
    y, p = np.asarray(y, float), np.clip(np.asarray(p, float), 0, 1)
    idx = np.minimum((p * bins).astype(int), bins - 1)
    ece = 0.0
    for b in range(bins):
        sel = idx == b
        if sel.any():
            ece += sel.mean() * abs(y[sel].mean() - p[sel].mean())
    return float(ece)


def spearman(x: Sequence[float], y: Sequence[float]) -> float | None:
    """Spearman rank correlation (average ranks for ties); None if undefined.

    >>> spearman([1, 2, 3, 4], [10, 20, 30, 40])
    1.0
    """
    from scipy.stats import spearmanr

    if len(x) < 3 or len(set(x)) < 2 or len(set(y)) < 2:
        return None
    return round(float(spearmanr(x, y).statistic), 4)
