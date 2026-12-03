"""Pedestrian graph from OpenStreetMap, with elevation-derived grades.

Walkable ways are pedestrian paths (sidewalk, crossing, footway, path, steps) and
streets that may be walked along (residential and similar, unless ``sidewalk=no`` or
``sidewalk=separate``, where the sidewalks are mapped as their own ways). Ways are split
at endpoints, at OSM nodes shared by two or more walkable ways, and at nodes that carry
kerb or barrier information, so those attributes sit on graph nodes. Only the largest
connected component is kept.

The output follows the ``accessmap-graph/1`` contract consumed by ``web/src/lib``.
Grades are estimates from a coarse elevation model and are labelled as such.
"""

from __future__ import annotations

import math
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from accessmap import schema as S
from accessmap import street_names as SN
from accessmap.coverage import haversine_m
from accessmap.sources import osm

FORMAT = "accessmap-graph/1"
COORD_SCALE = 1_000_000

KINDS = ["sidewalk", "crossing", "footway", "path", "steps", "street_sidewalk", "street_unknown"]
EDGE_KERB = ["none", "step_free", "raised", "kerb_type_unknown", "undocumented"]
NODE_KERB = ["none", "step_free", "raised", "unknown_type"]
WALK_ROADS = {
    "residential",
    "living_street",
    "unclassified",
    "service",
    "tertiary",
    "secondary",
    "primary",
}
BLOCKING_BARRIERS = {"stile", "turnstile", "kissing_gate", "full-height_turnstile"}
SAMPLE_STEP_M = 10.0
SHORT_EDGE_M = 20.0


def road_sidewalk(tags: dict[str, str]) -> str | None:
    """Normalised sidewalk tagging of a road.

    >>> road_sidewalk({"sidewalk": "both"}), road_sidewalk({"sidewalk:left": "separate"}), road_sidewalk({"sidewalk:both": "no"})
    ('both', 'separate', 'no')
    >>> road_sidewalk({}) is None, road_sidewalk({"sidewalk:right": "yes", "sidewalk:left": "no"})
    (True, 'right')
    """
    sw = tags.get("sidewalk")
    if sw:
        return sw
    both = tags.get("sidewalk:both")
    left, right = tags.get("sidewalk:left", both), tags.get("sidewalk:right", both)
    sides = [v for v in (left, right) if v]
    if not sides:
        return None
    if "separate" in sides:
        return "separate"
    if all(v == "no" for v in sides):
        return "no"
    if left not in (None, "no") and right not in (None, "no"):
        return "both"
    return "left" if left not in (None, "no") else "right"


def walk_kind(tags: dict[str, str]) -> str | None:
    """Graph kind of a way, or None if it is not part of the walking graph.

    >>> [walk_kind(t) for t in [{"highway": "footway", "footway": "sidewalk"}, {"highway": "residential", "sidewalk": "both"},
    ...  {"highway": "residential"}, {"highway": "residential", "sidewalk": "separate"}, {"highway": "primary", "sidewalk": "no"},
    ...  {"highway": "service", "foot": "no"}, {"highway": "motorway"}]]
    ['sidewalk', 'street_sidewalk', 'street_unknown', None, None, None, None]
    """
    k = osm.path_kind(tags)
    if k:
        return k
    hw = (tags.get("highway") or "").removesuffix("_link")
    private = tags.get("access") in ("private", "no") and tags.get("foot") not in (
        "yes",
        "designated",
        "permissive",
    )
    if hw not in WALK_ROADS or tags.get("foot") == "no" or private:
        return None
    if tags.get("area") == "yes":
        return None
    sw = road_sidewalk(tags)
    if sw in ("separate", "no"):
        return None
    return "street_sidewalk" if sw in ("both", "left", "right", "yes") else "street_unknown"


def node_kerb(tags: dict[str, str] | None) -> str:
    v = S.kerb_value(tags or {})
    if v is None:
        return "none"
    flag = S.KERB_STEP_FREE.get(v)
    return "step_free" if flag is True else "raised" if flag is False else "unknown_type"


def node_barrier(tags: dict[str, str] | None) -> int:
    t = tags or {}
    b = t.get("barrier")
    if not b or b == "kerb":
        return 0
    return int(t.get("wheelchair") == "no" or b in BLOCKING_BARRIERS)


