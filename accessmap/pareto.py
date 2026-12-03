"""Multi-objective (Pareto) path search and A* on an ``accessmap-graph/1`` graph.

Reference implementation mirrored by ``web/src/lib/pareto.ts``; the ``pareto_parity``
fixture (``python -m pipeline.build_network``) keeps them identical. Like
``accessmap.routing`` this compares *candidate* paths: it never claims that a path is
accessible, safe or recommended.

Objectives (all minimised, accumulated in traversal direction, exact integers):

1. ``length_dm``: sum of ``length_dm``.
2. ``climb_dm``: sum of positive ``rise_dm`` in traversal direction (unknown rise adds 0).
3. ``barriers``: steps edges without ``ramp == 1`` + edges with kerb ``raised`` + nodes
   *entered* (not the origin) with kerb ``raised`` + nodes entered with ``barrier == 1``.
4. ``unknowns``: crossing edges with kerb ``undocumented``/``kerb_type_unknown`` +
   ``street_unknown`` edges + nodes entered with kerb ``unknown_type``.

Integers make dominance exact and identical in Python and TypeScript; metres are
reported as ``dm / 10``.

Search: Martins-style multi-criteria label setting. Labels are settled in the strict
lexicographic order of the heap key ``(length, climb, barriers, unknowns, node, label
id)``; label ids are assigned in creation order, so the order is total and deterministic.
Because all objective increments are non-negative, a settled label can never be dominated
by a later one. Pruning (all deterministic):

* **Dominance:** a new label at node ``w`` is dropped if a live label at ``w`` is
  less-or-equal in all four objectives (equal vectors are kept once); live tentative
  labels it dominates are discarded.
* **Length bound (approximation):** with ``S`` the shortest network length, labels whose
  admissible lower bound ``length + h(w)`` exceeds ``(1 + eps) * S`` are dropped. The front
  is therefore the Pareto set *restricted to paths at most (1 + eps) times the shortest*.
* **Target pruning:** labels whose ``(length + h(w), climb, barriers, unknowns)`` is
  dominated by (or equal to) an already settled destination label are dropped (exact,
  since every objective only grows along a path and ``h`` never overestimates).
* **Label cap (approximation):** at most ``max_labels`` labels are settled per node
  (the destination is exempt, so the front itself is never truncated). As
  labels settle in lexicographic order these are each node's lexicographically smallest
  non-dominated labels; later ones are dropped and counted in ``stats['capped']``. With a
  cap the result is an approximation (a subset of non-dominated paths); with
  ``max_labels=None`` and ``eps=math.inf`` it is the exact Pareto set over simple paths.

Heuristic ``h`` (decimetres): an equirectangular straight-line distance that never
overestimates the haversine edge lengths of the graph builder. East-west distances use
``cos`` of the graph's highest absolute latitude, replaced by the Taylor lower bound
``1 - x^2/2 + x^4/24 - x^6/720`` (only ``+ - * /`` and ``sqrt``, which are correctly
rounded in both languages, so Python and TS compute bit-identical values). Node
coordinates are quantised to 1e-6 degrees (about 0.1 m) and ``length_dm`` is rounded to
0.1 m, so the raw straight line can exceed the graph's own network length by a few
decimetres (measured maximum 1.8 dm over 200 targets x all nodes in five regions). The
heuristic is therefore ``max(0, H_SAFETY * straight_line - H_SLACK_DM)``.
``tests/test_pareto.py`` checks ``h(v) <= network distance(v, target)`` for every node on
sampled targets of the real graphs. ``h`` is admissible but not guaranteed consistent on
edges shorter than a few decimetres, which is why ``astar`` re-opens nodes and the label
search orders labels by length only (``h`` is used for pruning, never for ordering).

A*: ``astar`` runs the profile costs of ``accessmap.routing`` with ``h / 10`` metres as
heuristic. Every profile's edge cost is at least the edge length, so ``h`` is admissible
for all four profiles. Nodes are re-opened when a strictly lower cost is found, so the
result is optimal even if ``h`` were only admissible.
"""

from __future__ import annotations

import heapq
import math
from typing import Any

from accessmap.coverage import EARTH_R
from accessmap.routing import Graph, edge_cost, node_allowed

