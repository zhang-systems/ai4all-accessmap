"""Survey-selection strategies under a budget, and an honest way to compare them.

``accessmap/survey.py`` samples trips between named places, routes them with the
``step_free`` profile and records, for every trip t, the set U_t of *unknown
targets* its route depends on (``crossing:<osm way>``, ``kerb:<node>``,
``street:<osm way>``). This module asks: if only k targets can be surveyed, which
k should they be, and does the answer generalise to trips it was not fitted on?

Objectives (T = all routed trips, T_u = trips with at least one unknown, S = the
set of surveyed targets; every surveyed target is assumed to become *known*):

* **Resolved-trip share** ``f(S) = |{t in T : U_t ⊆ S}| / |T|``. This is the
  headline number in ``survey.json``. f is monotone but **not submodular**:
  targets are complements (a trip through two unknowns gains nothing from either
  one alone), so greedy on f carries no (1 - 1/e) guarantee.

  >>> trips = [frozenset({"a", "b"})]
  >>> resolved_share(trips, {"a"}) - resolved_share(trips, set())  # gain of a on {}
  0.0
  >>> resolved_share(trips, {"a", "b"}) - resolved_share(trips, {"b"})  # gain on {b}
  1.0

* **Coverage share** ``C(S) = |{t in T_u : U_t ∩ S ≠ ∅}| / |T_u|`` (trips that
  have at least one of their unknowns surveyed). A weighted coverage function:
  monotone and submodular, so (lazy) greedy is within (1 - 1/e) of the optimum
  *on the trips it is fitted to*.
* **Expected resolved fraction** ``g(S) = (1/|T_u|) Σ_{t in T_u} |U_t ∩ S| / |U_t|``
  (mean share of each trip's unknowns that are surveyed). g is modular
  (additive), hence trivially submodular, and sorting targets by their weight
  ``Σ_{t ∋ x} 1/|U_t|`` maximises it exactly.

Strategies and the objective each optimises (every strategy is evaluated on f, C
and g):

========================  ==========================================================
``random``                none; uniform order over targets on training trips
``random_region``         none; uniform order over every unknown target in the graph
``frequency``             Σ_t |U_t ∩ S| on training trips (modular; sort by trips through)
``greedy_f``              f on training trips, greedy (``survey.greedy_order``), no guarantee
``greedy_coverage``       C on training trips, lazy greedy (submodular, 1 - 1/e)
``greedy_fraction``       g on training trips, exact (modular, sort by weight)
``betweenness``           no trips: sampled edge betweenness on the step-free graph
``density``               no trips: number of other unknown targets within 150 m
``cost_aware_f``          f per survey unit on training trips (ratio greedy)
========================  ==========================================================

Cost model (an assumption, used only by ``cost_aware_f`` and the budget curves):
a crossing or a kerb costs 1 survey unit; a street without mapped sidewalks costs
``max(1, length / 100 m)`` units, i.e. walking 100 m of street is treated like
checking one crossing. Surveying a street is assumed to resolve the whole OSM way.

All numbers produced with these functions are **simulations**: a surveyed
element becomes known, but it may turn out to be a barrier. Resolution is not
accessibility.
"""

from __future__ import annotations

import heapq
import math
import random
from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, field

from accessmap import routing as R
from accessmap import survey

STREET_UNIT_M = 100.0
DENSITY_RADIUS_M = 150.0

# --------------------------------------------------------------------------- objectives


def resolved_share(trips: Sequence[Collection[str]], chosen: Collection[str]) -> float:
    """f(S): share of trips whose unknown set is contained in ``chosen``.

    >>> resolved_share([frozenset(), frozenset({"a"}), frozenset({"a", "b"})], {"a"})
    0.6666666666666666
    """
    if not trips:
        return 0.0
    s = set(chosen)
    return sum(1 for u in trips if set(u) <= s) / len(trips)


def coverage_share(trips: Sequence[Collection[str]], chosen: Collection[str]) -> float:
    """C(S): share of trips with unknowns that have at least one surveyed unknown.

    >>> coverage_share([frozenset(), frozenset({"a"}), frozenset({"b", "c"})], {"c"})
    0.5
    """
    s = set(chosen)
    with_unknown = [u for u in trips if u]
    if not with_unknown:
        return 0.0
    return sum(1 for u in with_unknown if s.intersection(u)) / len(with_unknown)