@dataclass
class Way:
    osm: str
    kind: str
    tags: dict[str, str]
    nodes: list[int]
    coords: list[tuple[float, float]]
    # Synthetic crossing connectors (see ``crossing_connectors``) carry their crossing's kerb status.
    synthetic: bool = False
    kerb_status: str | None = None


@dataclass
class Edge:
    a: int  # OSM node id
    b: int
    coords: list[tuple[float, float]]
    way: Way
    length_m: float = 0.0
    rise_m: float | None = None
    samples: list[float] = field(default_factory=list)


def walkable_ways(elements: list[dict[str, Any]]) -> tuple[list[Way], dict[int, dict[str, str]]]:
    """Walkable ways (null-geometry gaps split into separate pieces) and tags of all tagged nodes."""
    node_tags: dict[int, dict[str, str]] = {}
    ways: list[Way] = []
    seen: set[tuple[str, int]] = set()
    for el in elements:
        key = (el["type"], el["id"])
        if key in seen:
            continue
        seen.add(key)
        if el["type"] == "node" and el.get("tags"):
            node_tags[el["id"]] = el["tags"]
        if el["type"] != "way" or "geometry" not in el or "nodes" not in el:
            continue
        tags = el.get("tags") or {}
        kind = walk_kind(tags)
        if not kind:
            continue
        piece_n: list[int] = []
        piece_c: list[tuple[float, float]] = []
        for nid, g in zip(el["nodes"], el["geometry"], strict=False):
            if g is None:
                if len(piece_n) >= 2:
                    ways.append(Way(f"w{el['id']}", kind, tags, piece_n, piece_c))
                piece_n, piece_c = [], []
                continue
            piece_n.append(nid)
            piece_c.append((g["lon"], g["lat"]))
        if len(piece_n) >= 2:
            ways.append(Way(f"w{el['id']}", kind, tags, piece_n, piece_c))
    return ways, node_tags


def split_ways(ways: list[Way], node_tags: dict[int, dict[str, str]]) -> list[Edge]:
    """Split ways at endpoints, shared nodes and kerb/barrier nodes."""
    use = Counter(n for w in ways for n in set(w.nodes))
    split = (
        {w.nodes[0] for w in ways}
        | {w.nodes[-1] for w in ways}
        | {n for n, c in use.items() if c >= 2}
    )
    split |= {
        n
        for n, t in node_tags.items()
        if S.kerb_value(t) or (t.get("barrier") and t.get("barrier") != "kerb")
    }
    edges: list[Edge] = []
    for w in ways:
        start = 0
        for i in range(1, len(w.nodes)):
            if w.nodes[i] in split or i == len(w.nodes) - 1:
                if w.nodes[i] != w.nodes[start]:
                    edges.append(Edge(w.nodes[start], w.nodes[i], w.coords[start : i + 1], w))
                start = i
    return edges


def line_length_m(coords) -> float:
    return sum(haversine_m(coords[i], coords[i + 1]) for i in range(len(coords) - 1))


def largest_component(edges: list[Edge]) -> tuple[list[Edge], dict[str, Any]]:
    parent: dict[int, int] = {}

    def find(x: int) -> int:
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for e in edges:
        ra, rb = find(e.a), find(e.b)
        if ra != rb:
            parent[ra] = rb
    length_by_root: Counter[int] = Counter()
    for e in edges:
        length_by_root[find(e.a)] += e.length_m or line_length_m(e.coords)
    if not length_by_root:
        return [], {"components": 0, "largest_share": None}
    root, best = length_by_root.most_common(1)[0]
    total = sum(length_by_root.values())
    kept = [e for e in edges if find(e.a) == root]
    return kept, {"components": len(length_by_root), "largest_share": round(best / total, 4)}


def sample_along(coords, step_m: float = SAMPLE_STEP_M) -> list[tuple[float, float, float]]:
    """Points every ~step_m along a line (including both ends) as (lon, lat, distance_m)."""
    out = [(coords[0][0], coords[0][1], 0.0)]
    acc = 0.0
    for i in range(len(coords) - 1):
        a, b = coords[i], coords[i + 1]
        seg = haversine_m(a, b)
        if seg == 0:
            continue
        n = max(1, math.ceil(seg / step_m))
        for k in range(1, n + 1):
            t = k / n
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), acc + t * seg))
        acc += seg
    return out


