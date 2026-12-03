"""Municipal asset inventories served from ArcGIS REST endpoints.

* Seattle (SDOT): curb ramps (incl. corners recorded as having *no* ramp) and
  sidewalks with condition, width, surface and cross-slope. Seattle Open Data;
  public domain dedication per the city's open data policy.
* Washington, DC (DC GIS): ADA curb-ramp points with condition (incl. "Missing"
  and "Non-Compliant"), inspected 2016. CC BY 4.0 via opendata.dc.gov.
* Columbus, OH (City of Columbus GIS, "Central Ohio Sidewalks"): sidewalk segments
  with condition, surface and width class, plus segments recorded as missing
  sidewalk. Digitised for MORPC by TranSystems; CC0 1.0 per the city's item page.

Inventories are authoritative for *what the city recorded at assessment time*;
assessment dates are kept and shown because conditions change.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from accessmap import schema as S
from accessmap.regions import Region
from accessmap.sources.net import fetch_json

SDOT = "https://services.arcgis.com/ZOyb2t4B0UYuYNYH/ArcGIS/rest/services"
SDOT_RAMPS = f"{SDOT}/Curb_Ramps_CDL/FeatureServer/0/query"
SDOT_SIDEWALKS = f"{SDOT}/Sidewalks_CDL/FeatureServer/0/query"
DC_RAMPS = "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Transportation_ADA_WebMercator/MapServer/3/query"

# Appended values keep the indices of earlier layer files stable.
CONDITIONS = ["excellent", "good", "fair", "poor", "very_poor", "non_compliant", "very_good"]
RAMP_PRESENCE = ["present", "missing"]
_SDOT_SURFACE = {
    "PCC": "concrete",
    "AC": "asphalt",
    "AC/PCC": "asphalt",
    "BR": "bricks",
    "PVCC": "concrete",
    "UIMPRV": "unpaved",
}
_SDOT_SURFACE_CLASS = {
    "concrete": "smooth",
    "asphalt": "smooth",
    "bricks": "paving_stones",
    "unpaved": "unpaved",
}


def query_bbox(
    namespace: str, url: str, region: Region, *, page: int = 2000, out_fields: str = "*"
) -> list[dict[str, Any]]:
    """All features intersecting the region's bbox, paging with resultOffset."""
    feats: list[dict[str, Any]] = []
    offset = 0
    while True:
        params = {
            "where": "1=1",
            "geometry": region.lonlat_bbox(),
            "geometryType": "esriGeometryEnvelope",
            "inSR": 4326,
            "spatialRel": "esriSpatialRelIntersects",
            "outSR": 4326,
            "outFields": out_fields,
            "orderByFields": "OBJECTID",
            "resultOffset": offset,
            "resultRecordCount": page,
            "f": "geojson",
        }
        body = fetch_json(namespace, url, params=params)
        batch = body.get("features", [])
        feats.extend(batch)
        more = body.get("exceededTransferLimit") or (body.get("properties") or {}).get(
            "exceededTransferLimit"
        )
        if not batch or not more:
            return feats
        offset += len(batch)


def _date(ms: Any) -> str | None:
    try:
        v = int(ms)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    return dt.datetime.fromtimestamp(v / 1000, tz=dt.UTC).date().isoformat()


def _blank(v: Any) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _inches_to_m(v: Any, lo: float = 6, hi: float = 400) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return round(x * 0.0254, 2) if lo <= x <= hi else None


