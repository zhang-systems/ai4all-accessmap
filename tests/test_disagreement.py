"""Adversarial tests for corner matching (accessmap/disagreement.py)."""

import numpy as np

from accessmap import disagreement as D


def src(xs, labels):
    return {"xy": np.array([[x, 0.0] for x in xs]), "label": labels}


def test_transitive_chain_with_two_records_of_one_source_is_ambiguous():
    # a1 (0 m) - b (5 m) - c (10 m) - a2 (14 m): each link is mutual-nearest, but the
    # component holds two "a" records. The old algorithm kept a1 and could report a
    # disagreement that depended on which "a" it kept.
    s = {
        "a": src([0, 14], ["ramp", "no_ramp"]),
        "b": src([5], ["no_ramp"]),
        "c": src([10], ["no_ramp"]),
    }
    cs = D.corners(s, radius=10)
    assert [c["status"] for c in cs] == ["duplicate_source"]
    assert D.summarise(s, 10)["disagreements"] == 0


def test_stretched_chain_across_neighbouring_corners_is_ambiguous():
    # a (0) - b (8) - c (16): a and c are 16 m apart, beyond the 10 m radius.
    s = {"a": src([0], ["ramp"]), "b": src([8], ["ramp"]), "c": src([16], ["no_ramp"])}
    cs = D.corners(s, radius=10)
    assert cs[0]["status"] == "stretched" and cs[0]["diameter"] == 16
    assert D.summarise(s, 10)["disagreements"] == 0


def test_non_mutual_neighbours_are_not_linked():
    # b is closer to a1 than to a2, so a2 stays unmatched even though it is within range.
    s = {"a": src([0, 9], ["ramp", "no_ramp"]), "b": src([3], ["ramp"])}
    cs = D.corners(s, radius=10)
    assert [c["members"] for c in cs] == [{"a": 0, "b": 0}]
    assert D.summarise(s, 10)["disagreements"] == 0


def test_separate_corners_stay_separate_and_real_disagreements_survive():
    s = {"a": src([0, 40], ["ramp", "ramp"]), "b": src([2, 41], ["ramp", "no_ramp"])}
    summary = D.summarise(s, 10)
    assert summary["ok"] == 2 and summary["disagreements"] == 1


def test_sensitivity_reports_stability_against_reference():
    s = {"a": src([0, 40], ["ramp", "ramp"]), "b": src([2, 52], ["ramp", "no_ramp"])}
    runs = {r["radius_m"]: r for r in D.sensitivity(s, radii=(5.0, 10.0, 15.0))}
    assert runs[10.0]["disagreements"] == 0  # 12 m apart: not matched at 10 m
    assert runs[15.0]["disagreements"] == 1  # matched at 15 m
    assert runs[10.0]["jaccard_vs_reference"] is None or runs[10.0]["jaccard_vs_reference"] == 1.0
    assert runs[15.0]["jaccard_vs_reference"] == 0.0