def crossing_kerb(way: Way, node_tags: dict[int, dict[str, str]]) -> str:
    vals = []
    v = S.kerb_value(way.tags)
    if v:
        vals.append(v)
    for n in way.nodes:
        kv = S.kerb_value(node_tags.get(n) or {})
        if kv:
            vals.append(kv)
    return osm.kerb_status(vals)


# --------------------------------------------------------------------------- crossing connectors

CONNECTOR_RADIUS_M = 20.0  # search radius for sidewalk vertices around a crossing node
CONNECTOR_MAX_M = 30.0  # longest connector (sidewalk -> crossing node -> sidewalk)
CONNECTOR_MIN_OFFSET_M = 1.0  # a candidate must sit at least this far from the road line
CONNECTOR_KINDS = {"sidewalk", "footway", "path"}


def _xy(lon: float, lat: float, lon0: float, lat0: float) -> tuple[float, float]:
    """Local metres east/north of (lon0, lat0)."""
    return ((lon - lon0) * 111_320.0 * math.cos(math.radians(lat0)), (lat - lat0) * 110_574.0)


def _segments_intersect(p1, p2, q1, q2) -> bool:
    """Proper intersection of segments p1-p2 and q1-q2 (touching endpoints do not count).

    >>> _segments_intersect((0, -1), (0, 1), (-1, 0), (1, 0)), _segments_intersect((0, 0), (0, 1), (1, 0), (2, 0))
    (True, False)
    """

    def orient(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    d1, d2 = orient(q1, q2, p1), orient(q1, q2, p2)
    d3, d4 = orient(p1, p2, q1), orient(p1, p2, q2)
    return d1 * d2 < 0 and d3 * d4 < 0


def crossing_connectors(
    elements: list[dict[str, Any]], ways: list[Way], node_tags: dict[int, dict[str, str]]
) -> tuple[list[Way], dict[str, int]]:
    """Synthetic crossing ways for crossings mapped only as a node on the road.

    Where OSM tags ``highway=crossing`` on a road node but maps no crossing way, the
    separately mapped sidewalks on the two sides of the road are not connected. For each
    such node (not already part of any pedestrian way), the nearest point on a
    sidewalk/footway/path segment on each side of the road (by the sign of the cross
    product with the local road direction, within ``CONNECTOR_RADIUS_M`` and at least
    ``CONNECTOR_MIN_OFFSET_M`` off the road line) is joined through the crossing node. A
    new vertex is inserted into the sidewalk there unless an existing vertex is within 1 m.
    A connector is rejected when one side has no candidate, when it is longer than
    ``CONNECTOR_MAX_M``, or when it crosses another road. The crossing node's own kerb
    evidence (``osm.crossing_units``) is kept; undocumented stays undocumented.

    ``ways`` is modified in place (inserted sidewalk vertices). Returns the synthetic
    ways and counts by outcome.
    """
    from scipy.spatial import cKDTree
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    stats = {
        "crossing_nodes": 0,
        "already_connected": 0,
        "one_side_only": 0,
        "too_long": 0,
        "crosses_road": 0,
        "added": 0,
        "vertices_inserted": 0,
    }
    road_ways: list[tuple[int, list[int], list[tuple[float, float]]]] = []
    for el in elements:
        if el.get("type") != "way" or "geometry" not in el or "nodes" not in el:
            continue
        hw = (el.get("tags") or {}).get("highway", "").removesuffix("_link")
        if hw in osm.ROAD_CLASSES:
            nodes, coords = [], []
            for nid, g in zip(el["nodes"], el["geometry"], strict=False):
                if g is not None:
                    nodes.append(nid)
                    coords.append((g["lon"], g["lat"]))
            if len(nodes) >= 2:
                road_ways.append((el["id"], nodes, coords))
    side_ways = [w for w in ways if w.kind in CONNECTOR_KINDS]
    if not road_ways or not side_ways:
        return [], stats
    ped_nodes = {
        n for w in ways if w.kind not in ("street_sidewalk", "street_unknown") for n in w.nodes
    }
    all_pts = [c for w in side_ways for c in w.coords]
    lon0 = sum(c[0] for c in all_pts) / len(all_pts)
    lat0 = sum(c[1] for c in all_pts) / len(all_pts)

    def inv(x: float, y: float) -> tuple[float, float]:
        return (
            lon0 + x / (111_320.0 * math.cos(math.radians(lat0))),
            lat0 + y / 110_574.0,
        )

    segs = []  # (way index, segment index, a_xy, b_xy)
    for wi, w in enumerate(side_ways):
        xy = [_xy(lon, lat, lon0, lat0) for lon, lat in w.coords]
        segs += [(wi, si, xy[si], xy[si + 1]) for si in range(len(xy) - 1)]
    seg_tree = STRtree([LineString([a, b]) for _, _, a, b in segs])
    road_segs = []  # (way id, a_xy, b_xy)
    for wid, _, coords in road_ways:
        xy = [_xy(lon, lat, lon0, lat0) for lon, lat in coords]
        road_segs += [(wid, xy[i], xy[i + 1]) for i in range(len(xy) - 1)]
    road_mid = cKDTree([((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for _, a, b in road_segs])
    road_reach = max(math.hypot(b[0] - a[0], b[1] - a[1]) for _, a, b in road_segs) / 2

    units = {u["osm"]: u for u in osm.crossing_units(osm.parse(elements))}
    # Planned connectors: (crossing id, tags, crossing lonlat, endpoint A, endpoint B, kerb);
    # an endpoint is (way index, segment index, t, xy).
    planned = []
    seen: set[int] = set()
    for wid, nodes, coords in road_ways:
        for i, nid in enumerate(nodes):
            t = node_tags.get(nid) or {}
            if t.get("highway") != "crossing" or nid in seen:
                continue
            seen.add(nid)
            stats["crossing_nodes"] += 1
            if nid in ped_nodes:
                stats["already_connected"] += 1
                continue
            c = _xy(*coords[i], lon0, lat0)
            p_prev = _xy(*coords[max(0, i - 1)], lon0, lat0)
            p_next = _xy(*coords[min(len(coords) - 1, i + 1)], lon0, lat0)
            d = (p_next[0] - p_prev[0], p_next[1] - p_prev[1])
            dn = math.hypot(*d)
            if dn == 0:
                continue
            best: dict[int, tuple[float, int, float, tuple[float, float]]] = {}
            for k in seg_tree.query(Point(c), predicate="dwithin", distance=CONNECTOR_RADIUS_M):
                wi, si, a, b = segs[int(k)]
                ab = (b[0] - a[0], b[1] - a[1])
                L2 = ab[0] ** 2 + ab[1] ** 2
                tt = (
                    0.0
                    if L2 == 0
                    else max(0.0, min(1.0, ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1]) / L2))
                )
                q = (a[0] + tt * ab[0], a[1] + tt * ab[1])
                cross = d[0] * (q[1] - c[1]) - d[1] * (q[0] - c[0])
                if abs(cross) / dn < CONNECTOR_MIN_OFFSET_M:
                    continue
                side = 1 if cross > 0 else -1
                dist = math.hypot(q[0] - c[0], q[1] - c[1])
                if dist > CONNECTOR_RADIUS_M:
                    continue
                key = (dist, int(k))
                if side not in best or key < (best[side][0], best[side][1]):
                    best[side] = (dist, int(k), tt, q)
            if len(best) < 2:
                stats["one_side_only"] += 1
                continue
            (da, ka, ta, qa), (db, kb, tb, qb) = best[1], best[-1]
            if da + db > CONNECTOR_MAX_M:
                stats["too_long"] += 1
                continue
            crosses = False
            for k in road_mid.query_ball_point(c, CONNECTOR_MAX_M + road_reach):
                swid, s1, s2 = road_segs[k]
                if swid == wid:
                    continue
                if _segments_intersect(qa, c, s1, s2) or _segments_intersect(c, qb, s1, s2):
                    crosses = True
                    break
            if crosses:
                stats["crosses_road"] += 1
                continue
            unit = units.get(f"n{nid}")
            planned.append(
                (
                    nid,
                    t,
                    coords[i],
                    (segs[ka][0], segs[ka][1], ta, qa),
                    (segs[kb][0], segs[kb][1], tb, qb),
                    unit["kerb_status"] if unit else "undocumented",
                )
            )

    # Resolve endpoints to vertices: reuse a vertex within 1 m, otherwise insert one.
    inserts: dict[int, list[tuple[int, float, int, tuple[float, float]]]] = {}
    next_id = -(2 * 10**12)

    def endpoint(ep) -> int:
        nonlocal next_id
        wi, si, tt, q = ep
        w = side_ways[wi]
        a = _xy(*w.coords[si], lon0, lat0)
        b = _xy(*w.coords[si + 1], lon0, lat0)
        if math.hypot(q[0] - a[0], q[1] - a[1]) <= 1.0:
            return w.nodes[si]
        if math.hypot(q[0] - b[0], q[1] - b[1]) <= 1.0:
            return w.nodes[si + 1]
        for vid_si, vid_t, vid, _ in inserts.get(wi, []):
            if vid_si == si and abs(vid_t - tt) * math.hypot(b[0] - a[0], b[1] - a[1]) <= 1.0:
                return vid
        next_id -= 1
        inserts.setdefault(wi, []).append((si, tt, next_id, inv(*q)))
        return next_id

    out: list[Way] = []
    for nid, t, cpos, ep_a, ep_b, kerb in planned:
        a_id, b_id = endpoint(ep_a), endpoint(ep_b)
        out.append(
            Way(
                osm=f"n{nid}",
                kind="crossing",
                tags={
                    k: v
                    for k, v in t.items()
                    if k.startswith("crossing") or k in ("tactile_paving", "kerb")
                },
                # The middle id is negative so the connector does not join the road graph at the
                # crossing node: it is one edge from sidewalk to sidewalk.
                nodes=[a_id, -nid, b_id],
                coords=[None, cpos, None],  # type: ignore[list-item]  # filled below
                synthetic=True,
                kerb_status=kerb,
            )
        )
        stats["added"] += 1
    # Insert new vertices (per way, from the last segment backwards so indexes stay valid).
    pos: dict[int, tuple[float, float]] = {}
    for wi, items in inserts.items():
        w = side_ways[wi]
        for si, _tt, vid, lonlat in sorted(items, key=lambda x: (x[0], x[1]), reverse=True):
            w.nodes.insert(si + 1, vid)
            w.coords.insert(si + 1, lonlat)
            stats["vertices_inserted"] += 1
    for w in side_ways:
        for n, c in zip(w.nodes, w.coords, strict=True):
            pos.setdefault(n, c)
    for c in out:
        c.coords = [pos[c.nodes[0]], c.coords[1], pos[c.nodes[2]]]
    return out, stats


def build(
    elements: list[dict[str, Any]],
    bbox: tuple[float, float, float, float],
    dem=None,
    connectors: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Build the graph JSON (contract ``accessmap-graph/1``) and build statistics."""
    w, s, e_, n = bbox
    ways, node_tags = walkable_ways(elements)
    conn_stats: dict[str, int] = {}
    if connectors:
        extra, conn_stats = crossing_connectors(elements, ways, node_tags)
        ways = ways + extra
    edges = split_ways(ways, node_tags)
    edges = [ed for ed in edges if any(w <= x <= e_ and s <= y <= n for x, y in ed.coords)]
    for ed in edges:
        ed.length_m = line_length_m(ed.coords)
    edges = [ed for ed in edges if ed.length_m > 0]
    _, comp_without = largest_component([ed for ed in edges if not ed.way.synthetic])
    edges, comp = largest_component(edges)

    # Elevation: sample along every edge; way-level grade for smoothing short edges.
    way_grade: dict[int, float | None] = {}
    if dem is not None:
        for wy in {id(ed.way): ed.way for ed in edges}.values():
            length = line_length_m(wy.coords)
            ea, eb = dem.sample(*wy.coords[0]), dem.sample(*wy.coords[-1])
            way_grade[id(wy)] = (
                (eb - ea) / length if ea is not None and eb is not None and length > 0 else None
            )
        for ed in edges:
            pts = sample_along(ed.coords)
            vals = [dem.sample(x, y) for x, y, _ in pts]
            if any(v is None for v in vals):
                continue
            ed.samples = vals  # type: ignore[assignment]
            if ed.length_m < SHORT_EDGE_M and way_grade.get(id(ed.way)) is not None:
                ed.rise_m = way_grade[id(ed.way)] * ed.length_m  # type: ignore[operator]
            else:
                ed.rise_m = vals[-1] - vals[0]

    node_ids = sorted({ed.a for ed in edges} | {ed.b for ed in edges})
    index = {nid: i for i, nid in enumerate(node_ids)}
    pos: dict[int, tuple[float, float]] = {}
    for ed in edges:
        pos.setdefault(ed.a, ed.coords[0])
        pos.setdefault(ed.b, ed.coords[-1])

    def q(v: float) -> int:
        return int(round(v * COORD_SCALE))

    elev_dm = []
    for nid in node_ids:
        el = dem.sample(*pos[nid]) if dem is not None else None
        elev_dm.append(None if el is None else int(round(el * 10)))

    lines = []
    for ed in edges:
        prev = (0, 0)
        flat: list[int] = []
        for lon, lat in ed.coords:
            qq = (q(lon), q(lat))
            if flat and qq == prev:
                continue
            flat += [qq[0] - prev[0], qq[1] - prev[1]]
            prev = qq
        lines.append(flat)

    # Derived street names (``accessmap.street_names``): only for edges without an OSM name.
    street = SN.assign(
        [ed.coords for ed in edges],
        [ed.way.kind for ed in edges],
        [ed.way.tags.get("name") for ed in edges],
        SN.named_streets(elements),
    )
    # Names repeat along a street, so edges store an index into vocab.street (-1 = none).
    street_vocab = sorted({m.name for m in street if m})
    street_index = {name: i for i, name in enumerate(street_vocab)}

    def width_cm(tags):
        m = S.parse_length_m(tags.get("width") or tags.get("est_width"))
        return None if m is None else int(round(m * 100))

    def ramp(ed: Edge) -> int:
        if ed.way.kind != "steps":
            return -1
        r = ed.way.tags.get("ramp:wheelchair")
        return 1 if r == "yes" else 0 if r == "no" else -1

    out = {
        "format": FORMAT,
        "coord_scale": COORD_SCALE,
        "vocab": {
            "kind": KINDS,
            "surface_class": S.SURFACE_CLASSES,
            "edge_kerb": EDGE_KERB,
            "node_kerb": NODE_KERB,
            "street": street_vocab,
        },
        "nodes": {
            "lon": [q(pos[nid][0]) for nid in node_ids],
            "lat": [q(pos[nid][1]) for nid in node_ids],
            "elev_dm": elev_dm,
            "kerb": [NODE_KERB.index(node_kerb(node_tags.get(nid))) for nid in node_ids],
            "barrier": [node_barrier(node_tags.get(nid)) for nid in node_ids],
        },
        "edges": {
            "a": [index[ed.a] for ed in edges],
            "b": [index[ed.b] for ed in edges],
            "length_dm": [max(1, int(round(ed.length_m * 10))) for ed in edges],
            "kind": [KINDS.index(ed.way.kind) for ed in edges],
            "rise_dm": [None if ed.rise_m is None else int(round(ed.rise_m * 10)) for ed in edges],
            "surface_class": [
                S.SURFACE_CLASSES.index(sc)
                if (sc := S.surface_class(ed.way.tags.get("surface")))
                else -1
                for ed in edges
            ],
            "width_cm": [width_cm(ed.way.tags) for ed in edges],
            "kerb": [
                EDGE_KERB.index(ed.way.kerb_status or "undocumented")
                if ed.way.synthetic
                else EDGE_KERB.index(crossing_kerb(ed.way, node_tags))
                if ed.way.kind == "crossing"
                else 0
                for ed in edges
            ],
            "ramp": [ramp(ed) for ed in edges],
            "name": [ed.way.tags.get("name") for ed in edges],
            # Derived street the edge runs alongside (crossings: the street crossed), as an index
            # into vocab.street; -1 where the edge has an OSM name or no street qualifies.
            # Not used for routing.
            "street": [street_index[m.name] if m else -1 for m in street],
            "osm": [ed.way.osm for ed in edges],
            # 1 = synthetic crossing connector (crossing mapped only as a node on the road)
            "synthetic": [int(ed.way.synthetic) for ed in edges],
        },
        "lines": lines,
    }
    stats = {
        "components_before": comp["components"],
        "largest_component_share": comp["largest_share"],
        "largest_component_share_without_connectors": comp_without["largest_share"],
        "connectors": conn_stats,
        "samples": {i: ed.samples for i, ed in enumerate(edges) if ed.samples},
        "street_matches": street,
    }
    return out, stats
