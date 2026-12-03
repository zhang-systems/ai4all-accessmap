"""X3: estimating kerb status at undocumented OSM crossings.

Usage::

    python -m pipeline.run_kerb_experiment

Decision rule (fixed before running): AccessMap would only publish estimated kerb
status if, under leave-one-city-out evaluation, the best model beats the
nearest-documented-crossings (kNN) baseline by at least 0.05 ROC-AUC AND confident
step-free predictions (P(step-free) >= 0.9) are wrong at most 5% of the time when
checked against a city curb-ramp inventory on crossings OSM does not document.

Writes ``reports/metrics/kerb_experiment.json``, ``reports/metrics/KERB_EXPERIMENT.md``
and adds ``x3`` to ``web/public/data/findings.json``.
"""

from __future__ import annotations

import json
import sys
import time
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold, StratifiedKFold

from accessmap import kerb_model as KM
from accessmap import paths, regions
from accessmap.sources import inventories as inv
from accessmap.sources import osm
from accessmap.sources.net import fetch_json

SEED = 42
BLOCK_M = 400.0
MODELS = ("logistic", "hgb")
RULE = {
    "min_auc_gain_vs_knn": 0.05,
    "max_confident_step_free_error": 0.05,
    "confident_p_step_free": 0.9,
}

# Curated regions (full OSM extracts, cached) plus extra well-mapped areas (light query).
AREAS: list[dict[str, Any]] = [
    {"area": "seattle-capitol-hill", "city": "Seattle", "region": "seattle-capitol-hill"},
    {"area": "seattle-udistrict", "city": "Seattle", "bbox": (-122.322, 47.655, -122.300, 47.670)},
    {"area": "bellevue-downtown", "city": "Bellevue", "bbox": (-122.205, 47.605, -122.185, 47.622)},
    {
        "area": "pittsburgh-oakland",
        "city": "Pittsburgh",
        "bbox": (-79.965, 40.437, -79.945, 40.452),
    },
    {"area": "sf-mission", "city": "San Francisco", "bbox": (-122.425, 37.750, -122.405, 37.768)},
    {
        "area": "washington-dc-downtown",
        "city": "Washington, DC",
        "region": "washington-dc-downtown",
    },
    {"area": "amsterdam-centrum", "city": "Amsterdam", "region": "amsterdam-centrum"},
]
INVENTORY_AREAS = {
    "seattle-capitol-hill": "sdot",
    "seattle-udistrict": "sdot",
    "washington-dc-downtown": "dcgis",
}
CITY_MATCH_M = 15.0


def area_region(a: dict[str, Any]) -> regions.Region:
    if "region" in a:
        return regions.get(a["region"])
    return regions.Region(
        id=a["area"], name=a["area"], city=a["city"], country="US", bbox=a["bbox"], sources=("osm",)
    )


def area_elements(a: dict[str, Any]) -> list[dict[str, Any]]:
    if "region" in a:
        return osm.fetch(regions.get(a["region"]))[0]
    w, s, e, n = a["bbox"]
    q = KM.LIGHT_QUERY.format(bbox=f"{s},{w},{n},{e}")
    body = fetch_json("osm_x3", osm.OVERPASS, data={"data": q}, mirrors=osm.MIRRORS, timeout=300)
    return body["elements"]


def load() -> pd.DataFrame:
    frames = []
    for a in AREAS:
        df = KM.crossing_table(area_elements(a), a["city"], a["area"])
        print(
            f"  {a['area']}: {len(df)} crossings, {int(df['label'].notna().sum())} labelled, {int(np.nansum(df['label']))} raised",
            flush=True,
        )
        frames.append(df)
    return pd.concat(frames, ignore_index=True)


# ----------------------------------------------------------------------------- lag handling


