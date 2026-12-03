"""Survey prioritisation: trip sampling, greedy ordering and the built outputs."""

import json

import pytest

from accessmap import paths, survey


def test_sample_trips_respects_distance_and_is_deterministic():
    places = [
        {"lon": 4.9 + i * 0.002, "lat": 52.37} for i in range(30)
    ]  # ~136 m apart along a line
    a = survey.sample_trips(places, 40, seed=1)
    assert a == survey.sample_trips(places, 40, seed=1)
    for i, j in a:
        d = survey._haversine_m(
            places[i]["lon"], places[i]["lat"], places[j]["lon"], places[j]["lat"]
        )
        assert 300 <= d <= 1500 and i < j


def test_greedy_prefers_targets_that_resolve_trips():
    # "x" is on many trips but never the last unknown; "y" alone resolves two trips.
    sets = [{"x", "z"}, {"x", "w"}, {"x", "v"}, {"y"}, {"y"}]
    order = survey.greedy_order(sets, 2)
    assert order[0] == ("y", 2, 2)
    assert order[1][0] == "x"  # no single target resolves anything else: most trips wins


def test_resolution_curve_is_monotonic_in_built_outputs():
    files = sorted((paths.WEB_DATA / "regions").glob("*/survey.json"))
    if not files:
        pytest.skip("survey not built")
    for f in files:
        s = json.loads(f.read_text(encoding="utf-8"))
        shares = [s["baseline_resolved_share"]] + [t["resolved_share_after"] for t in s["targets"]]
        assert shares == sorted(shares), f.parent.name
        assert s["trips_with_unknown"] == round(
            s["trips_routed"] * (1 - s["baseline_resolved_share"])
        )
        assert all(t["kind"] in ("crossing", "kerb", "street") for t in s["targets"])


def test_disagreement_layers_only_contain_contradictions():
    from accessmap import layers

    files = sorted((paths.WEB_DATA / "regions").glob("*/disagreements.json"))
    if not files:
        pytest.skip("disagreements not built")
    for f in files:
        for r in layers.decode_layer(json.loads(f.read_text(encoding="utf-8"))):
            stated = {r[k] for k in ("city", "osm", "crowd") if r[k] is not None}
            assert stated == {"ramp", "no_ramp"}, (f.parent.name, r)