def sdot_ramps(region: Region) -> list[dict[str, Any]]:
    out = []
    for f in query_bbox("sdot", SDOT_RAMPS, region):
        p, g = f["properties"], f.get("geometry")
        no_ramp = p.get("CATEGORY") == "NORAMP"
        # A NORAMP corner has no installed asset, so its status is blank (or PLANNED when a
        # ramp is programmed). Ramps must be in service; removed/planned ramps are not on the ground.
        if not g or (no_ramp and p.get("CURRENT_STATUS") == "REMOVED"):
            continue
        if not no_ramp and p.get("CURRENT_STATUS") not in ("INSVC", "PLNRECON"):
            continue
        cond = (p.get("CONDITION") or "").strip().lower() or None
        out.append(
            {
                "id": p.get("UNITID"),
                "lon": g["coordinates"][0],
                "lat": g["coordinates"][1],
                "presence": "missing" if no_ramp else "present",
                "condition": cond if cond in CONDITIONS else None,
                "tactile": {"Y": "yes", "N": "no"}.get(p.get("DETWARN_EXISTS")),
                "width_m": _inches_to_m(p.get("RAMP_WIDTH"), lo=12, hi=200),
                "style": None if _blank(p.get("STYLE")) else p["STYLE"].strip(),
                "assessed": _date(p.get("ASSESSMENT_DATE")) or _date(p.get("VERIFICATION_DATE")),
                "intersection": None
                if _blank(p.get("INT_UNITDESC"))
                else p["INT_UNITDESC"].strip().title(),
            }
        )
    return out


def sdot_sidewalks(region: Region) -> list[dict[str, Any]]:
    out = []
    for f in query_bbox("sdot", SDOT_SIDEWALKS, region):
        p, g = f["properties"], f.get("geometry")
        if not g or p.get("CURRENT_STATUS") != "INSVC":
            continue
        lines = (
            [g["coordinates"]]
            if g["type"] == "LineString"
            else g["coordinates"]
            if g["type"] == "MultiLineString"
            else []
        )
        cond = (p.get("CONDITION") or "").strip().lower().replace("-", "_") or None
        surface = _SDOT_SURFACE.get((p.get("SURFTYPE") or "").strip())
        try:
            cross = float(p.get("PRIMARYCROSSSLOPE"))
            cross = round(cross, 1) if 0 < cross < 30 else None
        except (TypeError, ValueError):
            cross = None
        for line in lines:
            if len(line) < 2:
                continue
            out.append(
                {
                    "id": p.get("UNITID"),
                    "condition": cond if cond in CONDITIONS else None,
                    "width_m": _inches_to_m(p.get("SW_WIDTH"), lo=12, hi=400),
                    "surface": surface,
                    "surface_class": _SDOT_SURFACE_CLASS.get(surface) if surface else None,
                    "cross_slope_pct": cross,
                    "incomplete": p.get("SWINCOMPLETEYN") == "Y",
                    "assessed": _date(p.get("CONDITION_ASSESSMENT_DATE")),
                    "description": None
                    if _blank(p.get("UNITDESC"))
                    else p["UNITDESC"].strip().title(),
                    "geom": [(c[0], c[1]) for c in line],
                }
            )
    return out


NYC_RAMPS = "https://data.cityofnewyork.us/resource/ufzp-rrqu.json"


def _dws_tactile(dws: str) -> str | None:
    """Detectable warning surface present? 'missing' means no; any condition means yes.

    >>> _dws_tactile("missing"), _dws_tactile("good condition"), _dws_tactile("off ramp-defective"), _dws_tactile("")
    ('no', 'yes', 'yes', None)
    """
    if not dws:
        return None
    return "no" if dws == "missing" else "yes"


def _num(v: Any, lo: float, hi: float) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if lo <= x <= hi else None