def fraction_share(trips: Sequence[Collection[str]], chosen: Collection[str]) -> float:
    """g(S): mean share of each trip's unknowns that are surveyed (trips with unknowns).

    >>> fraction_share([frozenset({"a", "b"}), frozenset({"c"})], {"a"})
    0.25
    """
    s = set(chosen)
    with_unknown = [u for u in trips if u]
    if not with_unknown:
        return 0.0
    return sum(len(s.intersection(u)) / len(u) for u in with_unknown) / len(with_unknown)


def curves(
    trips: Sequence[Collection[str]], order: Sequence[str], k_max: int
) -> dict[str, list[float]]:
    """f, C and g after surveying the first k targets of ``order``, for k = 0..k_max.

    Computed incrementally; an order shorter than k_max is padded with its last value.

    >>> c = curves([frozenset({"a", "b"}), frozenset({"b"}), frozenset()], ["b", "a"], 3)
    >>> c["f"], c["coverage"], c["fraction"]
    ([0.3333333333333333, 0.6666666666666666, 1.0, 1.0], [0.0, 1.0, 1.0, 1.0], [0.0, 0.75, 1.0, 1.0])
    """
    inv: dict[str, list[int]] = defaultdict(list)
    for i, u in enumerate(trips):
        for x in u:
            inv[x].append(i)
    n = len(trips)
    nu = sum(1 for u in trips if u)
    remaining = [len(u) for u in trips]
    resolved = sum(1 for r in remaining if r == 0)
    covered = 0
    frac = 0.0
    out: dict[str, list[float]] = {"f": [], "coverage": [], "fraction": []}

    def push() -> None:
        out["f"].append(resolved / n if n else 0.0)
        out["coverage"].append(covered / nu if nu else 0.0)
        out["fraction"].append(frac / nu if nu else 0.0)

    push()
    seen: set[str] = set()
    for x in order[:k_max]:
        if x not in seen:
            seen.add(x)
            for i in inv.get(x, ()):
                size = len(trips[i])
                if remaining[i] == size:
                    covered += 1
                remaining[i] -= 1
                frac += 1 / size
                if remaining[i] == 0:
                    resolved += 1
        push()
    while len(out["f"]) < k_max + 1:
        for key in out:
            out[key].append(out[key][-1])
    return out


def through_counts(trips: Iterable[Collection[str]]) -> dict[str, int]:
    """Number of trips whose route depends on each target."""
    c: dict[str, int] = defaultdict(int)
    for u in trips:
        for x in u:
            c[x] += 1
    return dict(c)


# --------------------------------------------------------------------------- trip-aware strategies


def frequency_order(trips: Sequence[Collection[str]], k: int) -> list[str]:
    """Most trips through first (ties by id): maximises the modular Σ_t |U_t ∩ S|.

    >>> frequency_order([frozenset({"b", "a"}), frozenset({"b"})], 5)
    ['b', 'a']
    """
    c = through_counts(trips)
    return sorted(c, key=lambda x: (-c[x], x))[:k]


def greedy_f_order(trips: Sequence[Collection[str]], k: int) -> list[str]:
    """Greedy on f (the existing ``survey.greedy_order``)."""
    return [t for t, _, _ in survey.greedy_order([set(u) for u in trips], k)]


def fraction_order(trips: Sequence[Collection[str]], k: int) -> list[str]:
    """Exact maximiser of the modular g: sort by Σ_{t ∋ x} 1/|U_t| (ties: trips through, id).

    >>> fraction_order([frozenset("abc"), frozenset("abc"), frozenset({"d"})], 2)  # a: 2/3, d: 1
    ['d', 'a']
    """
    w: dict[str, float] = defaultdict(float)
    for u in trips:
        for x in u:
            w[x] += 1 / len(u)
    c = through_counts(trips)
    return sorted(w, key=lambda x: (-w[x], -c[x], x))[:k]


def _coverage_index(
    trips: Sequence[Collection[str]], weights: Sequence[float] | None
) -> tuple[dict[str, list[int]], list[float]]:
    inv: dict[str, list[int]] = defaultdict(list)
    for i, u in enumerate(trips):
        for x in u:
            inv[x].append(i)
    w = list(weights) if weights is not None else [1.0] * len(trips)
    return dict(inv), w


