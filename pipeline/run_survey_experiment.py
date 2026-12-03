"""Compare survey-selection strategies on held-out trips (simulation).

Usage::

    python -m pipeline.run_survey_experiment

For every region with a ``graph.json`` this routes a pool of trips between named
places (same sampler, snapping and ``step_free`` routing as ``pipeline.build_survey``;
the pool of 1,000 pairs contains the 500 used there), splits the routed trips into
train and test halves, selects k = 1..25 targets with each strategy on the
*train* trips only, and evaluates f (resolved-trip share), C (coverage share) and
g (expected resolved fraction) on the *test* trips. Definitions, the cost model
and the strategies are documented in ``accessmap/survey_strategies.py``.

Two split protocols, each repeated over ``N_SPLITS`` seeds:

* ``pair``: OD pairs are split at random (primary; split seed 0 feeds the simulator);
* ``place``: places are split into halves; train and test trips share no endpoint.

Outputs: ``regions/<id>/survey_plans.json`` (simulator data),
``web/public/data/survey_experiment.json`` (summary), and
``reports/metrics/survey_experiment.json`` + ``SURVEY_EXPERIMENT.md``.

Every figure is a simulation under the assumption that a surveyed element becomes
known; it may still turn out to be a barrier.
"""

from __future__ import annotations

import json
import statistics
import sys
import time
from collections.abc import Callable, Sequence
from typing import Any

import numpy as np

from accessmap import paths, regions, survey
from accessmap import routing as R
from accessmap import survey_strategies as S
from pipeline.build_survey import places_for
from pipeline.build_web_data import write_json

N_POOL = 1000
POOL_SEED = 42
PROFILE = "step_free"
K_MAX = 25
N_RANDOM = 200
N_SPLITS = 10
TRAIN_FRAC = 0.5
BETWEENNESS_SOURCES = 200
BETWEENNESS_SEED = 42
PRIMARY = ("pair", 0)
K_HEADLINE = 10

ASSUMPTIONS = [
    "Simulation: a surveyed element is assumed to become known. It may turn out to be a "
    "barrier, so resolving a trip is not the same as making it accessible.",
    "Trips are sampled between named places (OSM gazetteer POIs) 300-1,500 m apart and routed "
    "with the experimental 'avoid steps' (step_free) profile; they are not observed journeys.",
    "Unknown targets: crossings with undocumented or unknown-type kerbs (per OSM way), kerb "
    "nodes of unknown type, and streets without mapped sidewalks (per OSM way). Surveying a "
    "street resolves the whole way.",
    "Routes are held fixed: surveying does not re-route trips.",
    "Targets are selected on training trips and scored on held-out test trips.",
    "Cost model (assumption): 1 survey unit per crossing or kerb, max(1, length/100 m) units "
    "per street.",
]

STRATEGIES: dict[str, dict[str, Any]] = {
    "greedy_f": {
        "label": "Greedy: resolve whole trips",
        "description": "Each step picks the target that fully resolves the most remaining "
        "training trips (ties: most trips through). The method behind survey.json.",
        "objective": "f (resolved-trip share), greedy, no approximation guarantee",
        "uses_trips": True,
    },
    "greedy_coverage": {
        "label": "Greedy: touch the most trips",
        "description": "Lazy greedy on coverage: each step picks the target on the most "
        "training trips that have no surveyed unknown yet.",
        "objective": "C (coverage share), submodular, lazy greedy within 1-1/e on train",
        "uses_trips": True,
    },
    "greedy_fraction": {
        "label": "Largest share of trip unknowns",
        "description": "Targets ranked by the sum over training trips of 1/(number of unknowns "
        "on the trip): favours targets that are a large part of short unknown lists.",
        "objective": "g (expected resolved fraction), modular, exact",
        "uses_trips": True,
    },
    "frequency": {
        "label": "Most trips through",
        "description": "Targets ranked by how many training trips pass through them.",
        "objective": "sum of trips through (modular), exact",
        "uses_trips": True,
    },
    "cost_aware_f": {
        "label": "Greedy per survey unit",
        "description": "Like 'resolve whole trips' but divides by the assumed survey cost, so "
        "short crossings beat long streets unless the street resolves more trips.",
        "objective": "f per survey unit (ratio greedy), no guarantee",
        "uses_trips": True,
    },
    "betweenness": {
        "label": "Busiest links (no trips)",
        "description": "Unknown targets on the edges with the highest sampled edge betweenness "
        f"of the step-free graph ({BETWEENNESS_SOURCES} sources, seed {BETWEENNESS_SEED}). "
        "A 'high-traffic' proxy that never looks at the trips.",
        "objective": "none (proxy): edge betweenness centrality",
        "uses_trips": False,
    },
    "density": {
        "label": "Densest unknown clusters (no trips)",
        "description": "Unknown targets with the most other unknown targets within "
        f"{S.DENSITY_RADIUS_M:.0f} m. Uses uncertainty only, no trips.",
        "objective": "none (proxy): local unknown density",
        "uses_trips": False,
    },
}
RANDOMS = {
    "random": {
        "label": "Random (targets on training trips)",
        "description": f"Uniform random order of targets that appear on training trips; mean "
        f"and 95% interval over {N_RANDOM} seeds.",
        "objective": "none (baseline)",
        "uses_trips": True,
    },
    "random_region": {
        "label": "Random (any unknown in the region)",
        "description": f"Uniform random order of every unknown target in the graph; mean and "
        f"95% interval over {N_RANDOM} seeds.",
        "objective": "none (baseline)",
        "uses_trips": False,
    },
}