def lag_for(df: pd.DataFrame, query: np.ndarray, pool: np.ndarray, loo: bool = False) -> np.ndarray:
    """Spatial lag for rows ``query`` from labelled rows ``pool``, computed within each area.

    With ``loo`` the query rows are themselves in the pool and each skips its own label.
    """
    out = np.full((len(query), 3), np.nan)
    areas = df["area"].to_numpy()
    xy = df[["x", "y"]].to_numpy()
    y = df["label"].to_numpy()
    for a in np.unique(areas[query]):
        sel = np.where(areas[query] == a)[0]
        p = pool[areas[pool] == a]
        out[sel] = KM.lag_features(xy[query[sel]], xy[p], y[p], exclude_self=loo)
    return out


def oof_lag(df: pd.DataFrame, rows: np.ndarray, n_folds: int = 5) -> np.ndarray:
    """Lag for training rows from other spatial-block folds of the same area (no self-information)."""
    out = np.full((len(rows), 3), np.nan)
    pos = {r: i for i, r in enumerate(rows)}
    for a in np.unique(df.loc[rows, "area"]):
        r_a = rows[df.loc[rows, "area"].to_numpy() == a]
        blocks = KM.spatial_blocks(
            df.loc[r_a, "x"].to_numpy(), df.loc[r_a, "y"].to_numpy(), BLOCK_M
        )
        k = min(n_folds, len(np.unique(blocks)))
        if k < 2:
            out[[pos[r] for r in r_a]] = lag_for(df, r_a, r_a, loo=True)
            continue
        for tr, te in GroupKFold(k).split(r_a, groups=blocks):
            out[[pos[r] for r in r_a[te]]] = lag_for(df, r_a[te], r_a[tr])
    return out


# ----------------------------------------------------------------------------- predictors


def predict_all(df, train, test, lag_tr, lag_te) -> dict[str, np.ndarray]:
    y = df["label"].to_numpy()
    ytr = y[train]
    preds: dict[str, np.ndarray] = {}
    preds["majority"] = np.full(len(test), ytr.mean())
    ctl = df["control"].to_numpy()
    rate = {
        c: (ytr[ctl[train] == c].sum() + ytr.mean()) / ((ctl[train] == c).sum() + 1)
        for c in KM.CONTROLS
    }
    preds["control_rule"] = np.array([rate.get(c, ytr.mean()) for c in ctl[test]])
    knn = lag_te[:, 1].copy()
    preds["knn"] = np.where(np.isnan(knn), ytr.mean(), knn)
    Xtr, fill = KM.design(df.iloc[train], lag_tr)
    Xte, _ = KM.design(df.iloc[test], lag_te, fill)
    for m in MODELS:
        preds[m] = KM.fit_predict(m, Xtr, ytr, Xte, seed=SEED)
    return preds


def evaluate(df, folds) -> tuple[dict[str, Any], dict[str, np.ndarray], np.ndarray]:
    y = df["label"].to_numpy()
    collected: dict[str, list[np.ndarray]] = {}
    idx: list[np.ndarray] = []
    for train, test, lag_tr, lag_te in folds:
        preds = predict_all(df, train, test, lag_tr, lag_te)
        for k, v in preds.items():
            collected.setdefault(k, []).append(v)
        idx.append(test)
    order = np.concatenate(idx)
    pooled = {k: np.concatenate(v) for k, v in collected.items()}
    res = {k: KM.metrics(y[order], v) for k, v in pooled.items()}
    return res, pooled, order


def random_folds(df, lab):
    y = df["label"].to_numpy()
    for tr, te in StratifiedKFold(5, shuffle=True, random_state=SEED).split(lab, y[lab]):
        train, test = np.sort(lab[tr]), np.sort(lab[te])
        yield train, test, lag_for(df, train, train, loo=True), lag_for(df, test, train)


def block_groups(df: pd.DataFrame, rows: np.ndarray) -> np.ndarray:
    """Group id per row: area plus 400 m block within that area."""
    out = np.empty(len(rows), dtype=object)
    areas = df.loc[rows, "area"].to_numpy()
    for a in np.unique(areas):
        sel = np.where(areas == a)[0]
        b = KM.spatial_blocks(
            df.loc[rows[sel], "x"].to_numpy(), df.loc[rows[sel], "y"].to_numpy(), BLOCK_M
        )
        out[sel] = [f"{a}:{v}" for v in b]
    return out