def _coverage_gain(x: str, inv: dict[str, list[int]], w: list[float], covered: list[bool]) -> float:
    return sum(w[i] for i in inv[x] if not covered[i])


def coverage_greedy_naive(
    trips: Sequence[Collection[str]], k: int, weights: Sequence[float] | None = None
) -> tuple[list[tuple[str, float]], int]:
    """Plain greedy on weighted coverage. Returns ([(target, gain)], gain evaluations).

    Each round re-evaluates every candidate; picks the highest gain, ties by id.
    """
    inv, w = _coverage_index(trips, weights)
    covered = [False] * len(trips)
    chosen: list[tuple[str, float]] = []
    left = set(inv)
    evals = 0
    for _ in range(min(k, len(inv))):
        best, best_gain = None, -math.inf
        for x in sorted(left):
            gain = _coverage_gain(x, inv, w, covered)
            evals += 1
            if gain > best_gain:
                best, best_gain = x, gain
        assert best is not None
        left.discard(best)
        for i in inv[best]:
            covered[i] = True
        chosen.append((best, best_gain))
    return chosen, evals


def coverage_greedy_lazy(
    trips: Sequence[Collection[str]], k: int, weights: Sequence[float] | None = None
) -> tuple[list[tuple[str, float]], int]:
    """Lazy (accelerated) greedy on weighted coverage, identical output to the naive one.

    A max-heap holds stale upper bounds on each candidate's marginal gain (valid
    because coverage is submodular: gains only shrink). The top entry is
    re-evaluated; if it was already evaluated in this round it is the true
    argmax and is taken. Heap keys ``(-gain, id)`` reproduce the naive tie-break.

    >>> trips = [frozenset({"a", "b"}), frozenset({"b"}), frozenset({"c"})]
    >>> coverage_greedy_lazy(trips, 2)[0] == coverage_greedy_naive(trips, 2)[0]
    True
    """
    inv, w = _coverage_index(trips, weights)
    covered = [False] * len(trips)
    heap = []
    evals = 0
    for x in inv:
        heap.append((-_coverage_gain(x, inv, w, covered), x, 0))
        evals += 1
    heapq.heapify(heap)
    chosen: list[tuple[str, float]] = []
    rnd = 0
    while heap and len(chosen) < k:
        neg, x, stamp = heapq.heappop(heap)
        if stamp == rnd:
            chosen.append((x, -neg))
            for i in inv[x]:
                covered[i] = True
            rnd += 1
            continue
        gain = _coverage_gain(x, inv, w, covered)
        evals += 1
        heapq.heappush(heap, (-gain, x, rnd))
    return chosen, evals


def coverage_order(trips: Sequence[Collection[str]], k: int) -> list[str]:
    return [x for x, _ in coverage_greedy_lazy(trips, k)[0]]


def cost_aware_f_order(
    trips: Sequence[Collection[str]], cost: dict[str, float], k: int
) -> list[str]:
    """Ratio greedy on f: most trips newly resolved per survey unit.

    Ties (often all gains are 0) by trips through per unit, then id.

    >>> cost_aware_f_order([frozenset({"long"}), frozenset({"x"})], {"long": 3, "x": 1}, 2)
    ['x', 'long']
    """
    through = through_counts(trips)
    remaining = [set(u) for u in trips]
    order: list[str] = []
    left = set(through)
    for _ in range(min(k, len(left))):
        gain: dict[str, int] = defaultdict(int)
        for s in remaining:
            if len(s) == 1:
                gain[next(iter(s))] += 1
        best = min(left, key=lambda x: (-gain.get(x, 0) / cost[x], -through[x] / cost[x], x))
        left.discard(best)
        order.append(best)
        for s in remaining:
            s.discard(best)
    return order


def random_order(universe: Collection[str], k: int, seed: int) -> list[str]:
    """Uniformly random order of ``k`` targets, reproducible from ``seed``.

    >>> random_order({"a", "b", "c"}, 2, 7) == random_order({"c", "b", "a"}, 2, 7)
    True
    """
    pool = sorted(universe)
    return random.Random(seed).sample(pool, min(k, len(pool)))