OBJECTIVES = ("length_m", "climb_m", "barriers", "unknowns")
DEFAULT_EPS = 0.5
DEFAULT_MAX_LABELS = 8
H_SAFETY = 0.99
H_SLACK_DM = 5.0
_DEG = math.pi / 180
_UNKNOWN_KERB = ("kerb_type_unknown", "undocumented")


def cos_lower_bound(x: float) -> float:
    """Lower bound of ``cos(x)`` for ``|x| <= pi/2`` from the truncated Taylor series.

    >>> x = 0.83
    >>> cos_lower_bound(x) <= math.cos(x) and math.cos(x) - cos_lower_bound(x) < 1e-4
    True
    """
    x2 = x * x
    return 1 - x2 / 2 + x2 * x2 / 24 - x2 * x2 * x2 / 720


def _prep(g: Graph) -> dict[str, Any]:
    """Per-graph objective increments and heuristic constants (cached on the graph)."""
    cached = getattr(g, "_pareto_prep", None)
    if cached is not None:
        return cached
    m = len(g.a)
    e_bar = [0] * m
    e_unk = [0] * m
    for e in range(m):
        kind, kerb = g.kind[e], g.ekerb[e]
        e_bar[e] = (1 if kind == "steps" and g.ramp[e] != 1 else 0) + (1 if kerb == "raised" else 0)
        e_unk[e] = (1 if kind == "crossing" and kerb in _UNKNOWN_KERB else 0) + (
            1 if kind == "street_unknown" else 0
        )
    n_bar = [
        (1 if g.nkerb[v] == "raised" else 0) + (1 if g.barrier[v] == 1 else 0) for v in range(g.n)
    ]
    n_unk = [1 if g.nkerb[v] == "unknown_type" else 0 for v in range(g.n)]
    lat_max = 0.0
    for v in range(g.n):
        a = abs(g.lat[v])
        if a > lat_max:
            lat_max = a
    ky = EARTH_R * 10 * _DEG
    kx = ky * cos_lower_bound(lat_max * _DEG)
    prep = {"e_bar": e_bar, "e_unk": e_unk, "n_bar": n_bar, "n_unk": n_unk, "kx": kx, "ky": ky}
    g._pareto_prep = prep  # type: ignore[attr-defined]
    return prep


def heuristic_dm(g: Graph, target: int) -> list[float]:
    """Lower bound (dm) of the network length from every node to ``target``."""
    p = _prep(g)
    kx, ky = p["kx"], p["ky"]
    lon_t, lat_t = g.lon[target], g.lat[target]
    out = [0.0] * g.n
    for v in range(g.n):
        dx = (g.lon[v] - lon_t) * kx
        dy = (g.lat[v] - lat_t) * ky
        hv = math.sqrt(dx * dx + dy * dy) * H_SAFETY - H_SLACK_DM
        out[v] = hv if hv > 0 else 0.0
    return out


def shortest_length_dm(
    g: Graph, origin: int, dest: int, h: list[float] | None = None
) -> int | None:
    """Exact shortest network length in dm (integer A*), or None if unreachable."""
    if h is None:
        h = heuristic_dm(g, dest)
    dist: list[int | None] = [None] * g.n
    dist[origin] = 0
    heap: list[tuple[float, int, int]] = [(h[origin], origin, 0)]
    while heap:
        _, u, d = heapq.heappop(heap)
        if d != dist[u]:
            continue
        if u == dest:
            return d
        for e, _direction, v in g.adj[u]:
            nd = d + g.length_dm[e]
            dv = dist[v]
            if dv is None or nd < dv:
                dist[v] = nd
                heapq.heappush(heap, (nd + h[v], v, nd))
    return None


