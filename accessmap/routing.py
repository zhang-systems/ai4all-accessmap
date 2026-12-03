"""Experimental path comparison on an ``accessmap-graph/1`` graph.

This is the reference implementation mirrored by ``web/src/lib/routing.ts``; the
``routing_parity`` fixture keeps them identical. It compares *candidate* paths
under different preferences. It does not recommend routes and does not claim any
path is accessible or safe: the graph is incomplete and grades are estimates.

Semantics (float64, same operation order in both languages):

* ``L = length_dm / 10``; rise a→b = ``rise_dm / 10``, b→a = ``-rise_dm / 10``;
  ``g = rise / L`` (None if rise unknown).
* Edge costs per profile (None = forbidden): see ``edge_cost``.
* Entering node v (not the origin) is forbidden for ``step_free`` and ``documented``
  if v has a raised kerb or a blocking barrier; ``documented`` also forbids kerbs of
  unknown type.
* Dijkstra on a binary heap keyed ``(cost, node)``; a node is relaxed only on a
  strictly lower cost; adjacency is visited in edge-index order (a→b entry before
  b→a entry for the same edge as built by ``adjacency``).
"""

from __future__ import annotations

import heapq
import math
from typing import Any

PROFILES = ("shortest", "step_free", "gentle", "documented")


class Graph:
    def __init__(self, data: dict[str, Any]) -> None:
        self.data = data
        v = data["vocab"]
        self.kind = [v["kind"][k] for k in data["edges"]["kind"]]
        self.ekerb = [v["edge_kerb"][k] for k in data["edges"]["kerb"]]
        self.nkerb = [v["node_kerb"][k] for k in data["nodes"]["kerb"]]
        self.barrier = data["nodes"]["barrier"]
        self.a = data["edges"]["a"]
        self.b = data["edges"]["b"]
        self.length_dm = data["edges"]["length_dm"]
        self.rise_dm = data["edges"]["rise_dm"]
        self.ramp = data["edges"]["ramp"]
        scale = data["coord_scale"]
        self.lon = [x / scale for x in data["nodes"]["lon"]]
        self.lat = [y / scale for y in data["nodes"]["lat"]]
        self.n = len(self.lon)
        self.adj: list[list[tuple[int, int, int]]] = [[] for _ in range(self.n)]
        for i in range(len(self.a)):
            self.adj[self.a[i]].append((i, 1, self.b[i]))
            self.adj[self.b[i]].append((i, -1, self.a[i]))


def _rise(g: Graph, e: int, direction: int) -> float | None:
    r = g.rise_dm[e]
    if r is None:
        return None
    return r / 10 if direction == 1 else -r / 10


def edge_cost(g: Graph, e: int, direction: int, profile: str) -> float | None:
    L = g.length_dm[e] / 10
    rise = _rise(g, e, direction)
    grade = rise / L if rise is not None and L > 0 else None
    kind, kerb = g.kind[e], g.ekerb[e]
    if profile == "shortest":
        return L
    if profile == "step_free":
        if kind == "steps" and g.ramp[e] != 1:
            return None
        if kerb == "raised":
            return None
        c = L
        if kind == "street_unknown":
            c = c * 1.5
        if kerb in ("kerb_type_unknown", "undocumented"):
            c = c + 40
        if grade is not None:
            c = c * (1 + 10 * max(0.0, abs(grade) - 0.05))
        return c
    if profile == "gentle":
        c = L
        if kind == "steps":
            c = c * 3
        if rise is not None and rise > 0:
            c = c + 12 * rise
        return c
    if profile == "documented":
        if kind == "steps" and g.ramp[e] != 1:
            return None
        if kerb in ("raised", "kerb_type_unknown", "undocumented"):
            return None
        if kind == "street_unknown":
            return None
        c = L
        if grade is not None:
            c = c * (1 + 10 * max(0.0, abs(grade) - 0.05))
        return c
    raise ValueError(profile)


def node_allowed(g: Graph, v: int, profile: str) -> bool:
    if profile in ("step_free", "documented"):
        if g.nkerb[v] == "raised" or g.barrier[v] == 1:
            return False
        if profile == "documented" and g.nkerb[v] == "unknown_type":
            return False
    return True


def shortest_path(g: Graph, origin: int, dest: int, profile: str) -> dict[str, Any] | None:
    dist = [math.inf] * g.n
    prev: list[tuple[int, int, int] | None] = [None] * g.n  # (prev node, edge, direction)
    dist[origin] = 0.0
    heap = [(0.0, origin)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist[u]:
            continue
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
                heapq.heappush(heap, (nd, v))
    if dist[dest] == math.inf:
        return None
    nodes, edges = [dest], []
    cur = dest
    while cur != origin:
        p = prev[cur]
        assert p is not None
        nodes.append(p[0])
        edges.append((p[1], p[2]))
        cur = p[0]
    nodes.reverse()
    edges.reverse()
    return {"cost": dist[dest], "nodes": nodes, "edges": edges}


def snap(g: Graph, lon: float, lat: float) -> int:
    k = math.cos(math.radians(lat))
    best, best_d = 0, math.inf
    for i in range(g.n):
        dx = (g.lon[i] - lon) * k
        dy = g.lat[i] - lat
        d2 = dx * dx + dy * dy
        if d2 < best_d:
            best, best_d = i, d2
    return best


def metrics(g: Graph, route: dict[str, Any]) -> dict[str, float | int | None]:
    length = climb = descent = street_unknown = 0.0
    max_grade: float | None = None
    steps = raised = unknown = 0
    for e, direction in route["edges"]:
        L = g.length_dm[e] / 10
        length += L
        rise = _rise(g, e, direction)
        if rise is not None:
            if rise > 0:
                climb += rise
            else:
                descent += -rise
            if L >= 10:
                gr = abs(rise / L)
                max_grade = gr if max_grade is None or gr > max_grade else max_grade
        kind, kerb = g.kind[e], g.ekerb[e]
        if kind == "steps" and g.ramp[e] != 1:
            steps += 1
        if kerb == "raised":
            raised += 1
        if kind == "crossing" and kerb in ("undocumented", "kerb_type_unknown"):
            unknown += 1
        if kind == "street_unknown":
            street_unknown += L
    raised += sum(1 for v in route["nodes"] if g.nkerb[v] == "raised")
    return {
        "length_m": length,
        "climb_m": climb,
        "descent_m": descent,
        "max_grade": max_grade,
        "steps_count": steps,
        "raised_kerbs": raised,
        "unknown_crossings": unknown,
        "street_unknown_m": street_unknown,
    }
