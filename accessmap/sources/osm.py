"""OpenStreetMap pedestrian infrastructure via the Overpass API.

``fetch(region)`` downloads one bounding box (cached). ``parse(elements)`` turns
raw elements into three record lists in the common schema:

* **paths** – sidewalks, crossings, footways, steps (lines);
* **points** – crossing nodes, kerbs, barriers, elevators, named places;
* **roads** – carriageways with their ``sidewalk=*`` tagging (context only).

``crossing_units`` then combines all kerb evidence around each crossing.

OSM data is © OpenStreetMap contributors, ODbL 1.0. Anything derived from it and
distributed (``web/public/data/regions/*/osm.json``) is released under ODbL.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

import numpy as np

from accessmap import schema as S
from accessmap.regions import Region
from accessmap.sources.net import cache_info, fetch_json

OVERPASS = "https://overpass-api.de/api/interpreter"
MIRRORS = (
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)

PED_HIGHWAYS = "footway|path|pedestrian|steps|corridor|cycleway|living_street"
ROAD_HIGHWAYS = (
    "motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|living_street"
)
ROAD_CLASSES = [
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "service",
    "living_street",
]
SIDEWALK_TAG = ["both", "left", "right", "separate", "no"]
POI_KEYS = (
    "amenity",
    "shop",
    "tourism",
    "leisure",
    "office",
    "healthcare",
    "public_transport",
    "railway",
)
POI_RE = "|".join(POI_KEYS)
_SKIP_BARRIERS = {
    "kerb",
    "fence",
    "wall",
    "hedge",
    "retaining_wall",
    "guard_rail",
    "handrail",
    "city_wall",
    "ditch",
    "yes",
}
NEARBY_KERB_M = 12.0


def query(region: Region) -> str:
    bb = region.overpass_bbox()
    return f"""[out:json][timeout:240][maxsize:536870912][bbox:{bb}];
