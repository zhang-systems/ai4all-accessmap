"""Source normalisation, crossing-unit logic, layer codec and coverage grid.

All tests use synthetic elements, so they run offline and without the HTTP cache.
"""

import json

import pytest

from accessmap import coverage as cov
from accessmap import layers as L
from accessmap import paths, regions
from accessmap.sources import osm


def node(i, lon, lat, **tags):
    return {"type": "node", "id": i, "lon": lon, "lat": lat, "tags": tags}


def way(i, nodes, coords, **tags):
    return {
        "type": "way",
        "id": i,
        "nodes": nodes,
        "geometry": [{"lon": x, "lat": y} for x, y in coords],
        "tags": tags,
    }


LON, LAT = 4.9, 52.37
D = 0.00005  # ~3.4 m in longitude, ~5.6 m in latitude


def synthetic_elements():
    return [
        # crossing node 1 on a crossing way 100 whose end nodes 2/3 are kerbs (lowered, raised)
        node(1, LON, LAT, highway="crossing", crossing="uncontrolled", tactile_paving="yes"),
        node(2, LON, LAT - D, barrier="kerb", kerb="lowered"),
        node(3, LON, LAT + D, barrier="kerb", kerb="raised"),
        way(
            100,
            [2, 1, 3],
            [(LON, LAT - D), (LON, LAT), (LON, LAT + D)],
            highway="footway",
            footway="crossing",
        ),
        # crossing node 4 with kerb tagged directly on it
        node(4, LON + 0.01, LAT, highway="crossing", kerb="flush", crossing="traffic_signals"),
        # crossing node 5, no way, a lowered kerb 5 m away -> nearby
        node(5, LON + 0.02, LAT, highway="crossing"),
        node(6, LON + 0.02 + D, LAT, kerb="lowered"),
        # crossing node 7 with no kerb evidence anywhere
        node(7, LON + 0.03, LAT, highway="crossing", crossing="unmarked"),
        # sidewalk with surface + width, a private footway (excluded), steps
        way(
            200,
            [10, 11],
            [(LON, LAT), (LON + 0.001, LAT)],
            highway="footway",
            footway="sidewalk",
            surface="sett",
            width="1,8 m",
        ),
        way(201, [12, 13], [(LON, LAT), (LON, LAT + 0.001)], highway="footway", access="private"),
        way(
            202,
            [14, 15],
            [(LON, LAT), (LON + 0.0005, LAT)],
            highway="steps",
            **{"ramp:wheelchair": "no"},
        ),
        way(
            203,
            [16, 17],
            [(LON, LAT), (LON, LAT - 0.001)],
            highway="residential",
            name="Teststraat",
            sidewalk="both",
        ),
        node(8, LON, LAT + 0.0002, barrier="bollard"),
        node(9, LON, LAT + 0.0003, amenity="cafe", name="Café Test", wheelchair="limited"),
        node(20, LON, LAT + 0.0004, **{"addr:street": "Teststraat", "addr:housenumber": "12"}),
    ]


@pytest.fixture(scope="module")
def parsed():
    return osm.parse(synthetic_elements())


def test_parse_kinds(parsed):
    assert sorted(p["kind"] for p in parsed["paths"]) == ["crossing", "sidewalk", "steps"]
    sw = next(p for p in parsed["paths"] if p["kind"] == "sidewalk")
    assert sw["surface_class"] == "sett_cobble" and sw["width_m"] == 1.8
    assert parsed["roads"][0]["sidewalk"] == "both"
    kinds = sorted(p["kind"] for p in parsed["points"])
    assert kinds == [
        "barrier",
        "crossing",
        "crossing",
        "crossing",
        "crossing",
        "kerb",
        "kerb",
        "kerb",
        "place",
    ]
    cafe = next(p for p in parsed["points"] if p["kind"] == "place")
    assert cafe["wheelchair"] == "limited"
    assert {g["kind"] for g in parsed["gazetteer"]} == {"poi", "address"}