def r4(xs: Sequence[float]) -> list[float]:
    return [round(float(x), 4) for x in xs]


def route_pool(g: R.Graph, places: list[dict]) -> tuple[list[tuple[int, int]], list[frozenset]]:
    """Same sampling, snapping and routing as ``survey.analyse``."""
    trips = survey.sample_trips(places, N_POOL, seed=POOL_SEED)
    snapped: dict[int, int] = {}

    def node_of(i: int) -> int:
        if i not in snapped:
            snapped[i] = survey.snap_allowed(g, places[i]["lon"], places[i]["lat"], PROFILE)
        return snapped[i]

    od, sets = [], []
    for i, j in trips:
        o, t = node_of(i), node_of(j)
        if o < 0 or t < 0 or o == t:
            continue
        r = R.shortest_path(g, o, t, PROFILE)
        if r is None:
            continue
        od.append((i, j))
        sets.append(frozenset(survey.unknown_targets(g, r)))
    return od, sets


def select_all(
    train: list[frozenset],
    cost: dict[str, float],
    bet: list[str],
    dens: list[str],
) -> dict[str, list[str]]:
    return {
        "greedy_f": S.greedy_f_order(train, K_MAX),
        "greedy_coverage": S.coverage_order(train, K_MAX),
        "greedy_fraction": S.fraction_order(train, K_MAX),
        "frequency": S.frequency_order(train, K_MAX),
        "cost_aware_f": S.cost_aware_f_order(train, cost, K_MAX),
        "betweenness": bet,
        "density": dens,
    }


def budget_curve(f: list[float], order: Sequence[str], cost: dict[str, float]) -> list[float]:
    return [f[S.prefix_within_budget(order, cost, b)] for b in range(K_MAX + 1)]


def random_band(
    universe: set[str], test: list[frozenset], cost: dict[str, float]
) -> dict[str, list[float]]:
    rows: dict[str, list[list[float]]] = {"f": [], "coverage": [], "fraction": [], "f_budget": []}
    for seed in range(N_RANDOM):
        order = S.random_order(universe, K_MAX, seed)
        c = S.curves(test, order, K_MAX)
        for key in ("f", "coverage", "fraction"):
            rows[key].append(c[key])
        rows["f_budget"].append(budget_curve(c["f"], order, cost))
    out: dict[str, list[float]] = {}
    for key, m in rows.items():
        a = np.asarray(m)
        out[f"curve_{key}_mean"] = r4(a.mean(axis=0))
        out[f"curve_{key}_lo"] = r4(np.percentile(a, 2.5, axis=0))
        out[f"curve_{key}_hi"] = r4(np.percentile(a, 97.5, axis=0))
    return out