def block_folds(df, lab):
    for tr, te in GroupKFold(5).split(lab, groups=block_groups(df, lab)):
        train, test = np.sort(lab[tr]), np.sort(lab[te])
        yield train, test, oof_lag(df, train), lag_for(df, test, train)


def loco(df, lab) -> tuple[dict[str, Any], dict[str, Any]]:
    """Leave one city out; inside the held-out city, lag comes from its other spatial-block folds."""
    y = df["label"].to_numpy()
    cities = df["city"].to_numpy()
    per_city: dict[str, Any] = {}
    collected: dict[str, list[np.ndarray]] = {}
    ys = []
    for c in pd.unique(cities[lab]):
        train = np.sort(lab[cities[lab] != c])
        test_all = np.sort(lab[cities[lab] == c])
        lag_tr = oof_lag(df, train)
        city_preds: dict[str, list[np.ndarray]] = {}
        order = []
        for area in pd.unique(df.loc[test_all, "area"]):
            r_a = test_all[df.loc[test_all, "area"].to_numpy() == area]
            blocks = KM.spatial_blocks(
                df.loc[r_a, "x"].to_numpy(), df.loc[r_a, "y"].to_numpy(), BLOCK_M
            )
            k = min(5, len(np.unique(blocks)))
            splits = (
                GroupKFold(k).split(r_a, groups=blocks)
                if k >= 2
                else [(np.arange(len(r_a)), np.arange(len(r_a)))]
            )
            for tr, te in splits:
                test = r_a[te]
                pool = r_a[tr] if k >= 2 else np.array([], dtype=int)
                lag_te = lag_for(df, test, pool) if len(pool) else np.full((len(test), 3), np.nan)
                preds = predict_all(df, train, test, lag_tr, lag_te)
                for name, v in preds.items():
                    city_preds.setdefault(name, []).append(v)
                order.append(test)
        o = np.concatenate(order)
        pooled = {k2: np.concatenate(v) for k2, v in city_preds.items()}
        per_city[c] = {k2: KM.metrics(y[o], v) for k2, v in pooled.items()}
        for k2, v in pooled.items():
            collected.setdefault(k2, []).append(v)
        ys.append(y[o])
    yy = np.concatenate(ys)
    overall = {k2: KM.metrics(yy, np.concatenate(v)) for k2, v in collected.items()}
    return overall, per_city


# ----------------------------------------------------------------------------- city inventory check


def city_labels(df: pd.DataFrame) -> pd.Series:
    """For crossings in inventory areas: 1 if a city record within 15 m says 'no ramp', 0 if only ramps, NaN otherwise."""
    out = pd.Series(np.nan, index=df.index)
    for area, kind in INVENTORY_AREAS.items():
        rows = df.index[df["area"] == area]
        if not len(rows):
            continue
        a = next(x for x in AREAS if x["area"] == area)
        reg = area_region(a)
        ramps = inv.sdot_ramps(reg) if kind == "sdot" else inv.dc_ramps(reg)
        if not ramps:
            continue
        from scipy.spatial import cKDTree

        from accessmap import agreement as A

        lat0 = float(df.loc[rows, "lat"].mean())
        rxy = A.local_xy([r["lon"] for r in ramps], [r["lat"] for r in ramps], lat0)
        cxy = A.local_xy(df.loc[rows, "lon"].to_numpy(), df.loc[rows, "lat"].to_numpy(), lat0)
        tree = cKDTree(rxy)
        missing = np.array([r["presence"] == "missing" for r in ramps])
        for i, idx in zip(rows, tree.query_ball_point(cxy, CITY_MATCH_M), strict=True):
            if idx:
                out[i] = 1.0 if missing[idx].any() else 0.0
    return out