def test_crossing_units_combine_evidence(parsed):
    units = {u["osm"]: u for u in osm.crossing_units(parsed)}
    assert len(units) == 4  # the crossing way is merged into node 1's unit
    # one raised kerb makes the whole crossing "raised", even with a lowered kerb on the other side
    assert units["n1"]["kerb_status"] == "raised" and units["n1"]["kerb_source"] == "way_nodes"
    assert units["n1"]["control"] == "marked" and units["n1"]["tactile"] == "yes"
    assert units["n4"]["kerb_status"] == "step_free" and units["n4"]["kerb_source"] == "tagged"
    assert units["n5"]["kerb_status"] == "step_free" and units["n5"]["kerb_source"] == "nearby"
    # no evidence is "undocumented" -- never assumed accessible or inaccessible
    assert units["n7"]["kerb_status"] == "undocumented" and units["n7"]["kerb_source"] is None


def test_layer_roundtrip_points_and_lines():
    fields = [
        L.enum("k", ["a", "b"]),
        L.number("w", 100),
        L.string("s"),
        L.boolean("f"),
        L.listof("t", ["x", "y"]),
    ]
    recs = [
        {"k": "b", "w": 1.234, "s": "hi", "f": True, "t": ["y", "x"], "lon": 4.9, "lat": 52.37},
        {"k": None, "w": None, "s": None, "f": None, "t": [], "lon": -122.3, "lat": 47.6},
    ]
    obj = L.encode_layer("test", recs, fields, "point", {"id": "t"})
    json.dumps(obj, allow_nan=False)
    back = L.decode_layer(obj)
    assert back[0] == {
        "k": "b",
        "w": 1.23,
        "s": "hi",
        "f": True,
        "t": ["y", "x"],
        "lon": 4.9,
        "lat": 52.37,
    }
    assert back[1]["k"] is None and back[1]["w"] is None and back[1]["f"] is None
    line = [{"k": "a", "geom": [(4.9, 52.37), (4.9000001, 52.37), (4.901, 52.371)]}]
    back = L.decode_layer(L.encode_layer("l", line, fields[:1], "line", {}))
    assert back[0]["geom"] == [
        (4.9, 52.37),
        (4.901, 52.371),
    ]  # duplicate vertex after quantisation dropped


def test_coverage_grid_counts_and_index():
    g = cov.Grid()
    g.add_point(LON, LAT, crossings=1, crossings_kerb=True)
    g.add_point(LON, LAT, crossings=1, crossings_kerb=False)
    length = g.add_line([(LON, LAT), (LON + 0.001, LAT)], path_m=True, path_surface_m=False)
    assert 60 < length < 75  # 0.001° lon at 52.37°N ≈ 68 m
    cells = g.records((LON - 0.01, LAT - 0.01, LON + 0.01, LAT + 0.01))
    t = cov.totals(cells)
    assert t["crossings"] == 2 and t["crossings_kerb"] == 1
    assert t["osm_index"] == pytest.approx((0.5 + 0.0) / 2)  # places has no denominator -> excluded


def test_regions_are_small_and_valid():
    for r in regions.REGIONS:
        w, s, e, n = r.bbox
        assert w < e and s < n
        assert (e - w) * (n - s) < 0.002, r.id  # keep curated regions to a few km²
        assert "osm" in r.sources


def test_built_index_matches_regions():
    idx = paths.WEB_DATA / "regions" / "index.json"
    if not idx.exists():
        pytest.skip("regions not built")
    data = json.loads(idx.read_text(encoding="utf-8"))
    assert [r["id"] for r in data["regions"]] == [r.id for r in regions.REGIONS]
    for r in data["regions"]:
        assert r["coverage"]["crossings_kerb"] <= r["coverage"]["crossings"]
        assert all(f"{name}.json" for name in r["files"])
        for name in r["files"]:
            if name == "survey_plans":  # analysis output, not a map layer
                continue
            layer = json.loads((idx.parent / r["id"] / f"{name}.json").read_text(encoding="utf-8"))
            assert layer["format"] == L.FORMAT and layer["source"]
            assert len(next(iter(layer["columns"].values()))) == layer["count"]
