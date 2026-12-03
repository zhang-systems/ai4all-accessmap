"""Bridges, articulation points, cut sizes and fix impacts against brute force (offline)."""

from __future__ import annotations

import json
import random

import pytest

from accessmap import network, paths, routing
from tests.test_pareto import make_graph


def n_components(n: int, a, b, present, removed_node: int = -1, vertices=None) -> int:
    uf = network.UnionFind(n)
    for e in range(len(a)):
        if present[e] and removed_node not in (a[e], b[e]):
            uf.union(a[e], b[e])
    verts = vertices if vertices is not None else range(n)
    return len({uf.find(v) for v in verts if v != removed_node})


def side_lengths(n, a, b, L, present, bridge):
    uf = network.UnionFind(n)
    for e in range(len(a)):
        if present[e] and e != bridge:
            uf.union(a[e], b[e])
    ra, rb = uf.find(a[bridge]), uf.find(b[bridge])
    la = sum(L[e] for e in range(len(a)) if present[e] and e != bridge and uf.find(a[e]) == ra)
    lb = sum(L[e] for e in range(len(a)) if present[e] and e != bridge and uf.find(a[e]) == rb)
    return sorted((la, lb))


def random_multigraph(rng: random.Random):
    n = rng.randint(2, 14)
    a, b = [], []
    for _ in range(rng.randint(1, 22)):
        u, v = rng.randrange(n), rng.randrange(n)
        a.append(u)
        b.append(v)
        if rng.random() < 0.1:  # parallel edge
            a.append(u)
            b.append(v)
    L = [float(rng.randint(1, 500)) for _ in a]
    present = [rng.random() < 0.85 for _ in a]
    return n, a, b, L, present


@pytest.mark.parametrize("seed", range(150))
def test_tarjan_matches_brute_force(seed):
    rng = random.Random(seed)
    n, a, b, L, present = random_multigraph(rng)
    res = network.bridges_and_articulation(n, a, b, L, present)
    touched = sorted(
        {a[e] for e in range(len(a)) if present[e]} | {b[e] for e in range(len(a)) if present[e]}
    )
    # Bridges: removing the edge disconnects its endpoints.
    expected_bridges = []
    for e in range(len(a)):
        if not present[e] or a[e] == b[e]:
            continue
        without = [present[i] and i != e for i in range(len(a))]
        uf = network.UnionFind(n)
        for i in range(len(a)):
            if without[i]:
                uf.union(a[i], b[i])
        if uf.find(a[e]) != uf.find(b[e]):
            expected_bridges.append(e)
    assert sorted(e for e, _, _ in res["bridges"]) == expected_bridges
    for e, side, other in res["bridges"]:
        assert sorted((side, other)) == pytest.approx(side_lengths(n, a, b, L, present, e))
    # Articulation points: removing the node increases the component count of the rest.
    base = n_components(n, a, b, present, vertices=touched)
    expected_art = [
        v
        for v in touched
        if n_components(n, a, b, present, removed_node=v, vertices=touched) > base
    ]
    assert res["articulation"] == expected_art


