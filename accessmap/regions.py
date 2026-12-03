"""Curated study regions.

A region is a small bounding box where several independent sources overlap, so
that documented infrastructure can be cross-checked. Regions are deliberately
small (a few km²): the goal is to validate the approach and the data model, not
to mirror whole cities. Adding a city means adding a ``Region`` here and, if it
has a municipal inventory, a source module in ``accessmap.sources``.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Region:
    id: str
    name: str
    city: str
    country: str
    # (west, south, east, north) in WGS84 degrees
    bbox: tuple[float, float, float, float]
    # Source ids available for this region, in display order.
    sources: tuple[str, ...]
    # Project Sidewalk deployment subdomain (``sidewalk-<x>.cs.washington.edu``).
    project_sidewalk: str | None = None
    notes: str = ""
    tags: tuple[str, ...] = field(default_factory=tuple)

    @property
    def center(self) -> tuple[float, float]:
        w, s, e, n = self.bbox
        return ((w + e) / 2, (s + n) / 2)

    def overpass_bbox(self) -> str:
        """Overpass order: south,west,north,east."""
        w, s, e, n = self.bbox
        return f"{s},{w},{n},{e}"

    def lonlat_bbox(self) -> str:
        """Project Sidewalk / ArcGIS order: minLng,minLat,maxLng,maxLat."""
        w, s, e, n = self.bbox
        return f"{w},{s},{e},{n}"


REGIONS: tuple[Region, ...] = (
    Region(
        id="amsterdam-centrum",
        name="Nieuwmarkt-Lastage",
        city="Amsterdam",
        country="NL",
        bbox=(4.8940, 52.3640, 4.9150, 52.3800),
        sources=("osm", "pmr", "project_sidewalk"),
        project_sidewalk="amsterdam",
        notes="Historic centre. Overlaps the municipal PMR survey district Nieuwmarkt-Lastage.",
    ),
    Region(
        id="amsterdam-osdorp",
        name="Osdorp-Midden",
        city="Amsterdam",
        country="NL",
        bbox=(4.7850, 52.3450, 4.8050, 52.3660),
        sources=("osm", "pmr", "project_sidewalk"),
        project_sidewalk="amsterdam",
        notes="Post-war western district. Overlaps the municipal PMR survey district Osdorp-Midden.",
    ),
    Region(
        id="seattle-capitol-hill",
        name="Capitol Hill & First Hill",
        city="Seattle",
        country="US",
        bbox=(-122.3300, 47.6050, -122.3050, 47.6300),
        sources=("osm", "sdot", "project_sidewalk"),
        project_sidewalk="sea",
        notes="Dense, hilly neighbourhoods. City inventory of sidewalks and curb ramps (SDOT).",
    ),
    Region(
        id="nyc-lower-east-side",
        name="Lower East Side & Chinatown",
        city="New York",
        country="US",
        bbox=(-74.0010, 40.7110, -73.9840, 40.7230),
        sources=("osm", "nycdot"),
        project_sidewalk=None,
        notes="Dense Manhattan grid. NYC DOT pedestrian ramp survey with measured slopes, widths and curb lips.",
    ),
    Region(
        id="washington-dc-downtown",
        name="Downtown & Shaw",
        city="Washington, DC",
        country="US",
        bbox=(-77.0400, 38.8950, -77.0100, 38.9150),
        sources=("osm", "dcgis", "project_sidewalk"),
        project_sidewalk="dc",
        notes="Central grid. City ADA curb-ramp inventory (DC GIS).",
    ),
    Region(
        id="columbus-downtown",
        name="Downtown & Scioto Mile",
        city="Columbus",
        country="US",
        bbox=(-83.0090, 39.9535, -82.9880, 39.9730),
        sources=("osm", "columbusgis", "project_sidewalk"),
        project_sidewalk="columbus",
        notes="Downtown grid, riverfront and Scioto bridges, brick sidewalks. City sidewalk inventory (Columbus GIS); no public curb-ramp inventory.",
    ),
)

BY_ID = {r.id: r for r in REGIONS}


def get(region_id: str) -> Region:
    try:
        return BY_ID[region_id]
    except KeyError as e:
        raise KeyError(f"unknown region {region_id!r}; known: {sorted(BY_ID)}") from e
