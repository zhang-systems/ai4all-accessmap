"""Pareto label-setting search and A* against brute force / Dijkstra (offline)."""

from __future__ import annotations

import heapq
import json
import math
import random

import pytest

from accessmap import pareto, paths, routing
from accessmap.coverage import haversine_m

KINDS = ["sidewalk", "crossing", "footway", "path", "steps", "street_sidewalk", "street_unknown"]
EDGE_KERB = ["none", "step_free", "raised", "kerb_type_unknown", "undocumented"]
NODE_KERB = ["none", "step_free", "raised", "unknown_type"]


def make_graph(nodes, edges) -> routing.Graph:
    """nodes: (lon, lat, kerb, barrier); edges: (a, b, length_dm, kind, rise_dm, kerb, ramp)."""
    scale = 1_000_000
    data = {
        "format": "accessmap-graph/1",
        "coord_scale": scale,
        "vocab": {
            "kind": KINDS,
            "surface_class": [],
            "edge_kerb": EDGE_KERB,
            "node_kerb": NODE_KERB,
        },
        "nodes": {
            "lon": [round(n[0] * scale) for n in nodes],
            "lat": [round(n[1] * scale) for n in nodes],
            "elev_dm": [None] * len(nodes),
            "kerb": [NODE_KERB.index(n[2]) for n in nodes],
            "barrier": [n[3] for n in nodes],
        },
        "edges": {
            "a": [e[0] for e in edges],
            "b": [e[1] for e in edges],
            "length_dm": [e[2] for e in edges],
            "kind": [KINDS.index(e[3]) for e in edges],
            "rise_dm": [e[4] for e in edges],
            "surface_class": [-1] * len(edges),
            "width_cm": [None] * len(edges),
            "kerb": [EDGE_KERB.index(e[5]) for e in edges],
            "ramp": [e[6] for e in edges],
            "name": [None] * len(edges),
            "osm": [""] * len(edges),
        },
        "lines": [[] for _ in edges],
    }
    return routing.Graph(data)


def random_graph(rng: random.Random, n: int, extra: int) -> routing.Graph:
    lon0, lat0 = -122.3, 47.6
    nodes = []
    for _ in range(n):
        kerb = rng.choices(NODE_KERB, weights=[6, 1, 1, 1])[0]
        nodes.append(
            (
                lon0 + rng.uniform(0, 0.002),
                lat0 + rng.uniform(0, 0.0015),
                kerb,
                int(rng.random() < 0.08),
            )
        )
    pairs = [(i, rng.randrange(i)) for i in range(1, n)]  # spanning tree
    pairs += [(rng.randrange(n), rng.randrange(n)) for _ in range(extra)]
    edges = []
    for a, b in pairs:
        if a == b:
            continue
        chord = haversine_m(nodes[a][:2], nodes[b][:2]) * 10
        length = math.ceil(chord) + rng.choice([0, 0, 5, 40, 300])
        kind = rng.choices(KINDS, weights=[5, 3, 2, 1, 1, 1, 1])[0]
        kerb = rng.choice(EDGE_KERB) if kind == "crossing" else "none"
        rise = None if rng.random() < 0.15 else rng.randint(-30, 30)
        ramp = rng.choice([-1, 0, 1]) if kind == "steps" else -1
        edges.append((a, b, length, kind, rise, kerb, ramp))
    return make_graph(nodes, edges)


def simple_paths(g: routing.Graph, s: int, t: int):
    """All simple paths s -> t as edge lists [(edge, dir)]."""
    out = []
    stack = [(s, [], {s})]
    while stack:
        u, es, seen = stack.pop()
        if u == t:
            out.append(es)
            continue
        for e, d, w in g.adj[u]:
            if w not in seen:
                stack.append((w, es + [(e, d)], seen | {w}))
    return out


def brute_front(g: routing.Graph, s: int, t: int, eps: float):
    vecs = [pareto.objective_vector(g, p) for p in simple_paths(g, s, t)]
    if not vecs:
        return []
    shortest = min(v[0] for v in vecs)
    bound = (1 + eps) * shortest
    return pareto.pareto_front([v for v in vecs if v[0] <= bound])


def vectors(res) -> list[tuple[int, int, int, int]]:
    return [(p["length_dm"], p["climb_dm"], p["barriers"], p["unknowns"]) for p in res["paths"]]


@pytest.mark.parametrize("seed", range(40))
def test_exact_front_matches_brute_force(seed):
    rng = random.Random(seed)
    g = random_graph(rng, rng.randint(6, 9), rng.randint(4, 9))
    s, t = rng.sample(range(g.n), 2)
    for eps in (math.inf, 0.5, 0.1):
        expected = brute_front(g, s, t, eps)
        res = pareto.pareto_paths(g, s, t, eps=eps, max_labels=None)
        got = vectors(res)
        assert sorted(set(got)) == expected, (seed, eps)
        assert res["complete"]
        for p in res["paths"]:
            assert len(set(p["nodes"])) == len(p["nodes"])  # simple
            assert p["nodes"][0] == s and p["nodes"][-1] == t
            assert pareto.objective_vector(g, [tuple(x) for x in p["edges"]]) == (
                p["length_dm"],
                p["climb_dm"],
                p["barriers"],
                p["unknowns"],
            )