def nyc_ramps(region: Region) -> list[dict[str, Any]]:
    """NYC DOT "Pedestrian Ramp Locations": measured from Cyclomedia street imagery.

    Slopes are percent, widths and curb reveal in inches (converted here). NYC DOT
    states that these measurements are not an ADA compliance finding.
    """
    w, s, e, n = region.bbox
    rows = fetch_json(
        "nycdot",
        NYC_RAMPS,
        params={
            "$limit": 50000,
            "$where": f"within_box(the_geom,{n},{w},{s},{e})",
            "$order": "rampid",
        },
    )
    out = []
    for p in rows:
        g = p.get("the_geom") or {}
        if g.get("type") != "Point":
            continue
        dws = (p.get("dws_conditions") or "").strip().lower()
        lip_in = _num(p.get("curb_reveal"), -5, 20)
        width_in = _num(p.get("ramp_width"), 12, 300)
        out.append(
            {
                "id": p.get("rampid"),
                "lon": g["coordinates"][0],
                "lat": g["coordinates"][1],
                "presence": "present",
                "condition": None,
                "tactile": _dws_tactile(dws),
                "dws": dws or None,
                "width_m": round(width_in * 0.0254, 2) if width_in is not None else None,
                "running_slope_pct": _num(p.get("ramp_running_slope_total"), -40, 40),
                "cross_slope_pct": _num(p.get("ramp_cross_slope"), -40, 40),
                "lip_cm": round(abs(lip_in) * 2.54, 1) if lip_in is not None else None,
                "ponding": {"yes": True, "no": False}.get((p.get("ponding") or "").strip().lower()),
                "style": None,
                "assessed": (p.get("geocyclora") or "")[:10] or None,
                "intersection": " & ".join(
                    x.title() for x in (p.get("stname1"), p.get("stname2")) if x
                )
                or None,
            }
        )
    return out


COLUMBUS_SIDEWALKS = (
    "https://maps2.columbus.gov/arcgis/rest/services/Schemas/RegionalLayers/MapServer/3/query"
)
# Coded values of the layer's domains (SI_Condition, SI_PavementSurfaceType_1, SI_Width_1);
# a few records carry the full word instead of the code.
_COLUMBUS_CONDITION = {
    "E": "excellent",
    "EXCELLENT": "excellent",
    "VG": "very_good",
    "VERY GOOD": "very_good",
    "G": "good",
    "GOOD": "good",
    "F": "fair",
    "FAIR": "fair",
    "P": "poor",
    "POOR": "poor",
    "VP": "very_poor",
    "VERY POOR": "very_poor",
}
_COLUMBUS_SURFACE = {
    "CON": "concrete",
    "ASP": "asphalt",
    "CS": "chipseal",
    "GRA": "gravel",
    "BRI": "bricks",
    "COB": "cobblestone",
}
_COLUMBUS_WIDTH = {"3": "under 4 ft", "4": "4 ft", "5": "5-7 ft", "8": "8 ft or more"}


def _columbus_width(code: Any) -> str | None:
    """Width class from the layer's SI_Width_1 domain (a few records hold free text in feet).

    >>> _columbus_width("5"), _columbus_width("8"), _columbus_width(">10'"), _columbus_width("6'")
    ('5-7 ft', '8 ft or more', 'over 10 ft', '6 ft')
    >>> _columbus_width("UNK"), _columbus_width("0"), _columbus_width(None)
    (None, None, None)
    """
    if _blank(code):
        return None
    c = str(code).strip()
    if c in _COLUMBUS_WIDTH:
        return _COLUMBUS_WIDTH[c]
    over, feet = c.startswith(">"), c.lstrip(">").rstrip("'")
    if feet.isdigit() and int(feet) > 0:
        return f"over {feet} ft" if over else f"{feet} ft"
    return None