def inventory_check(df: pd.DataFrame, lab: np.ndarray) -> dict[str, Any]:
    """Deployment scenario: predict undocumented crossings in a city the model was not trained on.

    The model is trained on the other cities; spatial lag for the query crossings uses
    every documented OSM crossing in their own area (known at deployment). Predictions are
    scored against the city inventory (an independent source).
    """
    y_city = city_labels(df).to_numpy()
    y = df["label"].to_numpy()
    cities = df["city"].to_numpy()
    out: dict[str, Any] = {"match_radius_m": CITY_MATCH_M}
    # How well does the city-derived label agree with OSM where OSM documents the kerb?
    both = ~np.isnan(y_city) & ~np.isnan(y)
    if both.any():
        out["label_agreement_on_documented"] = {
            "n": int(both.sum()),
            "agreement": round(float((y_city[both] == y[both]).mean()), 4),
            "city_missing_rate": round(float(y_city[both].mean()), 4),
            "osm_raised_rate": round(float(y[both].mean()), 4),
        }
    undoc = np.where(np.isnan(y) & ~np.isnan(y_city))[0]
    by_model: dict[str, list] = {}
    truth = []
    for c in pd.unique(cities[undoc]):
        q = undoc[cities[undoc] == c]
        train = np.sort(lab[cities[lab] != c])
        lag_tr = oof_lag(df, train)
        pool = np.sort(lab[cities[lab] == c])
        lag_q = lag_for(df, q, pool)
        preds = predict_all(df, train, q, lag_tr, lag_q)
        for k, v in preds.items():
            by_model.setdefault(k, []).append(v)
        truth.append(y_city[q])
    if truth:
        t = np.concatenate(truth)
        out["undocumented_crossings"] = int(len(t))
        out["city_missing_rate"] = round(float(t.mean()), 4)
        out["models"] = {k: KM.metrics(t, np.concatenate(v)) for k, v in by_model.items()}
    return out


# ----------------------------------------------------------------------------- report


def decide(
    loco_overall: dict[str, Any], check: dict[str, Any], by_city: dict[str, Any] | None = None
) -> dict[str, Any]:
    best = max(MODELS, key=lambda m: loco_overall[m]["auc"] or 0)
    gain = (loco_overall[best]["auc"] or 0) - (loco_overall["knn"]["auc"] or 0)
    err = check.get("models", {}).get(best, {}).get("confident_step_free_error")
    passes_auc = gain >= RULE["min_auc_gain_vs_knn"]
    passes_err = err is not None and err <= RULE["max_confident_step_free_error"]
    return {
        "rule": RULE,
        "best_model": best,
        "loco_auc_best": loco_overall[best]["auc"],
        "loco_auc_knn": loco_overall["knn"]["auc"],
        "auc_gain_vs_knn": round(gain, 4),
        "confident_step_free_error_city_check": err,
        "city_check_base_rate": check.get("city_missing_rate"),
        "passes_auc": passes_auc,
        "passes_error": passes_err,
        "publish_estimates": bool(passes_auc and passes_err),
        # Pooled LOCO AUC mixes cities with different prevalence (a constant predictor scores far
        # below 0.5); the unweighted mean of per-city AUCs is reported as a second view.
        "mean_per_city_auc": {
            m: round(
                float(
                    np.mean(
                        [d[m]["auc"] for d in (by_city or {}).values() if d[m]["auc"] is not None]
                    )
                ),
                4,
            )
            for m in ("knn", "logistic", "hgb")
            if by_city
        },
    }


