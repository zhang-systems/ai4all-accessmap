"""Evidence status decision table and the statistics behind source reliability (offline)."""

import json
from collections import Counter

import numpy as np
import pytest

from accessmap import evidence as E
from accessmap import layers as L
from accessmap import paths


def rec(source, label, date=None):
    return {"source": source, "label": label, "date": date}


# --------------------------------------------------------------------------- decision table


def test_unknown_when_no_source_states_a_class():
    assert E.decide([]) == ("unknown", None, "R0")
    assert E.decide([rec("osm", None)]) == ("unknown", None, "R0")


def test_single_recent_or_undated():
    assert E.decide([rec("osm", "ramp")]) == ("single", "ramp", "R1")
    assert E.decide([rec("sdot", "no_ramp", "2021-04-02")]) == ("single", "no_ramp", "R1")
    assert E.decide([rec("dcgis", "ramp", "2018")]) == ("single", "ramp", "R1")  # boundary


def test_single_old_is_outdated():
    assert E.decide([rec("dcgis", "no_ramp", "2016")]) == ("outdated", "no_ramp", "R2")
    assert E.decide([rec("sdot", "ramp", "2017-12-31")]) == ("outdated", "ramp", "R2")


def test_agreeing_needs_one_record_that_is_not_old():
    r = [rec("sdot", "ramp", "2015-06-01"), rec("osm", "ramp")]
    assert E.decide(r) == ("agreeing", "ramp", "R3")
    # Adding an old confirmation never turns agreement into "outdated" (monotone rule).
    assert E.decide([*r, rec("project_sidewalk", "ramp", "2016-01-01")])[0] == "agreeing"


def test_agreeing_but_all_old_is_outdated():
    r = [rec("dcgis", "ramp", "2016"), rec("project_sidewalk", "ramp", "2015-08-17")]
    assert E.decide(r) == ("outdated", "ramp", "R4")


def test_conflict_resolved_by_strictly_newer_dated_record():
    r = [rec("sdot", "ramp", "2023-03-01"), rec("project_sidewalk", "no_ramp", "2019-05-16")]
    assert E.decide(r) == ("outdated", "ramp", "R5")
    # Undated agreeing evidence does not block R5; only contradicting records matter.
    assert E.decide([*r, rec("osm", "ramp")]) == ("outdated", "ramp", "R5")


def test_conflicting_when_contradiction_is_undated_or_tied():
    assert E.decide([rec("sdot", "ramp", "2023-03-01"), rec("osm", "no_ramp")]) == (
        "conflicting",
        None,
        "R6",
    )
    # DC dates are years only: same year as the imagery is a tie, not "newer".
    tie = [rec("dcgis", "no_ramp", "2016"), rec("project_sidewalk", "ramp", "2016-09-01")]
    assert E.decide(tie) == ("conflicting", None, "R6")
    same_day = [rec("a", "ramp", "2020-01-01"), rec("b", "no_ramp", "2020-01-01")]
    assert E.decide(same_day)[0] == "conflicting"


def test_no_majority_vote():
    # Two sources against one is still a conflict: OSM and PS are not independent.
    r = [rec("osm", "ramp"), rec("project_sidewalk", "ramp", "2019-05-01"), rec("sdot", "no_ramp")]
    assert E.decide(r) == ("conflicting", None, "R6")


def test_stale_year_is_a_parameter():
    r = [rec("project_sidewalk", "ramp", "2019-05-16")]
    assert E.decide(r, stale_before=2018)[0] == "single"
    assert E.decide(r, stale_before=2020)[0] == "outdated"


def test_date_comparison_uses_the_common_precision():
    assert E.compare_dates("2019-05-16", "2019-05-15") == 1
    assert E.compare_dates("2016", "2016-12-31") == 0
    assert E.compare_dates("2017", "2016-12-31") == 1
    assert E.compare_dates(None, "2016") is None


def test_decision_table_documents_every_rule():
    assert [r["rule"] for r in E.DECISION_TABLE] == E.RULES
    assert {r["status"] for r in E.DECISION_TABLE} == set(E.STATUSES)


# --------------------------------------------------------------------------- statistics


@pytest.mark.parametrize(
    "k,n,lo,hi",
    [  # Newcombe (1998) Stat Med 17:857, Table I, method 3 (Wilson score)
        (81, 263, 0.2553, 0.3662),
        (15, 148, 0.0624, 0.1605),
        (0, 20, 0.0, 0.1611),
        (1, 29, 0.0061, 0.1718),
    ],
)
def test_wilson_matches_published_values(k, n, lo, hi):
    a, b = E.wilson(k, n)
    assert round(a, 4) == lo and round(b, 4) == hi


def test_wilson_is_symmetric_and_contains_the_estimate():
    for k, n in [(0, 5), (3, 7), (40, 41), (500, 1000)]:
        lo, hi = E.wilson(k, n)
        lo2, hi2 = E.wilson(n - k, n)
        assert lo <= k / n <= hi
        assert lo == pytest.approx(1 - hi2) and hi == pytest.approx(1 - lo2)
    assert E.wilson(0, 0) is None
    assert E.rate(0, 0) == {"k": 0, "n": 0, "rate": None, "ci": None}


