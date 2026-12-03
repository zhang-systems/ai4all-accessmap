"""Survey-selection strategies: objectives, lazy greedy, baselines and the split protocol.

All tests are offline and use synthetic instances (plus a skip-if-absent check of
built outputs).
"""

import json
import random

import pytest

from accessmap import paths
from accessmap import survey_strategies as S


def random_instance(seed: int, n_trips: int = 40, n_targets: int = 15, max_len: int = 5):
    rng = random.Random(seed)
    pool = [f"t{i:02d}" for i in range(n_targets)]
    return [frozenset(rng.sample(pool, rng.randint(0, max_len))) for _ in range(n_trips)]


@pytest.mark.parametrize("seed", range(30))
def test_lazy_greedy_equals_naive_greedy(seed):
    trips = random_instance(seed)
    rng = random.Random(1000 + seed)
    for weights in (None, [rng.choice([0.5, 1.0, 2.0]) for _ in trips]):
        lazy, lazy_evals = S.coverage_greedy_lazy(trips, 12, weights)
        naive, naive_evals = S.coverage_greedy_naive(trips, 12, weights)
        assert lazy == naive
        assert lazy_evals <= naive_evals


def test_lazy_greedy_tie_break_matches_naive_when_all_gains_equal():
    trips = [frozenset({x}) for x in "dcba"]
    assert [x for x, _ in S.coverage_greedy_lazy(trips, 4)[0]] == ["a", "b", "c", "d"]
    assert S.coverage_greedy_lazy(trips, 4)[0] == S.coverage_greedy_naive(trips, 4)[0]


@pytest.mark.parametrize("seed", range(20))
def test_f_is_monotone_along_any_order(seed):
    trips = random_instance(seed)
    universe = sorted({x for u in trips for x in u})
    order = S.random_order(universe, len(universe), seed)
    c = S.curves(trips, order, len(order))
    for key in ("f", "coverage", "fraction"):
        assert all(a <= b + 1e-12 for a, b in zip(c[key], c[key][1:], strict=False)), key
    # and the incremental curves agree with the direct set functions
    for k in (0, 3, len(order)):
        assert c["f"][k] == pytest.approx(S.resolved_share(trips, order[:k]))
        assert c["coverage"][k] == pytest.approx(S.coverage_share(trips, order[:k]))
        assert c["fraction"][k] == pytest.approx(S.fraction_share(trips, order[:k]))


@pytest.mark.parametrize("seed", range(20))
def test_coverage_has_diminishing_returns(seed):
    trips = random_instance(seed)
    universe = sorted({x for u in trips for x in u})
    rng = random.Random(seed)
    for _ in range(50):
        b = set(rng.sample(universe, rng.randint(0, len(universe) - 1)))
        a = set(rng.sample(sorted(b), rng.randint(0, len(b)))) if b else set()
        x = rng.choice([u for u in universe if u not in b])
        gain_a = S.coverage_share(trips, a | {x}) - S.coverage_share(trips, a)
        gain_b = S.coverage_share(trips, b | {x}) - S.coverage_share(trips, b)
        assert gain_a >= gain_b - 1e-12
        # g is modular: the gain of x does not depend on the context at all
        ga = S.fraction_share(trips, a | {x}) - S.fraction_share(trips, a)
        gb = S.fraction_share(trips, b | {x}) - S.fraction_share(trips, b)
        assert ga == pytest.approx(gb)


def test_f_is_not_submodular():
    trips = [frozenset({"a", "b"})]
    gain_empty = S.resolved_share(trips, {"a"}) - S.resolved_share(trips, set())
    gain_b = S.resolved_share(trips, {"a", "b"}) - S.resolved_share(trips, {"b"})
    assert gain_b > gain_empty


def test_random_baseline_is_reproducible_and_seed_dependent():
    universe = {f"t{i}" for i in range(50)}
    assert S.random_order(universe, 10, 3) == S.random_order(set(sorted(universe)), 10, 3)
    assert S.random_order(universe, 10, 3) != S.random_order(universe, 10, 4)
    assert len(set(S.random_order(universe, 10, 3))) == 10
    assert S.random_order({"a"}, 5, 0) == ["a"]


@pytest.mark.parametrize("seed", range(5))
def test_pair_split_is_disjoint_and_complete(seed):
    tr, te = S.split_pairs(101, seed, 0.5)
    assert not set(tr) & set(te)
    assert sorted(tr + te) == list(range(101))
    assert abs(len(tr) - len(te)) <= 1
    assert (tr, te) == S.split_pairs(101, seed, 0.5)


def test_place_split_shares_no_endpoint():
    rng = random.Random(0)
    od = [tuple(sorted(rng.sample(range(30), 2))) for _ in range(200)]
    tr, te = S.split_places(od, 2)
    assert tr and te and not set(tr) & set(te)
    train_places = {p for i in tr for p in od[i]}
    test_places = {p for i in te for p in od[i]}
    assert not train_places & test_places


def test_greedy_f_beats_frequency_on_complementary_instance():
    # "x" is on many trips but never resolves one; "y" resolves two trips alone.
    trips = [frozenset({"x", "z"}), frozenset({"x", "w"}), frozenset({"x", "v"})] + [
        frozenset({"y"})
    ] * 2
    assert S.greedy_f_order(trips, 1) == ["y"]
    assert S.frequency_order(trips, 1) == ["x"]
    assert S.curves(trips, ["y"], 1)["f"][1] > S.curves(trips, ["x"], 1)["f"][1]


def test_budget_prefix_and_cost_model():
    street = S.Target("street:w1", "street", None, 0, 0, 250.0)
    assert S.survey_cost(street) == 2.5
    assert S.survey_cost(S.Target("street:w2", "street", None, 0, 0, 20.0)) == 1.0
    assert S.prefix_within_budget(["a", "b"], {"a": 1.0, "b": 1.0}, 2) == 2
    assert S.prefix_within_budget(["a", "b"], {"a": 2.5, "b": 1.0}, 2) == 0


def test_built_survey_plans_are_consistent():
    files = sorted((paths.WEB_DATA / "regions").glob("*/survey_plans.json"))
    if not files:
        pytest.skip("survey plans not built")
    for f in files:
        assert f.stat().st_size < 150_000, f.parent.name
        p = json.loads(f.read_text(encoding="utf-8"))
        assert p["format"] == "accessmap-survey-plans/1"
        assert p["simulation"] is True and p["assumptions"]
        assert len(p["trips_test_sets"]) == p["trips_test"]
        ids = p["catalog"]["id"]
        test_sets = [frozenset(ids[i] for i in u) for u in p["trips_test_sets"]]
        for sid, s in p["strategies"].items():
            if "targets" not in s:
                assert s["curve_f_lo"][10] <= s["curve_f_mean"][10] <= s["curve_f_hi"][10]
                continue
            order = [t["id"] for t in s["targets"]]
            assert [t["rank"] for t in s["targets"]] == list(range(1, len(order) + 1))
            assert len(s["curve_f"]) == p["k_max"] + 1
            # the published curve can be recomputed from the published test trips
            recomputed = S.curves(test_sets, order, p["k_max"])["f"]
            assert [round(x, 4) for x in recomputed] == s["curve_f"], (f.parent.name, sid)
