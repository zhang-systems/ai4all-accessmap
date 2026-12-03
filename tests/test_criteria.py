import numpy as np
import pandas as pd
import pytest

from accessmap import criteria as C


def one(width, crossing, curb, crit=None, fill=0):
    return C.evaluate_one(width, crossing, curb, crit or C.Criteria(), width_fill=fill)


def test_width_threshold_inclusive():
    assert one(0.9, False, None)["width_status"] == "meets"
    assert one(0.8, False, None)["width_status"] == "fails"


def test_bin_lower_bound_semantics():
    # 0.9 sits inside the 0.8-1.0 m category, so it behaves like the 1.0 edge.
    for w in (0.4, 0.5, 0.6, 0.8):
        assert one(w, False, None, C.Criteria(0.9))["status"] == "fails"
    assert one(1.0, False, None, C.Criteria(0.9))["status"] == "meets"


def test_non_crossing_has_no_curb_requirement():
    r = one(1.6, False, None)
    assert r["curb_status"] == "not_applicable"
    assert r["status"] == "meets"


def test_crossing_without_curb_is_unknown_by_default():
    r = one(1.6, True, None)
    assert r["curb_status"] == "unknown"
    assert r["status"] == "unknown"


def test_original_rule_treats_missing_curb_as_passable():
    r = one(1.6, True, None, C.PRESETS["accessmap_v1"]["criteria"])
    assert r["status"] == "meets"


def test_fail_dominates_unknown():
    assert one(0.4, True, None)["status"] == "fails"
    assert one(None, True, 0.08)["status"] == "fails"


def test_curb_threshold_inclusive():
    assert one(1.6, True, 0.06)["curb_status"] == "meets"
    assert one(1.6, True, 0.08)["curb_status"] == "fails"


@pytest.mark.parametrize(
    "evidence,fill,expected",
    [
        ("any", 3, "meets"),
        ("exclude_imputed", 3, "unknown"),
        ("exclude_imputed", 4, "meets"),
        ("measured_only", 4, "unknown"),
        ("measured_only", 1, "meets"),
        ("measured_only", None, "unknown"),
    ],
)
def test_width_evidence(evidence, fill, expected):
    crit = C.Criteria(0.9, 0.06, False, evidence)
    assert one(1.6, False, None, crit, fill=fill)["width_status"] == expected


def test_v1_preset_reproduces_original_label_on_synthetic_grid():
    widths = [np.nan, 0.4, 0.6, 0.8, 0.9, 1.0, 1.6]
    curbs = [np.nan, 0.04, 0.06, 0.08]
    rows = [(w, c, x) for w in widths for c in curbs for x in (False, True)]
    df = pd.DataFrame(rows, columns=["width", "curb", "is_crossing"]).assign(width_fill=0.0)
    res = C.evaluate(df, C.PRESETS["accessmap_v1"]["criteria"])
    label = C.original_label(df["width"], df["curb"])
    known = df["width"].notna()
    assert ((res.loc[known, "status"] == "meets").astype(int) == label[known]).all()
    # The v1 notebook rule marks missing width as "not accessible"; v2 reports
    # unknown unless something else already fails.
    assert set(res.loc[~known, "status"]) <= {"unknown", "fails"}


@pytest.mark.needs_raw_pmr
def test_real_data_facts(pmr_clean):
    segs = pmr_clean[~pmr_clean["is_stop"]]
    assert set(segs["curb"].dropna().round(2).unique()) == set(C.CURB_VALUES)
    # Curb height only ever exists on crossings.
    assert segs.loc[~segs["is_crossing"], "curb"].isna().all()
    # Width floats are (almost always) category lower bounds.
    w = segs["width"].dropna()
    inside_bin = ((w > 0.8) & (w < 1.0)).sum()
    assert inside_bin == 4
    lower_bounds = w.isin([0.4, 0.5, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6])
    assert lower_bounds.mean() > 0.999
    v1 = C.evaluate(pmr_clean, C.PRESETS["accessmap_v1"]["criteria"])
    label = C.original_label(pmr_clean["width"], pmr_clean["curb"])
    assert label.sum() == 58_394
    known = pmr_clean["width"].notna()
    assert ((v1.loc[known, "status"] == "meets").astype(int) == label[known]).all()