(
  way[highway~"^({PED_HIGHWAYS})$"];
  way[highway~"^({ROAD_HIGHWAYS})(_link)?$"];
  node[highway~"^(crossing|elevator)$"];
  node[railway=crossing];
  node[kerb]; node[barrier]; node[tactile_paving];
)->.net;
.net out body geom qt;
(
  nwr[wheelchair][!highway][!barrier];
  node[name][~"^({POI_RE})$"~"."];
  way[name][~"^({POI_RE})$"~"."];
  node[place~"^(suburb|neighbourhood|quarter|square|locality)$"][name];
  node["addr:housenumber"]["addr:street"];
  way["addr:housenumber"]["addr:street"];
)->.ctx;
.ctx out tags center qt;
"""


def fetch(
    region: Region, *, refresh: bool = False
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    q = query(region)
    body = fetch_json(
        "osm", OVERPASS, data={"data": q}, mirrors=MIRRORS, refresh=refresh, timeout=300
    )
    if body.get("remark") and "runtime error" in body["remark"]:
        raise RuntimeError(f"Overpass error for {region.id}: {body['remark']}")
    return body["elements"], {
        **(cache_info("osm", OVERPASS, data={"data": q}) or {}),
        "osm_base": body.get("osm3s", {}).get("timestamp_osm_base"),
    }


# --------------------------------------------------------------------------- parsing


def path_kind(tags: dict[str, str]) -> str | None:
    """Classify a way as a pedestrian path kind, or None if it is not one.

    >>> [path_kind(t) for t in [{"highway": "footway", "footway": "sidewalk"}, {"highway": "footway", "footway": "crossing"},
    ...  {"highway": "steps"}, {"highway": "pedestrian"}, {"highway": "cycleway"}, {"highway": "cycleway", "foot": "designated"},
    ...  {"highway": "footway", "access": "private"}, {"highway": "residential"}]]
    ['sidewalk', 'crossing', 'steps', 'footway', None, 'path', None, None]
    """
    hw = tags.get("highway")
    if hw not in PED_HIGHWAYS.split("|") or hw == "living_street":
        return None
    if tags.get("area") == "yes":
        return None
    if tags.get("foot") == "no" or (
        tags.get("access") in ("private", "no")
        and tags.get("foot") not in ("yes", "designated", "permissive")
    ):
        return None
    if hw == "steps":
        return "steps"
    if (
        tags.get("footway") == "crossing"
        or tags.get("path") == "crossing"
        or tags.get("cycleway") == "crossing"
    ):
        return "crossing" if hw != "cycleway" or tags.get("foot") in ("yes", "designated") else None
    if tags.get("footway") == "sidewalk" or tags.get("path") == "sidewalk":
        return "sidewalk"
    if hw in ("footway", "pedestrian", "corridor"):
        return "footway"
    if hw == "path":
        return "path"
    if hw == "cycleway" and tags.get("foot") in ("yes", "designated"):
        return "path"
    return None


def _wheelchair(tags):
    return S.pick(tags.get("wheelchair"), S.WHEELCHAIR)


def _barrier_type(v: str) -> str:
    return v if v in S.BARRIER_TYPES else "other"


def _poi_category(tags: dict[str, str]) -> str | None:
    for k in POI_KEYS:
        if tags.get(k):
            return f"{k}={tags[k]}"
    return None


def _center(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el:
        return (el["lon"], el["lat"])
    if "center" in el:
        return (el["center"]["lon"], el["center"]["lat"])
    return None


def parse(elements: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    paths, points, roads, gaz = [], [], [], []
    seen: set[tuple[str, int]] = set()
    for el in elements:
        key = (el["type"], el["id"])
        if key in seen:
            continue
        seen.add(key)
        tags = el.get("tags") or {}
        osm_ref = f"{el['type'][0]}{el['id']}"
        if el["type"] == "way" and "geometry" in el:
            geom = [(p["lon"], p["lat"]) for p in el["geometry"] if p]
            if len(geom) < 2:
                continue
            kind = path_kind(tags)
            if kind:
                paths.append(
                    {
                        "osm": osm_ref,
                        "kind": kind,
                        "name": tags.get("name"),
                        "surface": tags.get("surface"),
                        "surface_class": S.surface_class(tags.get("surface")),
                        "smoothness": S.pick(tags.get("smoothness"), S.SMOOTHNESS),
                        "width_m": S.parse_length_m(tags.get("width") or tags.get("est_width")),
                        "incline_pct": S.parse_incline_pct(tags.get("incline")),
                        "wheelchair": _wheelchair(tags),
                        "tactile": S.pick(tags.get("tactile_paving"), S.TACTILE),
                        "control": S.crossing_control(tags) if kind == "crossing" else None,
                        "kerb": S.kerb_value(tags),
                        "ramp_wheelchair": tags.get("ramp:wheelchair") if kind == "steps" else None,
                        "step_count": int(tags["step_count"])
                        if tags.get("step_count", "").isdigit()
                        else None,
                        "lit": tags.get("lit") if tags.get("lit") in ("yes", "no") else None,
                        "nodes": el.get("nodes", []),
                        "geom": geom,
                    }
                )
            elif tags.get("highway", "").removesuffix("_link") in ROAD_CLASSES:
                sw = tags.get("sidewalk")
                if not sw and any(
                    k in tags for k in ("sidewalk:both", "sidewalk:left", "sidewalk:right")
                ):
                    sw = (
                        "separate"
                        if "separate"
                        in (
                            tags.get("sidewalk:both"),
                            tags.get("sidewalk:left"),
                            tags.get("sidewalk:right"),
                        )
                        else "both"
                    )
                roads.append(
                    {
                        "osm": osm_ref,
                        "highway": tags["highway"].removesuffix("_link"),
                        "name": tags.get("name"),
                        "sidewalk": sw if sw in SIDEWALK_TAG else None,
                        "maxspeed": tags.get("maxspeed"),
                        "lanes": tags.get("lanes"),
                        "nodes": el.get("nodes", []),
                        "geom": geom,
                    }
                )
            continue
        c = _center(el)
        if c is None:
            continue
        rec: dict[str, Any] | None = None
        if el["type"] == "node" and (
            tags.get("highway") == "crossing" or tags.get("railway") == "crossing"
        ):
            rec = {
                "kind": "crossing",
                "control": S.crossing_control(tags),
                "tactile": S.pick(tags.get("tactile_paving"), S.TACTILE),
                "kerb": S.kerb_value(tags),
                "island": tags.get("crossing:island") == "yes" or tags.get("crossing") == "island",
                "railway": tags.get("railway") == "crossing",
            }
        elif el["type"] == "node" and S.kerb_value(tags):
            rec = {
                "kind": "kerb",
                "kerb": S.kerb_value(tags),
                "kerb_height_m": S.parse_kerb_height_m(tags.get("kerb:height")),
                "tactile": S.pick(tags.get("tactile_paving"), S.TACTILE),
            }
        elif el["type"] == "node" and tags.get("barrier") and tags["barrier"] not in _SKIP_BARRIERS:
            rec = {
                "kind": "barrier",
                "barrier": _barrier_type(tags["barrier"]),
                "wheelchair": _wheelchair(tags),
                "maxwidth_m": S.parse_length_m(
                    tags.get("maxwidth:physical") or tags.get("maxwidth")
                ),
            }
        elif el["type"] == "node" and tags.get("highway") == "elevator":
            rec = {"kind": "elevator", "wheelchair": _wheelchair(tags), "name": tags.get("name")}
        elif tags.get("place") and tags.get("name"):
            gaz.append(
                {
                    "kind": "place",
                    "name": tags["name"],
                    "lon": c[0],
                    "lat": c[1],
                    "detail": tags["place"],
                }
            )
            continue
        elif tags.get("addr:housenumber") and tags.get("addr:street"):
            gaz.append(
                {
                    "kind": "address",
                    "name": f"{tags['addr:street']} {tags['addr:housenumber']}",
                    "lon": c[0],
                    "lat": c[1],
                    "detail": tags.get("addr:postcode") or tags.get("addr:city"),
                }
            )
            if not (_poi_category(tags) and tags.get("name")):
                continue
        if rec is None and (_poi_category(tags) or tags.get("wheelchair")):
            name = tags.get("name")
            if not name and not tags.get("wheelchair"):
                continue
            rec = {
                "kind": "place",
                "name": name,
                "category": _poi_category(tags) or tags.get("building"),
                "wheelchair": _wheelchair(tags),
            }
            if name:
                gaz.append(
                    {
                        "kind": "poi",
                        "name": name,
                        "lon": c[0],
                        "lat": c[1],
                        "detail": rec["category"],
                    }
                )
        if rec is not None:
            rec["osm"] = osm_ref
            rec["id"] = el["id"] if el["type"] == "node" else None
            rec["lon"], rec["lat"] = c
            points.append(rec)
    return {"paths": paths, "points": points, "roads": roads, "gazetteer": gaz}


# --------------------------------------------------------------------------- derived: crossings


def local_xy(lon: np.ndarray, lat: np.ndarray, lat0: float) -> np.ndarray:
    """Equirectangular projection to metres around ``lat0`` (adequate for < 10 km)."""
    r = 6_371_008.8
    return np.c_[np.radians(lon) * r * np.cos(np.radians(lat0)), np.radians(lat) * r]


def kerb_status(values: list[str]) -> str:
    """Combine kerb values found around one crossing.

    Any raised/rolled kerb makes the crossing ``raised`` (a single step blocks the
    crossing). All-known step-free values give ``step_free``. Kerbs of unknown type
    give ``kerb_type_unknown``; no kerb evidence at all is ``undocumented``.

    >>> kerb_status([]), kerb_status(["lowered", "flush"]), kerb_status(["lowered", "raised"]), kerb_status(["lowered", "yes"])
    ('undocumented', 'step_free', 'raised', 'kerb_type_unknown')
    """
    if not values:
        return "undocumented"
    flags = [S.KERB_STEP_FREE.get(v) for v in values]
    if any(f is False for f in flags):
        return "raised"
    if all(f is True for f in flags):
        return "step_free"
    return "kerb_type_unknown"


def entrance_query(region: Region) -> str:
    """Building entrances, fetched separately so the main query (and its cache) stays unchanged.

    ``out body`` is required: ``out tags`` omits node coordinates.

    >>> "out body" in entrance_query(__import__("accessmap.regions").regions.REGIONS[0])
    True
    """
    return f"[out:json][timeout:120][bbox:{region.overpass_bbox()}];node[entrance];out body qt;"


def fetch_entrances(region: Region, *, refresh: bool = False) -> list[dict[str, Any]]:
    q = entrance_query(region)
    body = fetch_json(
        "osm", OVERPASS, data={"data": q}, mirrors=MIRRORS, refresh=refresh, timeout=180
    )
    return body["elements"]


def parse_entrances(elements: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Entrance nodes with their accessibility tags.

    Step-free when tagged wheelchair=yes/designated or step_count=0; not step-free when
    wheelchair=no or step_count>0; otherwise unknown.

    >>> e = parse_entrances([{"type": "node", "id": 1, "lon": 0, "lat": 0, "tags": {"entrance": "main", "step_count": "2"}}])[0]
    >>> e["entrance"], e["step_count"], e["step_free"]
    ('main', 2, False)
    >>> parse_entrances([{"type": "node", "id": 2, "lon": 0, "lat": 0, "tags": {"entrance": "yes", "wheelchair": "yes"}}])[0]["step_free"]
    True
    """
    out = []
    for el in elements:
        if el.get("type") != "node" or "lat" not in el:
            continue
        t = el.get("tags") or {}
        if not t.get("entrance") or t.get("access") in ("private", "no"):
            continue
        steps = int(t["step_count"]) if t.get("step_count", "").isdigit() else None
        wc = S.pick(t.get("wheelchair"), S.WHEELCHAIR)
        if wc in ("yes", "designated") or steps == 0:
            step_free = True
        elif wc == "no" or (steps is not None and steps > 0):
            step_free = False
        else:
            step_free = None
        out.append(
            {
                "kind": "entrance",
                "osm": f"n{el['id']}",
                "id": el["id"],
                "lon": el["lon"],
                "lat": el["lat"],
                "entrance": t["entrance"] if t["entrance"] in S.ENTRANCE_TYPES else "other",
                "wheelchair": wc,
                "step_count": steps,
                "step_free": step_free,
                "door": t.get("door"),
                "automatic_door": t.get("automatic_door")
                if t.get("automatic_door") not in (None, "")
                else None,
                "door_width_m": S.parse_length_m(t.get("door:width") or t.get("width")),
                "name": t.get("name") or t.get("ref"),
            }
        )
    return out


