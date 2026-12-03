"""Evidence status for every corner and crossing, plus empirical source reliability.

Usage::

    python -m pipeline.build_evidence

Uses only cached sources. For each region, city inventory records, OpenStreetMap
kerbs and Project Sidewalk ramp labels are linked into corners with the
mutual-nearest-neighbour matching of ``accessmap/disagreement.py`` (ambiguous
components excluded and counted). Every unambiguous corner, every unmatched
labelled record and every OSM crossing without any kerb class (and no labelled
record within the radius) gets a status from the decision table in
``accessmap/evidence.py``.

Writes:

* ``web/public/data/regions/<id>/evidence.json`` – ``accessmap-layer/1`` point layer;
* ``web/public/data/evidence.json`` and ``reports/metrics/evidence.json`` – counts by
  status, empirical agreement rates with Wilson 95% intervals, the data-age test and
  the decision table;
* ``reports/metrics/EVIDENCE.md`` – the same as a readable report.

Amsterdam PMR curb heights (CC BY-NC-SA 4.0) are used for aggregate agreement rates
only. They are not written into the per-location layer, because a record-level merge
with ODbL OpenStreetMap data would combine two incompatible share-alike licences.
"""

from __future__ import annotations

import datetime as dt
import json
import sys
from collections import Counter
from typing import Any

import numpy as np

from accessmap import agreement as A
from accessmap import disagreement as D
from accessmap import evidence as E
from accessmap import layers as L
from accessmap import paths, regions
from accessmap.sources import inventories as inv
from accessmap.sources import osm
from pipeline.build_regions import SOURCES
from pipeline.build_web_data import write_json
from pipeline.run_source_experiments import (
    OSM_RAMP,
    PS_RAMP,
    _in,
    _items,
    _pmr,
    _pmr_curb_class,
    osm_kerbs,
    ps_ramp_labels,
)

RADIUS = 10.0
BLOCK_M = 500.0
STALE_SENSITIVITY = (2016, 2018, 2020)
INVENTORIES = {"sdot": inv.sdot_ramps, "dcgis": inv.dc_ramps, "nycdot": inv.nyc_ramps}
NO_KERB_CLASS = ("undocumented", "kerb_type_unknown")
ROLE_NAMES = {
    "city": "the city inventory",
    "osm": "OpenStreetMap",
    "crowd": "Project Sidewalk",
    "pmr": "the Amsterdam PMR survey",
}
CLASS_NAMES = {
    ("osm", "ramp"): "an OSM step-free kerb",
    ("osm", "no_ramp"): "an OSM raised kerb",
    ("city", "ramp"): "a city 'ramp present' record",
    ("city", "no_ramp"): "a city 'no ramp' record",
    ("crowd", "ramp"): "a Project Sidewalk 'curb ramp' label",
    ("crowd", "no_ramp"): "a Project Sidewalk 'missing curb ramp' label",
    ("pmr", "ramp"): "a PMR curb height of 4 cm or less",
    ("pmr", "no_ramp"): "a PMR curb height above 4 cm",
}
FIELDS = [
    L.enum("status", E.STATUSES),
    L.enum("class", E.CLASSES),
    L.enum("rule", E.RULES),
    L.number("sources_count"),
    L.string("sources"),
    L.string("newest_date"),
    L.string("oldest_date"),
]
DATES = {
    "sdot": "ASSESSMENT_DATE (else VERIFICATION_DATE) of the curb-ramp record",
    "dcgis": "YEAR_INSPECTED (year only; 2016 for every record in the region)",
    "nycdot": "date of the Cyclomedia imagery the ramp was measured from",
    "project_sidewalk": "average capture date of the street-view images behind the label cluster",
    "osm": "undated (no per-tag dates in the extract)",
    "pmr": "undated (the published network has no survey date)",
}


