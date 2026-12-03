"""Network analysis, Pareto parity fixture and algorithm measurements for every region graph.

Usage::

    python -m pipeline.build_network            # after pipeline.build_graphs
    python -m pipeline.build_network --no-exact # skip the slow uncapped Pareto comparison

Reads ``web/public/data/regions/<id>/graph.json`` and writes

* ``web/public/data/regions/<id>/network.json`` (``accessmap-network/1``),
* ``web/public/data/network.json`` (summary across regions),
* ``web/src/lib/__fixtures__/pareto_parity.json`` (Python fronts the TS port must reproduce),
* ``reports/metrics/network.json`` and ``reports/metrics/NETWORK.md``.

Everything is computed from the graphs; runtimes are wall-clock on the machine that ran
the build and are only indicative.
"""

from __future__ import annotations

import argparse
import gc
import json
import random
import statistics
import time
from pathlib import Path
from typing import Any

from accessmap import layers as L
from accessmap import network, pareto, paths, routing
from accessmap.coverage import haversine_m

REGIONS_DIR = paths.WEB_DATA / "regions"
FIXTURE_REGIONS = ("seattle-capitol-hill", "washington-dc-downtown", "nyc-lower-east-side")
FIXTURE_PAIRS = 5
TIMING_PAIRS = 20
ASTAR_PAIRS = 50
SEED = 42
MIN_M, MAX_M = 400.0, 1500.0
EXACT_BUDGET = 60_000  # settled labels for the uncapped comparison


