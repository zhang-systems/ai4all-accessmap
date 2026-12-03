"""Common data model for accessibility observations from different sources.

Every source (OpenStreetMap, municipal inventories, Project Sidewalk crowd
audits, the Amsterdam PMR survey) is normalised into the same vocabularies so
that the map, the coverage metrics and the experiments can treat them uniformly,
while each source keeps its own file and licence.

Missing information is never converted into a value. An attribute that a source
does not record is ``None`` / absent, and is shown as *unknown*.
"""

from __future__ import annotations

import math
import re
from typing import Any

# How the value came to exist. Shown next to every attribute in the UI.
EVIDENCE = {
    "documented": "Mapped by OpenStreetMap volunteers; not independently verified.",
    "measured": "Recorded by a municipal field survey.",
    "inventory": "Recorded in a municipal asset inventory (with an assessment date where available).",
    "crowd_audit": "Labelled by Project Sidewalk volunteers from street-level imagery; validation counts shown.",
    "derived": "Calculated by AccessMap from documented geometry or tags.",
    "estimated": "Predicted by an AccessMap model; a probability, not an observation.",
}

PATH_KINDS = ["sidewalk", "crossing", "footway", "steps", "path"]
POINT_KINDS = ["crossing", "kerb", "barrier", "elevator", "place", "entrance"]
ENTRANCE_TYPES = [
    "main",
    "yes",
    "service",
    "shop",
    "home",
    "staircase",
    "emergency",
    "exit",
    "other",
]

SURFACE_CLASSES = ["smooth", "paving_stones", "sett_cobble", "unpaved", "other"]
_SURFACE_CLASS = {
    **dict.fromkeys(
        [
            "asphalt",
            "concrete",
            "concrete:plates",
            "concrete:lanes",
            "paved",
            "metal",
            "rubber",
            "tartan",
            "chipseal",
        ],
        "smooth",
    ),
    **dict.fromkeys(
        [
            "paving_stones",
            "paving_stones:30",
            "paving_stones:lanes",
            "bricks",
            "brick",
            "clay",
            "grass_paver",
        ],
        "paving_stones",
    ),
    **dict.fromkeys(
        ["sett", "cobblestone", "unhewn_cobblestone", "cobblestone:flattened"], "sett_cobble"
    ),
    **dict.fromkeys(
        [
            "unpaved",
            "gravel",
            "fine_gravel",
            "compacted",
            "dirt",
            "earth",
            "ground",
            "grass",
            "sand",
            "mud",
            "pebblestone",
            "woodchips",
            "rock",
        ],
        "unpaved",
    ),
}

SMOOTHNESS = [
    "excellent",
    "good",
    "intermediate",
    "bad",
    "very_bad",
    "horrible",
    "very_horrible",
    "impassable",
]
WHEELCHAIR = ["yes", "designated", "limited", "no"]
TACTILE = ["yes", "no", "incorrect"]
CROSSING_CONTROL = ["traffic_signals", "marked", "unmarked"]
_CROSSING_CONTROL = {
    "traffic_signals": "traffic_signals",
    "uncontrolled": "marked",
    "marked": "marked",
    "zebra": "marked",
    "unmarked": "unmarked",
    "no": "unmarked",
}
KERB = ["flush", "lowered", "no", "rolled", "raised", "yes"]
# Step-free per the OSM wiki's implied wheelchair access; "yes" means a kerb of unknown type.
KERB_STEP_FREE = {
    "flush": True,
    "lowered": True,
    "no": True,
    "rolled": False,
    "raised": False,
    "yes": None,
}
# Status of a crossing unit after combining all its kerb evidence (see osm.crossing_units).
CROSSING_KERB_STATUS = ["step_free", "raised", "kerb_type_unknown", "undocumented"]
BARRIER_TYPES = [
    "bollard",
    "gate",
    "lift_gate",
    "swing_gate",
    "kissing_gate",
    "stile",
    "turnstile",
    "cycle_barrier",
    "block",
    "chain",
    "step",
    "entrance",
    "other",
]

_NUM = r"[-+]?\d+(?:[.,]\d+)?"


def _num(s: str) -> float:
    return float(s.replace(",", "."))


def surface_class(surface: str | None) -> str | None:
    """Group raw OSM ``surface`` values.

    >>> surface_class("asphalt"), surface_class("sett"), surface_class("woodchips"), surface_class(None)
    ('smooth', 'sett_cobble', 'unpaved', None)
    >>> surface_class("wood")
    'other'
    """
    if not surface:
        return None
    return _SURFACE_CLASS.get(surface.strip().lower(), "other")