def columbus_sidewalk_record(p: dict[str, Any]) -> dict[str, Any] | None:
    """Normalise one Columbus sidewalk-inventory segment; None unless it is an existing sidewalk.

    The layer also holds crosswalk lines, worn paths and segments recorded as *missing*
    sidewalk; only active segments with STATUS ``S`` (sidewalk) and TYPE ``Sidewalk`` are
    kept. Width is recorded as a class, so it goes into the description and ``width_m`` stays
    empty (ACT_WIDTH has no documented unit and contradicts the class on some records).

    >>> r = columbus_sidewalk_record({"STATUS": "S", "TYPE": "Sidewalk", "CONDITION": "G",
    ...     "SURFTYPE": "BRI", "WIDTH": "5", "ROADNAME": "E TOWN ST", "AssetID": "SW-1",
    ...     "StatusLifeCycle": "Active", "ACT_WIDTH": None})
    >>> r["condition"], r["surface"], r["surface_class"], r["width_m"], r["description"], r["id"]
    ('good', 'bricks', 'paving_stones', None, 'E Town St (width 5-7 ft)', 'SW-1')
    >>> columbus_sidewalk_record({"STATUS": "X", "TYPE": "Missing Sidewalk"}) is None
    True
    >>> columbus_sidewalk_record({"STATUS": "S", "TYPE": "Sidewalk", "StatusLifeCycle": "Retired"}) is None
    True
    """
    if p.get("STATUS") != "S" or p.get("TYPE") != "Sidewalk":
        return None
    if p.get("StatusLifeCycle") not in (None, "Active"):
        return None
    cond = _COLUMBUS_CONDITION.get((p.get("CONDITION") or "").strip().upper())
    surface = _COLUMBUS_SURFACE.get((p.get("SURFTYPE") or "").strip().upper())
    width = _columbus_width(p.get("WIDTH"))
    road = None if _blank(p.get("ROADNAME")) else p["ROADNAME"].strip().title()
    desc = " ".join(x for x in (road, f"(width {width})" if width else None) if x) or None
    return {
        "id": p.get("AssetID") or p.get("FACILITYID"),
        "condition": cond if cond in CONDITIONS else None,
        "width_m": None,
        "surface": surface,
        "surface_class": S.surface_class(surface) if surface else None,
        "cross_slope_pct": None,
        "incomplete": None,
        # The layer has no condition-assessment date (LASTUPDATE is a 2026 bulk edit).
        "assessed": None,
        "description": desc,
    }


def columbus_sidewalks(region: Region) -> list[dict[str, Any]]:
    """City of Columbus sidewalk inventory ("Central Ohio Sidewalks"; CC0 1.0).

    Digitised for MORPC by TranSystems from imagery for planning; the publisher states that
    segments were not field-verified.
    """
    out = []
    for f in query_bbox("columbusgis", COLUMBUS_SIDEWALKS, region):
        p, g = f["properties"], f.get("geometry")
        rec = columbus_sidewalk_record(p) if g else None
        if rec is None:
            continue
        for line in _lines(g):
            if len(line) >= 2:
                out.append({**rec, "geom": [(c[0], c[1]) for c in line]})
    return out


def columbus_missing_sidewalks(region: Region) -> list[dict[str, Any]]:
    """Segments the Columbus inventory records as *no* sidewalk (for cross-checks only)."""
    out = []
    for f in query_bbox("columbusgis", COLUMBUS_SIDEWALKS, region):
        p, g = f["properties"], f.get("geometry")
        if not g or p.get("TYPE") not in ("Missing Sidewalk", "No Sidewalk", "Sidewalk Gap"):
            continue
        if p.get("StatusLifeCycle") not in (None, "Active"):
            continue
        for line in _lines(g):
            if len(line) >= 2:
                out.append(
                    {
                        "id": p.get("AssetID") or p.get("FACILITYID"),
                        "type": p["TYPE"],
                        "geom": [(c[0], c[1]) for c in line],
                    }
                )
    return out


def _lines(g: dict[str, Any]) -> list[list[list[float]]]:
    if g["type"] == "LineString":
        return [g["coordinates"]]
    if g["type"] == "MultiLineString":
        return g["coordinates"]
    return []


def dc_ramps(region: Region) -> list[dict[str, Any]]:
    out = []
    for f in query_bbox("dcgis", DC_RAMPS, region, page=1000):
        p, g = f["properties"], f.get("geometry")
        if not g:
            continue
        raw = (p.get("CONDITION") or "").strip().lower().replace("-", "_")
        out.append(
            {
                "id": p.get("GIS_ID"),
                "lon": g["coordinates"][0],
                "lat": g["coordinates"][1],
                "presence": "missing" if raw == "missing" else "present",
                "condition": raw if raw in CONDITIONS else None,
                "tactile": None,
                "width_m": None,
                "style": None,
                "assessed": str(p["YEAR_INSPECTED"]) if p.get("YEAR_INSPECTED") else None,
                "intersection": None,
            }
        )
    return out
