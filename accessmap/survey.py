"""Where would an accessibility survey help most?

Unknown infrastructure matters most where people actually need to pass. This
module samples trips between real destinations (named places from the OSM
gazetteer), routes each one with the ``step_free`` profile (which tolerates
unknown kerbs at a cost), and records the *unknown elements* each route depends on:

* crossings whose kerbs are undocumented or of unknown type (crossing edges, grouped
  by OSM way);
* kerb nodes of unknown type;
* streets whose sidewalks are not mapped (``street_unknown`` edges, grouped by OSM way).

A greedy selection then orders survey targets: at each step it picks the target
that fully resolves the most remaining trips (a trip is *resolved* when none of
its unknown elements remain unsurveyed), breaking ties by how many trips pass
through the target. The resulting curve answers "if these k places were checked,
what share of trips would no longer depend on anything unknown?".

Resolving is not the same as passing: a surveyed crossing may turn out to have a
raised kerb. The curve measures uncertainty removed, not accessibility gained.
"""

from __future__ import annotations

import math
import random
from collections import defaultdict
from typing import Any

from accessmap import routing as R

UNKNOWN_KERB = {"undocumented", "kerb_type_unknown"}


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6_371_008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def snap_allowed(g: R.Graph, lon: float, lat: float, profile: str) -> int:
    """Nearest node the profile may enter (same rule as the web app's ``snapAllowed``)."""
    k = math.cos(math.radians(lat))
    best, best_d = -1, math.inf
    for v in range(g.n):
        if not g.adj[v] or not R.node_allowed(g, v, profile):
            continue
        d = ((g.lon[v] - lon) * k) ** 2 + (g.lat[v] - lat) ** 2
        if d < best_d:
            best, best_d = v, d
    return best


def unknown_targets(g: R.Graph, route: dict[str, Any]) -> set[str]:
    """Survey targets a route depends on, as stable string ids.

    >>> class G:  # minimal stand-in
    ...     kind = ["sidewalk", "crossing", "street_unknown"]; ekerb = ["none", "undocumented", "none"]
    ...     nkerb = ["none", "unknown_type", "none"]; data = {"edges": {"osm": ["w1", "w2", "w3"]}}
    >>> sorted(unknown_targets(G(), {"nodes": [0, 1, 2], "edges": [(0, 1), (1, 1), (2, -1)]}))
    ['crossing:w2', 'kerb:1', 'street:w3']
    """
    osm = g.data["edges"]["osm"]
    out: set[str] = set()
    for e, _ in route["edges"]:
        if g.kind[e] == "crossing" and g.ekerb[e] in UNKNOWN_KERB:
            out.add(f"crossing:{osm[e]}")
        elif g.kind[e] == "street_unknown":
            out.add(f"street:{osm[e]}")
    for v in route["nodes"]:
        if g.nkerb[v] == "unknown_type":
            out.add(f"kerb:{v}")
    return out


def sample_trips(
    places: list[dict[str, Any]], n: int, seed: int = 42, lo_m: float = 300, hi_m: float = 1500
) -> list[tuple[int, int]]:
    """Distinct place pairs whose straight-line distance is in [lo_m, hi_m]."""
    rng = random.Random(seed)
    pairs: set[tuple[int, int]] = set()
    attempts = 0
    while len(pairs) < n and attempts < n * 200:
        attempts += 1
        i, j = rng.randrange(len(places)), rng.randrange(len(places))
        if i == j:
            continue
        a, b = places[i], places[j]
        if lo_m <= _haversine_m(a["lon"], a["lat"], b["lon"], b["lat"]) <= hi_m:
            pairs.add((min(i, j), max(i, j)))
    return sorted(pairs)


def greedy_order(trip_sets: list[set[str]], k: int) -> list[tuple[str, int, int]]:
    """Order targets greedily. Returns [(target, trips_through, trips_resolved_after)].

    >>> greedy_order([{"a"}, {"a", "b"}, {"c"}, set()], 3)
    [('a', 2, 2), ('b', 1, 3), ('c', 1, 4)]
    """
    through: dict[str, int] = defaultdict(int)
    for s in trip_sets:
        for t in s:
            through[t] += 1
    remaining = [set(s) for s in trip_sets]
    resolved = sum(1 for s in remaining if not s)
    order: list[tuple[str, int, int]] = []
    chosen: set[str] = set()
    for _ in range(min(k, len(through))):
        gain: dict[str, int] = defaultdict(int)
        for s in remaining:
            if len(s) == 1:
                gain[next(iter(s))] += 1
        # Deterministic: highest gain, then most trips through, then id.
        cands = [t for t in through if t not in chosen]
        best = sorted(cands, key=lambda t: (-gain.get(t, 0), -through[t], t))[0] if cands else None
        if best is None:
            break
        chosen.add(best)
        for s in remaining:
            if best in s:
                s.discard(best)
                if not s:
                    resolved += 1
        order.append((best, through[best], resolved))
    return order


def analyse(
    g: R.Graph,
    places: list[dict[str, Any]],
    n_trips: int = 500,
    top_k: int = 25,
    profile: str = "step_free",
) -> dict[str, Any]:
    trips = sample_trips(places, n_trips)
    snapped: dict[int, int] = {}

    def node_of(i: int) -> int:
        if i not in snapped:
            snapped[i] = snap_allowed(g, places[i]["lon"], places[i]["lat"], profile)
        return snapped[i]

    sets: list[set[str]] = []
    no_route = 0
    for i, j in trips:
        o, t = node_of(i), node_of(j)
        if o < 0 or t < 0 or o == t:
            continue
        r = R.shortest_path(g, o, t, profile)
        if r is None:
            no_route += 1
            continue
        sets.append(unknown_targets(g, r))
    routed = len(sets)
    baseline = sum(1 for s in sets if not s)
    order = greedy_order(sets, top_k)

    osm = g.data["edges"]["osm"]
    edge_of_osm: dict[str, int] = {}
    for e, o in enumerate(osm):
        edge_of_osm.setdefault(o, e)

    def locate(target: str) -> tuple[float, float, str | None]:
        kind, ident = target.split(":", 1)
        if kind == "kerb":
            v = int(ident)
            return g.lon[v], g.lat[v], None
        e = edge_of_osm[ident]
        a, b = g.a[e], g.b[e]
        name = g.data["edges"]["name"][e]
        return (g.lon[a] + g.lon[b]) / 2, (g.lat[a] + g.lat[b]) / 2, name

    targets = []
    for rank, (t, through, resolved_after) in enumerate(order, start=1):
        lon, lat, name = locate(t)
        kind, ident = t.split(":", 1)
        targets.append(
            {
                "rank": rank,
                "kind": kind,
                "id": ident,
                "name": name,
                "lon": round(lon, 6),
                "lat": round(lat, 6),
                "trips_through": through,
                "resolved_share_after": round(resolved_after / routed, 4) if routed else None,
            }
        )
    return {
        "profile": profile,
        "places": len(places),
        "trips_sampled": len(trips),
        "trips_routed": routed,
        "trips_without_route": no_route,
        "trips_with_unknown": routed - baseline,
        "baseline_resolved_share": round(baseline / routed, 4) if routed else None,
        "distinct_unknown_targets": len({t for s in sets for t in s}),
        "unknown_targets_by_kind": {
            k: len({t for s in sets for t in s if t.startswith(k + ":")})
            for k in ("crossing", "kerb", "street")
        },
        "targets": targets,
    }