# --------------------------------------------------------------------------- graph-only strategies


@dataclass
class Target:
    id: str
    kind: str
    name: str | None
    lon: float
    lat: float
    length_m: float
    edges: list[int] = field(default_factory=list)
    node: int | None = None


def graph_unknown_targets(g: R.Graph) -> dict[str, Target]:
    """Every unknown target in the graph, with the same ids as ``survey.unknown_targets``.

    Location: midpoint of the longest edge of the group (or the kerb node).
    """
    osm = g.data["edges"]["osm"]
    names = g.data["edges"]["name"]
    groups: dict[str, list[int]] = defaultdict(list)
    for e in range(len(g.a)):
        if g.kind[e] == "crossing" and g.ekerb[e] in survey.UNKNOWN_KERB:
            groups[f"crossing:{osm[e]}"].append(e)
        elif g.kind[e] == "street_unknown":
            groups[f"street:{osm[e]}"].append(e)
    out: dict[str, Target] = {}
    for tid, es in groups.items():
        longest = max(es, key=lambda e: (g.length_dm[e], -e))
        a, b = g.a[longest], g.b[longest]
        name = next((names[e] for e in es if names[e]), None)
        out[tid] = Target(
            id=tid,
            kind=tid.split(":", 1)[0],
            name=name,
            lon=(g.lon[a] + g.lon[b]) / 2,
            lat=(g.lat[a] + g.lat[b]) / 2,
            length_m=sum(g.length_dm[e] for e in es) / 10,
            edges=es,
        )
    for v in range(g.n):
        if g.nkerb[v] == "unknown_type":
            tid = f"kerb:{v}"
            out[tid] = Target(tid, "kerb", None, g.lon[v], g.lat[v], 0.0, node=v)
    return out


def survey_cost(t: Target) -> float:
    """Assumed cost in survey units: 1 per crossing/kerb, max(1, length/100 m) per street.

    >>> survey_cost(Target("street:w1", "street", None, 0, 0, 300.0))
    3.0
    >>> survey_cost(Target("crossing:w2", "crossing", None, 0, 0, 12.0))
    1.0
    """
    if t.kind == "street":
        return max(1.0, t.length_m / STREET_UNIT_M)
    return 1.0


def edge_betweenness(
    g: R.Graph, n_sources: int = 200, seed: int = 42, profile: str = "step_free"
) -> list[float]:
    """Brandes edge betweenness from ``n_sources`` sampled sources on the profile's graph.

    Edge weights are ``routing.edge_cost`` (symmetric for ``step_free``); nodes the
    profile may not enter are removed. Only relative values matter here (no
    rescaling). Uses no trip information.
    """
    m = len(g.a)
    cost = [R.edge_cost(g, e, 1, profile) for e in range(m)]
    ok = [R.node_allowed(g, v, profile) for v in range(g.n)]
    adj: list[list[tuple[int, int, float]]] = [[] for _ in range(g.n)]
    for e in range(m):
        c = cost[e]
        a, b = g.a[e], g.b[e]
        if c is None or not ok[a] or not ok[b] or a == b:
            continue
        adj[a].append((b, e, c))
        adj[b].append((a, e, c))
    eligible = [v for v in range(g.n) if ok[v] and adj[v]]
    sources = random.Random(seed).sample(eligible, min(n_sources, len(eligible)))
    eb = [0.0] * m
    for s in sources:
        dist = {s: 0.0}
        sigma: dict[int, float] = defaultdict(float)
        sigma[s] = 1.0
        preds: dict[int, list[tuple[int, int]]] = defaultdict(list)
        order: list[int] = []
        done: set[int] = set()
        heap = [(0.0, s)]
        while heap:
            d, u = heapq.heappop(heap)
            if u in done:
                continue
            done.add(u)
            order.append(u)
            for v, e, c in adj[u]:
                nd = d + c
                dv = dist.get(v)
                if dv is None or nd < dv:
                    dist[v] = nd
                    sigma[v] = sigma[u]
                    preds[v] = [(u, e)]
                    heapq.heappush(heap, (nd, v))
                elif nd == dv and v not in done:
                    sigma[v] += sigma[u]
                    preds[v].append((u, e))
        delta: dict[int, float] = defaultdict(float)
        for w in reversed(order):
            for v, e in preds[w]:
                c = sigma[v] / sigma[w] * (1 + delta[w])
                eb[e] += c
                delta[v] += c
    return eb