def crossing_units(parsed: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """One record per pedestrian crossing, with all kerb evidence combined.

    A unit is a ``highway=crossing`` node (with every crossing way passing through
    it) or a crossing way that has no crossing node. Kerb evidence, in order of
    specificity: ``kerb=*`` on the node or way; kerb-tagged nodes that are part of
    the crossing way; otherwise kerb nodes within ``NEARBY_KERB_M`` metres.
    """
    from scipy.spatial import cKDTree

    pts = parsed["points"]
    kerb_by_node = {p["id"]: p for p in pts if p["kind"] == "kerb" and p.get("id") is not None}
    crossing_nodes = [p for p in pts if p["kind"] == "crossing" and not p.get("railway")]
    ways = [p for p in parsed["paths"] if p["kind"] == "crossing"]
    ways_by_node: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for w in ways:
        for n in w["nodes"]:
            ways_by_node[n].append(w)

    kerbs = list(kerb_by_node.values())
    lat0 = float(np.mean([p["lat"] for p in pts])) if pts else 0.0
    tree = (
        cKDTree(
            local_xy(np.array([k["lon"] for k in kerbs]), np.array([k["lat"] for k in kerbs]), lat0)
        )
        if kerbs
        else None
    )

    def nearby(lon: float, lat: float) -> list[str]:
        if tree is None:
            return []
        idx = tree.query_ball_point(
            local_xy(np.array([lon]), np.array([lat]), lat0)[0], NEARBY_KERB_M
        )
        return [kerbs[i]["kerb"] for i in idx]

    units, used_ways = [], set()
    for c in crossing_nodes:
        attached = ways_by_node.get(c["id"], [])
        used_ways.update(w["osm"] for w in attached)
        units.append(_unit(c["lon"], c["lat"], c, attached, kerb_by_node, nearby, ref=c["osm"]))
    for w in ways:
        if w["osm"] in used_ways:
            continue
        mid = w["geom"][len(w["geom"]) // 2]
        units.append(_unit(mid[0], mid[1], None, [w], kerb_by_node, nearby, ref=w["osm"]))
    return units


def _unit(lon, lat, node, ways, kerb_by_node, nearby, *, ref):
    values, source = [], None
    for src in [node, *ways]:
        if src and src.get("kerb"):
            values.append(src["kerb"])
            source = "tagged"
    for w in ways:
        for n in w["nodes"]:
            if n in kerb_by_node:
                values.append(kerb_by_node[n]["kerb"])
                source = source or "way_nodes"
    if not values:
        values = nearby(lon, lat)
        source = "nearby" if values else None
    tactile = next((s.get("tactile") for s in [node, *ways] if s and s.get("tactile")), None)
    control = next((s.get("control") for s in [node, *ways] if s and s.get("control")), None)
    return {
        "osm": ref,
        "lon": lon,
        "lat": lat,
        "control": control,
        "tactile": tactile,
        "island": bool(node and node.get("island")),
        "kerbs": values,
        "kerb_status": kerb_status(values),
        "kerb_source": source,
        "has_way": bool(ways),
    }
