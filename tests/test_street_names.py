"""Derived street names for sidewalks and crossings (offline, synthetic)."""

import json
import math

from accessmap import graph as G
from accessmap import street_names as SN

LON, LAT = 4.9, 52.37
KX = 111_320.0 * math.cos(math.radians(LAT))
KY = 110_574.0


def ll(x, y):
    """Lon/lat of a point x metres east and y metres north of (LON, LAT)."""
    return (LON + x / KX, LAT + y / KY)


def line(*pts):
    return [ll(x, y) for x, y in pts]


# "Main St" runs east-west along y = 0; "Cross Ave" runs north-south along x = 200.
STREETS = [
    ("Main St", line((-150, 0), (0, 0), (150, 0))),
    ("Cross Ave", line((200, -150), (200, 150))),
]


def run(edges):
    lines = [e[0] for e in edges]
    kinds = [e[1] for e in edges]
    names = [e[2] if len(e) > 2 else None for e in edges]
    return SN.assign(lines, kinds, names, STREETS)


def test_parallel_street_in_range_gives_its_name():
    (m,) = run([(line((-30, 8), (30, 8)), "sidewalk")])
    assert m is not None and m.name == "Main St"
    assert abs(m.distance_m - 8) < 0.1 and m.angle_deg < 1


def test_slightly_skewed_sidewalk_and_other_along_kinds():
    # ~11 degrees off parallel, footway / steps / street_sidewalk behave like sidewalks
    out = run(
        [
            (line((-30, 5), (30, 17)), "footway"),
            (line((-10, -12), (10, -12)), "steps"),
            (line((-40, 15), (40, 15)), "street_sidewalk"),
        ]
    )
    assert [m.name if m else None for m in out] == ["Main St"] * 3


def test_far_or_perpendicular_street_is_not_used():
    out = run(
        [
            (line((-30, 30), (30, 30)), "sidewalk"),  # parallel but 30 m away
            (line((50, 2), (50, 20)), "sidewalk"),  # within 20 m but perpendicular
            (line((-30, 5), (30, 45)), "path"),  # 34 degrees off, midpoint 25 m away
            (line((-30, 2), (30, 30)), "path"),  # 25 degrees off but midpoint 16 m: ok
        ]
    )
    assert [m.name if m else None for m in out] == [None, None, None, "Main St"]


def test_existing_osm_name_is_never_overwritten():
    out = run([(line((-30, 8), (30, 8)), "sidewalk", "Own Name")])
    assert out == [None]


def test_kinds_outside_the_rule_are_left_alone():
    out = run([(line((-30, 8), (30, 8)), "street_unknown")])
    assert out == [None]


def test_crossing_takes_the_street_it_crosses():
    out = run(
        [
            (line((-50, -8), (-50, 8)), "crossing"),  # crosses Main St
            (line((190, 50), (210, 50)), "crossing"),  # crosses Cross Ave
        ]
    )
    assert [m.name for m in out] == ["Main St", "Cross Ave"]
    assert all(m.intersects and m.angle_deg > 80 for m in out)


def test_crossing_parallel_to_a_street_is_not_named_after_it():
    # Runs along Main St 5 m away without crossing it (e.g. a crossing of a side street).
    out = run([(line((-60, 5), (-48, 5)), "crossing")])
    assert out == [None]


def test_crossing_near_but_not_over_a_street():
    # Ends 3 m short of Main St, perpendicular: within 12 m of the midpoint.
    (m,) = run([(line((0, 3), (0, 15)), "crossing")])
    assert m is not None and m.name == "Main St" and not m.intersects
    # 20 m away: too far.
    assert run([(line((0, 20), (0, 30)), "crossing")]) == [None]


def test_ambiguous_between_two_streets_stays_unnamed():
    streets = [
        ("North St", line((-100, 10), (100, 10))),
        ("South St", line((-100, -10), (100, -10))),
    ]
    out = SN.assign([line((-20, 0.5), (20, 0.5))], ["sidewalk"], [None], streets)
    assert out == [None]
    out = SN.assign([line((-20, 6), (20, 6))], ["sidewalk"], [None], streets)
    assert out[0] is not None and out[0].name == "North St"


def test_graph_build_stores_street_as_vocab_index():
    def node(i, x, y):
        return i, ll(x, y)

    def way(i, nodes, coords, **tags):
        return {
            "type": "way",
            "id": i,
            "nodes": nodes,
            "geometry": [{"lon": x, "lat": y} for x, y in coords],
            "tags": tags,
        }

    p = dict(
        node(i, x, y)
        for i, x, y in [(1, -60, 8), (2, -50, 8), (3, 40, 8), (4, -50, -8), (5, 40, -8)]
    )
    p.update({10: ll(-150, 0), 11: ll(-50, 0), 12: ll(150, 0)})
    els = [
        way(1, [1, 2, 3], [p[1], p[2], p[3]], highway="footway", footway="sidewalk"),
        # The crossing shares node 11 with the road, so everything is one component.
        way(2, [2, 11, 4], [p[2], p[11], p[4]], highway="footway", footway="crossing"),
        way(3, [4, 5], [p[4], p[5]], highway="footway", footway="sidewalk", name="Own Name"),
        way(4, [10, 11, 12], [p[10], p[11], p[12]], highway="residential", name="Main St"),
    ]
    gj, stats = G.build(els, (LON - 0.01, LAT - 0.01, LON + 0.01, LAT + 0.01))
    gj = json.loads(json.dumps(gj))
    e, vocab = gj["edges"], gj["vocab"]["street"]
    assert vocab == ["Main St"]
    by_osm = {}
    for i, o in enumerate(e["osm"]):
        by_osm.setdefault(o, []).append(i)
    assert all(vocab[e["street"][i]] == "Main St" for i in by_osm["w1"])
    assert [vocab[e["street"][i]] for i in by_osm["w2"]] == ["Main St", "Main St"]
    # OSM name kept, no derived street
    assert [(e["name"][i], e["street"][i]) for i in by_osm["w3"]] == [("Own Name", -1)]
    # The road itself has its OSM name; street stays -1
    assert all(e["street"][i] == -1 and e["name"][i] == "Main St" for i in by_osm["w4"])
    assert len(stats["street_matches"]) == len(e["a"])