def evaluate_split(
    sets: list[frozenset],
    tr: list[int],
    te: list[int],
    cost: dict[str, float],
    bet: list[str],
    dens: list[str],
    region_universe: set[str],
    with_random: bool,
) -> dict[str, Any]:
    train = [sets[i] for i in tr]
    test = [sets[i] for i in te]
    orders = select_all(train, cost, bet, dens)
    res: dict[str, Any] = {"n_train": len(train), "n_test": len(test), "strategies": {}}
    for sid, order in orders.items():
        ct = S.curves(test, order, K_MAX)
        cr = S.curves(train, order, K_MAX)
        res["strategies"][sid] = {
            "order": order,
            "curve_f": ct["f"],
            "curve_coverage": ct["coverage"],
            "curve_fraction": ct["fraction"],
            "curve_f_train": cr["f"],
            "curve_coverage_train": cr["coverage"],
            "curve_f_budget": budget_curve(ct["f"], order, cost),
        }
    # In-sample reference: greedy on f fitted to the test trips themselves.
    res["greedy_f_fitted_on_test"] = S.curves(test, S.greedy_f_order(test, K_MAX), K_MAX)["f"]
    if with_random:
        train_universe = {x for u in train for x in u}
        res["random"] = random_band(train_universe, test, cost)
        res["random"]["universe"] = len(train_universe)
        res["random_region"] = random_band(region_universe, test, cost)
        res["random_region"]["universe"] = len(region_universe)
    return res