def region_sources(region: regions.Region) -> tuple[dict[str, str], dict[str, dict[str, Any]]]:
    """Role → source id, and role → matching input (``xy``, ``label``, ``date``, ``recs``)."""
    lat0 = region.center[1]
    ids: dict[str, str] = {}
    src: dict[str, dict[str, Any]] = {}
    inv_name = next((s for s in INVENTORIES if s in region.sources), None)
    if inv_name:
        ramps = [r for r in INVENTORIES[inv_name](region) if _in(r["lon"], r["lat"], region.bbox)]
        labels = ["ramp" if r["presence"] == "present" else "no_ramp" for r in ramps]
        src["city"] = _items("city", ramps, labels, lat0, date=[r["assessed"] for r in ramps])
        ids["city"] = inv_name
    kerbs = osm_kerbs(region)
    src["osm"] = _items(
        "osm",
        kerbs,
        [OSM_RAMP.get(A.osm_kerb_class(k["kerb"])) for k in kerbs],
        lat0,
        date=[None] * len(kerbs),
    )
    ids["osm"] = "osm"
    if region.project_sidewalk:
        labs = ps_ramp_labels(region, agreed_only=False)
        src["crowd"] = _items(
            "crowd",
            labs,
            [PS_RAMP[x["label_type"]] for x in labs],
            lat0,
            date=[x["image_date"] for x in labs],
        )
        ids["crowd"] = "project_sidewalk"
    return ids, src


def pmr_source(region: regions.Region) -> dict[str, Any] | None:
    """PMR crossing segments (centroids) with the X1 'M1' mapping: ≤ 4 cm ↔ ramp."""
    if "pmr" not in region.sources or not paths.PMR_RAW.exists():
        return None
    g = _pmr()
    w, s, e, n = region.bbox
    g = g[g["is_crossing"] & g["lon"].between(w, e) & g["lat"].between(s, n)]
    recs = [{"lon": float(a), "lat": float(b)} for a, b in zip(g["lon"], g["lat"], strict=True)]
    labels = [_pmr_curb_class(float(c), "M1") for c in g["curb"].to_numpy(float)]
    return _items("pmr", recs, labels, region.center[1], date=[None] * len(recs))


def _rec(src, ids, role, i) -> dict[str, Any]:
    return {"source": ids[role], "role": role, "label": src[role]["label"][i],
            "date": src[role]["date"][i]}  # fmt: skip


def _location(lon, lat, recs, extra_sources: str | None = None) -> dict[str, Any]:
    status, cls, rule = E.decide(recs)
    dated = sorted(r["date"] for r in recs if r["date"])
    parts = [f"{r['source']}={r['label']}" + (f"@{r['date']}" if r["date"] else "")
             for r in sorted(recs, key=lambda r: r["source"])]  # fmt: skip
    return {
        "lon": lon,
        "lat": lat,
        "status": status,
        "class": cls,
        "rule": rule,
        "sources_count": len(recs),
        "sources": extra_sources or ";".join(parts),
        "newest_date": dated[-1] if dated else None,
        "oldest_date": dated[0] if dated else None,
        "_recs": recs,
    }


def _gap_years(a: str, b: str) -> float:
    if len(a) >= 10 and len(b) >= 10:
        return (dt.date.fromisoformat(a[:10]) - dt.date.fromisoformat(b[:10])).days / 365.25
    return float(E.year_of(a) - E.year_of(b))  # type: ignore[operator]