def test_two_proportion_z_agrees_with_pearson_chi2():
    from scipy.stats import chi2_contingency

    z, p = E.two_proportion_z(56, 70, 48, 80)
    chi2, p2, *_ = chi2_contingency([[56, 14], [48, 32]], correction=False)
    assert z**2 == pytest.approx(chi2) and p == pytest.approx(p2)
    lo, hi = E.newcombe_diff(56, 70, 48, 80)
    assert (round(lo, 4), round(hi, 4)) == (0.0524, 0.3339)


def test_cmh_with_one_stratum_is_scaled_pearson():
    from scipy.stats import chi2_contingency

    chi2, *_ = chi2_contingency([[30, 20], [10, 40]], correction=False)
    r = E.mantel_haenszel([(30, 50, 10, 50)])
    assert r["chi2"] == pytest.approx(chi2 * 99 / 100)
    assert r["risk_difference"] == pytest.approx(0.4)


def test_reliability_rates_count_each_pair_once_per_corner():
    corners = [
        {"osm": "ramp", "city": "no_ramp", "crowd": "ramp"},
        {"osm": "ramp", "city": "ramp"},
        {"osm": "no_ramp", "crowd": "no_ramp"},
    ]
    cond = {(r["given"], r["given_class"], r["other"]): (r["k"], r["n"])
            for r in E.conditional_rates(corners)}  # fmt: skip
    assert cond[("osm", "ramp", "city")] == (1, 2)
    assert cond[("osm", "ramp", "crowd")] == (0, 1)
    assert cond[("city", "no_ramp", "crowd")] == (1, 1)
    con = {(r["source"], r["claim"]): (r["k"], r["n"]) for r in E.contradiction_rates(corners)}
    assert con[("osm", "ramp")] == (1, 2)
    assert con[("osm", "no_ramp")] == (0, 1)
    assert con[("crowd", "ramp")] == (1, 1)


# --------------------------------------------------------------------------- data-age test


def _rows(n_dis, newer_dis, n_agr, newer_agr, stratum="s", seed=0):
    rng = np.random.default_rng(seed)
    rows = []
    for dis, n, k in ((True, n_dis, newer_dis), (False, n_agr, newer_agr)):
        for i in range(n):
            rows.append(
                {
                    "disagree": dis,
                    "cmp": 1 if i < k else -1,
                    "gap_years": float(rng.integers(1, 6)),
                    "block": (stratum, int(rng.integers(0, 40))),
                    "stratum": stratum,
                }
            )
    return rows


def test_temporal_detects_an_age_effect():
    t = E.temporal_test(_rows(60, 48, 600, 120))
    assert t["disagreeing"]["rate"] == 0.8 and t["agreeing"]["rate"] == 0.2
    assert t["associated"] is True and t["p_value"] < 1e-6
    assert t["difference_ci_newcombe"][0] > 0 and t["difference_ci_block_bootstrap"][0] > 0


def test_temporal_no_effect_when_shares_match():
    t = E.temporal_test(_rows(60, 30, 600, 300))
    assert t["difference"] == 0 and t["associated"] is False
    lo, hi = t["difference_ci_block_bootstrap"]
    assert lo < 0 < hi


def test_temporal_excludes_ties():
    rows = _rows(10, 5, 10, 5)
    rows[0]["cmp"] = 0
    t = E.temporal_test(rows)
    assert t["ties_excluded"] == 1 and t["disagreeing"]["n"] == 9


def test_stratified_test_removes_confounding_by_region():
    # Within each region the share is identical for disagreeing and agreeing corners,
    # but region A has most disagreements and a high share: the crude pooled test is
    # fooled, the stratified one is not.
    rows = _rows(80, 64, 100, 80, "A", 1) + _rows(20, 4, 900, 180, "B", 2)
    assert E.temporal_test(rows)["associated"] is True
    s = E.temporal_stratified(rows)
    assert s["risk_difference"] == pytest.approx(0.0, abs=1e-9)
    assert s["associated"] is False


# --------------------------------------------------------------------------- built outputs


def test_built_layers_match_summary():
    summary_path = paths.WEB_DATA / "evidence.json"
    if not summary_path.exists():
        pytest.skip("evidence not built")
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    for rid, r in summary["regions"].items():
        layer = json.loads(
            (paths.WEB_DATA / "regions" / rid / "evidence.json").read_text(encoding="utf-8")
        )
        assert layer["format"] == L.FORMAT and layer["geometry"] == "point"
        recs = L.decode_layer(layer)
        assert dict(Counter(x["status"] for x in recs)) == {
            k: v for k, v in r["counts"].items() if v
        }
        for x in recs:
            if x["status"] in ("conflicting", "unknown"):
                assert x["class"] is None
            else:
                assert x["class"] in E.CLASSES
            assert (x["status"] == "unknown") == (x["sources_count"] == 0)
            assert (x["sources_count"] >= 2) == (x["rule"] in ("R3", "R4", "R5", "R6"))
        for ci_row in r["reliability"]["conditional"]:
            lo, hi = ci_row["ci"]
            assert lo <= ci_row["rate"] <= hi