def run_region(region_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
    gpath = paths.WEB_DATA / "regions" / region_id / "graph.json"
    if not gpath.exists():
        return None
    timing: dict[str, float] = {}
    t0 = time.time()
    g = R.Graph(json.loads(gpath.read_text(encoding="utf-8")))
    places = places_for(region_id)
    od, sets = route_pool(g, places)
    timing["routing_s"] = time.time() - t0

    t1 = time.time()
    targets = S.graph_unknown_targets(g)
    missing = {x for u in sets for x in u} - set(targets)
    assert not missing, f"trip targets not found in graph: {sorted(missing)[:5]}"
    cost = {tid: S.survey_cost(t) for tid, t in targets.items()}
    eb = S.edge_betweenness(g, BETWEENNESS_SOURCES, BETWEENNESS_SEED, PROFILE)
    bet_scored = S.betweenness_order(g, targets, eb, K_MAX)
    dens_scored = S.density_order(targets, K_MAX)
    bet = [x for x, _ in bet_scored]
    dens = [x for x, _ in dens_scored]
    timing["graph_strategies_s"] = time.time() - t1

    # Lazy greedy must reproduce naive greedy exactly on the real (train) instance.
    t2 = time.time()
    tr0, _ = S.split_pairs(len(sets), PRIMARY[1], TRAIN_FRAC)
    train0 = [sets[i] for i in tr0]
    lazy, lazy_evals = S.coverage_greedy_lazy(train0, K_MAX)
    naive, naive_evals = S.coverage_greedy_naive(train0, K_MAX)
    assert lazy == naive, region_id
    lazy_check = {
        "identical": lazy == naive,
        "gain_evaluations_lazy": lazy_evals,
        "gain_evaluations_naive": naive_evals,
    }

    splitters: dict[str, Callable[[int], tuple[list[int], list[int]]]] = {
        "pair": lambda s: S.split_pairs(len(sets), s, TRAIN_FRAC),
        "place": lambda s: S.split_places(od, s),
    }
    per_split: dict[str, list[dict[str, Any]]] = {}
    primary: dict[str, Any] = {}
    for proto, splitter in splitters.items():
        per_split[proto] = []
        for seed in range(N_SPLITS):
            tr, te = splitter(seed)
            assert not set(tr) & set(te)
            is_primary = (proto, seed) == PRIMARY
            # Random bands for every pair split (the place splits report strategies only).
            res = evaluate_split(
                sets, tr, te, cost, bet, dens, set(targets), with_random=proto == "pair"
            )
            if is_primary:
                primary = res
            per_split[proto].append(summarise_split(res, seed))
    timing["experiment_s"] = time.time() - t2
    timing["total_s"] = time.time() - t0

    # ---- simulator file
    through_tr = S.through_counts(sets[i] for i in tr0)
    _, te0 = S.split_pairs(len(sets), PRIMARY[1], TRAIN_FRAC)
    through_te = S.through_counts(sets[i] for i in te0)
    catalog_ids = sorted(
        {x for u in sets for x in u}
        | {x for s in primary["strategies"].values() for x in s["order"]}
    )
    cat_index = {x: i for i, x in enumerate(catalog_ids)}
    score_of = {"betweenness": dict(bet_scored), "density": dict(dens_scored)}

    def target_rows(sid: str, order: list[str]) -> list[dict[str, Any]]:
        rows = []
        for rank, x in enumerate(order, start=1):
            t = targets[x]
            row = {
                "rank": rank,
                "id": x,
                "kind": t.kind,
                "name": t.name,
                "lon": round(t.lon, 6),
                "lat": round(t.lat, 6),
                "cost": round(cost[x], 2),
                "ref": cat_index[x],
                "through_train": through_tr.get(x, 0),
                "through_test": through_te.get(x, 0),
            }
            if sid in score_of:
                row["score"] = round(score_of[sid][x], 2)
            rows.append(row)
        return rows

    strategies_out: dict[str, Any] = {}
    for sid, meta in STRATEGIES.items():
        s = primary["strategies"][sid]
        strategies_out[sid] = {
            **meta,
            "targets": target_rows(sid, s["order"]),
            "curve_f": r4(s["curve_f"]),
            "curve_coverage": r4(s["curve_coverage"]),
            "curve_fraction": r4(s["curve_fraction"]),
            "curve_f_train": r4(s["curve_f_train"]),
            "curve_f_budget": r4(s["curve_f_budget"]),
            "auc_f": round(S.auc(s["curve_f"]), 4),
            "auc_coverage": round(S.auc(s["curve_coverage"]), 4),
        }
    for rid, meta in RANDOMS.items():
        band = primary[rid]
        strategies_out[rid] = {
            **meta,
            "seeds": N_RANDOM,
            "universe": band["universe"],
            **{k: v for k, v in band.items() if k.startswith("curve_")},
            "auc_f_mean": round(S.auc(band["curve_f_mean"]), 4),
        }
    plans = {
        "format": "accessmap-survey-plans/1",
        "region": region_id,
        "simulation": True,
        "assumptions": ASSUMPTIONS,
        "method": "accessmap/survey_strategies.py; pipeline/run_survey_experiment.py",
        "profile": PROFILE,
        "k_max": K_MAX,
        "split": {"protocol": PRIMARY[0], "seed": PRIMARY[1], "train_frac": TRAIN_FRAC},
        "trips_pool": N_POOL,
        "trips_routed": len(sets),
        "trips_train": len(tr0),
        "trips_test": len(te0),
        "unknown_targets_in_region": len(targets),
        "unknown_targets_on_trips": len({x for u in sets for x in u}),
        "cost_model": {
            "unit": "survey unit",
            "crossing": 1,
            "kerb": 1,
            "street": f"max(1, length_m / {S.STREET_UNIT_M:.0f})",
        },
        "strategies": strategies_out,
        "catalog": {
            "id": catalog_ids,
            "kind": [targets[x].kind for x in catalog_ids],
            "lon": [round(targets[x].lon, 5) for x in catalog_ids],
            "lat": [round(targets[x].lat, 5) for x in catalog_ids],
            "cost": [round(cost[x], 2) for x in catalog_ids],
        },
        "trips_test_sets": [sorted(cat_index[x] for x in sets[i]) for i in te0],
        "trips_train_sets": [sorted(cat_index[x] for x in sets[i]) for i in tr0],
    }

    report = {
        "region": region_id,
        "places": len(places),
        "trips_pool": N_POOL,
        "trips_routed": len(sets),
        "trips_with_unknown": sum(1 for u in sets if u),
        "unknown_targets_in_region": len(targets),
        "unknown_targets_on_trips": len({x for u in sets for x in u}),
        "unknown_targets_on_trips_by_kind": {
            k: len({x for u in sets for x in u if x.startswith(k + ":")})
            for k in ("crossing", "kerb", "street")
        },
        "lazy_greedy_check": lazy_check,
        "timing_s": {k: round(v, 1) for k, v in timing.items()},
        "primary": {
            "protocol": PRIMARY[0],
            "seed": PRIMARY[1],
            "n_train": primary["n_train"],
            "n_test": primary["n_test"],
            "strategies": {
                sid: {
                    "order": s["order"],
                    **{k: r4(v) for k, v in s.items() if k.startswith("curve_")},
                    "auc_f": round(S.auc(s["curve_f"]), 4),
                    "auc_coverage": round(S.auc(s["curve_coverage"]), 4),
                }
                for sid, s in primary["strategies"].items()
            },
            "greedy_f_fitted_on_test": r4(primary["greedy_f_fitted_on_test"]),
            "random": {k: v for k, v in primary["random"].items()},
            "random_region": {k: v for k, v in primary["random_region"].items()},
        },
        "splits": per_split,
        "splits_summary": {proto: summarise_splits(rows) for proto, rows in per_split.items()},
    }
    return plans, report


def summarise_split(res: dict[str, Any], seed: int) -> dict[str, Any]:
    k = K_HEADLINE
    row: dict[str, Any] = {"seed": seed, "n_train": res["n_train"], "n_test": res["n_test"]}
    for sid, s in res["strategies"].items():
        row[sid] = {
            "f0_test": round(s["curve_f"][0], 4),
            "f_test": round(s["curve_f"][k], 4),
            "f0_train": round(s["curve_f_train"][0], 4),
            "f_train": round(s["curve_f_train"][k], 4),
            "coverage_test": round(s["curve_coverage"][k], 4),
            "auc_f_test": round(S.auc(s["curve_f"]), 4),
        }
    row["greedy_f_fitted_on_test"] = round(res["greedy_f_fitted_on_test"][k], 4)
    if "random" in res:
        for rid in RANDOMS:
            b = res[rid]
            row[rid] = {
                "f_test_mean": b["curve_f_mean"][k],
                "f_test_lo": b["curve_f_lo"][k],
                "f_test_hi": b["curve_f_hi"][k],
                "coverage_test_mean": b["curve_coverage_mean"][k],
            }
    return row


def summarise_splits(rows: list[dict[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {"n_splits": len(rows), "k": K_HEADLINE}
    for sid in STRATEGIES:
        gain_te = [r[sid]["f_test"] - r[sid]["f0_test"] for r in rows]
        gain_tr = [r[sid]["f_train"] - r[sid]["f0_train"] for r in rows]
        out[sid] = {
            "f_test_mean": round(statistics.fmean(r[sid]["f_test"] for r in rows), 4),
            "gain_test_mean": round(statistics.fmean(gain_te), 4),
            "gain_test_sd": round(statistics.stdev(gain_te), 4) if len(rows) > 1 else None,
            "gain_train_mean": round(statistics.fmean(gain_tr), 4),
            "auc_f_test_mean": round(statistics.fmean(r[sid]["auc_f_test"] for r in rows), 4),
        }
    gf, fr = "greedy_f", "frequency"
    out["greedy_f_beats_frequency_test"] = sum(r[gf]["f_test"] > r[fr]["f_test"] for r in rows)
    out["greedy_f_ties_frequency_test"] = sum(r[gf]["f_test"] == r[fr]["f_test"] for r in rows)
    if all("random" in r for r in rows):
        out["greedy_f_above_random_hi_test"] = sum(
            r[gf]["f_test"] > r["random"]["f_test_hi"] for r in rows
        )
        out["random_f_test_mean"] = round(
            statistics.fmean(r["random"]["f_test_mean"] for r in rows), 4
        )
    return out


def write_markdown(reports: dict[str, dict[str, Any]], total_s: float) -> None:
    k = K_HEADLINE
    order = [*STRATEGIES]
    lines = [
        "# Survey-selection strategies: held-out comparison (simulation)",
        "",
        "Generated by `python -m pipeline.run_survey_experiment` "
        "(`accessmap/survey_strategies.py`). Do not edit by hand.",
        "",
        "**Simulation.** A surveyed element is assumed to become *known*; it may turn out to be "
        "a barrier. Resolving a trip removes uncertainty, it does not make the trip accessible. "
        "Trips are sampled between named places and routed with the experimental step-free "
        "profile; they are not observed journeys.",
        "",
        "## Objectives",
        "- **f** resolved-trip share: share of test trips with *every* unknown surveyed "
        "(monotone, not submodular: unknowns on one trip are complements).",
        "- **C** coverage share: share of test trips with unknowns that have at least one "
        "surveyed unknown (submodular coverage).",
        "- **g** expected resolved fraction: mean share of each trip's unknowns surveyed "
        "(modular).",
        "",
        "## Protocol",
        f"- Pool of {N_POOL} place pairs (seed {POOL_SEED}, 300-1,500 m), routed with "
        f"`{PROFILE}`; targets are selected on a {TRAIN_FRAC:.0%} train split and scored on the "
        "held-out test trips.",
        f"- `pair` split: OD pairs split at random, {N_SPLITS} seeds; seed 0 is the primary run "
        f"and feeds the simulator. `place` split: places halved, so train and test trips share "
        f"no endpoint ({N_SPLITS} seeds; mixed trips dropped).",
        f"- Random baselines: {N_RANDOM} seeds, mean and 2.5-97.5 percentile interval.",
        f"- Betweenness: Brandes edge betweenness on the step-free graph from "
        f"{BETWEENNESS_SOURCES} sampled sources (seed {BETWEENNESS_SEED}).",
        "- AUC: mean of the test curve over k = 1..25.",
        "- Cost model (assumption, for `cost_aware_f` and budget curves): 1 unit per crossing "
        "or kerb, max(1, length/100 m) per street.",
        "",
        f"## Held-out f at k = {k} (primary split)",
        "",
        "| Region | test trips | f(0) | "
        + " | ".join(order)
        + " | random mean [95%] | random_region mean | greedy_f fitted on test |",
        "|---" * (len(order) + 6) + "|",
    ]
    for rid, rep in reports.items():
        p = rep["primary"]
        st = p["strategies"]
        rnd, rr = p["random"], p["random_region"]
        lines.append(
            f"| {rid} | {p['n_test']} | {st['greedy_f']['curve_f'][0]:.3f} | "
            + " | ".join(f"{st[s]['curve_f'][k]:.3f}" for s in order)
            + f" | {rnd['curve_f_mean'][k]:.3f} [{rnd['curve_f_lo'][k]:.3f}, "
            f"{rnd['curve_f_hi'][k]:.3f}] | {rr['curve_f_mean'][k]:.3f} | "
            f"{p['greedy_f_fitted_on_test'][k]:.3f} |"
        )
    lines += [
        "",
        "## AUC of the held-out f curve, k = 1..25 (primary split)",
        "",
        "| Region | " + " | ".join(order) + " | random mean |",
        "|---" * (len(order) + 2) + "|",
    ]
    for rid, rep in reports.items():
        p = rep["primary"]
        lines.append(
            f"| {rid} | "
            + " | ".join(f"{p['strategies'][s]['auc_f']:.3f}" for s in order)
            + f" | {S.auc(p['random']['curve_f_mean']):.3f} |"
        )
    lines += [
        "",
        f"## Held-out coverage C at k = {k} (primary split)",
        "",
        "| Region | " + " | ".join(order) + " | random mean [95%] |",
        "|---" * (len(order) + 2) + "|",
    ]
    for rid, rep in reports.items():
        p = rep["primary"]
        rnd = p["random"]
        lines.append(
            f"| {rid} | "
            + " | ".join(f"{p['strategies'][s]['curve_coverage'][k]:.3f}" for s in order)
            + f" | {rnd['curve_coverage_mean'][k]:.3f} [{rnd['curve_coverage_lo'][k]:.3f}, "
            f"{rnd['curve_coverage_hi'][k]:.3f}] |"
        )
    for proto in ("pair", "place"):
        lines += [
            "",
            f"## Does greedy generalise? Gain in f at k = {k} over f(0), {proto} split, "
            f"{N_SPLITS} seeds",
            "",
            "Train gain = gain on the trips the targets were selected on; test gain = gain on "
            "held-out trips. A large train-test gap means the selection over-fits the sample.",
            "",
            "| Region | strategy | train gain | test gain (mean ± sd) | test AUC |",
            "|---|---|---|---|---|",
        ]
        for rid, rep in reports.items():
            sm = rep["splits_summary"][proto]
            for s in order:
                v = sm[s]
                lines.append(
                    f"| {rid} | {s} | {v['gain_train_mean']:.3f} | {v['gain_test_mean']:.3f} "
                    f"± {v['gain_test_sd']:.3f} | {v['auc_f_test_mean']:.3f} |"
                )
        lines += ["", "| Region | greedy_f > frequency (test) | ties |", "|---|---|---|"]
        for rid, rep in reports.items():
            sm = rep["splits_summary"][proto]
            lines.append(
                f"| {rid} | {sm['greedy_f_beats_frequency_test']}/{sm['n_splits']} | "
                f"{sm['greedy_f_ties_frequency_test']} |"
            )
        if proto == "pair":
            lines += ["", "| Region | greedy_f above random 97.5% (test) |", "|---|---|"]
            for rid, rep in reports.items():
                sm = rep["splits_summary"][proto]
                lines.append(f"| {rid} | {sm['greedy_f_above_random_hi_test']}/{sm['n_splits']} |")
    lines += [
        "",
        "## Checks and runtime",
        "",
        "| Region | lazy == naive | gain evals lazy / naive | routing s | total s |",
        "|---|---|---|---|---|",
    ]
    for rid, rep in reports.items():
        lc, tm = rep["lazy_greedy_check"], rep["timing_s"]
        lines.append(
            f"| {rid} | {lc['identical']} | {lc['gain_evaluations_lazy']} / "
            f"{lc['gain_evaluations_naive']} | {tm['routing_s']} | {tm['total_s']} |"
        )
    lines += ["", f"Total runtime: {total_s:.0f} s.", ""]
    out = paths.METRICS / "SURVEY_EXPERIMENT.md"
    out.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    print(f"[ok] {out.relative_to(paths.ROOT)}")


def web_summary(reports: dict[str, dict[str, Any]]) -> dict[str, Any]:
    ks = [0, 5, 10, 25]
    out: dict[str, Any] = {
        "format": "accessmap-survey-experiment/1",
        "simulation": True,
        "assumptions": ASSUMPTIONS,
        "k_max": K_MAX,
        "k_headline": K_HEADLINE,
        "n_splits": N_SPLITS,
        "random_seeds": N_RANDOM,
        "strategies": {
            sid: {k: v for k, v in m.items() if k != "description"}
            for sid, m in {**STRATEGIES, **RANDOMS}.items()
        },
        "regions": {},
    }
    for rid, rep in reports.items():
        p = rep["primary"]
        out["regions"][rid] = {
            "trips_routed": rep["trips_routed"],
            "trips_test": p["n_test"],
            "f_test_at": {
                sid: {str(k): s["curve_f"][k] for k in ks} for sid, s in p["strategies"].items()
            },
            "auc_f_test": {sid: s["auc_f"] for sid, s in p["strategies"].items()},
            "random_f_test_at": {
                rr: {
                    str(k): [
                        p[rr]["curve_f_lo"][k],
                        p[rr]["curve_f_mean"][k],
                        p[rr]["curve_f_hi"][k],
                    ]
                    for k in ks
                }
                for rr in RANDOMS
            },
            "splits": {
                proto: {
                    sid: {
                        "gain_train_mean": v[sid]["gain_train_mean"],
                        "gain_test_mean": v[sid]["gain_test_mean"],
                        "gain_test_sd": v[sid]["gain_test_sd"],
                    }
                    for sid in STRATEGIES
                }
                for proto, v in rep["splits_summary"].items()
            },
        }
    return out


def main() -> int:
    t0 = time.time()
    reports: dict[str, dict[str, Any]] = {}
    for region in regions.REGIONS:
        res = run_region(region.id)
        if res is None:
            continue
        plans, report = res
        write_json(paths.WEB_DATA / "regions" / region.id / "survey_plans.json", plans)
        reports[region.id] = report
        p = report["primary"]
        k = K_HEADLINE
        print(
            f"  {region.id}: {report['trips_routed']} trips; test f@{k}: "
            + ", ".join(f"{s}={v['curve_f'][k]:.3f}" for s, v in p["strategies"].items())
            + f"; random {p['random']['curve_f_mean'][k]:.3f} "
            f"[{p['random']['curve_f_lo'][k]:.3f}, {p['random']['curve_f_hi'][k]:.3f}] "
            f"({report['timing_s']['total_s']} s)"
        )
    total = time.time() - t0
    write_json(
        paths.METRICS / "survey_experiment.json",
        {
            "format": "accessmap-survey-experiment-report/1",
            "simulation": True,
            "assumptions": ASSUMPTIONS,
            "config": {
                "n_pool": N_POOL,
                "pool_seed": POOL_SEED,
                "profile": PROFILE,
                "k_max": K_MAX,
                "k_headline": K_HEADLINE,
                "n_random": N_RANDOM,
                "n_splits": N_SPLITS,
                "train_frac": TRAIN_FRAC,
                "betweenness_sources": BETWEENNESS_SOURCES,
                "betweenness_seed": BETWEENNESS_SEED,
                "density_radius_m": S.DENSITY_RADIUS_M,
                "street_unit_m": S.STREET_UNIT_M,
                "primary": list(PRIMARY),
            },
            "strategies": {**STRATEGIES, **RANDOMS},
            "total_runtime_s": round(total, 1),
            "regions": reports,
        },
    )
    write_json(paths.WEB_DATA / "survey_experiment.json", web_summary(reports))
    write_markdown(reports, total)
    print(f"done in {total:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