def astar(
    g: Graph, origin: int, dest: int, profile: str = "shortest", use_heuristic: bool = True
) -> dict[str, Any] | None:
    """Profile path search (``accessmap.routing`` costs) with an admissible length heuristic.

    With ``use_heuristic=False`` this is plain Dijkstra with the same semantics as
    ``routing.shortest_path``. The result adds ``settled`` (valid heap pops) for comparing
    the work done.
    """
    h = [x / 10 for x in heuristic_dm(g, dest)] if use_heuristic else [0.0] * g.n
    dist = [math.inf] * g.n
    prev: list[tuple[int, int, int] | None] = [None] * g.n
    dist[origin] = 0.0
    heap: list[tuple[float, int, float]] = [(h[origin], origin, 0.0)]
    settled = 0
    while heap:
        _, u, d = heapq.heappop(heap)
        if d > dist[u]:
            continue
        settled += 1
        if u == dest:
            break
        for e, direction, v in g.adj[u]:
            c = edge_cost(g, e, direction, profile)
            if c is None or not node_allowed(g, v, profile):
                continue
            nd = d + c
            if nd < dist[v]:
                dist[v] = nd
                prev[v] = (u, e, direction)
                heapq.heappush(heap, (nd + h[v], v, nd))
    if dist[dest] == math.inf:
        return None
    nodes, edges = [dest], []
    cur = dest
    while cur != origin:
        pv = prev[cur]
        assert pv is not None
        nodes.append(pv[0])
        edges.append((pv[1], pv[2]))
        cur = pv[0]
    nodes.reverse()
    edges.reverse()
    return {"cost": dist[dest], "nodes": nodes, "edges": edges, "settled": settled}