def betweenness_order(
    g: R.Graph, targets: dict[str, Target], eb: Sequence[float], k: int
) -> list[tuple[str, float]]:
    """Targets by their busiest edge (kerbs: busiest incident edge). Ties by id."""
    score: dict[str, float] = {}
    for tid, t in targets.items():
        if t.node is not None:
            score[tid] = max((eb[e] for e, _, _ in g.adj[t.node]), default=0.0)
        else:
            score[tid] = max(eb[e] for e in t.edges)
    ranked = sorted(score, key=lambda x: (-score[x], x))[:k]
    return [(x, score[x]) for x in ranked]


def _metres(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    k = math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot((lon2 - lon1) * k, lat2 - lat1) * 111_195.0


def density_order(
    targets: dict[str, Target], k: int, radius_m: float = DENSITY_RADIUS_M
) -> list[tuple[str, int]]:
    """Uncertainty only: targets with the most *other* unknown targets within ``radius_m``.

    >>> ts = {i: Target(i, "kerb", None, 0.0, d, 0.0) for i, d in
    ...       [("a", 0.0), ("b", 0.0005), ("c", 0.001), ("z", 1.0)]}
    >>> density_order(ts, 2, radius_m=60)
    [('b', 2), ('a', 1)]
    """
    cell = radius_m / 111_195.0
    grid: dict[tuple[int, int], list[Target]] = defaultdict(list)
    for t in targets.values():
        grid[(int(t.lon // cell), int(t.lat // cell))].append(t)
    count: dict[str, int] = {}
    for t in targets.values():
        cx, cy = int(t.lon // cell), int(t.lat // cell)
        n = 0
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for o in grid.get((cx + dx, cy + dy), ()):
                    if o.id != t.id and _metres(t.lon, t.lat, o.lon, o.lat) <= radius_m:
                        n += 1
        count[t.id] = n
    ranked = sorted(count, key=lambda x: (-count[x], x))[:k]
    return [(x, count[x]) for x in ranked]


# --------------------------------------------------------------------------- protocol


def split_pairs(n: int, seed: int, train_frac: float = 0.5) -> tuple[list[int], list[int]]:
    """Seeded random split of trip indices into disjoint train/test sets.

    >>> tr, te = split_pairs(10, 3)
    >>> sorted(tr + te) == list(range(10)) and not set(tr) & set(te)
    True
    """
    idx = list(range(n))
    random.Random(seed).shuffle(idx)
    cut = int(round(n * train_frac))
    return sorted(idx[:cut]), sorted(idx[cut:])


def split_places(od: Sequence[tuple[int, int]], seed: int) -> tuple[list[int], list[int]]:
    """Stricter split: places are halved; train trips join two train places, test trips
    two test places, mixed trips are dropped. No endpoint is shared across sets.

    >>> tr, te = split_places([(0, 1), (1, 2), (2, 3), (0, 3)], 1)
    >>> not set(tr) & set(te)
    True
    """
    places = sorted({p for ij in od for p in ij})
    random.Random(seed).shuffle(places)
    a = set(places[: len(places) // 2])
    train = [i for i, (p, q) in enumerate(od) if p in a and q in a]
    test = [i for i, (p, q) in enumerate(od) if p not in a and q not in a]
    return train, test


def prefix_within_budget(order: Sequence[str], cost: dict[str, float], budget: float) -> int:
    """Length of the longest prefix of ``order`` whose total cost is ≤ ``budget``.

    >>> prefix_within_budget(["a", "b", "c"], {"a": 1, "b": 2.5, "c": 1}, 3)
    1
    """
    total, n = 0.0, 0
    for x in order:
        total += cost[x]
        if total > budget + 1e-9:
            break
        n += 1
    return n


def auc(curve: Sequence[float]) -> float:
    """Normalised area under a curve indexed k = 0..K: mean of the values for k = 1..K.

    >>> auc([0.0, 0.5, 1.0])
    0.75
    """
    return sum(curve[1:]) / (len(curve) - 1) if len(curve) > 1 else 0.0
