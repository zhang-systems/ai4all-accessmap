"""Bootstrap confidence intervals for the headline ROC-AUC comparisons.

Usage::

    python -m pipeline.bootstrap_ci

Fold-to-fold standard deviations (reported by ``run_experiments``) are not
confidence intervals. Here, for the same folds as the main experiments, each
bootstrap replicate resamples the test rows *within every fold* (whole groups
for grouped evaluations: states / spatial blocks), recomputes each fold's
ROC-AUC and averages them. The 2.5th-97.5th percentiles give a 95% interval
for the mean per-fold AUC, the quantity reported in the main tables.

Why not pool out-of-fold scores? Folds with different prevalence produce
scores on different scales; concatenating them can push the pooled AUC far
from every per-fold AUC (we observed a pooled 0.44 for P3 where every fold is
~0.50), so pooled AUC is reported only as a diagnostic.

Writes ``reports/metrics/confidence_intervals.json`` and merges the result into
``web/public/data/research.json`` under ``"ci"``.
"""

from __future__ import annotations

import json
import sys
from typing import Any

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold, StratifiedKFold
from sklearn.neighbors import KNeighborsClassifier

from accessmap import criteria as C
from accessmap import housing, paths, pmr

SEED = 42
N_BOOT = 2000


def fold_scores(splits, fit_predict) -> list[tuple[np.ndarray, np.ndarray]]:
    """[(test_idx, scores)] for each fold."""
    return [(te, fit_predict(tr, te)) for tr, te in splits]


def _auc_or_none(y: np.ndarray, s: np.ndarray) -> float | None:
    return float(roc_auc_score(y, s)) if y.min() != y.max() else None


def bootstrap_fold_mean_auc(
    y: np.ndarray, folds: list[tuple[np.ndarray, np.ndarray]], groups: np.ndarray | None, rng
) -> dict[str, float]:
    per_fold = [_auc_or_none(y[te], sc) for te, sc in folds]
    point = float(np.mean([a for a in per_fold if a is not None]))
    pooled_idx = np.concatenate([te for te, _ in folds])
    pooled = float(roc_auc_score(y[pooled_idx], np.concatenate([sc for _, sc in folds])))
    prepared = []
    for te, sc in folds:
        if groups is None:
            prepared.append((te, sc, None))
        else:
            g = groups[te]
            members = [np.where(g == u)[0] for u in np.unique(g)]
            prepared.append((te, sc, members))
    stats = []
    for _ in range(N_BOOT):
        aucs = []
        for te, sc, members in prepared:
            if members is None:
                local = rng.integers(0, len(te), len(te))
            else:
                pick = rng.integers(0, len(members), len(members))
                local = np.concatenate([members[k] for k in pick])
            a = _auc_or_none(y[te][local], sc[local])
            if a is not None:
                aucs.append(a)
        if aucs:
            stats.append(np.mean(aucs))
    lo, hi = np.percentile(stats, [2.5, 97.5])
    return {
        "auc": round(point, 4),
        "ci_low": round(float(lo), 4),
        "ci_high": round(float(hi), 4),
        "pooled_auc_diagnostic": round(pooled, 4),
    }


def housing_cis(rng) -> dict[str, Any]:
    df = housing.load_labelled()
    y = 1 - df["target_ok"].to_numpy()
    state = df["aadress"].str.extract(r",\s*([A-Z]{2})\s*\d{5}")[0].fillna("unknown")
    groups = np.where((df["country"] == "USA").to_numpy(), state, df["country"].fillna("unknown"))
    latlon = np.radians(df[["lat", "long"]].to_numpy())
    emb = np.load(paths.HOUSING_EMBEDDINGS).astype(np.float32)
    emb /= np.linalg.norm(emb, axis=1, keepdims=True)

    def knn_geo(tr, te):
        m = KNeighborsClassifier(n_neighbors=15, metric="haversine", algorithm="ball_tree")
        return m.fit(latlon[tr], y[tr]).predict_proba(latlon[te])[:, 1]

    def knn_embed(tr, te):
        sims = emb[te] @ emb[tr].T
        idx = np.argpartition(-sims, 15, axis=1)[:, :15]
        return y[tr][idx].mean(axis=1)

    splits = {
        "random_5fold": (
            list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(latlon, y)),
            None,
        ),
        "grouped_by_state_5fold": (list(GroupKFold(5).split(latlon, y, groups=groups)), groups),
    }
    out: dict[str, Any] = {}
    for model_name, fp in (("location_knn", knn_geo), ("modernbert_knn", knn_embed)):
        out[model_name] = {}
        for split_name, (sp, g) in splits.items():
            out[model_name][split_name] = bootstrap_fold_mean_auc(y, fold_scores(sp, fp), g, rng)
            print(f"  H2 {model_name}/{split_name}: {out[model_name][split_name]}")
    return out


def pmr_cis(rng) -> dict[str, Any]:
    gdf = pmr.clean(pmr.load_raw())
    segs = gdf[~gdf["is_stop"]].reset_index(drop=True)
    y_all = 1 - C.original_label(segs["width"], segs["curb"]).to_numpy()
    strict = (
        segs["path_type"].eq("walk") & ~segs["is_crossing"] & segs["width_fill"].isin([0, 1])
    ).to_numpy()
    ds = segs.loc[strict].reset_index(drop=True)
    y = y_all[strict]
    X = np.c_[
        ds["length"].to_numpy(),
        ds["walk_bike_connection"].eq("Yes").to_numpy(),
        ds["walk_pt_connection"].eq("Yes").to_numpy(),
        ds["sidewalk_id"].notna().to_numpy(),
    ].astype(float)
    cx, cy = ds.geometry.centroid.x.to_numpy(), ds.geometry.centroid.y.to_numpy()
    blocks = np.floor(cx / 250).astype(int) * 10_000 + np.floor(cy / 250).astype(int)

    def gb(tr, te):
        m = HistGradientBoostingClassifier(max_depth=4, class_weight="balanced", random_state=SEED)
        return m.fit(X[tr], y[tr]).predict_proba(X[te])[:, 1]

    sp = list(GroupKFold(5).split(X, y, groups=blocks))
    res = bootstrap_fold_mean_auc(y, fold_scores(sp, gb), blocks, rng)
    print(f"  P3 measured sidewalks / spatial blocks: {res}")
    return {"measured_sidewalks_spatial_blocks": res}


def main() -> int:
    rng = np.random.default_rng(SEED)
    result = {
        "method": f"Mean per-fold ROC-AUC with a 95% percentile bootstrap ({N_BOOT} replicates) that "
        "resamples test rows within each fold, or whole groups (states / 250 m blocks) for grouped "
        "evaluations. Pooled out-of-fold AUC is included as a diagnostic only.",
        "housing": housing_cis(rng),
        "pmr": pmr_cis(rng),
    }
    out = paths.METRICS / "confidence_intervals.json"
    out.write_text(json.dumps(result, indent=2), encoding="utf-8", newline="\n")
    research_path = paths.WEB_DATA / "research.json"
    research = json.loads(research_path.read_text(encoding="utf-8"))
    research["ci"] = result
    research_path.write_text(
        json.dumps(research, separators=(",", ":")), encoding="utf-8", newline="\n"
    )
    print(f"[ok] wrote {out.relative_to(paths.ROOT)} and merged into research.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
