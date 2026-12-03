"""Street names for separately mapped sidewalks and crossings (derived, not OSM tags).

Sidewalks mapped as their own OSM ways almost never carry ``name=*``, so a path along
them cannot be described as "via Broadway". This module derives the name of the street
an edge runs alongside (or, for a crossing, the street it crosses) from the named road
centrelines already present in the cached Overpass response. The result is stored in
the graph as ``edges.street``, separate from ``edges.name`` (the OSM value), and is never
used for routing costs.

Assignment rule (all distances in local metres, angles undirected, 0-90 degrees):

* Only edges without an OSM ``name`` are considered: an existing name is never
  overwritten, and such edges get ``street = None``.
* Candidate streets are OSM ways with ``highway`` in ``STREET_HIGHWAYS`` (``_link``
  variants included) and a ``name`` tag, excluding areas. Each way is split into
  straight segments and indexed in a shapely ``STRtree``.
* **Along** kinds (``ALONG_KINDS``: sidewalk, street_sidewalk, footway, path, steps): the
  edge's midpoint is the point halfway along its length; its direction is the chord
  between the points at 25 % and 75 % of its length (robust to small zigzags at the ends).
  A street segment qualifies if its distance from the midpoint is at most
  ``ALONG_MAX_M`` and its direction differs by at most ``ALONG_MAX_ANGLE``. The nearest
  qualifying segment wins.
* **Crossings**: a street segment qualifies if it intersects the crossing line or lies
  within ``CROSSING_MAX_M`` of the crossing's midpoint, and is roughly perpendicular to
  the crossing (angle at least ``CROSSING_MIN_ANGLE``). Intersecting segments rank before
  merely nearby ones, then by distance from the midpoint.
* **Unsure means unnamed**: if a segment of a *different* street qualifies at the same
  rank and within ``AMBIGUOUS_M`` of the winner's distance, the edge stays ``None``.

Limitations: the midpoint decides, so an edge that wraps a street corner takes the name
of whichever street its midpoint is nearer; a footway inside a park that happens to run
parallel to a street within 20 m takes that street's name; OSM's own name gaps on the
road centrelines propagate.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

STREET_HIGHWAYS = {
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
    "pedestrian",
}
ALONG_KINDS = {"sidewalk", "street_sidewalk", "footway", "path", "steps"}
ALONG_MAX_M = 20.0
ALONG_MAX_ANGLE = 30.0
CROSSING_MAX_M = 12.0
CROSSING_MIN_ANGLE = 60.0
AMBIGUOUS_M = 2.0

XY = tuple[float, float]


@dataclass
class Match:
    """A derived street name with the evidence behind it."""

    name: str
    distance_m: float
    angle_deg: float
    intersects: bool = False


def named_streets(elements: list[dict[str, Any]]) -> list[tuple[str, list[tuple[float, float]]]]:
    """(name, lon/lat coordinates) of every named street way in raw Overpass elements.

    >>> els = [{"type": "way", "id": 1, "tags": {"highway": "residential", "name": "A St"},
    ...         "geometry": [{"lon": 0, "lat": 0}, None, {"lon": 1, "lat": 0}, {"lon": 2, "lat": 0}]},
    ...        {"type": "way", "id": 2, "tags": {"highway": "service", "name": "Alley"},
    ...         "geometry": [{"lon": 0, "lat": 0}, {"lon": 1, "lat": 1}]},
    ...        {"type": "way", "id": 3, "tags": {"highway": "primary_link", "name": "B Ave"},
    ...         "geometry": [{"lon": 0, "lat": 0}, {"lon": 0, "lat": 1}]}]
    >>> named_streets(els)
    [('A St', [(1, 0), (2, 0)]), ('B Ave', [(0, 0), (0, 1)])]
    """
    out: list[tuple[str, list[tuple[float, float]]]] = []
    seen: set[int] = set()
    for el in elements:
        if el.get("type") != "way" or "geometry" not in el or el.get("id") in seen:
            continue
        seen.add(el["id"])
        tags = el.get("tags") or {}
        name = tags.get("name")
        hw = (tags.get("highway") or "").removesuffix("_link")
        if not name or hw not in STREET_HIGHWAYS or tags.get("area") == "yes":
            continue
        piece: list[tuple[float, float]] = []
        for g in el["geometry"]:
            if g is None:
                if len(piece) >= 2:
                    out.append((name, piece))
                piece = []
                continue
            piece.append((g["lon"], g["lat"]))
        if len(piece) >= 2:
            out.append((name, piece))
    return out


def _angle(u: XY, v: XY) -> float:
    """Undirected angle between two vectors in degrees (0-90).

    >>> _angle((1, 0), (-1, 0)), _angle((1, 0), (0, 2)), round(_angle((1, 0), (1, 1)))
    (0.0, 90.0, 45)
    """
    nu, nv = math.hypot(*u), math.hypot(*v)
    c = abs(u[0] * v[0] + u[1] * v[1]) / (nu * nv)
    return math.degrees(math.acos(min(1.0, c)))


def _point_at(xy: list[XY], cum: list[float], d: float) -> XY:
    for i in range(len(xy) - 1):
        if cum[i + 1] >= d:
            seg = cum[i + 1] - cum[i]
            t = 0.0 if seg == 0 else (d - cum[i]) / seg
            return (
                xy[i][0] + t * (xy[i + 1][0] - xy[i][0]),
                xy[i][1] + t * (xy[i + 1][1] - xy[i][1]),
            )
    return xy[-1]


def _mid_and_dir(xy: list[XY]) -> tuple[XY, XY] | None:
    """Midpoint (half the length) and direction (chord from 25 % to 75 % of the length)."""
    cum = [0.0]
    for i in range(len(xy) - 1):
        cum.append(cum[-1] + math.hypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]))
    L = cum[-1]
    if L == 0:
        return None
    mid = _point_at(xy, cum, L / 2)
    p, q = _point_at(xy, cum, L / 4), _point_at(xy, cum, 3 * L / 4)
    d = (q[0] - p[0], q[1] - p[1])
    if math.hypot(*d) < 1e-9:
        d = (xy[-1][0] - xy[0][0], xy[-1][1] - xy[0][1])
    if math.hypot(*d) < 1e-9:
        return None
    return mid, d


def assign(
    lines: list[list[tuple[float, float]]],
    kinds: list[str],
    names: list[str | None],
    streets: list[tuple[str, list[tuple[float, float]]]],
) -> list[Match | None]:
    """Derived street per edge (see the module docstring for the rule).

    ``lines`` are lon/lat coordinates per edge; ``kinds`` and ``names`` are the edge kinds
    and OSM names. Returns a ``Match`` or ``None`` per edge.
    """
    from shapely import STRtree
    from shapely.geometry import LineString, Point

    out: list[Match | None] = [None] * len(lines)
    todo = [
        i
        for i in range(len(lines))
        if not names[i] and (kinds[i] in ALONG_KINDS or kinds[i] == "crossing")
    ]
    if not todo or not streets:
        return out
    pts = [c for _, cs in streets for c in cs]
    lon0 = sum(c[0] for c in pts) / len(pts)
    lat0 = sum(c[1] for c in pts) / len(pts)
    kx, ky = 111_320.0 * math.cos(math.radians(lat0)), 110_574.0

    def xy(c: tuple[float, float]) -> XY:
        return ((c[0] - lon0) * kx, (c[1] - lat0) * ky)

    seg_name: list[str] = []
    seg_dir: list[XY] = []
    geoms = []
    for name, cs in streets:
        p = [xy(c) for c in cs]
        for a, b in zip(p, p[1:], strict=False):
            if a == b:
                continue
            seg_name.append(name)
            seg_dir.append((b[0] - a[0], b[1] - a[1]))
            geoms.append(LineString([a, b]))
    if not geoms:
        return out
    tree = STRtree(geoms)

    for i in todo:
        exy = [xy(c) for c in lines[i]]
        md = _mid_and_dir(exy)
        if md is None:
            continue
        mid, d = md
        pt = Point(mid)
        crossing = kinds[i] == "crossing"
        reach = CROSSING_MAX_M if crossing else ALONG_MAX_M
        cand = {int(k) for k in tree.query(pt, predicate="dwithin", distance=reach)}
        hit: set[int] = set()
        if crossing:
            hit = {int(k) for k in tree.query(LineString(exy), predicate="intersects")}
            cand |= hit
        ranked: list[tuple[int, float, str, float]] = []  # (rank, distance, name, angle)
        for k in cand:
            ang = _angle(d, seg_dir[k])
            if crossing and ang < CROSSING_MIN_ANGLE:
                continue
            if not crossing and ang > ALONG_MAX_ANGLE:
                continue
            ranked.append((0 if k in hit else 1, geoms[k].distance(pt), seg_name[k], ang))
        if not ranked:
            continue
        ranked.sort()
        rank, dist, name, ang = ranked[0]
        if any(r == rank and n != name and dd - dist <= AMBIGUOUS_M for r, dd, n, _ in ranked):
            continue
        out[i] = Match(name, round(dist, 2), round(ang, 1), rank == 0)
    return out