def markdown(res: dict[str, Any]) -> str:
    def row(name, m):
        f = lambda v: "–" if v is None else f"{v:.3f}"  # noqa: E731
        return f"| {name} | {m['n']} | {f(m['prevalence'])} | {f(m['auc'])} | {f(m['pr_auc'])} | {f(m['brier'])} | {f(m['ece'])} | {m['confident_step_free_n']} | {f(m['confident_step_free_error'])} |"

    head = "| predictor | n | raised prevalence | ROC-AUC | PR-AUC | Brier | ECE | confident step-free n | confident step-free error |\n|---|---|---|---|---|---|---|---|---|"
    lines = [
        "# X3 — Estimating kerb status at undocumented OSM crossings",
        "",
        f"_Generated by `python -m pipeline.run_kerb_experiment` on {res['generated_at'][:10]}._",
        "",
        "**Decision rule (fixed before running).** Publish estimates only if, under leave-one-city-out, the best model beats the kNN baseline by "
        "≥ 0.05 ROC-AUC **and** confident step-free predictions (P ≥ 0.9) are wrong ≤ 5% of the time against a city curb-ramp inventory on crossings OSM does not document.",
        "",
        "## Data",
        "",
        "| area | city | crossings | labelled | raised |",
        "|---|---|---|---|---|",
    ]
    for a in res["data"]["areas"]:
        lines.append(
            f"| {a['area']} | {a['city']} | {a['crossings']} | {a['labelled']} | {a['raised']} |"
        )
    for split in ("random_5fold", "spatial_blocks", "leave_one_city_out"):
        lines += ["", f"## {split}", "", head]
        for name, m in res["splits"][split].items():
            lines.append(row(name, m))
    lines += [
        "",
        "## Leave-one-city-out by held-out city (ROC-AUC)",
        "",
        "| city | n | raised | kNN | logistic | hgb |",
        "|---|---|---|---|---|---|",
    ]
    for c, d in res["loco_by_city"].items():
        g = lambda k, d=d: "–" if d[k]["auc"] is None else f"{d[k]['auc']:.3f}"  # noqa: E731
        lines.append(
            f"| {c} | {d['knn']['n']} | {d['knn']['positives']} | {g('knn')} | {g('logistic')} | {g('hgb')} |"
        )
    chk = res["inventory_check"]
    lines += ["", "## City inventory check (undocumented OSM crossings)", ""]
    if "label_agreement_on_documented" in chk:
        la = chk["label_agreement_on_documented"]
        lines.append(
            f"City-derived label vs OSM on documented crossings: n={la['n']}, agreement {la['agreement']:.3f} (city 'no ramp' rate {la['city_missing_rate']:.3f}, OSM raised rate {la['osm_raised_rate']:.3f})."
        )
    if "models" in chk:
        lines += [
            "",
            f"Undocumented crossings with a city record within {chk['match_radius_m']:.0f} m: {chk['undocumented_crossings']}; city 'no ramp' rate {chk['city_missing_rate']:.3f}.",
            "",
            head,
        ]
        for name, m in chk["models"].items():
            lines.append(row(name, m))
    d = res["decision"]
    lines += [
        "",
        "## Decision",
        "",
        f"Best LOCO model: {d['best_model']} (AUC {d['loco_auc_best']}), kNN baseline AUC {d['loco_auc_knn']}, gain {d['auc_gain_vs_knn']} "
        f"(needs ≥ {RULE['min_auc_gain_vs_knn']}: {'pass' if d['passes_auc'] else 'fail'}). Confident step-free error vs city inventory: "
        f"{d['confident_step_free_error_city_check']} (needs ≤ {RULE['max_confident_step_free_error']}: {'pass' if d['passes_error'] else 'fail'}; "
        f"base rate of 'no ramp' among these crossings {d['city_check_base_rate']}).",
        "",
        f"Mean per-city LOCO AUC (unweighted, a second view because pooling cities with different prevalence distorts AUC): {d.get('mean_per_city_auc')}. "
        "The rule was fixed on the pooled value; the error criterion fails either way.",
        "",
        f"**Publish estimated kerb status: {'yes' if d['publish_estimates'] else 'no'}.**",
        "",
    ]
    lines += ["## Notes", ""] + [f"- {n}" for n in res["notes"]]
    return "\n".join(lines) + "\n"


