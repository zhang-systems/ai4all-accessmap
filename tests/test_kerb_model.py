"""X3 kerb-status model: leakage guards, metrics and feature extraction (offline)."""

import numpy as np

from accessmap import kerb_model as KM


def node(i, lon, lat, **tags):
    return {"type": "node", "id": i, "lon": lon, "lat": lat, "tags": tags}


def road(i, nodes, coords, **tags):
    return {
        "type": "way",
        "id": i,
        "nodes": nodes,
        "geometry": [{"lon": x, "lat": y} for x, y in coords],
        "tags": tags,
    }


def test_crossing_table_links_crossings_to_the_crossed_road():
    lon, lat = 4.9, 52.37
    els = [
        node(1, lon, lat, highway="crossing", crossing="traffic_signals", kerb="raised"),
        node(2, lon + 0.001, lat, highway="crossing", crossing="unmarked"),
        node(3, lon + 0.002, lat, highway="crossing", kerb="lowered", tactile_paving="yes"),
        road(
            10,
            [1, 2, 3],
            [(lon, lat), (lon + 0.001, lat), (lon + 0.002, lat)],
            highway="secondary",
            maxspeed="30 mph",
            lanes="4",
        ),
    ]
    df = KM.crossing_table(els, "Testville", "test").set_index("osm")
    assert (
        df.loc["n1", "label"] == 1.0
        and df.loc["n3", "label"] == 0.0
        and np.isnan(df.loc["n2", "label"])
    )
    assert df.loc["n1", "control"] == "traffic_signals" and df.loc["n3", "tactile"] == "yes"
    assert df.loc["n2", "maxspeed_kmh"] == 48.3 and df.loc["n2", "lanes"] == 4.0
    assert df.loc["n2", "road_rank"] == KM.ROAD_RANK["secondary"]
    # Documentation context: n2's neighbours (n1 at ~68 m, n3 at ~68 m) are both documented.
    assert df.loc["n2", "n_150"] == 2 and df.loc["n2", "doc_share_150"] == 1.0


def test_lag_features_never_use_the_query_label_when_leaving_one_out():
    pool = np.array([[0.0, 0], [1, 0], [100, 0]])
    y = np.array([1.0, 0.0, 0.0])
    lag = KM.lag_features(pool, pool, y, exclude_self=True, k=1)
    # Point 0's nearest *other* point is point 1 (label 0): its own raised label is not seen.
    assert lag[0, 1] == 0.0 and lag[1, 1] == 1.0


def test_confident_step_free_error_counts_raised_among_confident_predictions():
    y = np.array([0, 0, 1, 1, 0])
    p = np.array([0.05, 0.08, 0.09, 0.9, 0.5])  # three confident step-free predictions, one wrong
    m = KM.metrics(y, p)
    assert m["confident_step_free_n"] == 3
    assert abs(m["confident_step_free_error"] - 1 / 3) < 1e-4
    assert m["auc"] is not None and 0 <= m["auc"] <= 1


def test_shift_to_mean_matches_target_prevalence():
    rng = np.random.default_rng(0)
    p = rng.uniform(0.2, 0.8, 500)
    shifted = KM.shift_to_mean(p, p, 0.1)
    assert abs(shifted.mean() - 0.1) < 1e-6
    assert np.all(np.diff(shifted[np.argsort(p)]) >= 0)  # ranking preserved