def write_json(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    print(f"[ok] {path.relative_to(paths.ROOT)}  {path.stat().st_size / 1e3:,.1f} kB")


WEAK_LINK_FIELDS = [
    L.enum("role", ["critical_link", "fix"]),
    L.string("element"),
    L.number("metres", 1),
    L.number("rank", 1),
    L.number("group", 1),
    L.string("name"),
]


def weak_links_layer(doc: dict[str, Any]) -> dict[str, Any]:
    """Map layer of the step-free network's critical links and candidate fixes.

    Critical links: one link whose loss cuts ``metres`` of documented step-free network off.
    Fixes: an excluded element (steps, raised kerb, barrier) that would join ``metres`` to
    the largest component if it were step-free. Both come straight from ``network.analyze``.

    >>> doc = {"step_free": {"bridges_meaningful": [{"edge": 1, "lon": 4.9, "lat": 52.3,
    ...   "cut_m": 812.4, "kind": "sidewalk", "name": None}], "top_fixes": [{"edge": 2,
    ...   "node": None, "kind": "steps", "lon": 4.91, "lat": 52.31, "joins_m": 120.0,
    ...   "joins_component": 3, "name": "Trap"}]}}
    >>> lay = weak_links_layer(doc)
    >>> fix = L.decode_layer(lay)[1]
    >>> lay["count"], fix["role"], fix["group"] == 3, fix["metres"]
    (2, 'fix', True, 120.0)
    """
    sf = doc["step_free"]
    recs = [
        {
            "role": "critical_link",
            "element": b["kind"],
            "metres": b["cut_m"],
            "rank": i + 1,
            "group": None,
            "name": b["name"],
            "lon": b["lon"],
            "lat": b["lat"],
        }
        for i, b in enumerate(sf["bridges_meaningful"])
    ] + [
        {
            "role": "fix",
            "element": f["kind"],
            "metres": f["joins_m"],
            "rank": i + 1,
            "group": f["joins_component"],
            "name": f["name"],
            "lon": f["lon"],
            "lat": f["lat"],
        }
        for i, f in enumerate(sf["top_fixes"])
    ]
    source = {
        "id": "accessmap",
        "name": "AccessMap network analysis of the documented step-free network (OpenStreetMap)",
        "evidence": "derived",
        "method": "accessmap/network.py (bridges, connected components)",
        "inputs": ["osm"],
        "meaningful_cut_m": doc.get("meaningful_cut_m"),
    }
    return L.encode_layer("weak_links", recs, WEAK_LINK_FIELDS, "point", source)


def region_ids() -> list[str]:
    return sorted(p.parent.name for p in REGIONS_DIR.glob("*/graph.json"))


def load_graph(region: str) -> routing.Graph:
    with open(REGIONS_DIR / region / "graph.json", encoding="utf-8") as f:
        return routing.Graph(json.load(f))


def sample_pairs(g: routing.Graph, k: int, seed: int = SEED) -> list[tuple[int, int, float]]:
    """Deterministic node pairs 400-1500 m apart (straight line); the first k of one stream."""
    rng = random.Random(seed)
    out: list[tuple[int, int, float]] = []
    tries = 0
    while len(out) < k and tries < 100_000:
        tries += 1
        o, d = rng.randrange(g.n), rng.randrange(g.n)
        if o == d:
            continue
        dist = haversine_m((g.lon[o], g.lat[o]), (g.lon[d], g.lat[d]))
        if MIN_M <= dist <= MAX_M:
            out.append((o, d, dist))
    return out


def _q(xs: list[float], p: float) -> float:
    xs = sorted(xs)
    if not xs:
        return float("nan")
    i = min(len(xs) - 1, max(0, round(p * (len(xs) - 1))))
    return xs[i]


def pareto_measurements(g: routing.Graph, region: str, exact: bool) -> dict[str, Any]:
    pairs = sample_pairs(g, TIMING_PAIRS)
    times, sizes, settled, capped = [], [], [], []
    recall, precision, exact_sizes, exact_times = [], [], [], []
    aborted = 0
    results = []
    # Timed capped runs first, each after a full collection, so the large uncapped runs below
    # cannot inflate them.
    for o, d, _dist in pairs:
        gc.collect()
        t0 = time.perf_counter()
        res = pareto.pareto_paths(g, o, d)
        times.append(time.perf_counter() - t0)
        results.append(res)
        sizes.append(len(res["paths"]))
        settled.append(res["stats"]["settled"])
        capped.append(res["stats"]["capped"])
    for (o, d, _dist), res in (
        list(zip(pairs, results, strict=True))[:FIXTURE_PAIRS] if exact else []
    ):
        gc.collect()
        t0 = time.perf_counter()
        ex = pareto.pareto_paths(g, o, d, max_labels=None, max_settled=EXACT_BUDGET)
        dt = time.perf_counter() - t0
        if not ex["complete"]:
            aborted += 1
            continue
        exact_times.append(dt)
        ev = {(p["length_dm"], p["climb_dm"], p["barriers"], p["unknowns"]) for p in ex["paths"]}
        cv = {(p["length_dm"], p["climb_dm"], p["barriers"], p["unknowns"]) for p in res["paths"]}
        exact_sizes.append(len(ev))
        recall.append(len(ev & cv) / len(ev))
        precision.append(len(ev & cv) / len(cv))
    out: dict[str, Any] = {
        "region": region,
        "pairs": len(pairs),
        "eps": pareto.DEFAULT_EPS,
        "max_labels": pareto.DEFAULT_MAX_LABELS,
        "time_s": {"median": round(statistics.median(times), 4), "max": round(max(times), 4)},
        "front_size": {
            "median": statistics.median(sizes),
            "min": min(sizes),
            "max": max(sizes),
        },
        "settled_labels_median": statistics.median(settled),
        "capped_labels_median": statistics.median(capped),
    }
    if exact:
        out["vs_uncapped"] = {
            "pairs_compared": len(recall),
            "pairs_over_budget": aborted,
            "budget_settled_labels": EXACT_BUDGET,
            "uncapped_front_size": exact_sizes,
            "uncapped_time_s": [round(x, 2) for x in exact_times],
            "recall": [round(x, 3) for x in recall],
            "precision": [round(x, 3) for x in precision],
        }
    return out


def astar_measurements(g: routing.Graph, region: str) -> dict[str, Any]:
    pairs = sample_pairs(g, ASTAR_PAIRS, seed=SEED + 1)
    out: dict[str, Any] = {"region": region, "pairs": len(pairs)}
    for prof in ("shortest", "step_free"):
        ratios, max_diff, t_a, t_d, unreachable = [], 0.0, 0.0, 0.0, 0
        for o, d, _ in pairs:
            t0 = time.perf_counter()
            dij = pareto.astar(g, o, d, prof, use_heuristic=False)
            t1 = time.perf_counter()
            ast = pareto.astar(g, o, d, prof)
            t2 = time.perf_counter()
            t_d += t1 - t0
            t_a += t2 - t1
            if dij is None or ast is None:
                assert dij is None and ast is None
                unreachable += 1
                continue
            max_diff = max(max_diff, abs(dij["cost"] - ast["cost"]))
            ratios.append(ast["settled"] / dij["settled"])
        out[prof] = {
            "max_cost_difference": max_diff,
            "unreachable": unreachable,
            "settled_ratio_median": round(statistics.median(ratios), 3),
            "settled_ratio_p90": round(_q(ratios, 0.9), 3),
            "time_ratio": round(t_a / t_d, 3) if t_d else None,
        }
    return out


def fixture_cases(g: routing.Graph, region: str) -> list[dict[str, Any]]:
    cases = []
    for o, d, dist in sample_pairs(g, FIXTURE_PAIRS):
        res = pareto.pareto_paths(g, o, d)
        cases.append(
            {
                "region": region,
                "origin": o,
                "dest": d,
                "straight_m": round(dist, 1),
                "eps": pareto.DEFAULT_EPS,
                "max_labels": pareto.DEFAULT_MAX_LABELS,
                "shortest_dm": res["shortest_dm"],
                "stats": res["stats"],
                "paths": [
                    {
                        k: p[k]
                        for k in ("length_dm", "climb_dm", "barriers", "unknowns", "nodes", "edges")
                    }
                    for p in res["paths"]
                ],
            }
        )
    return cases


def summary_row(doc: dict[str, Any]) -> dict[str, Any]:
    sf, full = doc["step_free"], doc["full"]
    return {
        "region": doc["region"],
        "step_free": {
            k: sf[k]
            for k in (
                "components",
                "total_m",
                "largest_share",
                "largest_share_of_full",
                "outside_largest_m",
                "bridges",
                "bridges_dead_end",
                "bridges_meaningful_count",
                "articulation_points",
                "excluded",
                "fixes_joining",
                "fix_groups",
            )
        }
        | {
            "top_bridge_cut_m": sf["bridges_meaningful"][0]["cut_m"]
            if sf["bridges_meaningful"]
            else 0,
            "top_fix_joins_m": sf["top_fixes"][0]["joins_m"] if sf["top_fixes"] else 0,
        },
        "full": full,
    }


def fmt_m(x: float) -> str:
    return f"{x / 1000:,.1f} km" if x >= 1000 else f"{x:,.0f} m"


def report_md(rows, docs, par, ast) -> str:
    lines = [
        "# Network analysis and multi-objective paths",
        "",
        "_Generated by `python -m pipeline.build_network`. Every number below is computed from the",
        "pedestrian graphs in `web/public/data/regions/<id>/graph.json`._",
        "",
        "**Caveat.** The graphs are OpenStreetMap as mapped, not ground truth. A missing `kerb=*`",
        "tag keeps a crossing in the step-free network (unknown is not treated as a barrier), a",
        "mis-tagged step or kerb removes it, and the graph builder keeps only the largest connected",
        "component of the full network. Results describe the *documented* network.",
        "",
        "## Step-free network structure",
        "",
        "Step-free subgraph: the full graph without steps lacking `ramp:wheelchair=yes`, without",
        "crossings whose kerb is documented as raised, and without every edge touching a node with a",
        "raised kerb or a blocking barrier (what the `step_free` journey profile cannot use).",
        "",
        "| Region | Components | Largest share | Outside largest | Bridges (dead-end / >= 200 m) | Largest single cut | Fixes joining largest (groups) | Best single fix |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        sf = r["step_free"]
        lines.append(
            f"| {r['region']} | {sf['components']} | {sf['largest_share']:.1%} | {fmt_m(sf['outside_largest_m'])} | "
            f"{sf['bridges']} ({sf['bridges_dead_end']} / {sf['bridges_meaningful_count']}) | {fmt_m(sf['top_bridge_cut_m'])} | "
            f"{sf['fixes_joining']} ({sf['fix_groups']}) | {fmt_m(sf['top_fix_joins_m'])} |"
        )
    lines += [
        "",
        "Full graph (all walkable ways, after the builder's largest-component filter):",
        "",
        "| Region | Components | Bridges | Bridges cutting >= 200 m | Articulation points |",
        "|---|---|---|---|---|",
    ]
    for r in rows:
        f = r["full"]
        lines.append(
            f"| {r['region']} | {f['components']} | {f['bridges']} | {f['bridges_meaningful']} | {f['articulation_points']} |"
        )
    lines += ["", "### Largest critical links and fixes per region", ""]
    for d in docs:
        sf = d["step_free"]
        lines.append(f"**{d['region']}**")
        for b in sf["bridges_meaningful"][:3]:
            lines.append(
                f"- Critical link: edge {b['edge']} ({b['kind']}{', ' + b['name'] if b['name'] else ''}) cuts off {fmt_m(b['cut_m'])} "
                f"at {b['lat']:.5f}, {b['lon']:.5f}."
            )
        for fx in sf["top_fixes"][:3]:
            ref = f"edge {fx['edge']}" if fx["edge"] is not None else f"node {fx['node']}"
            lines.append(
                f"- Fix: {fx['kind']} ({ref}{', ' + fx['name'] if fx['name'] else ''}) would join {fmt_m(fx['joins_m'])} "
                f"to the largest component."
            )
        lines.append("")
    lines += [
        "**Interpretation.** Most bridges are dead ends (a sidewalk stub or a path into a courtyard),",
        "which every street network has. The meaningful ones (>= 200 m behind one link) are where a",
        "single blocked or mis-mapped link would isolate a stretch of documented step-free network;",
        'chains of consecutive bridges along one corridor are listed separately. "Fixes" are',
        "elements whose documented condition (steps, raised kerb, barrier) separates a piece of",
        "step-free network from the largest component; several elements often guard the same piece",
        "(`joins_component` groups them). A fix candidate is a *survey* target first: the tag may",
        "be wrong, or a step-free alternative may exist but be unmapped.",
        "",
        "## Multi-objective (Pareto) paths",
        "",
        "Objectives: length, climb, barriers (unramped steps, raised kerbs, blocking barriers) and",
        "unknowns (crossings with undocumented kerbs, streets without mapped sidewalks, kerbs of",
        "unknown type). Martins-style label setting with exact integer objectives, an admissible",
        f"straight-line length bound limiting paths to (1 + {pareto.DEFAULT_EPS}) x the shortest length, target pruning, and at",
        f"most {pareto.DEFAULT_MAX_LABELS} settled labels per node (destination exempt). The cap makes the front an",
        "approximation: it is a set of mutually non-dominated paths, not necessarily the full Pareto set.",
        "Pairs: deterministic (seed 42) node pairs 400-1,500 m apart in a straight line. Times are",
        "single-threaded wall-clock in CPython on the build machine and vary with machine load.",
        "",
        "| Region | Pairs | Median time | Max time | Front size median (min-max) | Settled labels (median) |",
        "|---|---|---|---|---|---|",
    ]
    for p in par:
        fs = p["front_size"]
        lines.append(
            f"| {p['region']} | {p['pairs']} | {p['time_s']['median'] * 1000:.0f} ms | {p['time_s']['max'] * 1000:.0f} ms | "
            f"{fs['median']:g} ({fs['min']}-{fs['max']}) | {p['settled_labels_median']:,.0f} |"
        )
    if par and "vs_uncapped" in par[0]:
        lines += [
            "",
            "Capped vs uncapped front (same length bound) on the first pairs of each region; pairs whose",
            f"uncapped search settled more than {EXACT_BUDGET:,} labels were not compared:",
            "",
            "| Region | Compared | Over budget | Uncapped front sizes | Recall of uncapped vectors | Precision |",
            "|---|---|---|---|---|---|",
        ]
        for p in par:
            v = p["vs_uncapped"]
            lines.append(
                f"| {p['region']} | {v['pairs_compared']} | {v['pairs_over_budget']} | {v['uncapped_front_size']} | "
                f"{v['recall']} | {v['precision']} |"
            )
        lines += [
            "",
            "Recall = share of the uncapped front's objective vectors that the capped search returns;",
            "precision = share of capped results that are in the uncapped front. Uncapped fronts are",
            "large because exact integer objectives make paths that differ by 0.1 m of climb distinct.",
        ]
    lines += [
        "",
        "## A* vs Dijkstra",
        "",
        "Same profile costs as `accessmap/routing.py`; heuristic = the admissible straight-line length",
        "bound (every profile's edge cost is at least the edge length). Settled = valid heap pops.",
        "",
        "| Region | Profile | Pairs | Max cost difference | Settled ratio median (p90) | Time ratio |",
        "|---|---|---|---|---|---|",
    ]
    for a in ast:
        for prof in ("shortest", "step_free"):
            x = a[prof]
            lines.append(
                f"| {a['region']} | {prof} | {a['pairs'] - x['unreachable']} | {x['max_cost_difference']:.2e} | "
                f"{x['settled_ratio_median']} ({x['settled_ratio_p90']}) | {x['time_ratio']} |"
            )
    lines += [
        "",
        "A settled ratio of 0.3 means A* settled 30% of the nodes Dijkstra settled. The heuristic",
        "only knows straight-line distance, so it helps most for `shortest` and less for profiles",
        "whose costs are far above length.",
        "",
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--no-exact", action="store_true", help="skip the uncapped Pareto comparison")
    args = ap.parse_args(argv)

    docs, rows, par, ast, cases = [], [], [], [], []
    for region in region_ids():
        g = load_graph(region)
        t0 = time.perf_counter()
        doc = network.analyze(g, region)
        t_net = time.perf_counter() - t0
        write_json(REGIONS_DIR / region / "network.json", doc)
        write_json(REGIONS_DIR / region / "weak_links.json", weak_links_layer(doc))
        docs.append(doc)
        row = summary_row(doc)
        row["analysis_time_s"] = round(t_net, 3)
        rows.append(row)
        par.append(pareto_measurements(g, region, exact=not args.no_exact))
        ast.append(astar_measurements(g, region))
        if region in FIXTURE_REGIONS:
            cases += fixture_cases(g, region)
        print(f"  {region}: network {t_net:.2f}s, pareto median {par[-1]['time_s']['median']:.3f}s")

    write_json(
        paths.WEB_DATA / "network.json",
        {
            "format": "accessmap-network-summary/1",
            "meaningful_cut_m": network.MEANINGFUL_CUT_M,
            "note": "Computed from OpenStreetMap-based pedestrian graphs: the documented network, not ground truth.",
            "regions": [{k: v for k, v in r.items() if k != "analysis_time_s"} for r in rows],
            "pareto": [{k: v for k, v in x.items() if k != "time_s"} for x in par],
            "astar": ast,
        },
    )
    write_json(
        paths.WEB_FIXTURES / "pareto_parity.json",
        {
            "format": "pareto-parity/1",
            "eps": pareto.DEFAULT_EPS,
            "max_labels": pareto.DEFAULT_MAX_LABELS,
            "cases": cases,
        },
    )
    metrics = {"network": rows, "pareto": par, "astar": ast}
    write_json(paths.METRICS / "network.json", metrics)
    md = report_md(rows, docs, par, ast)
    with open(paths.METRICS / "NETWORK.md", "w", encoding="utf-8", newline="\n") as f:
        f.write(md)
    print(f"[ok] {(paths.METRICS / 'NETWORK.md').relative_to(paths.ROOT)}")


if __name__ == "__main__":
    main()