def dominates_or_equal(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
    """True if ``a`` is less than or equal to ``b`` in every objective.

    >>> dominates_or_equal((1, 2, 0, 0), (1, 3, 0, 0)), dominates_or_equal((1, 2, 0, 0), (0, 3, 0, 0))
    (True, False)
    """
    return a[0] <= b[0] and a[1] <= b[1] and a[2] <= b[2] and a[3] <= b[3]


def objective_vector(g: Graph, edges: list[tuple[int, int]]) -> tuple[int, int, int, int]:
    """Integer objective vector (length_dm, climb_dm, barriers, unknowns) of an edge sequence."""
    p = _prep(g)
    ln = cl = br = uk = 0
    for e, direction in edges:
        ln += g.length_dm[e]
        r = g.rise_dm[e]
        if r is not None:
            r = r if direction == 1 else -r
            if r > 0:
                cl += r
        v = g.b[e] if direction == 1 else g.a[e]
        br += p["e_bar"][e] + p["n_bar"][v]
        uk += p["e_unk"][e] + p["n_unk"][v]
    return ln, cl, br, uk


def pareto_paths(
    g: Graph,
    origin: int,
    dest: int,
    eps: float = DEFAULT_EPS,
    max_labels: int | None = DEFAULT_MAX_LABELS,
    max_settled: int | None = None,
) -> dict[str, Any]:
    """Bounded multi-criteria label-setting search (see module docstring).

    ``max_settled`` is a work budget: when more labels than that have been settled the
    search stops and ``complete`` is False (the paths found so far are returned).
    Returns ``{"shortest_dm", "bound_dm", "complete", "paths", "stats"}``; each path has
    ``length_dm, climb_dm, barriers, unknowns`` (integers), ``length_m, climb_m``,
    ``nodes`` and ``edges`` (``[edge, direction]``). Paths are sorted lexicographically
    by (length, climb, barriers, unknowns) and deduplicated by edge sequence. Paths with the
    same node sequence over different parallel edges (e.g. a stair and a ramp way between
    the same two nodes) are distinct alternatives and are both kept when non-dominated.
    """
    p = _prep(g)
    e_bar, e_unk, n_bar, n_unk = p["e_bar"], p["e_unk"], p["n_bar"], p["n_unk"]
    h = heuristic_dm(g, dest)
    shortest = shortest_length_dm(g, origin, dest, h)
    stats = {"labels": 0, "settled": 0, "capped": 0}
    if shortest is None:
        return {
            "shortest_dm": None,
            "bound_dm": None,
            "complete": True,
            "paths": [],
            "stats": stats,
        }
    bound = (1 + eps) * shortest
    cap = math.inf if max_labels is None else max_labels

    # Label storage (parallel lists, index = label id).
    L_node: list[int] = []
    L_vec: list[tuple[int, int, int, int]] = []
    L_parent: list[int] = []
    L_edge: list[int] = []
    L_dir: list[int] = []
    dead: list[bool] = []
    live: list[list[int]] = [[] for _ in range(g.n)]
    perm = [0] * g.n
    targets: list[tuple[int, int, int, int]] = []
    target_ids: list[int] = []
    heap: list[tuple[int, int, int, int, int, int]] = []

    def new_label(v: int, vec: tuple[int, int, int, int], parent: int, e: int, d: int) -> None:
        lid = len(L_node)
        L_node.append(v)
        L_vec.append(vec)
        L_parent.append(parent)
        L_edge.append(e)
        L_dir.append(d)
        dead.append(False)
        live[v].append(lid)
        heapq.heappush(heap, (vec[0], vec[1], vec[2], vec[3], v, lid))

    def target_pruned(lb: tuple[float, int, int, int]) -> bool:
        return any(dominates_or_equal(t, lb) for t in targets)

    budget = math.inf if max_settled is None else max_settled
    complete = True
    new_label(origin, (0, 0, 0, 0), -1, -1, 0)
    while heap:
        item = heapq.heappop(heap)
        lid, u = item[5], item[4]
        if dead[lid]:
            continue
        vec = L_vec[lid]
        capped = u != dest and perm[u] >= cap
        if capped or target_pruned((vec[0] + h[u], vec[1], vec[2], vec[3])):
            dead[lid] = True
            live[u].remove(lid)
            if capped:
                stats["capped"] += 1
            continue
        if stats["settled"] >= budget:
            complete = False
            break
        perm[u] += 1
        stats["settled"] += 1
        if u == dest:
            targets.append(vec)
            target_ids.append(lid)
            continue
        for e, direction, w in g.adj[u]:
            ln = vec[0] + g.length_dm[e]
            if ln + h[w] > bound:
                continue
            r = g.rise_dm[e]
            cl = vec[1]
            if r is not None:
                r = r if direction == 1 else -r
                if r > 0:
                    cl += r
            nv = (ln, cl, vec[2] + e_bar[e] + n_bar[w], vec[3] + e_unk[e] + n_unk[w])
            if w != dest and perm[w] >= cap:
                stats["capped"] += 1
                continue
            if target_pruned((ln + h[w], nv[1], nv[2], nv[3])):
                continue
            lw = live[w]
            if any(dominates_or_equal(L_vec[o], nv) for o in lw):
                continue
            keep = []
            for o in lw:
                # Settled labels are never dominated by later ones (non-negative increments).
                if dominates_or_equal(nv, L_vec[o]):
                    dead[o] = True
                else:
                    keep.append(o)
            live[w] = keep
            new_label(w, nv, lid, e, direction)
    stats["labels"] = len(L_node)

    paths: list[dict[str, Any]] = []
    seen: set[tuple[int, ...]] = set()
    for lid in target_ids:
        nodes = [L_node[lid]]
        edges: list[list[int]] = []
        cur = lid
        while L_parent[cur] != -1:
            edges.append([L_edge[cur], L_dir[cur]])
            cur = L_parent[cur]
            nodes.append(L_node[cur])
        nodes.reverse()
        edges.reverse()
        key = tuple(e for pair in edges for e in pair)
        if key in seen:
            continue
        seen.add(key)
        ln, cl, br, uk = L_vec[lid]
        paths.append(
            {
                "length_dm": ln,
                "climb_dm": cl,
                "barriers": br,
                "unknowns": uk,
                "length_m": ln / 10,
                "climb_m": cl / 10,
                "nodes": nodes,
                "edges": edges,
            }
        )
    return {
        "shortest_dm": shortest,
        "bound_dm": bound,
        "complete": complete,
        "paths": paths,
        "stats": stats,
    }


def pareto_front(vectors: list[tuple[int, ...]]) -> list[tuple[int, ...]]:
    """Distinct non-dominated vectors, sorted (reference for tests).

    >>> pareto_front([(3, 0, 0, 0), (1, 5, 0, 0), (2, 5, 0, 0), (1, 5, 0, 0)])
    [(1, 5, 0, 0), (3, 0, 0, 0)]
    """
    uniq = sorted(set(vectors))
    return [v for v in uniq if not any(o != v and dominates_or_equal(o, v) for o in uniq)]
