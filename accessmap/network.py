"""Network structure of an ``accessmap-graph/1`` pedestrian graph.

Answers "how fragile is the mapped step-free network?" with exact graph algorithms:

* connected components (union-find), measured in metres of network;
* bridges and articulation points (Tarjan's low-link algorithm, iterative so large
  graphs do not hit Python's recursion limit; parallel edges are handled by skipping only
  the edge used to enter a node, never every edge to the parent);
* for every bridge, the network length on the smaller side it separates (``cut_m``),
  from DFS-subtree sums: each edge's length is credited to its deeper endpoint, so the
  subtree of child ``c`` of bridge ``(p, c)`` contains exactly the edges on ``c``'s side;
* "one fix" impact: for each element excluded from the step-free subgraph (an unramped
  steps edge, a raised-kerb crossing edge, a raised-kerb node or a blocking barrier node),
  the network length that would join the largest step-free component if that single
  element were step-free (one union-find pass, then a look-up per element).

The step-free subgraph removes steps edges without ``ramp == 1``, edges with kerb
``raised``, and every edge incident to a node with kerb ``raised`` or ``barrier == 1``
(the ``step_free`` profile in ``accessmap.routing`` cannot enter such nodes). It describes
what OpenStreetMap *documents*: an undocumented kerb is kept (unknown is not a barrier),
and a missing or wrong tag changes the result. It is not ground truth.
"""

from __future__ import annotations

from typing import Any

from accessmap.coverage import line_midpoint
from accessmap.routing import Graph

FORMAT = "accessmap-network/1"
MEANINGFUL_CUT_M = 200.0
LIST_CAP = 25


class UnionFind:
    """Union-find with path halving and union by size; ties keep the smaller root.

    >>> uf = UnionFind(4); uf.union(0, 1); uf.union(2, 3); uf.union(1, 3)
    >>> uf.find(3) == uf.find(0), uf.find(0)
    (True, 0)
    """

    def __init__(self, n: int) -> None:
        self.parent = list(range(n))
        self.size = [1] * n

    def find(self, x: int) -> int:
        p = self.parent
        while p[x] != x:
            p[x] = p[p[x]]
            x = p[x]
        return x

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        if self.size[ra] < self.size[rb] or (self.size[ra] == self.size[rb] and rb < ra):
            ra, rb = rb, ra
        self.parent[rb] = ra
        self.size[ra] += self.size[rb]


def step_free_masks(g: Graph) -> tuple[list[bool], list[bool]]:
    """(edge_ok, node_ok) for the step-free subgraph, ignoring node blocks for edges."""
    node_ok = [not (g.nkerb[v] == "raised" or g.barrier[v] == 1) for v in range(g.n)]
    edge_ok = [
        not ((g.kind[e] == "steps" and g.ramp[e] != 1) or g.ekerb[e] == "raised")
        for e in range(len(g.a))
    ]
    return edge_ok, node_ok


def subgraph_edges(g: Graph, edge_ok: list[bool], node_ok: list[bool]) -> list[bool]:
    """Edges present in the subgraph: edge allowed and both endpoints allowed."""
    return [edge_ok[e] and node_ok[g.a[e]] and node_ok[g.b[e]] for e in range(len(g.a))]


def components(
    n: int, a: list[int], b: list[int], length_m: list[float], present: list[bool]
) -> dict[str, Any]:
    """Components of the present edges (nodes without a present edge are ignored).

    Returns ``root`` per node (-1 if the node has no present edge), ``length`` per root,
    the root of the largest component by length (ties: smaller root) and summary numbers.
    """
    uf = UnionFind(n)
    touched = [False] * n
    for e in range(len(a)):
        if present[e]:
            uf.union(a[e], b[e])
            touched[a[e]] = touched[b[e]] = True
    root = [uf.find(v) if touched[v] else -1 for v in range(n)]
    comp_len: dict[int, float] = {}
    for e in range(len(a)):
        if present[e]:
            r = root[a[e]]
            comp_len[r] = comp_len.get(r, 0.0) + length_m[e]
    total = sum(comp_len.values())
    largest = min(comp_len, key=lambda r: (-comp_len[r], r)) if comp_len else -1
    return {
        "root": root,
        "length": comp_len,
        "largest": largest,
        "count": len(comp_len),
        "total_m": total,
        "largest_m": comp_len.get(largest, 0.0),
    }