def test_tarjan_is_iterative_on_long_paths():
    n = 50_000
    a, b = list(range(n - 1)), list(range(1, n))
    res = network.bridges_and_articulation(n, a, b, [1.0] * (n - 1), [True] * (n - 1))
    assert len(res["bridges"]) == n - 1
    assert len(res["articulation"]) == n - 2
    cuts = {e: min(s, o) for e, s, o in res["bridges"]}
    assert cuts[0] == 0 and cuts[n // 2] == pytest.approx(min(n // 2, n - 2 - n // 2))


def random_access_graph(rng: random.Random) -> routing.Graph:
    n = rng.randint(4, 14)
    nodes = [
        (
            0.0001 * i,
            0.0,
            rng.choices(["none", "raised", "unknown_type"], [8, 1, 1])[0],
            int(rng.random() < 0.08),
        )
        for i in range(n)
    ]
    edges = []
    for _ in range(rng.randint(3, 20)):
        u, v = rng.randrange(n), rng.randrange(n)
        kind = rng.choices(["sidewalk", "crossing", "steps"], [6, 3, 1])[0]
        kerb = rng.choice(["none", "raised", "undocumented"]) if kind == "crossing" else "none"
        edges.append(
            (
                u,
                v,
                rng.randint(1, 3000),
                kind,
                0,
                kerb,
                rng.choice([-1, 0, 1]) if kind == "steps" else -1,
            )
        )
    return make_graph(nodes, edges)


@pytest.mark.parametrize("seed", range(150))
def test_fix_impacts_match_recomputation(seed):
    rng = random.Random(seed)
    g = random_access_graph(rng)
    L = [x / 10 for x in g.length_dm]
    edge_ok, node_ok = network.step_free_masks(g)
    present = network.subgraph_edges(g, edge_ok, node_ok)
    comps = network.components(g.n, g.a, g.b, L, present)
    fixes = network.fix_impacts(g, edge_ok, node_ok, comps)
    assert len(fixes) == edge_ok.count(False) + node_ok.count(False)
    largest = comps["largest"]
    for f in fixes:
        e_ok, n_ok = list(edge_ok), list(node_ok)
        if f["element"] == "edge":
            e_ok[f["id"]] = True
        else:
            n_ok[f["id"]] = True
        new_present = network.subgraph_edges(g, e_ok, n_ok)
        added = [e for e in range(len(g.a)) if new_present[e] and not present[e]]
        if largest == -1:
            assert f["joins_m"] == 0
            continue
        new = network.components(g.n, g.a, g.b, L, new_present)
        r = new["root"][largest]
        grown = (
            new["length"][r]
            - comps["largest_m"]
            - sum(L[e] for e in added if new["root"][g.a[e]] == r)
        )
        assert f["joins_m"] == pytest.approx(grown, abs=1e-6)


def test_step_free_masks_follow_profile():
    g = make_graph(
        [
            (0, 0, "none", 0),
            (0.0001, 0, "raised", 0),
            (0.0002, 0, "none", 1),
            (0.0003, 0, "none", 0),
        ],
        [
            (0, 1, 10, "sidewalk", 0, "none", -1),
            (0, 3, 10, "steps", 0, "none", 1),
            (0, 3, 10, "steps", 0, "none", -1),
            (2, 3, 10, "crossing", 0, "raised", -1),
            (3, 0, 10, "crossing", 0, "undocumented", -1),
        ],
    )
    edge_ok, node_ok = network.step_free_masks(g)
    assert node_ok == [True, False, False, True]
    assert edge_ok == [True, True, False, False, True]
    assert network.subgraph_edges(g, edge_ok, node_ok) == [False, True, False, False, True]


def test_analyze_real_graph_schema():
    path = paths.WEB_DATA / "regions" / "seattle-capitol-hill" / "graph.json"
    if not path.exists():
        pytest.skip("graph not built")
    with open(path, encoding="utf-8") as f:
        g = routing.Graph(json.load(f))
    doc = network.analyze(g, "seattle-capitol-hill")
    assert doc["format"] == "accessmap-network/1"
    sf, full = doc["step_free"], doc["full"]
    assert full["components"] >= 1 and 0 < sf["largest_share"] <= 1
    assert sf["bridges"] == sf["bridges_dead_end"] + sf["bridges_meaningful_count"]
    assert len(sf["bridges_meaningful"]) <= 25 and len(sf["top_fixes"]) <= 25
    cuts = [x["cut_m"] for x in sf["bridges_meaningful"]]
    assert cuts == sorted(cuts, reverse=True) and all(c >= 200 for c in cuts)
    joins = [x["joins_m"] for x in sf["top_fixes"]]
    assert joins == sorted(joins, reverse=True) and all(j > 0 for j in joins)
