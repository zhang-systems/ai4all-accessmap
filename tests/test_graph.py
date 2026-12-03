"""Pedestrian graph construction, terrarium decoding and routing semantics (offline, synthetic)."""

import json

import numpy as np
import pytest

from accessmap import graph as G
from accessmap import paths, routing
from accessmap.elevation import decode_terrarium

LON, LAT = 4.9, 52.37
D = 0.001  # ~68 m east-west, ~111 m north-south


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


class FlatDEM:
    """Elevation rising 10 m per 0.001° of latitude (~9% grade northwards)."""

    def sample(self, lon, lat):
        return (lat - LAT) / D * 10.0


def elements():
    p = {i: (LON + (i % 10) * D, LAT + (i // 10) * D) for i in range(40)}
    return [
        # sidewalk 0-1-2 (1 shared with the crossing), crossing 1-11 with a raised kerb node 11
        way(100, [0, 1, 2], [p[0], p[1], p[2]], highway="footway", footway="sidewalk"),
        way(101, [1, 11], [p[1], p[11]], highway="footway", footway="crossing"),
        node(11, *p[11], barrier="kerb", kerb="raised"),
        # steps 2-12 without ramp; residential street 12-11 without sidewalk tag
        way(102, [2, 12], [p[2], p[12]], highway="steps"),
        way(103, [12, 11], [p[12], p[11]], highway="residential"),
        # disconnected footway far away (dropped as a small component)
        way(104, [30, 31], [p[30], p[31]], highway="footway"),
        # roads that are not walked along
        way(105, [0, 10], [p[0], p[10]], highway="residential", sidewalk="separate"),
        # turnstile on a sidewalk node in the middle of a way -> split there, barrier=1
        way(106, [2, 3, 4], [p[2], p[3], p[4]], highway="footway", footway="sidewalk"),
        node(3, *p[3], barrier="turnstile"),
    ]


@pytest.fixture(scope="module")
def built():
    gj, stats = G.build(elements(), (LON - 0.01, LAT - 0.01, LON + 0.02, LAT + 0.02), FlatDEM())
    return json.loads(json.dumps(gj)), stats


def test_split_and_components(built):
    gj, stats = built
    osm = gj["edges"]["osm"]
    assert (
        "w104" not in osm and "w105" not in osm
    )  # small component dropped; separate-sidewalk road skipped
    assert osm.count("w100") == 2  # split at shared node 1
    assert osm.count("w106") == 2  # split at the barrier node 3
    assert stats["components_before"] == 2
    assert len(gj["lines"]) == len(osm)


def test_node_and_edge_attributes(built):
    gj, _ = built
    v = gj["vocab"]
    kinds = [v["kind"][k] for k in gj["edges"]["kind"]]
    assert "street_unknown" in kinds and "steps" in kinds
    ci = kinds.index("crossing")
    assert v["edge_kerb"][gj["edges"]["kerb"][ci]] == "raised"
    assert [
        v["edge_kerb"][k]
        for k, kd in zip(gj["edges"]["kerb"], kinds, strict=True)
        if kd != "crossing"
    ] == ["none"] * (len(kinds) - 1)
    si = kinds.index("steps")
    assert gj["edges"]["ramp"][si] == -1  # untagged steps: unknown ramp
    nk = [v["node_kerb"][k] for k in gj["nodes"]["kerb"]]
    assert nk.count("raised") == 1
    assert sum(gj["nodes"]["barrier"]) == 1


def test_rise_follows_direction(built):
    gj, _ = built
    kinds = [gj["vocab"]["kind"][k] for k in gj["edges"]["kind"]]
    ci = kinds.index("crossing")  # northwards 1 -> 11: +10 m over ~111 m
    assert gj["edges"]["rise_dm"][ci] == pytest.approx(100, abs=2)


def test_terrarium_decode():
    rgb = np.array([[[128, 0, 0], [127, 255, 128], [130, 100, 64]]], dtype=np.uint8)
    assert decode_terrarium(rgb).tolist() == [[0.0, -0.5, 612.25]]


def test_profiles_and_forbidden_cases(built):
    gj, _ = built
    g = routing.Graph(gj)
    kinds = g.kind
    steps = kinds.index("steps")
    crossing = kinds.index("crossing")
    street = kinds.index("street_unknown")
    L = g.length_dm[steps] / 10
    assert routing.edge_cost(g, steps, 1, "shortest") == L
    assert routing.edge_cost(g, steps, 1, "step_free") is None
    assert routing.edge_cost(g, steps, 1, "documented") is None
    assert routing.edge_cost(g, steps, 1, "gentle") >= 3 * L
    assert routing.edge_cost(g, crossing, 1, "step_free") is None  # raised kerb on the crossing
    assert routing.edge_cost(g, street, 1, "documented") is None
    # uphill costs more than downhill for "gentle"
    assert routing.edge_cost(g, crossing, 1, "gentle") > routing.edge_cost(
        g, crossing, -1, "gentle"
    )
    raised_node = g.nkerb.index("raised")
    assert not routing.node_allowed(g, raised_node, "step_free")
    assert routing.node_allowed(g, raised_node, "shortest")


def test_dijkstra_is_deterministic_and_respects_profiles(built):
    gj, _ = built
    g = routing.Graph(gj)
    origin = routing.snap(g, LON, LAT)  # node 0
    raised = g.nkerb.index("raised")
    r = routing.shortest_path(g, origin, raised, "shortest")
    assert r is not None and r["nodes"][0] == origin and r["nodes"][-1] == raised
    assert r == routing.shortest_path(g, origin, raised, "shortest")
    assert (
        routing.shortest_path(g, origin, raised, "step_free") is None
    )  # entering a raised kerb is forbidden
    m = routing.metrics(g, r)
    assert m["length_m"] == pytest.approx(r["cost"])
    assert m["raised_kerbs"] >= 1


def test_metrics_counts_steps_and_climb(built):
    gj, _ = built
    g = routing.Graph(gj)
    steps = g.kind.index("steps")
    a, b = g.a[steps], g.b[steps]
    r = routing.shortest_path(g, a, b, "shortest")
    m = routing.metrics(g, r)
    assert m["steps_count"] == 1
    assert m["climb_m"] == pytest.approx(10, abs=0.3) or m["descent_m"] == pytest.approx(
        10, abs=0.3
    )


def test_built_graphs_match_contract():
    idx = paths.WEB_DATA / "graphs.json"
    if not idx.exists():
        pytest.skip("graphs not built")
    summary = json.loads(idx.read_text(encoding="utf-8"))
    for region_id in summary["regions"]:
        gj = json.loads(
            (paths.WEB_DATA / "regions" / region_id / "graph.json").read_text(encoding="utf-8")
        )
        assert gj["format"] == G.FORMAT and gj["region"] == region_id
        n_nodes, n_edges = len(gj["nodes"]["lon"]), len(gj["edges"]["a"])
        assert all(len(v) == n_nodes for v in gj["nodes"].values())
        assert all(len(v) == n_edges for v in gj["edges"].values()) and len(gj["lines"]) == n_edges
        assert max(gj["edges"]["a"] + gj["edges"]["b"]) < n_nodes
        assert gj["source"]["elevation"]["attribution"]


# ---------------------------------------------------------------- high-resolution elevation


class _Flat:
    def __init__(self, z):
        self.z = z

    def sample(self, lon, lat):
        return self.z


def test_grid_dem_falls_back_on_nodata_and_counts_it():
    from accessmap.elevation import GridDEM

    grid = np.full((10, 10), np.nan)
    grid[:, :5] = 7.0  # left half valid, right half nodata (e.g. a building)
    g = GridDEM(
        grid, 0.0, 10.0, 1.0, 1.0, lambda lon, lat: (lon, lat), fallback=_Flat(99.0), window_px=1
    )
    assert g.sample(1.5, 5.0) == 7.0
    assert g.sample(8.5, 5.0) == 99.0  # deep inside nodata: coarse fallback
    assert g.sample(50.0, 5.0) == 99.0  # outside the grid: coarse fallback
    assert g.counts == {"samples": 3, "primary": 1, "window": 0, "fallback": 2, "missing": 0}


def test_sampling_context_restores_graph_defaults():
    from pipeline.build_graphs import sampling

    orig_fn, orig_short = G.sample_along, G.SHORT_EDGE_M
    with sampling(5.0, 10.0):
        pts = G.sample_along([(0.0, 0.0), (0.0, 0.0002)])  # ~22 m line
        assert len(pts) == 6 and G.SHORT_EDGE_M == 10.0
    assert G.sample_along is orig_fn
    assert orig_short == G.SHORT_EDGE_M


def test_compare_grades_counts_slope_class_changes():
    from pipeline.build_graphs import compare_grades

    def gj(rises):
        return {"edges": {"a": [0, 1], "b": [1, 2], "length_dm": [1000, 1000], "rise_dm": rises}}

    out = compare_grades(gj([90, 10]), gj([40, 10]))  # 9% vs 4% on edge 0; 1% vs 1% on edge 1
    assert out["edges"] == 2 and out["slope_class_changed"] == 1
    assert out["slope_class_transitions"] == {"<5% -> <5%": 1, "<5% -> >8%": 1}


def test_buffer_median_ignores_a_single_outlier_pixel():
    from accessmap.elevation import GridDEM

    grid = np.full((11, 11), 10.0)
    grid[5, 5] = 13.0  # e.g. the top of a kerb or wall right under the OSM line
    point = GridDEM(grid, 0.0, 11.0, 1.0, 1.0, lambda lon, lat: (lon, lat))
    robust = GridDEM(
        grid, 0.0, 11.0, 1.0, 1.0, lambda lon, lat: (lon, lat), buffer_m=2.0, res_m=1.0
    )
    assert point.sample(5.5, 5.5) == 13.0
    assert robust.sample(5.5, 5.5) == 10.0


# ----------------------------------------------------------------------------- crossing connectors

M_LAT = 1 / 110_574  # one metre of latitude in degrees
M_LON = 1 / (111_320 * np.cos(np.radians(LAT)))  # one metre of longitude


def road_with_crossing(offsets_m, crossing_way=False):
    """East-west road through a crossing node (id 2) at (LON, LAT); a sidewalk at each offset."""
    els = [
        way(
            500,
            [1, 2, 3],
            [(LON - 40 * M_LON, LAT), (LON, LAT), (LON + 40 * M_LON, LAT)],
            highway="residential",
            sidewalk="separate",
        ),
        node(2, LON, LAT, highway="crossing", crossing="uncontrolled"),
    ]
    for k, dy in enumerate(offsets_m):
        a, b = 600 + 10 * k, 601 + 10 * k
        y = LAT + dy * M_LAT
        els.append(
            way(
                700 + k,
                [a, b],
                [(LON - 30 * M_LON, y), (LON + 30 * M_LON, y)],
                highway="footway",
                footway="sidewalk",
            )
        )
    if crossing_way:
        els.append(
            way(
                800,
                [600, 2, 610],
                [
                    (LON - 30 * M_LON, LAT + offsets_m[0] * M_LAT),
                    (LON, LAT),
                    (LON - 30 * M_LON, LAT + offsets_m[1] * M_LAT),
                ],
                highway="footway",
                footway="crossing",
            )
        )
    return els


def connectors_for(els):
    ways, node_tags = G.walkable_ways(els)
    return G.crossing_connectors(els, ways, node_tags)


def test_connector_joins_sidewalks_across_the_road():
    extra, stats = connectors_for(road_with_crossing([6, -6]))
    assert stats["added"] == 1 and len(extra) == 1
    c = extra[0]
    assert c.synthetic and c.kind == "crossing" and c.osm == "n2"
    assert c.kerb_status == "undocumented"  # no kerb evidence: stays unknown
    assert c.nodes[1] < 0  # does not join the road graph at the crossing node


def test_no_connector_when_both_sidewalks_are_on_one_side():
    extra, stats = connectors_for(road_with_crossing([6, 9]))
    assert extra == [] and stats["one_side_only"] == 1


def test_no_connector_when_too_long():
    # 18 m each side: within the 20 m search radius, but 36 m > 30 m in total.
    extra, stats = connectors_for(road_with_crossing([18, -18]))
    assert extra == [] and stats["too_long"] == 1


def test_no_connector_when_a_crossing_way_exists():
    extra, stats = connectors_for(road_with_crossing([6, -6], crossing_way=True))
    assert extra == [] and stats["already_connected"] == 1


def test_connector_edges_are_marked_in_the_graph():
    bbox = (LON - 0.002, LAT - 0.002, LON + 0.002, LAT + 0.002)
    gj, stats = G.build(road_with_crossing([6, -6]), bbox, FlatDEM())
    assert sum(gj["edges"]["synthetic"]) == 1
    assert stats["largest_component_share"] == 1.0
    assert stats["largest_component_share_without_connectors"] < 1.0
