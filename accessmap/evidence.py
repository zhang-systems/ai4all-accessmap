"""Evidence status for corners: an explicit decision table, not a probability.

Every corner or crossing location gets one of five statuses from the records that
sources state about it. A record is ``{"source", "label", "date"}`` where ``label``
is ``ramp`` (curb ramp / step-free kerb) or ``no_ramp`` (no ramp / raised kerb) and
``date`` is the observation date (``YYYY-MM-DD``, ``YYYY`` or ``None`` = undated;
OpenStreetMap tags carry no per-tag date in our data, so OSM is always undated).

A record is **old** when it is dated and its year is before ``stale_before``
(default 2018). Rules are applied top to bottom; the first match wins:

====  =================================================================  ===========  ========
rule  condition                                                          status       class
====  =================================================================  ===========  ========
R0    no record states a class (mapped crossing only)                    unknown      null
R1    one record, not old                                                single       its class
R2    one record, old                                                    outdated     its class
R3    ≥ 2 sources, all the same class, at least one record not old       agreeing     that class
R4    ≥ 2 sources, all the same class, every record old                  outdated     that class
R5    classes differ; the newest dated record is strictly newer than     outdated     newest's
      every record contradicting it, and all contradicting records                    class
      are dated
R6    classes differ otherwise                                           conflicting  null
====  =================================================================  ===========  ========

"Not old" includes undated records: an undated confirmation is not evidence of age.
There is no majority vote in R5/R6, because sources are not independent (OSM and
Project Sidewalk in Seattle agree far more with each other than with the city), so
two correlated sources must not outvote a third. Dates are compared at the finest
precision both records have: two full dates by day, otherwise by calendar year
(equal years are a tie, never "newer").

Reliability numbers attached to these categories are empirical agreement rates with
Wilson 95% intervals (``wilson``), never model scores.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Iterable, Sequence
from typing import Any

import numpy as np

STATUSES = ["agreeing", "single", "conflicting", "outdated", "unknown"]
CLASSES = ["ramp", "no_ramp"]
RULES = ["R0", "R1", "R2", "R3", "R4", "R5", "R6"]
STALE_BEFORE = 2018
Z95 = 1.959963984540054

DECISION_TABLE = [
    {"rule": "R0", "status": "unknown", "class": "null",
     "condition": "A mapped OSM crossing whose kerbs have no step-free/raised class, and no record of any source states a class within the matching radius."},
    {"rule": "R1", "status": "single", "class": "its class",
     "condition": "Exactly one source states a class, and its record is undated or observed in or after the stale year."},
    {"rule": "R2", "status": "outdated", "class": "its class",
     "condition": "Exactly one source states a class, and its record was observed before the stale year."},
    {"rule": "R3", "status": "agreeing", "class": "the shared class",
     "condition": "Two or more sources state the same class, and at least one record is undated or observed in or after the stale year."},
    {"rule": "R4", "status": "outdated", "class": "the shared class",
     "condition": "Two or more sources state the same class, and every record was observed before the stale year."},
    {"rule": "R5", "status": "outdated", "class": "class of the newest dated record",
     "condition": "Sources state different classes; the newest dated record is strictly newer than every record that contradicts it, and every contradicting record is dated."},
    {"rule": "R6", "status": "conflicting", "class": "null",
     "condition": "Sources state different classes and R5 does not apply (e.g. an undated OSM kerb contradicts, or dates tie)."},
]  # fmt: skip


def year_of(date: str | None) -> int | None:
    """Calendar year of an ISO date or year string.

    >>> year_of("2015-08-17"), year_of("2016"), year_of(None), year_of("")
    (2015, 2016, None, None)
    """
    if not date:
        return None
    try:
        return int(str(date)[:4])
    except ValueError:
        return None


def compare_dates(a: str | None, b: str | None) -> int | None:
    """+1 if ``a`` is newer, -1 if older, 0 if a tie at the common precision, None if undated.

    >>> compare_dates("2019-05-16", "2019-03-01"), compare_dates("2016", "2016-08-01")
    (1, 0)
    >>> compare_dates("2015-08-17", "2016"), compare_dates(None, "2016")
    (-1, None)
    """
    if not a or not b:
        return None
    if len(a) >= 10 and len(b) >= 10:
        x, y = a[:10], b[:10]
    else:
        x, y = year_of(a), year_of(b)  # type: ignore[assignment]
        if x is None or y is None:
            return None
    return (x > y) - (x < y)  # type: ignore[operator]


def is_old(date: str | None, stale_before: int = STALE_BEFORE) -> bool:
    y = year_of(date)
    return y is not None and y < stale_before


def decide(
    records: Sequence[dict[str, Any]], stale_before: int = STALE_BEFORE
) -> tuple[str, str | None, str]:
    """(status, class, rule) for one location from its records (see the module table).

    >>> decide([])
    ('unknown', None, 'R0')
    >>> decide([{"source": "osm", "label": "ramp", "date": None}])
    ('single', 'ramp', 'R1')
    >>> decide([{"source": "dcgis", "label": "no_ramp", "date": "2016"}])
    ('outdated', 'no_ramp', 'R2')
    >>> decide([{"source": "sdot", "label": "ramp", "date": "2015-01-02"},
    ...         {"source": "osm", "label": "ramp", "date": None}])
    ('agreeing', 'ramp', 'R3')
    >>> decide([{"source": "sdot", "label": "no_ramp", "date": "2015-01-02"},
    ...         {"source": "project_sidewalk", "label": "ramp", "date": "2019-05-16"}])
    ('outdated', 'ramp', 'R5')
    >>> decide([{"source": "sdot", "label": "no_ramp", "date": "2015-01-02"},
    ...         {"source": "osm", "label": "ramp", "date": None}])
    ('conflicting', None, 'R6')
    """
    recs = [r for r in records if r.get("label") in CLASSES]
    if not recs:
        return "unknown", None, "R0"
    labels = {r["label"] for r in recs}
    if len(labels) == 1:
        cls = recs[0]["label"]
        all_old = all(is_old(r.get("date"), stale_before) for r in recs)
        if len(recs) == 1:
            return ("outdated", cls, "R2") if all_old else ("single", cls, "R1")
        return ("outdated", cls, "R4") if all_old else ("agreeing", cls, "R3")
    dated = [r for r in recs if year_of(r.get("date")) is not None]
    if dated:
        newest = dated[0]
        for r in dated[1:]:
            if compare_dates(r["date"], newest["date"]) == 1:
                newest = r
        contra = [r for r in recs if r["label"] != newest["label"]]
        if all(compare_dates(newest["date"], r.get("date")) == 1 for r in contra):
            return "outdated", newest["label"], "R5"
    return "conflicting", None, "R6"


# --------------------------------------------------------------------------- statistics


def wilson(k: int, n: int, z: float = Z95) -> tuple[float, float] | None:
    """Wilson score interval for a binomial proportion k/n (no continuity correction).

    Values from Newcombe (1998), Table I, method 3:

    >>> [round(x, 4) for x in wilson(81, 263)]
    [0.2553, 0.3662]
    >>> [round(x, 4) for x in wilson(0, 20)]
    [0.0, 0.1611]
    >>> wilson(0, 0) is None
    True
    """
    if n <= 0:
        return None
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z / den * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, centre - half), min(1.0, centre + half)


def _p(p: float) -> float:
    """p-value to three significant figures (so tiny values do not round to 0).

    >>> _p(0.00012345), _p(0.6965432)
    (0.000123, 0.697)
    """
    return float(f"{p:.3g}")


def rate(k: int, n: int) -> dict[str, Any]:
    """``{"k", "n", "rate", "ci": [lo, hi]}`` rounded to 4 decimals (rate/ci None if n = 0)."""
    ci = wilson(k, n)
    return {
        "k": int(k),
        "n": int(n),
        "rate": round(k / n, 4) if n else None,
        "ci": [round(ci[0], 4), round(ci[1], 4)] if ci else None,
    }


def newcombe_diff(k1: int, n1: int, k2: int, n2: int) -> tuple[float, float] | None:
    """95% CI for p1 − p2 by Newcombe's hybrid score method (method 10).

    Newcombe (1998) example 56/70 vs 48/80 (difference 0.2): 0.0524 to 0.3339.

    >>> [round(x, 4) for x in newcombe_diff(56, 70, 48, 80)]
    [0.0524, 0.3339]
    """
    a, b = wilson(k1, n1), wilson(k2, n2)
    if a is None or b is None:
        return None
    p1, p2 = k1 / n1, k2 / n2
    d = p1 - p2
    return (
        d - math.sqrt((p1 - a[0]) ** 2 + (b[1] - p2) ** 2),
        d + math.sqrt((a[1] - p1) ** 2 + (p2 - b[0]) ** 2),
    )


def two_proportion_z(k1: int, n1: int, k2: int, n2: int) -> tuple[float, float] | None:
    """Pooled two-proportion z statistic and two-sided p-value.

    >>> z, p = two_proportion_z(56, 70, 48, 80)
    >>> round(z, 3), round(p, 4)
    (2.65, 0.008)
    """
    if n1 == 0 or n2 == 0:
        return None
    p = (k1 + k2) / (n1 + n2)
    se = math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
    if se == 0:
        return 0.0, 1.0
    z = (k1 / n1 - k2 / n2) / se
    return z, math.erfc(abs(z) / math.sqrt(2))


def block_bootstrap_diff(
    outcome: np.ndarray,
    group: np.ndarray,
    blocks: np.ndarray,
    reps: int = 2000,
    seed: int = 42,
) -> tuple[float, float] | None:
    """Percentile 95% CI of mean(outcome | group) − mean(outcome | ~group), resampling blocks.

    Corners at one intersection share surveys and dates, so whole spatial blocks are
    resampled rather than single corners.
    """
    outcome, group = np.asarray(outcome, float), np.asarray(group, bool)
    ub, inv = np.unique(np.asarray(blocks), return_inverse=True)
    if len(ub) < 2:
        return None
    nb = len(ub)
    s1 = np.bincount(inv, weights=outcome * group, minlength=nb)
    c1 = np.bincount(inv, weights=group.astype(float), minlength=nb)
    s0 = np.bincount(inv, weights=outcome * ~group, minlength=nb)
    c0 = np.bincount(inv, weights=(~group).astype(float), minlength=nb)
    rng = np.random.default_rng(seed)
    draws = rng.integers(0, nb, size=(reps, nb))
    n1, n0 = c1[draws].sum(1), c0[draws].sum(1)
    ok = (n1 > 0) & (n0 > 0)
    d = s1[draws].sum(1)[ok] / n1[ok] - s0[draws].sum(1)[ok] / n0[ok]
    if len(d) == 0:
        return None
    lo, hi = np.percentile(d, [2.5, 97.5])
    return float(lo), float(hi)


def mantel_haenszel(strata: Sequence[tuple[int, int, int, int]]) -> dict[str, Any] | None:
    """Stratified comparison of two proportions: strata are ``(k1, n1, k0, n0)``.

    Returns the Mantel–Haenszel common risk difference (weights n1·n0/n) and the
    Cochran–Mantel–Haenszel χ² (1 df, no continuity correction) with its p-value.
    With one stratum the CMH χ² equals (n − 1)/n times Pearson's χ².

    >>> r = mantel_haenszel([(56, 70, 48, 80)])
    >>> round(r["risk_difference"], 4), round(r["chi2"], 3)
    (0.2, 6.977)
    """
    num = den = s_dev = s_var = 0.0
    for k1, n1, k0, n0 in strata:
        n = n1 + n0
        if n1 == 0 or n0 == 0 or n < 2:
            continue
        w = n1 * n0 / n
        num += w * (k1 / n1 - k0 / n0)
        den += w
        m1 = k1 + k0
        s_dev += k1 - n1 * m1 / n
        s_var += n1 * n0 * m1 * (n - m1) / (n * n * (n - 1))
    if den == 0:
        return None
    chi2 = s_dev**2 / s_var if s_var > 0 else 0.0
    return {
        "risk_difference": num / den,
        "chi2": chi2,
        "p_value": math.erfc(math.sqrt(chi2 / 2)),
    }


def _strata_counts(outcome, group, strata) -> list[tuple[int, int, int, int]]:
    out = []
    for s in np.unique(strata):
        m = strata == s
        o, g = outcome[m], group[m]
        out.append((int((o & g).sum()), int(g.sum()), int((o & ~g).sum()), int((~g).sum())))
    return out


def stratified_block_bootstrap_mh(
    outcome: np.ndarray,
    group: np.ndarray,
    strata: np.ndarray,
    blocks: np.ndarray,
    reps: int = 2000,
    seed: int = 42,
) -> tuple[float, float] | None:
    """Percentile 95% CI of the MH risk difference, resampling blocks within each stratum."""
    outcome, group = np.asarray(outcome, bool), np.asarray(group, bool)
    strata, blocks = np.asarray(strata), np.asarray(blocks)
    rng = np.random.default_rng(seed)
    per = []
    for s in np.unique(strata):
        m = strata == s
        ub, inv = np.unique(blocks[m], return_inverse=True)
        o, g = outcome[m], group[m]
        nb = len(ub)
        per.append(
            (
                nb,
                np.bincount(inv, weights=(o & g).astype(float), minlength=nb),
                np.bincount(inv, weights=g.astype(float), minlength=nb),
                np.bincount(inv, weights=(o & ~g).astype(float), minlength=nb),
                np.bincount(inv, weights=(~g).astype(float), minlength=nb),
            )
        )
    vals = []
    for _ in range(reps):
        tables = []
        for nb, a, b, c, d in per:
            idx = rng.integers(0, nb, size=nb)
            tables.append((a[idx].sum(), b[idx].sum(), c[idx].sum(), d[idx].sum()))
        r = mantel_haenszel(tables)
        if r is not None:
            vals.append(r["risk_difference"])
    if not vals:
        return None
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return float(lo), float(hi)


def temporal_stratified(
    rows: Sequence[dict[str, Any]], reps: int = 2000, seed: int = 42
) -> dict[str, Any]:
    """Pooled version of ``temporal_test`` that keeps regions apart (``row["stratum"]``).

    Regions differ in how often the city record is newer at all, so a crude pooled
    comparison is confounded by which region the corners come from.
    """
    use = [r for r in rows if r["cmp"] in (1, -1)]
    if not use:
        return {"risk_difference": None, "ci_block_bootstrap": None, "p_value": None,
                "associated": None}  # fmt: skip
    o = np.array([r["cmp"] == 1 for r in use])
    g = np.array([r["disagree"] for r in use])
    st = np.array([str(r["stratum"]) for r in use])
    bl = np.array([hash(r["block"]) for r in use])
    mh = mantel_haenszel(_strata_counts(o, g, st))
    ci = stratified_block_bootstrap_mh(o, g, st, bl, reps, seed)
    if mh is None:
        return {"risk_difference": None, "ci_block_bootstrap": None, "p_value": None,
                "associated": None}  # fmt: skip
    return {
        "risk_difference": round(mh["risk_difference"], 4),
        "ci_block_bootstrap": [round(ci[0], 4), round(ci[1], 4)] if ci else None,
        "cmh_chi2": round(mh["chi2"], 3),
        "p_value": _p(mh["p_value"]),
        "associated": bool(mh["p_value"] < 0.05 and ci is not None and (ci[0] > 0 or ci[1] < 0)),
    }


# --------------------------------------------------------------------------- reliability


def conditional_rates(corners: Iterable[dict[str, str]]) -> list[dict[str, Any]]:
    """For each ordered source pair (A, B) and A's class c: how often B states the other class.

    ``corners`` are ``{source: label}`` dicts from matched corners. The row reads "where
    B exists at a corner where A says c, B disagrees in rate (CI, n)".

    >>> rows = conditional_rates([{"osm": "ramp", "city": "no_ramp"}, {"osm": "ramp", "city": "ramp"}])
    >>> [(r["given"], r["given_class"], r["other"], r["k"], r["n"]) for r in rows]
    [('city', 'no_ramp', 'osm', 1, 1), ('city', 'ramp', 'osm', 0, 1), ('osm', 'ramp', 'city', 1, 2)]
    """
    n: Counter = Counter()
    k: Counter = Counter()
    for c in corners:
        for a, la in c.items():
            for b, lb in c.items():
                if a == b:
                    continue
                n[(a, la, b)] += 1
                k[(a, la, b)] += lb != la
    return [
        {"given": a, "given_class": la, "other": b, **rate(k[key], n[key])}
        for key in sorted(n)
        for a, la, b in [key]
    ]


def contradiction_rates(corners: Iterable[dict[str, str]]) -> list[dict[str, Any]]:
    """For each source A and class c: share of matched corners where any other source disagrees.

    Every matched corner has at least two sources, so this is "how often a claim by A is
    contradicted when a second source exists".

    >>> rows = contradiction_rates([{"osm": "ramp", "city": "no_ramp", "crowd": "ramp"}, {"osm": "ramp", "crowd": "ramp"}])
    >>> [(r["source"], r["claim"], r["k"], r["n"]) for r in rows]
    [('city', 'no_ramp', 1, 1), ('crowd', 'ramp', 1, 2), ('osm', 'ramp', 1, 2)]
    """
    n: Counter = Counter()
    k: Counter = Counter()
    for c in corners:
        for a, la in c.items():
            n[(a, la)] += 1
            k[(a, la)] += any(lb != la for b, lb in c.items() if b != a)
    return [{"source": a, "claim": la, **rate(k[(a, la)], n[(a, la)])} for a, la in sorted(n)]


def temporal_test(
    rows: Sequence[dict[str, Any]], reps: int = 2000, seed: int = 42
) -> dict[str, Any]:
    """Are disagreements associated with the city record being newer than the imagery?

    ``rows``: one per corner with both a dated city record and a dated imagery label:
    ``{"disagree": bool, "cmp": +1 | -1 | 0, "block": hashable, "gap_years": float}``
    where ``cmp`` compares the city date to the imagery date (0 = tie, excluded).
    Compares the share with the city record newer among disagreeing corners against the
    same share among agreeing corners (the baseline). ``associated`` is True only when
    p < 0.05 and both the Newcombe and the block-bootstrap intervals exclude 0.
    """
    use = [r for r in rows if r["cmp"] in (1, -1)]
    dis = [r for r in use if r["disagree"]]
    agr = [r for r in use if not r["disagree"]]
    k1, n1 = sum(r["cmp"] == 1 for r in dis), len(dis)
    k0, n0 = sum(r["cmp"] == 1 for r in agr), len(agr)
    out: dict[str, Any] = {
        "corners_with_both_dates": len(rows),
        "ties_excluded": len(rows) - len(use),
        "disagreeing": rate(k1, n1),
        "agreeing": rate(k0, n0),
        "difference": round(k1 / n1 - k0 / n0, 4) if n1 and n0 else None,
    }
    nc = newcombe_diff(k1, n1, k0, n0)
    out["difference_ci_newcombe"] = [round(nc[0], 4), round(nc[1], 4)] if nc else None
    zt = two_proportion_z(k1, n1, k0, n0)
    out["z"], out["p_value"] = (round(zt[0], 3), _p(zt[1])) if zt else (None, None)
    bb = (
        block_bootstrap_diff(
            np.array([r["cmp"] == 1 for r in use]),
            np.array([r["disagree"] for r in use]),
            np.array([hash(r["block"]) for r in use]),
            reps,
            seed,
        )
        if n1 and n0
        else None
    )
    out["difference_ci_block_bootstrap"] = [round(bb[0], 4), round(bb[1], 4)] if bb else None
    gd = [abs(r["gap_years"]) for r in dis if r.get("gap_years") is not None]
    ga = [abs(r["gap_years"]) for r in agr if r.get("gap_years") is not None]
    out["median_abs_gap_years"] = {
        "disagreeing": round(float(np.median(gd)), 2) if gd else None,
        "agreeing": round(float(np.median(ga)), 2) if ga else None,
    }
    if gd and ga:
        from scipy.stats import mannwhitneyu

        out["gap_mannwhitney_p"] = _p(float(mannwhitneyu(gd, ga).pvalue))
    else:
        out["gap_mannwhitney_p"] = None
    if out["p_value"] is None or nc is None:
        out["associated"] = None
    else:
        excl = [ci for ci in (nc, bb) if ci is not None]
        out["associated"] = bool(
            out["p_value"] < 0.05 and all(ci[0] > 0 or ci[1] < 0 for ci in excl)
        )
    return out
