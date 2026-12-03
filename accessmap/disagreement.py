"""Corners where independent sources contradict each other.

Each source states, for a corner, either ``ramp`` (a curb ramp / step-free kerb)
or ``no_ramp`` (no ramp / raised kerb). Records from different sources are
linked into corners, and a corner is a *disagreement* when its sources state
different classes. These are the corners most worth checking on the ground: at
least one source is wrong, or the street changed.

Matching is deliberately conservative, because a false match manufactures a
false disagreement:

1. **Mutual nearest neighbours.** Two records from different sources are linked
   only if each is the other's nearest labelled record of that source, within
   ``radius`` metres.
2. **Components with checks.** Links are joined into components (corners). A
   component is *ambiguous*, and excluded, if it contains two records from the
   same source (a transitive chain such as a1-b-a2) or if its diameter exceeds
   ``radius`` (a chain stretched across neighbouring corners).
3. **Sensitivity.** ``sensitivity`` re-runs the matching at several radii and
   reports how stable the set of disagreements is.
"""

from __future__ import annotations

from itertools import combinations
from typing import Any

import numpy as np


def mutual_nearest(xa: np.ndarray, xb: np.ndarray, radius: float) -> list[tuple[int, int, float]]:
    """Pairs (i, j, d) where a_i and b_j are each other's nearest neighbour within ``radius``.

    >>> a = np.array([[0.0, 0], [6.0, 0]])
    >>> b = np.array([[4.0, 0]])
    >>> mutual_nearest(a, b, 10)  # b's nearest is a1 (2 m), a0's nearest is b (4 m) but not mutual
    [(1, 0, 2.0)]
    """
    if len(xa) == 0 or len(xb) == 0:
        return []
    from scipy.spatial import cKDTree

    da, ja = cKDTree(xb).query(xa, distance_upper_bound=radius)
    db, ib = cKDTree(xa).query(xb, distance_upper_bound=radius)
    out = []
    for i, (d, j) in enumerate(zip(da, ja, strict=True)):
        if np.isfinite(d) and ib[j] == i:
            out.append((i, int(j), round(float(d), 2)))
    return out


def corners(sources: dict[str, dict[str, Any]], radius: float = 10.0) -> list[dict[str, Any]]:
    """Link labelled records into corners and flag ambiguous ones.

    ``sources`` maps a source name to ``{"xy": (n, 2) metres, "label": [...]}``;
    records with a ``None`` label are ignored. Returns one record per component
    with at least two sources: ``{"members": {source: index}, "status": "ok" |
    "duplicate_source" | "stretched", "diameter": metres}``. For ambiguous
    components ``members`` keeps every record as a list.

    >>> s = {"a": {"xy": np.array([[0.0, 0], [100, 0]]), "label": ["ramp", "ramp"]},
    ...      "b": {"xy": np.array([[3.0, 0], [300, 0]]), "label": ["no_ramp", "ramp"]},
    ...      "c": {"xy": np.array([[5.0, 0]]), "label": [None]}}
    >>> [(c["members"], c["status"]) for c in corners(s)]
    [({'a': 0, 'b': 0}, 'ok')]
    """
    names = sorted(sources)
    keep = {n: [i for i, lab in enumerate(sources[n]["label"]) if lab is not None] for n in names}
    pts = {n: np.asarray(sources[n]["xy"], dtype=float) for n in names}
    parent: dict[tuple[str, int], tuple[str, int]] = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for na, nb in combinations(names, 2):
        ia, ib = keep[na], keep[nb]
        if not ia or not ib:
            continue
        for i, j, _ in mutual_nearest(pts[na][ia], pts[nb][ib], radius):
            ra, rb = find((na, ia[i])), find((nb, ib[j]))
            if ra != rb:
                parent[max(ra, rb)] = min(ra, rb)

    groups: dict[tuple[str, int], list[tuple[str, int]]] = {}
    for node in list(parent):
        groups.setdefault(find(node), []).append(node)
    out = []
    for nodes in groups.values():
        srcs = [n for n, _ in nodes]
        if len(set(srcs)) < 2:
            continue
        xy = np.array([pts[n][i] for n, i in nodes])
        diameter = float(max(np.hypot(*(p - q)) for p, q in combinations(xy, 2)))
        if len(srcs) != len(set(srcs)):
            status = "duplicate_source"
        elif diameter > radius:
            status = "stretched"
        else:
            status = "ok"
        if status == "ok":
            members: dict[str, Any] = {n: i for n, i in nodes}
        else:
            members = {}
            for n, i in nodes:
                members.setdefault(n, []).append(i)
        out.append({"members": members, "status": status, "diameter": round(diameter, 2)})
    return sorted(out, key=lambda c: sorted((k, str(v)) for k, v in c["members"].items()))


def classify(corner: dict[str, int], sources: dict[str, dict[str, Any]]) -> str:
    """``agree`` or ``disagree`` from the stated classes at one unambiguous corner.

    >>> s = {"a": {"label": ["ramp"]}, "b": {"label": ["no_ramp"]}}
    >>> classify({"a": 0, "b": 0}, s), classify({"a": 0}, s)
    ('disagree', 'agree')
    """
    labels = {sources[n]["label"][i] for n, i in corner.items()}
    return "disagree" if len(labels) > 1 else "agree"


def corner_key(members: dict[str, int]) -> tuple[tuple[str, int], ...]:
    """Identity of a corner by its records (for comparing runs)."""
    return tuple(sorted(members.items()))


def summarise(sources: dict[str, dict[str, Any]], radius: float) -> dict[str, Any]:
    cs = corners(sources, radius)
    ok = [c for c in cs if c["status"] == "ok"]
    dis = [c for c in ok if classify(c["members"], sources) == "disagree"]
    return {
        "radius_m": radius,
        "corners": len(cs),
        "ok": len(ok),
        "duplicate_source": sum(c["status"] == "duplicate_source" for c in cs),
        "stretched": sum(c["status"] == "stretched" for c in cs),
        "disagreements": len(dis),
        "disagreement_rate": round(len(dis) / len(ok), 4) if ok else None,
        "median_diameter_m": round(float(np.median([c["diameter"] for c in ok])), 2)
        if ok
        else None,
        "_keys": {corner_key(c["members"]) for c in dis},
    }


def sensitivity(
    sources: dict[str, dict[str, Any]], radii=(5.0, 10.0, 15.0, 20.0), reference: float = 10.0
) -> list[dict[str, Any]]:
    """Per-radius counts, plus the Jaccard overlap of each run's disagreements with the reference run's.

    Overlap is computed on records, not corners, so that a corner that gains a third
    source at a larger radius still counts as the same disagreement.
    """
    runs = [summarise(sources, r) for r in radii]
    ref = next(r for r in runs if r["radius_m"] == reference)

    def records(keys):
        return {m for k in keys for m in k}

    ref_rec = records(ref["_keys"])
    for r in runs:
        rec = records(r["_keys"])
        union = rec | ref_rec
        r["jaccard_vs_reference"] = round(len(rec & ref_rec) / len(union), 3) if union else None
    for r in runs:
        r.pop("_keys")
    return runs