def build_region(region: regions.Region) -> tuple[dict[str, Any], list, list]:
    ids, src = region_sources(region)
    comps = D.corners(src, radius=RADIUS)
    locs: list[dict[str, Any]] = []
    used: set[tuple[str, int]] = set()
    matched: list[dict[str, str]] = []
    temporal: list[dict[str, Any]] = []
    ambiguous = Counter()
    for c in comps:
        m = c["members"]
        if c["status"] != "ok":
            ambiguous[c["status"]] += 1
            used.update((role, i) for role, idx in m.items() for i in idx)
            continue
        used.update(m.items())
        recs = [_rec(src, ids, role, i) for role, i in m.items()]
        lon = sum(src[r]["recs"][i]["lon"] for r, i in m.items()) / len(m)
        lat = sum(src[r]["recs"][i]["lat"] for r, i in m.items()) / len(m)
        locs.append(_location(lon, lat, recs))
        matched.append({r["role"]: r["label"] for r in recs})
        if "city" in m and "crowd" in m:
            dc, di = src["city"]["date"][m["city"]], src["crowd"]["date"][m["crowd"]]
            cmp = E.compare_dates(dc, di)
            if cmp is not None:
                xy = src["city"]["xy"][m["city"]]
                temporal.append(
                    {
                        "disagree": src["city"]["label"][m["city"]]
                        != src["crowd"]["label"][m["crowd"]],
                        "cmp": cmp,
                        "gap_years": _gap_years(dc, di),
                        "block": (region.id, int(xy[0] // BLOCK_M), int(xy[1] // BLOCK_M)),
                        "stratum": region.id,
                        "pattern": f"city {src['city']['label'][m['city']]} / imagery "
                        f"{src['crowd']['label'][m['crowd']]}",
                    }
                )
    singles = Counter()
    for role, s in src.items():
        for i, lab in enumerate(s["label"]):
            if lab is None or (role, i) in used:
                continue
            singles[ids[role]] += 1
            rec = s["recs"][i]
            locs.append(_location(rec["lon"], rec["lat"], [_rec(src, ids, role, i)]))

    # Unknown: OSM crossings with no kerb class and no labelled record of any source nearby.
    from scipy.spatial import cKDTree

    units = [
        u
        for u in osm.crossing_units(osm.parse(osm.fetch(region)[0]))
        if _in(u["lon"], u["lat"], region.bbox)
    ]
    labelled = np.vstack(
        [s["xy"][[i for i, lab in enumerate(s["label"]) if lab]] for s in src.values()]
    )
    tree = cKDTree(labelled)
    lat0 = region.center[1]
    uxy = A.local_xy([u["lon"] for u in units], [u["lat"] for u in units], lat0)
    near = [bool(tree.query_ball_point(p, RADIUS)) for p in uxy]
    unknown = 0
    classed_without_kerb_node = 0
    for u, has_near in zip(units, near, strict=True):
        if u["kerb_status"] in NO_KERB_CLASS:
            if not has_near:
                unknown += 1
                locs.append(_location(u["lon"], u["lat"], [], f"osm=crossing:{u['kerb_status']}"))
        elif not has_near:
            classed_without_kerb_node += 1

    counts = Counter(x["status"] for x in locs)
    rules = Counter(x["rule"] for x in locs)
    sens = {
        str(y): dict(Counter(E.decide(x["_recs"], y)[0] for x in locs if x["_recs"]))
        for y in STALE_SENSITIVITY
    }
    for y in sens:
        sens[y]["unknown"] = counts["unknown"]
    osm_crowd_only = sum(
        1
        for x in locs
        if x["status"] == "agreeing" and {r["role"] for r in x["_recs"]} == {"osm", "crowd"}
    )
    res: dict[str, Any] = {
        "name": region.name,
        "city": region.city,
        "sources": [ids[r] for r in ("city", "osm", "crowd") if r in ids],
        "one_class_sources": {
            r: ids[r] for r, s in src.items() if len({x for x in s["label"] if x}) == 1
        },
        "locations": len(locs),
        "counts": {s: counts.get(s, 0) for s in E.STATUSES},
        "rules": {r: rules.get(r, 0) for r in E.RULES},
        "corners_matched": len(matched),
        "ambiguous_excluded": sum(ambiguous.values()),
        "ambiguous_by_reason": dict(ambiguous),
        "singles_by_source": dict(singles),
        "osm_crossings_classed_without_kerb_node_nearby": classed_without_kerb_node,
        "agreeing_osm_and_crowd_only": osm_crowd_only,
        "stale_year_sensitivity": sens,
        "reliability": {
            "conditional": E.conditional_rates(matched),
            "contradicted": E.contradiction_rates(matched),
        },
    }
    pmr = pmr_source(region)
    if pmr is not None:
        s3 = {k: v for k, v in src.items() if k in ("osm", "crowd")} | {"pmr": pmr}
        ok = [c["members"] for c in D.corners(s3, radius=RADIUS) if c["status"] == "ok"]
        pm = [{r: s3[r]["label"][i] for r, i in m.items()} for m in ok if "pmr" in m]
        res["pmr_reliability"] = {
            "note": "Aggregate only; PMR records are not in the layer (licence). Mapping M1: curb ≤ 4 cm ↔ ramp.",
            "pmr_crossing_segments": len(pmr["label"]),
            "corners_with_pmr": len(pm),
            "conditional": [
                r for r in E.conditional_rates(pm) if "pmr" in (r["given"], r["other"])
            ],
            "contradicted": E.contradiction_rates(pm),
        }

    source = {
        "id": "accessmap",
        "name": "AccessMap evidence status (city inventory, OpenStreetMap, Project Sidewalk)",
        "evidence": "derived",
        "method": "accessmap/evidence.py decision table over accessmap/disagreement.py corners "
        "(mutual nearest neighbours, ambiguous corners excluded)",
        "radius_m": RADIUS,
        "stale_before_year": E.STALE_BEFORE,
        "inputs": [
            {
                "id": ids[r],
                **{
                    k: SOURCES[ids[r]][k] for k in ("name", "licence", "licence_url", "attribution")
                },
                "date_field": DATES[ids[r]],
            }
            for r in ("city", "osm", "crowd")
            if r in ids
        ],  # fmt: skip
    }
    write_json(
        paths.WEB_DATA / "regions" / region.id / "evidence.json",
        L.encode_layer("evidence", locs, FIELDS, "point", source),
    )
    return res, matched, temporal


def _pct(r: dict[str, Any]) -> str:
    return f"{r['rate'] * 100:.1f}% (95% CI {r['ci'][0] * 100:.1f}–{r['ci'][1] * 100:.1f}%, n = {r['n']})"


def headlines(
    scope: str, rel: dict[str, Any], one_class_roles: set[str] | None = None
) -> list[dict[str, Any]]:
    """One sentence per (source, claim); skipped when no other source could contradict it.

    A source that states only one class in a region (NYC DOT lists existing ramps only)
    can never contradict that class, so a 0% rate against it would be true by construction.
    """
    one_class_roles = one_class_roles or set()
    others = {r["other"] for r in rel["conditional"]}
    out = []
    for r in rel["contradicted"]:
        if not r["n"]:
            continue
        rivals = {
            x["other"]
            for x in rel["conditional"]
            if x["given"] == r["source"] and x["given_class"] == r["claim"]
        } & others
        if rivals and rivals <= one_class_roles:
            continue
        out.append(
            {
                "scope": scope,
                "source": r["source"],
                "claim": r["claim"],
                **{k: r[k] for k in ("k", "n", "rate", "ci")},
                "text": f"Where a second source exists, it disagrees with "
                f"{CLASS_NAMES[(r['source'], r['claim'])]} in {_pct(r)}.",
            }
        )
    return out


def temporal_block(rows: list[dict[str, Any]]) -> dict[str, Any]:
    res = E.temporal_test(rows)
    pat = Counter()
    newer = Counter()
    for r in rows:
        if r["disagree"] and r["cmp"] in (1, -1):
            pat[r["pattern"]] += 1
            newer[r["pattern"]] += r["cmp"] == 1
    res["disagreements_by_pattern"] = {
        p: {"n": pat[p], "city_newer": newer[p]} for p in sorted(pat)
    }
    return res


QUESTION = (
    "Among corners where the city inventory and Project Sidewalk both state a class and both "
    "are dated, is the city record newer than the imagery more often when they disagree than "
    "when they agree (the baseline)? If disagreements were mostly real changes recorded by "
    "the city after the imagery, the disagreeing share would be higher."
)

LIMITATIONS = [
    "OSM has no per-tag observation date in our extract, so OSM evidence is 'undated' and never makes a location outdated on its own.",
    "The stale year (2018) is a policy choice, not estimated from data; status counts at 2016 and 2020 are reported for sensitivity.",
    "R5 resolves a conflict in favour of the newest dated record. The data-age test checks whether disagreements coincide with newer city records; it does not verify on the ground which record is right, so R5 remains a stated rule (and DC's year-only dates leave most of its corners as ties).",
    "NYC DOT lists existing ramps only, so it can confirm but never contradict a step-free claim; NYC corners are left out of the pooled rates and its OSM step-free headline is omitted.",
    "Agreement rates are measured only where a second source exists; such corners are not a random sample of single-source corners, so the rates may not transfer to them.",
    "OSM and Project Sidewalk may not be independent in Seattle; agreeing corners supported only by these two are counted separately.",
    "Nearest-neighbour matching can still pair the wrong corner; ambiguous components (two records of one source, or wider than the radius) are excluded and counted.",
    "Project Sidewalk dates are the average capture date of the images behind a cluster; DC inventory dates are years only (ties with imagery in the same year are excluded from the age test).",
    "Pooled rates mix regions with different sources and base rates; read per-region rows first.",
    "Unknown locations are OSM crossings without a kerb class and with no labelled record of any source within the radius; corners that no source mapped at all are not counted.",
    "Amsterdam PMR curb heights enter aggregate rates only (licence), with crossing-segment centroids matched to corner records; the 4 cm threshold follows X1 mapping M1.",
]


def markdown(summary: dict[str, Any]) -> str:
    L_ = [
        "# Evidence status and source reliability",
        "",
        f"Generated by `python -m pipeline.build_evidence` (radius {RADIUS:g} m, stale year {E.STALE_BEFORE}). "
        "Statuses come from an explicit decision table, not a probability. The only numbers "
        "attached to them are empirical agreement rates with Wilson 95% intervals.",
        "",
        "## Decision table (first matching rule wins)",
        "",
        "| Rule | Status | Class | Condition |",
        "|---|---|---|---|",
        *[f"| {r['rule']} | {r['status']} | {r['class']} | {r['condition']} |" for r in E.DECISION_TABLE],
        "",
        "A record is *old* if it is dated before the stale year. Undated records (all OSM) are not old.",
        "",
        "## Locations by status",
        "",
        "| Region | Sources | Agreeing | Single | Conflicting | Outdated | Unknown | Total | Ambiguous excluded |",
        "|---|---|---|---|---|---|---|---|---|",
    ]  # fmt: skip
    for rid, r in summary["regions"].items():
        c = r["counts"]
        L_.append(
            f"| {rid} | {', '.join(r['sources'])} | {c['agreeing']} | {c['single']} | "
            f"{c['conflicting']} | {c['outdated']} | {c['unknown']} | {r['locations']} | "
            f"{r['ambiguous_excluded']} |"
        )
    L_ += ["", "Rules applied:", ""]
    for rid, r in summary["regions"].items():
        L_.append(
            f"- {rid}: "
            + ", ".join(f"{k} {v}" for k, v in r["rules"].items() if v)
            + f"; agreeing corners supported only by OSM + Project Sidewalk: {r['agreeing_osm_and_crowd_only']}"
            + f"; stale-year sensitivity: {json.dumps(r['stale_year_sensitivity'])}"
        )
    L_ += ["", "## When a second source exists, how often does it disagree?", ""]
    for h in summary["headlines"]:
        L_.append(f"- **{h['scope']}**: {h['text']}")
    L_ += [
        "",
        "## Conditional rates (pooled over regions; 'city' = SDOT, DC GIS and NYC DOT)",
        "",
        "| Given | says | Other source | disagrees | rate | 95% CI | n |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in summary["pooled"]["conditional"]:
        L_.append(
            f"| {r['given']} | {r['given_class']} | {r['other']} | {r['k']} | {r['rate']} | "
            f"{r['ci'][0]}–{r['ci'][1]} | {r['n']} |"
        )
    L_ += ["", "Per-region tables are in `reports/metrics/evidence.json`.", ""]
    for rid, r in summary["regions"].items():
        if "pmr_reliability" in r:
            p = r["pmr_reliability"]
            L_.append(
                f"- {rid} PMR (aggregate only): {p['corners_with_pmr']} corners with a PMR crossing; "
                + "; ".join(
                    f"{x['source']} {x['claim']} contradicted {x['k']}/{x['n']}"
                    for x in p["contradicted"]
                )
            )
    t = summary["temporal"]
    L_ += ["", "## Are disagreements associated with data age?", "", t["question"], ""]
    L_ += [
        "| Scope | Disagreeing: city newer | Agreeing: city newer | Difference | Newcombe 95% CI | Block-bootstrap 95% CI | p (z-test) | Ties excluded |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for scope in [*t["regions"], "pooled (crude)"]:
        x = t["regions"].get(scope) if scope != "pooled (crude)" else t["pooled_crude"]
        if not x["disagreeing"]["n"]:
            continue
        L_.append(
            f"| {scope} | {x['disagreeing']['k']}/{x['disagreeing']['n']} ({x['disagreeing']['rate']}) | "
            f"{x['agreeing']['k']}/{x['agreeing']['n']} ({x['agreeing']['rate']}) | {x['difference']} | "
            f"{x['difference_ci_newcombe']} | {x['difference_ci_block_bootstrap']} | {x['p_value']} | {x['ties_excluded']} |"
        )
    st = t["pooled_stratified"]
    L_ += [
        "",
        f"Stratified by region (Mantel–Haenszel risk difference): {st['risk_difference']} "
        f"(block-bootstrap 95% CI {st['ci_block_bootstrap']}, CMH p = {st['p_value']}). "
        "The crude pooled row is confounded by region (the baseline share differs between "
        "Seattle and DC) and is shown for transparency only.",
        "",
        "Disagreements by pattern (dated, untied): "
        + "; ".join(
            f"{rid}: " + ", ".join(f"{p} {v['city_newer']}/{v['n']} city newer"
                                   for p, v in x["disagreements_by_pattern"].items())
            for rid, x in t["regions"].items()
        ),
        "",
        f"**Result:** {t['conclusion']}",
        "",
        "## Limitations",
        "",
    ]  # fmt: skip
    L_ += [f"- {x}" for x in LIMITATIONS]
    L_ += ["", "## Layer fields (`regions/<id>/evidence.json`, accessmap-layer/1, points)", ""]
    L_ += [f"- `{f['name']}` ({f['type']}{': ' + ', '.join(f['values']) if f.get('values') else ''})"
           for f in summary["layer_fields"]]  # fmt: skip
    return "\n".join(L_) + "\n"


def main() -> int:
    region_res: dict[str, Any] = {}
    all_matched: list[dict[str, str]] = []
    pooled_regions: list[str] = []
    temporal_rows: dict[str, list] = {}
    for region in regions.REGIONS:
        res, matched, trows = build_region(region)
        region_res[region.id] = res
        if not res["one_class_sources"]:
            all_matched += matched
            pooled_regions.append(region.id)
        if trows:
            temporal_rows[region.id] = trows
        print(f"  {region.id}: {res['counts']} ambiguous {res['ambiguous_excluded']}")

    pooled = {
        "regions": pooled_regions,
        "note": "Regions where a source states only one class (NYC DOT) are excluded.",
        "conditional": E.conditional_rates(all_matched),
        "contradicted": E.contradiction_rates(all_matched),
    }
    heads = [h for h in headlines("pooled", pooled) if h["source"] == "osm"]
    for rid, r in region_res.items():
        heads += headlines(rid, r["reliability"], set(r["one_class_sources"]))

    t_regions = {rid: temporal_block(rows) for rid, rows in temporal_rows.items()}
    all_rows = [r for rows in temporal_rows.values() for r in rows]
    t_crude = temporal_block(all_rows)
    t_strat = E.temporal_stratified(all_rows)
    assoc = {rid: x["associated"] for rid, x in t_regions.items()}

    def _desc(name, x):
        return (
            f"{name}: city record newer than the imagery at {x['disagreeing']['k']}/"
            f"{x['disagreeing']['n']} disagreeing vs {x['agreeing']['k']}/{x['agreeing']['n']} "
            f"agreeing corners (difference {x['difference']}, Newcombe 95% CI "
            f"{x['difference_ci_newcombe']}, block bootstrap {x['difference_ci_block_bootstrap']}, "
            f"p = {x['p_value']})"
        )

    parts = [
        _desc(rid, x) + (" — associated" if assoc[rid] else " — no association shown")
        for rid, x in t_regions.items()
    ]
    parts.append(
        f"pooled, stratified by region: MH difference {t_strat['risk_difference']} "
        f"(95% CI {t_strat['ci_block_bootstrap']}, CMH p = {t_strat['p_value']})"
        + (" — associated" if t_strat["associated"] else " — no association shown")
    )
    concl = "; ".join(parts) + "."
    summary = {
        "format": "accessmap-evidence-summary/1",
        "generated_by": "pipeline/build_evidence.py",
        "radius_m": RADIUS,
        "stale_before_year": E.STALE_BEFORE,
        "statuses": E.STATUSES,
        "decision_table": E.DECISION_TABLE,
        "date_fields": DATES,
        "regions": region_res,
        "pooled": pooled,
        "headlines": heads,
        "temporal": {
            "question": QUESTION,
            "date_comparison": "Full dates are compared by day; if either is a year only, by year (equal years are ties and excluded). Block bootstrap resamples 500 m squares (2,000 draws, seed 42).",
            "regions": t_regions,
            "pooled_crude": t_crude,
            "pooled_stratified": t_strat,
            "conclusion": concl,
        },
        "limitations": LIMITATIONS,
        "layer_fields": [f.spec() for f in FIELDS],
    }
    write_json(paths.WEB_DATA / "evidence.json", summary)
    write_json(paths.ROOT / "reports" / "metrics" / "evidence.json", summary)
    md = paths.ROOT / "reports" / "metrics" / "EVIDENCE.md"
    md.write_text(markdown(summary), encoding="utf-8", newline="\n")
    print(f"[ok] {md.relative_to(paths.ROOT)}")
    print(concl)
    return 0


if __name__ == "__main__":
    sys.exit(main())