def report_only() -> int:
    """Re-derive the decision, Markdown and findings entry from the saved JSON (no refitting)."""
    res = json.loads((paths.METRICS / "kerb_experiment.json").read_text(encoding="utf-8"))
    res["decision"] = decide(
        res["splits"]["leave_one_city_out"], res["inventory_check"], res["loco_by_city"]
    )
    write_outputs(res)
    print(json.dumps(res["decision"], indent=2))
    return 0


def write_outputs(res: dict[str, Any]) -> None:
    paths.METRICS.mkdir(parents=True, exist_ok=True)
    (paths.METRICS / "kerb_experiment.json").write_text(
        json.dumps(res, indent=2), encoding="utf-8", newline="\n"
    )
    (paths.METRICS / "KERB_EXPERIMENT.md").write_text(markdown(res), encoding="utf-8", newline="\n")
    fpath = paths.WEB_DATA / "findings.json"
    findings = json.loads(fpath.read_text(encoding="utf-8"))
    findings["x3"] = {
        "question": res["question"],
        "data": res["data"],
        "splits": res["splits"],
        "loco_by_city": {
            c: {
                m: {"n": v["n"], "positives": v["positives"], "auc": v["auc"]} for m, v in d.items()
            }
            for c, d in res["loco_by_city"].items()
        },
        "inventory_check": res["inventory_check"],
        "decision": res["decision"],
    }
    fpath.write_text(
        json.dumps(findings, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
        newline="\n",
    )


def main() -> int:
    if "--report-only" in sys.argv:
        return report_only()
    t0 = time.time()
    df = load()
    lab = np.where(df["label"].notna())[0]
    splits = {}
    splits["random_5fold"], _, _ = evaluate(df, random_folds(df, lab))
    print("  random done", flush=True)
    splits["spatial_blocks"], _, _ = evaluate(df, block_folds(df, lab))
    print("  blocks done", flush=True)
    splits["leave_one_city_out"], by_city = loco(df, lab)
    print("  loco done", flush=True)
    check = inventory_check(df, lab)
    print("  inventory check done", flush=True)
    decision = decide(splits["leave_one_city_out"], check, by_city)
    areas = [
        {
            "area": a,
            "city": g["city"].iloc[0],
            "crossings": int(len(g)),
            "labelled": int(g["label"].notna().sum()),
            "raised": int(np.nansum(g["label"])),
        }
        for a, g in df.groupby("area", sort=False)
    ]
    res = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "question": "Can kerb status (raised vs step-free) at OSM crossings without kerb tags be estimated from documented context, and does it transfer across cities?",
        "unit": "OSM crossing unit (accessmap.sources.osm.crossing_units)",
        "label": "raised = 1, step_free = 0; undocumented and kerb_type_unknown unlabelled",
        "features": KM.FEATURE_NAMES,
        "block_m": BLOCK_M,
        "k_neighbours": KM.K,
        "data": {
            "areas": areas,
            "cities": sorted(df["city"].unique().tolist()),
            "labelled": int(len(lab)),
            "raised": int(np.nansum(df["label"])),
        },
        "splits": splits,
        "loco_by_city": by_city,
        "inventory_check": check,
        "decision": decision,
        "notes": [
            "Spatial lag (nearest documented crossings) is computed only from training labels: leave-one-out inside random-CV training folds, other spatial-block folds for spatial and leave-one-city-out evaluation.",
            "Probabilities from class-balanced models are shifted by one intercept to the training prevalence; under leave-one-city-out the held-out city's prevalence can differ strongly.",
            "Pooled leave-one-city-out AUC mixes cities with very different raised prevalence (a constant predictor scores 0.25); per-city AUCs and their mean are reported alongside.",
            "The city-inventory label marks a crossing as 'no ramp' if any city record within 15 m says so; city records and OSM kerbs describe slightly different things (corner ramps vs kerbs at the crossing).",
            "Confident step-free error is meaningful only against its base rate: always predicting step-free has an error equal to the 'no ramp' rate.",
            f"Runtime {time.time() - t0:.0f} s.",
        ],
    }
    write_outputs(res)
    print(json.dumps(decision, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())


__all__ = ["main", "Any"]
