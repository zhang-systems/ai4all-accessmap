"""Columbus sidewalk-inventory normaliser (synthetic records; runs offline)."""

from accessmap import regions
from accessmap.sources import inventories as inv


def feature(geom_type, coords, **props):
    base = {"STATUS": "S", "TYPE": "Sidewalk", "StatusLifeCycle": "Active", "AssetID": "SW-1"}
    return {"properties": {**base, **props}, "geometry": {"type": geom_type, "coordinates": coords}}


def test_condition_vocabulary_only_grows_at_the_end():
    # Layer files store enum indices; earlier files must decode to the same values.
    assert inv.CONDITIONS[:6] == ["excellent", "good", "fair", "poor", "very_poor", "non_compliant"]
    assert "very_good" in inv.CONDITIONS


def test_record_maps_codes_and_full_words():
    r = inv.columbus_sidewalk_record(
        {"STATUS": "S", "TYPE": "Sidewalk", "CONDITION": "VG", "SURFTYPE": "CON", "WIDTH": "8"}
    )
    assert r["condition"] == "very_good"
    assert (r["surface"], r["surface_class"]) == ("concrete", "smooth")
    assert r["description"] == "(width 8 ft or more)"
    assert r["width_m"] is None and r["assessed"] is None
    full = inv.columbus_sidewalk_record({"STATUS": "S", "TYPE": "Sidewalk", "CONDITION": "Poor"})
    assert full["condition"] == "poor"
    unknown = inv.columbus_sidewalk_record(
        {"STATUS": "S", "TYPE": "Sidewalk", "CONDITION": "UNK", "SURFTYPE": "UNK", "WIDTH": "0"}
    )
    assert unknown["condition"] is None and unknown["surface"] is None
    assert unknown["description"] is None


def test_record_drops_crosswalks_missing_and_retired_segments():
    for props in (
        {"STATUS": "MC", "TYPE": "Sidewalk"},  # marked crosswalk line
        {"STATUS": "UC", "TYPE": "Sidewalk"},
        {"STATUS": "WP", "TYPE": "Sidewalk"},  # worn path
        {"STATUS": "X", "TYPE": "Missing Sidewalk"},
        {"STATUS": "S", "TYPE": "Sidewalk", "StatusLifeCycle": "Proposed"},
        {"STATUS": "S", "TYPE": "Sidewalk", "StatusLifeCycle": "Retired"},
    ):
        assert inv.columbus_sidewalk_record(props) is None, props


def test_sidewalks_split_multilines_and_keep_missing_separately(monkeypatch):
    feats = [
        feature("LineString", [[-83.0, 39.96], [-83.0, 39.961]], CONDITION="G"),
        feature(
            "MultiLineString",
            [
                [[-83.0, 39.96], [-82.999, 39.96]],
                [[-82.998, 39.96]],
                [[-82.997, 39.96], [-82.996, 39.96]],
            ],
            CONDITION="F",
        ),
        feature(
            "LineString", [[-83.0, 39.962], [-83.0, 39.963]], STATUS="X", TYPE="Missing Sidewalk"
        ),
        {"properties": {"STATUS": "S", "TYPE": "Sidewalk"}, "geometry": None},
    ]
    monkeypatch.setattr(inv, "query_bbox", lambda *a, **k: feats)
    region = regions.get("columbus-downtown")
    walks = inv.columbus_sidewalks(region)
    assert [w["condition"] for w in walks] == ["good", "fair", "fair"]  # 1-point part dropped
    assert all(len(w["geom"]) == 2 for w in walks)
    missing = inv.columbus_missing_sidewalks(region)
    assert [m["type"] for m in missing] == ["Missing Sidewalk"]


def test_columbus_region_is_registered_with_its_licence():
    from pipeline.build_regions import RAMP_INVENTORIES, SOURCES

    r = regions.get("columbus-downtown")
    assert r.project_sidewalk == "columbus" and "columbusgis" in r.sources
    assert SOURCES["columbusgis"]["licence"] == "CC0 1.0"
    assert "columbusgis" not in RAMP_INVENTORIES  # sidewalks only, no curb-ramp layer
