"""Documentation coverage: how much of the accessibility-relevant infrastructure
in an area is actually described by each source.

Coverage is measured on an H3 hexagonal grid (resolution 9, ~0.1 km² per cell).
Lines are assigned to the cell of their midpoint; points to their own cell.

Coverage is not quality: a well-documented cell can describe barriers, and an
undocumented cell is *unknown*, not inaccessible.
"""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any

import h3

RESOLUTION = 9
EARTH_R = 6_371_008.8

# Components of the OSM documentation index: (numerator key, denominator key, label)
OSM_INDEX_COMPONENTS = (
    ("crossings_kerb", "crossings", "Crossings with kerb information"),
    ("path_surface_m", "path_m", "Path length with surface information"),
    ("places_wheelchair", "places", "Named places with wheelchair information"),
)

METRICS = [
    "crossings",
    "crossings_kerb",
    "crossings_step_free",
    "crossings_raised",
    "crossings_tactile",
    "path_m",
    "path_surface_m",
    "path_smoothness_m",
    "path_width_m",
    "path_incline_m",
    "steps",
    "barriers",
    "places",
    "places_wheelchair",
    "ps_audited_m",
    "ps_labels",
    "ps_problems",
    "inv_ramps",
    "inv_ramps_missing",
    "inv_sidewalk_m",
    "pmr_m",
]


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    (lon1, lat1), (lon2, lat2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_R * math.asin(math.sqrt(h))


def line_length_m(geom) -> float:
    return sum(haversine_m(geom[i], geom[i + 1]) for i in range(len(geom) - 1))


def line_midpoint(geom) -> tuple[float, float]:
    """Point halfway along the line (by length)."""
    total = line_length_m(geom)
    if total == 0:
        return geom[0]
    target, acc = total / 2, 0.0
    for i in range(len(geom) - 1):
        seg = haversine_m(geom[i], geom[i + 1])
        if acc + seg >= target and seg > 0:
            t = (target - acc) / seg
            return (
                geom[i][0] + t * (geom[i + 1][0] - geom[i][0]),
                geom[i][1] + t * (geom[i + 1][1] - geom[i][1]),
            )
        acc += seg
    return geom[-1]


def cell_of(lon: float, lat: float) -> str:
    return h3.latlng_to_cell(lat, lon, RESOLUTION)


def osm_index(m: dict[str, float]) -> float | None:
    """Mean share across index components that have a non-zero denominator.

    >>> osm_index({"crossings_kerb": 1, "crossings": 4, "path_surface_m": 50, "path_m": 100, "places_wheelchair": 0, "places": 0})
    0.375
    >>> osm_index({"crossings": 0, "path_m": 0, "places": 0}) is None
    True
    """
    shares = [m.get(n, 0) / m[d] for n, d, _ in OSM_INDEX_COMPONENTS if m.get(d, 0) > 0]
    return round(sum(shares) / len(shares), 4) if shares else None


class Grid:
    def __init__(self) -> None:
        self.cells: dict[str, dict[str, float]] = defaultdict(lambda: dict.fromkeys(METRICS, 0.0))

    def add_point(self, lon: float, lat: float, **inc: float) -> None:
        c = self.cells[cell_of(lon, lat)]
        for k, v in inc.items():
            c[k] += v

    def add_line(self, geom, **inc_per_m: float | bool) -> float:
        """Adds ``length`` for every key whose value is truthy (True → length)."""
        length = line_length_m(geom)
        mid = line_midpoint(geom)
        c = self.cells[cell_of(*mid)]
        for k, v in inc_per_m.items():
            if v:
                c[k] += length
        return length

    def records(self, bbox: tuple[float, float, float, float]) -> list[dict[str, Any]]:
        """Cells whose centre lies inside ``bbox`` (edge cells are partial, so excluded)."""
        w, s, e, n = bbox
        out = []
        for cell, m in sorted(self.cells.items()):
            lat, lon = h3.cell_to_latlng(cell)
            if not (w <= lon <= e and s <= lat <= n):
                continue
            ring = [(p[1], p[0]) for p in h3.cell_to_boundary(cell)]
            ring.append(ring[0])
            out.append(
                {
                    "cell": cell,
                    **{k: round(v, 1) for k, v in m.items()},
                    "osm_index": osm_index(m),
                    "geom": ring,
                }
            )
        return out


def totals(cells: list[dict[str, Any]]) -> dict[str, Any]:
    t = {k: round(sum(c[k] for c in cells), 1) for k in METRICS}
    t["cells"] = len(cells)
    t["osm_index"] = osm_index(t)
    t["cells_without_kerb_info"] = sum(
        1 for c in cells if c["crossings"] > 0 and c["crossings_kerb"] == 0
    )
    t["cells_with_crossings"] = sum(1 for c in cells if c["crossings"] > 0)
    return t