@pytest.mark.parametrize("seed", range(20))
def test_capped_front_is_mutually_non_dominated_and_sorted(seed):
    rng = random.Random(1000 + seed)
    g = random_graph(rng, 9, 10)
    s, t = rng.sample(range(g.n), 2)
    res = pareto.pareto_paths(g, s, t, eps=0.5, max_labels=2)
    got = vectors(res)
    assert got == sorted(got)
    for i, a in enumerate(got):
        for j, b in enumerate(got):
            if i != j:
                assert not pareto.dominates_or_equal(a, b)
    assert got and got[0][0] == res["shortest_dm"]
    assert all(v[0] <= res["bound_dm"] for v in got)


def test_objectives_count_entered_nodes_not_origin():
    # 0 --steps(no ramp)--> 1(raised) --crossing undocumented--> 2(unknown_type)
    g = make_graph(
        [(0, 0, "raised", 1), (0.0001, 0, "raised", 0), (0.0002, 0, "unknown_type", 0)],
        [(0, 1, 100, "steps", 5, "none", 0), (1, 2, 100, "crossing", -3, "undocumented", -1)],
    )
    res = pareto.pareto_paths(g, 0, 2, max_labels=None)
    assert vectors(res) == [(200, 5, 2, 2)]
    back = pareto.pareto_paths(g, 2, 0, max_labels=None)
    assert vectors(back) == [(200, 3, 4, 1)]  # node 0 is raised and a barrier: +2


def test_parallel_edges_are_distinct_alternatives():
    # Same node sequence over two parallel edges: both are non-dominated, both are kept.
    g = make_graph(
        [(0, 0, "none", 0), (0.0001, 0, "none", 0)],
        [(0, 1, 120, "crossing", 0, "raised", -1), (0, 1, 100, "sidewalk", 9, "none", -1)],
    )
    res = pareto.pareto_paths(g, 0, 1, max_labels=None)
    assert [p["nodes"] for p in res["paths"]] == [[0, 1], [0, 1]]
    assert vectors(res) == [(100, 9, 0, 0), (120, 0, 1, 0)]
    assert [p["edges"] for p in res["paths"]] == [[[1, 1]], [[0, 1]]]


@pytest.mark.parametrize("seed", range(25))
def test_astar_equals_dijkstra_random(seed):
    rng = random.Random(500 + seed)
    g = random_graph(rng, 12, 14)
    s, t = rng.sample(range(g.n), 2)
    for prof in routing.PROFILES:
        ref = routing.shortest_path(g, s, t, prof)
        got = pareto.astar(g, s, t, prof)
        if ref is None:
            assert got is None
        else:
            assert got is not None and got["cost"] == pytest.approx(ref["cost"], abs=1e-9)


# --- real graphs (generated files, offline) -------------------------------------------

REGIONS = ("seattle-capitol-hill", "washington-dc-downtown", "nyc-lower-east-side")


def _real(region: str) -> routing.Graph:
    path = paths.WEB_DATA / "regions" / region / "graph.json"
    if not path.exists():
        pytest.skip(f"{path} not built")
    with open(path, encoding="utf-8") as f:
        return routing.Graph(json.load(f))


@pytest.mark.parametrize("region", REGIONS)
def test_heuristic_never_overestimates_on_real_graphs(region):
    g = _real(region)
    rng = random.Random(7)
    for _ in range(4):
        t = rng.randrange(g.n)
        h = pareto.heuristic_dm(g, t)
        dist: list[int | None] = [None] * g.n
        dist[t] = 0
        heap = [(0, t)]
        while heap:
            d, u = heapq.heappop(heap)
            if d != dist[u]:
                continue
            for e, _d, v in g.adj[u]:
                nd = d + g.length_dm[e]
                dv = dist[v]
                if dv is None or nd < dv:
                    dist[v] = nd
                    heapq.heappush(heap, (nd, v))
        assert all(dist[v] is None or h[v] <= dist[v] for v in range(g.n))


@pytest.mark.parametrize("region", REGIONS)
def test_astar_equals_dijkstra_on_real_graphs(region):
    g = _real(region)
    rng = random.Random(11)
    for _ in range(4):
        s, t = rng.randrange(g.n), rng.randrange(g.n)
        for prof in ("shortest", "step_free"):
            ref = routing.shortest_path(g, s, t, prof)
            dij = pareto.astar(g, s, t, prof, use_heuristic=False)
            got = pareto.astar(g, s, t, prof)
            if ref is None:
                assert got is None and dij is None
                continue
            assert dij is not None and got is not None
            assert dij["nodes"] == ref["nodes"]  # same semantics as routing.shortest_path
            assert got["cost"] == pytest.approx(ref["cost"], rel=1e-12, abs=1e-9)
            assert got["settled"] <= dij["settled"]
