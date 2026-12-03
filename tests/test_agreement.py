"""Offline tests for cross-source agreement (X1) and the street model (X2)."""

import numpy as np
import pandas as pd
import pytest

from accessmap import agreement as A
from accessmap import street_model as SM


def test_one_to_one_matching_prefers_closest_and_never_reuses():
    a = np.array([[0.0, 0.0], [4.0, 0.0]])
    b = np.array([[3.0, 0.0]])  # closer to a[1]
    assert A.match_one_to_one(a, b, 10.0) == [(1, 0, 1.0)]
    assert A.match_one_to_one(a, np.zeros((0, 2)), 10.0) == []
    assert A.match_one_to_one(a, np.array([[100.0, 0.0]]), 10.0) == []


def test_kappa_matches_sklearn():
    from sklearn.metrics import cohen_kappa_score

    rng = np.random.default_rng(0)
    x = rng.integers(0, 2, 300)
    y = np.where(rng.random(300) < 0.8, x, 1 - x)
    m = A.confusion(x.tolist(), y.tolist(), [0, 1], [0, 1])
    assert A.cohen_kappa(m) == pytest.approx(cohen_kappa_score(x, y), abs=1e-4)


def test_binary_agreement_ignores_unknown_and_reports_barrier_shares():
    r = A.binary_agreement(
        ["ramp", "no_ramp", "no_ramp", "ramp"],
        ["ramp", "no_ramp", "ramp", None],
        ["ramp", "no_ramp"],
    )
    assert r["n"] == 3  # the None pair is excluded, never counted as agreement
    assert r["barrier_recall"] == 0.5 and r["barrier_precision"] == 1.0


def test_ece_perfect_and_bad_calibration():
    rng = np.random.default_rng(1)
    p = rng.random(20000)
    y = (rng.random(20000) < p).astype(int)
    assert A.expected_calibration_error(y, p) < 0.02
    assert A.expected_calibration_error(y, np.clip(p + 0.3, 0, 1)) > 0.2


def _synthetic_edges(n=400, seed=0, city="c1"):
    rng = np.random.default_rng(seed)
    wt = rng.choice(["residential", "secondary"], n)
    grade = rng.random(n) * 10
    y = (rng.random(n) < 0.2 + 0.05 * grade / 10 + 0.3 * (wt == "secondary")).astype(int)
    return pd.DataFrame(
        {
            "city": city,
            "x": rng.random(n) * 3000,
            "y": rng.random(n) * 3000,
            "way_type": wt,
            "speed_kmh": np.where(rng.random(n) < 0.1, np.nan, 40.0),
            "speed_missing": 0.0,
            "grade_pct": grade,
            "grade_missing": 0.0,
            "length_m": rng.random(n) * 200,
            "deg_min": 2.0,
            "deg_max": 3.0,
            "dead_end": 0.0,
            "sinuosity": 1.0,
            "density_250m": 10.0,
            "any_problem": y,
        }
    )


def test_models_learn_a_real_signal_and_baselines_are_constant():
    tr, te = _synthetic_edges(seed=0), _synthetic_edges(seed=1)
    base = SM.fit_predict("base_rate", tr, te, "any_problem")
    assert np.allclose(base, tr["any_problem"].mean())
    for model in ("way_type_rate", "logistic", "hgb"):
        p = SM.fit_predict(model, tr, te, "any_problem")
        assert p.shape == (len(te),) and np.all((p >= 0) & (p <= 1))
        assert SM.metrics(te["any_problem"].to_numpy(), p)["auc"] > 0.6, model


def test_design_matrix_uses_training_fill_values():
    tr = _synthetic_edges(seed=2)
    te = tr.copy()
    te["speed_kmh"] = np.nan
    _, fill, names = SM.design_matrix(tr)
    X, _, _ = SM.design_matrix(te, fill)
    assert np.all(X[:, names.index("speed_kmh")] == fill["speed_kmh"])
    assert "way_type=other" in names and "audit_count" not in names  # effort never a feature


def test_edge_table_targets_and_degree():
    # two edges sharing an endpoint; one disputed problem label is ignored
    streets = [
        {
            "id": 1,
            "audit_count": 1,
            "user_count": 1,
            "way_type": "residential",
            "max_speed": "25 mph",
            "mean_grade": 0.05,
            "lines": [[(0.0, 0.0), (0.001, 0.0)]],
        },
        {
            "id": 2,
            "audit_count": 2,
            "user_count": 2,
            "way_type": "weird",
            "max_speed": None,
            "mean_grade": None,
            "lines": [[(0.001, 0.0), (0.002, 0.0)]],
        },
        {
            "id": 3,
            "audit_count": 0,
            "user_count": 0,
            "way_type": "residential",
            "max_speed": None,
            "mean_grade": None,
            "lines": [[(0.0, 1.0), (0.0, 1.001)]],
        },
    ]
    labels = [
        {"street_edge_id": 1, "label_type": "SurfaceProblem", "validation": "agreed"},
        {"street_edge_id": 2, "label_type": "Obstacle", "validation": "disputed"},
        {"street_edge_id": 2, "label_type": "CurbRamp", "validation": "agreed"},
    ]
    df = SM.edge_table("t", streets, labels).set_index("edge_id")
    assert list(df.index) == [1, 2]  # unaudited edge 3 dropped
    assert df.loc[1, "SurfaceProblem"] == 1 and df.loc[1, "any_problem"] == 1
    assert df.loc[2, "Obstacle"] == 0 and df.loc[2, "any_problem"] == 0
    assert df.loc[2, "way_type"] == "other" and df.loc[2, "grade_missing"] == 1.0
    assert df.loc[1, "deg_max"] == 1.0 and df.loc[1, "dead_end"] == 1.0
    assert df.loc[1, "grade_pct"] == pytest.approx(5.0)