def bridges_and_articulation(
    n: int, a: list[int], b: list[int], length_m: list[float], present: list[bool]
) -> dict[str, Any]:
    """Iterative Tarjan on the present edges of an undirected multigraph.

    Returns ``bridges`` as ``[(edge, side_m, other_m)]`` where ``side_m`` is the network
    length (bridge excluded) on the child side and ``other_m`` on the parent side, and
    ``articulation`` as a sorted node list. Self-loops are never bridges.
    """
    adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    for e in range(len(a)):
        if present[e]:
            adj[a[e]].append((e, b[e]))
            if a[e] != b[e]:
                adj[b[e]].append((e, a[e]))
    disc = [-1] * n
    low = [0] * n
    sub = [0.0] * n  # edge length credited to the subtree rooted at v
    bridges: list[tuple[int, float, float]] = []
    art: set[int] = set()
    timer = 0
    for s in range(n):
        if disc[s] != -1 or not adj[s]:
            continue
        disc[s] = low[s] = timer
        timer += 1
        root_children = 0
        # stack frames: (node, entering edge, next adjacency index)
        stack: list[list[int]] = [[s, -1, 0]]
        tree_bridges: list[tuple[int, int]] = []  # (edge, child) to finalise after the DFS
        while stack:
            frame = stack[-1]
            u, pe, i = frame
            if i < len(adj[u]):
                frame[2] += 1
                e, w = adj[u][i]
                if e == pe:
                    continue
                if w == u:  # self-loop
                    sub[u] += length_m[e]
                    continue
                if disc[w] == -1:
                    disc[w] = low[w] = timer
                    timer += 1
                    sub[w] += length_m[e]
                    if u == s:
                        root_children += 1
                    stack.append([w, e, 0])
                elif disc[w] < disc[u]:  # back edge to an ancestor, credited to u
                    sub[u] += length_m[e]
                    if disc[w] < low[u]:
                        low[u] = disc[w]
            else:
                stack.pop()
                if stack:
                    p = stack[-1][0]
                    sub[p] += sub[u]
                    if low[u] < low[p]:
                        low[p] = low[u]
                    if low[u] > disc[p]:
                        tree_bridges.append((pe, u))
                    if p != s and low[u] >= disc[p]:
                        art.add(p)
        if root_children > 1:
            art.add(s)
        comp_total = sub[s]
        for e, c in tree_bridges:
            side = sub[c] - length_m[e]
            bridges.append((e, side, comp_total - sub[c]))
    bridges.sort()
    return {"bridges": bridges, "articulation": sorted(art)}


def fix_impacts(
    g: Graph, edge_ok: list[bool], node_ok: list[bool], comps: dict[str, Any]
) -> list[dict[str, Any]]:
    """Network length joining the largest step-free component per single fixed element.

    ``joins_m`` sums the components (other than the largest) that the element would connect
    to the largest component; the element's own edges are not counted. Elements that would
    not touch the largest component get 0. ``group`` is the smallest root among the joined
    components (-1 if none), so elements that would join the same piece can be grouped.
    """
    root, comp_len, largest = comps["root"], comps["length"], comps["largest"]

    def joined(roots: set[int]) -> tuple[float, int]:
        others = sorted(r for r in roots if r != largest and r != -1)
        if largest not in roots or not others:
            return 0.0, -1
        return sum(comp_len[r] for r in others), others[0]

    out: list[dict[str, Any]] = []
    for e in range(len(g.a)):
        if edge_ok[e]:
            continue
        kind = "steps" if g.kind[e] == "steps" else "raised_kerb"
        u, v = g.a[e], g.b[e]
        roots = {root[u], root[v]} if node_ok[u] and node_ok[v] else set()
        jm, grp = joined(roots)
        out.append({"element": "edge", "id": e, "kind": kind, "joins_m": jm, "group": grp})
    for v in range(g.n):
        if node_ok[v]:
            continue
        kind = "raised_kerb" if g.nkerb[v] == "raised" else "barrier"
        roots: set[int] = set()
        for e, _d, w in g.adj[v]:
            if edge_ok[e] and (node_ok[w] or w == v):
                roots.add(root[w] if w != v else -1)
        roots.discard(-1)
        jm, grp = joined(roots)
        out.append({"element": "node", "id": v, "kind": kind, "joins_m": jm, "group": grp})
    return out


def _decode_line(g: Graph, e: int) -> list[tuple[float, float]]:
    scale = g.data["coord_scale"]
    flat = g.data["lines"][e]
    x = y = 0
    pts = []
    for j in range(0, len(flat), 2):
        x += flat[j]
        y += flat[j + 1]
        pts.append((x / scale, y / scale))
    return pts


def _edge_point(g: Graph, e: int) -> tuple[float, float]:
    pts = _decode_line(g, e)
    if len(pts) < 2:
        return (g.lon[g.a[e]] + g.lon[g.b[e]]) / 2, (g.lat[g.a[e]] + g.lat[g.b[e]]) / 2
    return line_midpoint(pts)