def parse_length_m(value: str | None, *, lo: float = 0.1, hi: float = 30.0) -> float | None:
    """Parse an OSM length (``width``, ``maxwidth``) to metres; None if unparseable or implausible.

    >>> [parse_length_m(v) for v in ["1.5", "1,5 m", "150 cm", "5'", "5'6\\"", "4 ft", "wide", "0"]]
    [1.5, 1.5, 1.5, 1.524, 1.676, 1.219, None, None]
    """
    if value is None:
        return None
    v = value.strip().lower().replace(" ", "")
    m = re.fullmatch(r"(\d+(?:\.\d+)?)'(?:(\d+(?:\.\d+)?)\")?", v)
    if m:
        out = float(m.group(1)) * 0.3048 + (float(m.group(2)) * 0.0254 if m.group(2) else 0.0)
    elif m := re.fullmatch(rf"({_NUM})(m|cm|mm|ft|feet|in|\")?", v):
        n, unit = _num(m.group(1)), m.group(2) or "m"
        out = (
            n
            * {
                "m": 1,
                "cm": 0.01,
                "mm": 0.001,
                "ft": 0.3048,
                "feet": 0.3048,
                "in": 0.0254,
                '"': 0.0254,
            }[unit]
        )
    else:
        return None
    return round(out, 3) if lo <= out <= hi else None


def parse_kerb_height_m(value: str | None) -> float | None:
    """Parse ``kerb:height``. Unitless values are metres per the wiki; unitless values
    above 0.5 are ambiguous (often centimetres) and rejected rather than guessed.

    >>> [parse_kerb_height_m(v) for v in ["0.03", "3 cm", "6\\"", "4", "0", "high"]]
    [0.03, 0.03, 0.152, None, 0.0, None]
    """
    if value is None:
        return None
    v = value.strip().lower().replace(" ", "")
    m = re.fullmatch(rf"({_NUM})(m|cm|mm|in|\")?", v)
    if not m:
        return None
    n, unit = _num(m.group(1)), m.group(2)
    if unit is None and n > 0.5:
        return None
    out = n * {None: 1, "m": 1, "cm": 0.01, "mm": 0.001, "in": 0.0254, '"': 0.0254}[unit]
    return round(out, 3) if 0 <= out <= 0.5 else None


def parse_incline_pct(value: str | None) -> float | None:
    """Parse ``incline`` to percent grade. Direction-only values (up/down/yes) give None.

    >>> [parse_incline_pct(v) for v in ["5%", "-8 %", "10°", "up", "0.05", "steep"]]
    [5.0, -8.0, 17.6, None, None, None]
    """
    if value is None:
        return None
    v = value.strip().lower().replace(" ", "")
    if m := re.fullmatch(rf"({_NUM})%", v):
        out = _num(m.group(1))
    elif m := re.fullmatch(rf"({_NUM})(°|deg)", v):
        out = math.tan(math.radians(_num(m.group(1)))) * 100
    else:
        return None
    return round(out, 1) if abs(out) <= 60 else None


def crossing_control(tags: dict[str, str]) -> str | None:
    """Normalise ``crossing=*`` (and ``crossing:signals``/``crossing:markings``).

    >>> crossing_control({"crossing": "uncontrolled"}), crossing_control({"crossing:markings": "zebra"})
    ('marked', 'marked')
    >>> crossing_control({"crossing:signals": "yes"}), crossing_control({"crossing:markings": "no"}), crossing_control({})
    ('traffic_signals', 'unmarked', None)
    """
    if tags.get("crossing:signals") == "yes" or tags.get("crossing") == "traffic_signals":
        return "traffic_signals"
    c = _CROSSING_CONTROL.get(tags.get("crossing", ""))
    if c:
        return c
    markings = tags.get("crossing:markings")
    if markings == "no":
        return "unmarked"
    if markings:
        return "marked"
    return None


def kerb_value(tags: dict[str, str]) -> str | None:
    """``kerb=*`` normalised; ``barrier=kerb`` without a type is a kerb of unknown type.

    >>> kerb_value({"kerb": "lowered"}), kerb_value({"barrier": "kerb"}), kerb_value({"kerb": "weird"}), kerb_value({})
    ('lowered', 'yes', 'yes', None)
    """
    k = tags.get("kerb")
    if k:
        return k if k in KERB else "yes"
    if tags.get("barrier") == "kerb":
        return "yes"
    return None


def pick(value: str | None, vocab: list[str]) -> str | None:
    """Return ``value`` if it is in ``vocab`` (case-insensitive), else None."""
    if not value:
        return None
    v = value.strip().lower()
    return v if v in vocab else None


def vocabularies() -> dict[str, Any]:
    """Everything the web app needs to decode and label layer files."""
    return {
        "evidence": EVIDENCE,
        "path_kinds": PATH_KINDS,
        "point_kinds": POINT_KINDS,
        "surface_classes": SURFACE_CLASSES,
        "smoothness": SMOOTHNESS,
        "wheelchair": WHEELCHAIR,
        "tactile": TACTILE,
        "crossing_control": CROSSING_CONTROL,
        "kerb": KERB,
        "kerb_step_free": KERB_STEP_FREE,
        "crossing_kerb_status": CROSSING_KERB_STATUS,
        "barrier_types": BARRIER_TYPES,
    }