def _node_name(g: Graph, v: int) -> str | None:
    names = g.data["edges"]["name"]
    for e, _d, _w in g.adj[v]:
        if names[e]:
            return names[e]
    return None


def analyze(g: Graph, region: str) -> dict[str, Any]:
    """``accessmap-network/1`` document for one region graph."""
    n, a, b = g.n, g.a, g.b
    length_m = [x / 10 for x in g.length_dm]
    names = g.data["edges"]["name"]
    edge_ok, node_ok = step_free_masks(g)
    present_sf = subgraph_edges(g, edge_ok, node_ok)
    present_full = [True] * len(a)

    full_c = components(n, a, b, length_m, present_full)
    sf_c = components(n, a, b, length_m, present_sf)
    full_t = bridges_and_articulation(n, a, b, length_m, present_full)
    sf_t = bridges_and_articulation(n, a, b, length_m, present_sf)

    def cut_list(t: dict[str, Any]) -> list[tuple[int, float]]:
        return [(e, min(side, other)) for e, side, other in t["bridges"]]

    sf_cuts = cut_list(sf_t)
    full_cuts = cut_list(full_t)
    meaningful = sorted(
        (c for c in sf_cuts if c[1] >= MEANINGFUL_CUT_M), key=lambda c: (-c[1], c[0])
    )
    bridges_meaningful = []
    for e, cut in meaningful[:LIST_CAP]:
        lon, lat = _edge_point(g, e)
        bridges_meaningful.append(
            {
                "edge": e,
                "lon": round(lon, 6),
                "lat": round(lat, 6),
                "cut_m": round(cut, 1),
                "kind": g.kind[e],
                "name": names[e],
            }
        )

    all_fixes = fix_impacts(g, edge_ok, node_ok, sf_c)
    fixes = [f for f in all_fixes if f["joins_m"] > 0]
    fixes.sort(key=lambda f: (-f["joins_m"], f["element"], f["id"]))
    top_fixes = []
    for f in fixes[:LIST_CAP]:
        if f["element"] == "edge":
            lon, lat = _edge_point(g, f["id"])
            name = names[f["id"]]
            edge, node = f["id"], None
        else:
            lon, lat = g.lon[f["id"]], g.lat[f["id"]]
            name = _node_name(g, f["id"])
            edge, node = None, f["id"]
        top_fixes.append(
            {
                "edge": edge,
                "node": node,
                "kind": f["kind"],
                "lon": round(lon, 6),
                "lat": round(lat, 6),
                "joins_m": round(f["joins_m"], 1),
                "joins_component": f["group"],
                "name": name,
            }
        )
    excluded_counts = {
        "steps_edges": 0,
        "raised_kerb_edges": 0,
        "raised_kerb_nodes": 0,
        "barrier_nodes": 0,
    }
    for f in all_fixes:
        key = f"{f['kind']}_{f['element']}s" if f["kind"] != "steps" else "steps_edges"
        if f["kind"] == "barrier":
            key = "barrier_nodes"
        excluded_counts[key] += 1

    def share(c: dict[str, Any]) -> float:
        return round(c["largest_m"] / c["total_m"], 4) if c["total_m"] else 0.0

    full_total = full_c["total_m"]
    return {
        "format": FORMAT,
        "region": region,
        "meaningful_cut_m": MEANINGFUL_CUT_M,
        "step_free": {
            "components": sf_c["count"],
            "total_m": round(sf_c["total_m"], 1),
            "largest_m": round(sf_c["largest_m"], 1),
            "largest_share": share(sf_c),
            "largest_share_of_full": round(sf_c["largest_m"] / full_total, 4)
            if full_total
            else 0.0,
            "outside_largest_m": round(sf_c["total_m"] - sf_c["largest_m"], 1),
            "bridges": len(sf_cuts),
            "bridges_dead_end": sum(1 for _, c in sf_cuts if c < MEANINGFUL_CUT_M),
            "bridges_meaningful_count": len(meaningful),
            "articulation_points": len(sf_t["articulation"]),
            "excluded": excluded_counts,
            "fixes_joining": len(fixes),
            "fix_groups": len({f["group"] for f in fixes}),
            "bridges_meaningful": bridges_meaningful,
            "top_fixes": top_fixes,
        },
        "full": {
            "components": full_c["count"],
            "total_m": round(full_total, 1),
            "largest_share": share(full_c),
            "bridges": len(full_cuts),
            "bridges_meaningful": sum(1 for _, c in full_cuts if c >= MEANINGFUL_CUT_M),
            "articulation_points": len(full_t["articulation"]),
        },
    }
