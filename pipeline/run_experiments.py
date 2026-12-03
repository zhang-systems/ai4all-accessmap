"""Reproducible experiment suite for AccessMap 2.0.

Usage::

    python -m pipeline.run_experiments            # everything (needs ModernBERT for R1)
    python -m pipeline.run_experiments --no-semantic   # skip live query embedding

Writes ``reports/metrics/experiments.json`` (full results),
``reports/metrics/EXPERIMENTS.md`` (generated tables) and
``web/public/data/research.json`` (what the Research page renders).

Experiments
-----------
P1  Replicate notebook 03 (random 80/20 split) and show a depth-2 tree recovers the rule.
P2  Predict the v1 label from attributes *outside* the rule, under random,
    spatial-block and cross-district evaluation.
H1  Replicate the Housing Random Forest with and without ``state``.
H2  Geographic leakage: location-only and embedding-only classifiers evaluated
    with random folds vs. folds grouped by state.
R1  Known-item address search on perturbed queries: exact, fuzzy, trigram,
    BM25, ModernBERT and reciprocal-rank-fusion hybrids.
R2  What "similar address" means: geography of semantic vs. lexical neighbours.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, recall_score
from sklearn.model_selection import GroupKFold, StratifiedKFold, train_test_split
from sklearn.neighbors import KNeighborsClassifier
from sklearn.preprocessing import LabelEncoder
from sklearn.tree import DecisionTreeClassifier, export_text

from accessmap import criteria as C
from accessmap import housing, paths, pmr
from accessmap.evaluation import haversine_km, majority_baseline, run_cv
from accessmap.retrieval.lexical import BM25Index, TrigramIndex, reciprocal_rank_fusion, top_k
from accessmap.retrieval.normalize import normalize

warnings.filterwarnings("ignore")
SEED = 42


def _rf(**kw) -> RandomForestClassifier:
    params = dict(
        n_estimators=200, max_depth=10, class_weight="balanced", random_state=SEED, n_jobs=-1
    )
    params.update(kw)
    return RandomForestClassifier(**params)


def _fit_proba(model_factory, X: np.ndarray, y: np.ndarray):
    def fp(tr, te):
        m = model_factory()
        m.fit(X[tr], y[tr])
        return m.predict_proba(X[te])[:, 1]

    return fp


def _round(obj: Any) -> Any:
    if isinstance(obj, float):
        return round(obj, 4)
    if isinstance(obj, dict):
        return {k: _round(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_round(v) for v in obj]
    return obj


# --------------------------------------------------------------------------- PMR
def pmr_experiments() -> dict[str, Any]:
    gdf = pmr.clean(pmr.load_raw())
    label = C.original_label(gdf["width"], gdf["curb"]).to_numpy()
    y_bad = 1 - label  # positive = not accessible

    # P1: notebook replication --------------------------------------------------
    X_legacy = pmr.legacy_feature_frame(gdf)
    Xtr, Xte, ytr, yte = train_test_split(
        X_legacy, label, test_size=0.2, random_state=SEED, stratify=label
    )
    rf = _rf(n_jobs=None).fit(Xtr, ytr)
    acc = accuracy_score(yte, rf.predict(Xte))
    stump = DecisionTreeClassifier(max_depth=2, random_state=SEED).fit(
        Xtr[["obstacle_free_width_float", "curb_height_max"]], ytr
    )
    stump_acc = accuracy_score(
        yte, stump.predict(Xte[["obstacle_free_width_float", "curb_height_max"]])
    )
    p1 = {
        "description": "Notebook 03 setup: 80/20 stratified split, RF(200 trees, depth 10) on 6 features "
        "including both inputs of the label rule.",
        "test_rows": len(yte),
        "rf_accuracy": acc,
        "majority_baseline": float(max(yte.mean(), 1 - yte.mean())),
        "depth2_tree_accuracy": stump_acc,
        "depth2_tree_rules": export_text(
            stump, feature_names=["width_m", "curb_m"], show_weights=False
        ).strip(),
        "importances": dict(
            zip(X_legacy.columns, np.round(rf.feature_importances_, 4).tolist(), strict=True)
        ),
        "interpretation": "A two-split decision tree on width and curb height alone matches the forest. "
        "The 100% figure measures rule reconstruction, not predictive skill.",
    }

    # P2: features outside the rule ----------------------------------------------
    segs_mask = ~gdf["is_stop"].to_numpy()
    df = gdf.loc[segs_mask].reset_index(drop=True)
    y = y_bad[segs_mask]
    base = pd.DataFrame(
        {
            "length": df["length"].fillna(df["length"].median()),
            "crossing": df["is_crossing"].astype(int),
            "walk_bike": df["walk_bike_connection"].eq("Yes").astype(int),
            "walk_pt": df["walk_pt_connection"].eq("Yes").astype(int),
        }
    )
    cats = pd.get_dummies(df[["path_type", "crossing_type"]].fillna("none").astype(str), dtype=int)
    fill = pd.get_dummies(
        df["width_fill"].fillna(-1).astype(int).astype(str), prefix="width_fill", dtype=int
    )
    feature_sets = {
        "context_only": pd.concat([base, cats], axis=1),
        "context_plus_width_fill": pd.concat([base, cats, fill], axis=1),
    }
    cx = df.geometry.centroid.x.to_numpy()
    cy = df.geometry.centroid.y.to_numpy()
    blocks = np.floor(cx / 250).astype(int) * 10_000 + np.floor(cy / 250).astype(int)
    district = df["district"].to_numpy()

    split_defs = {
        "random_5fold": list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(base, y)),
        "spatial_blocks_250m_5fold": list(GroupKFold(5).split(base, y, groups=blocks)),
        "cross_district": [
            (np.where(district == "osdorp")[0], np.where(district == "nieuwmarkt")[0]),
            (np.where(district == "nieuwmarkt")[0], np.where(district == "osdorp")[0]),
        ],
    }
    p2: dict[str, Any] = {
        "description": "Predict 'not accessible' (v1 rule) WITHOUT width or curb height. "
        "context_only = length, crossing, crossing type, path type, connection flags. "
        "context_plus_width_fill adds the width-imputation code, which partly encodes width "
        "(code 3 = smallest category) and is therefore a leakage check.",
        "positive_class": "not accessible",
        "prevalence": float(y.mean()),
        "n": len(y),
        "n_spatial_blocks": int(len(np.unique(blocks))),
        "results": {},
    }
    for fs_name, Xdf in feature_sets.items():
        X = Xdf.to_numpy(dtype=float)
        for split_name, splits in split_defs.items():
            key = f"{fs_name}/{split_name}"
            p2["results"][key] = {
                "majority": run_cv(splits, y, majority_baseline(y)),
                "logistic": run_cv(
                    splits,
                    y,
                    _fit_proba(
                        lambda: LogisticRegression(max_iter=2000, class_weight="balanced"), X, y
                    ),
                ),
                "gradient_boosting": run_cv(
                    splits,
                    y,
                    _fit_proba(
                        lambda: HistGradientBoostingClassifier(
                            max_depth=6, class_weight="balanced", random_state=SEED
                        ),
                        X,
                        y,
                    ),
                ),
            }
            print(
                f"  P2 {key}: GB bal-acc {p2['results'][key]['gradient_boosting']['balanced_accuracy']}"
            )

    # Where does the context signal come from? Failure rate by segment kind.
    kind = np.where(
        df["is_crossing"],
        "crossing: " + df["crossing_type"].fillna("no curb source"),
        df["path_type"].fillna("unknown"),
    )
    by_kind = pd.DataFrame({"kind": kind, "bad": y}).groupby("kind")["bad"].agg(["count", "mean"])
    p2["fail_rate_by_kind"] = {
        k: {"count": int(r["count"]), "fail_rate": float(r["mean"])} for k, r in by_kind.iterrows()
    }
    p2["interpretation"] = (
        "Context features beat the baseline under every split, but the signal is structural: "
        "only crossings whose curb was derived from curb-height data and ordinary sidewalks can "
        "fail the rule at all; bike paths, connections and other crossings received standard widths "
        "and no curb value, so they never fail. The model learns how the dataset was assembled."
    )

    # P3: the strict version — measured sidewalks only, where only width can fail.
    strict = (
        df["path_type"].eq("walk") & ~df["is_crossing"] & df["width_fill"].isin([0, 1])
    ).to_numpy()
    ds = df.loc[strict].reset_index(drop=True)
    ys = y[strict]
    Xs = np.c_[
        ds["length"].to_numpy(),
        ds["walk_bike_connection"].eq("Yes").to_numpy(),
        ds["walk_pt_connection"].eq("Yes").to_numpy(),
        ds["sidewalk_id"].notna().to_numpy(),
    ].astype(float)
    blocks_s = blocks[strict]
    district_s = district[strict]
    strict_splits = {
        "random_5fold": list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(Xs, ys)),
        "spatial_blocks_250m_5fold": list(GroupKFold(5).split(Xs, ys, groups=blocks_s)),
        "cross_district": [
            (np.where(district_s == "osdorp")[0], np.where(district_s == "nieuwmarkt")[0]),
            (np.where(district_s == "nieuwmarkt")[0], np.where(district_s == "osdorp")[0]),
        ],
    }
    p3: dict[str, Any] = {
        "description": "Measured sidewalk segments only (walk, not a crossing, width_fill 0/1): "
        "can segment length, connection flags or having a sidewalk_id predict a too-narrow sidewalk?",
        "n": int(strict.sum()),
        "prevalence": float(ys.mean()),
        "results": {},
    }
    for split_name, splits in strict_splits.items():
        p3["results"][split_name] = {
            "majority": run_cv(splits, ys, majority_baseline(ys)),
            "gradient_boosting": run_cv(
                splits,
                ys,
                _fit_proba(
                    lambda: HistGradientBoostingClassifier(
                        max_depth=4, class_weight="balanced", random_state=SEED
                    ),
                    Xs,
                    ys,
                ),
            ),
        }
        print(
            f"  P3 {split_name}: GB AUC {p3['results'][split_name]['gradient_boosting']['roc_auc']}"
        )
    return {"P1": p1, "P2": p2, "P3": p3}


# ----------------------------------------------------------------------- Housing
def housing_experiments(emb: np.ndarray) -> dict[str, Any]:
    df = housing.load_labelled()
    y_ok = df["target_ok"].to_numpy()
    y = 1 - y_ok  # positive = sidewalk NOT ok
    state = df["aadress"].str.extract(r",\s*([A-Z]{2})\s*\d{5}")[0].fillna("unknown")

    # H1: notebook replication -------------------------------------------------
    feats = df[["house_types", "house_types:confidence", "residential_yes:confidence"]].copy()
    feats["house_types"] = LabelEncoder().fit_transform(feats["house_types"].fillna("unknown"))
    feats = feats.fillna(feats.median(numeric_only=True))
    with_state = feats.assign(state=LabelEncoder().fit_transform(state))
    h1 = {}
    for name, X in (("with_state", with_state), ("without_state", feats)):
        Xtr, Xte, ytr, yte = train_test_split(
            X, y_ok, test_size=0.2, random_state=SEED, stratify=y_ok
        )
        m = _rf(n_jobs=None).fit(Xtr, ytr)
        pred = m.predict(Xte)
        h1[name] = {
            "accuracy": float(accuracy_score(yte, pred)),
            "majority_baseline": float(max(yte.mean(), 1 - yte.mean())),
            "recall_not_ok": float(recall_score(yte, pred, pos_label=0)),
            "importances": dict(
                zip(X.columns, np.round(m.feature_importances_, 4).tolist(), strict=True)
            ),
        }

    # H2: geographic leakage ----------------------------------------------------
    us = (df["country"] == "USA").to_numpy()
    groups = np.where(us, state, df["country"].fillna("unknown"))
    lat, lon = df["lat"].to_numpy(), df["long"].to_numpy()
    latlon = np.radians(np.c_[lat, lon])
    emb_n = emb / np.linalg.norm(emb, axis=1, keepdims=True)
    split_defs = {
        "random_5fold": list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(latlon, y)),
        "grouped_by_state_5fold": list(GroupKFold(5).split(latlon, y, groups=groups)),
    }

    def knn_geo(tr, te):
        m = KNeighborsClassifier(n_neighbors=15, metric="haversine", algorithm="ball_tree")
        m.fit(latlon[tr], y[tr])
        return m.predict_proba(latlon[te])[:, 1]

    def knn_embed(tr, te):
        sims = emb_n[te] @ emb_n[tr].T
        idx = np.argpartition(-sims, 15, axis=1)[:, :15]
        return y[tr][idx].mean(axis=1)

    def state_rate(tr, te):
        rates = pd.Series(y[tr]).groupby(groups[tr]).mean()
        prior = y[tr].mean()
        return pd.Series(groups[te]).map(rates).fillna(prior).to_numpy()

    house_X = feats.to_numpy(dtype=float)
    h2: dict[str, Any] = {
        "description": "Positive class = sidewalk judged NOT ok. Random folds let a test address "
        "share a state (and often a street) with training addresses; grouped folds hold out "
        "whole states, which is what predicting for an unseen region requires.",
        "positive_class": "sidewalk not ok",
        "prevalence": float(y.mean()),
        "n": len(y),
        "n_groups": int(len(np.unique(groups))),
        "results": {},
    }
    for split_name, splits in split_defs.items():
        h2["results"][split_name] = {
            "majority": run_cv(splits, y, majority_baseline(y)),
            "house_features_rf": run_cv(
                splits, y, _fit_proba(lambda: _rf(n_estimators=100), house_X, y)
            ),
            "state_base_rate": run_cv(splits, y, state_rate),
            "location_knn": run_cv(splits, y, knn_geo),
            "modernbert_knn": run_cv(splits, y, knn_embed),
        }
        print(
            f"  H2 {split_name}: geo-kNN AUC {h2['results'][split_name]['location_knn']['roc_auc']}"
        )

    # Spatial clustering context.
    from sklearn.neighbors import BallTree

    tree = BallTree(latlon, metric="haversine")
    dist, _ = tree.query(latlon, k=2)
    nn_km = dist[:, 1] * 6371.0088
    h2["nearest_neighbour_km"] = {
        "median": float(np.median(nn_km)),
        "p90": float(np.percentile(nn_km, 90)),
        "share_within_1km": float((nn_km < 1).mean()),
    }
    return {"H1": h1, "H2": h2}


# --------------------------------------------------------------------- Retrieval
ABBREV = {
    "Street": "St", "Avenue": "Ave", "Road": "Rd", "Drive": "Dr", "Boulevard": "Blvd",
    "Lane": "Ln", "Court": "Ct", "Place": "Pl", "Terrace": "Ter", "Circle": "Cir",
    "Southwest": "SW", "Southeast": "SE", "Northwest": "NW", "Northeast": "NE",
    "North": "N", "South": "S", "East": "E", "West": "W",
}  # fmt: skip


def perturb(address: str, kind: str, rng: np.random.Generator) -> str:
    parts = [p.strip() for p in address.split(",") if p.strip()]
    if kind == "verbatim":
        return address
    if kind == "lower_nopunct":
        return address.lower().replace(",", "").replace(".", "")
    if kind == "abbreviated":
        return " ".join(ABBREV.get(w, w) for w in address.replace(",", " ,").split()).replace(
            " ,", ","
        )
    if kind == "typo":
        chars = list(address)
        letters = [i for i, c in enumerate(chars) if c.isalpha()]
        for _ in range(2):
            if len(letters) < 3:
                break
            i = int(rng.choice(letters))
            op = rng.integers(3)
            if op == 0:
                chars[i] = ""
            elif op == 1:
                chars[i] = chr(ord("a") + int(rng.integers(26)))
            elif i + 1 < len(chars):
                chars[i], chars[i + 1] = chars[i + 1], chars[i]
        return "".join(chars)
    if kind == "typo_heavy":
        q = address
        for _ in range(2):
            q = perturb(q, "typo", rng)
        return q
    if kind == "reordered":
        return " ".join(reversed(parts[:-1])) if len(parts) >= 3 else address
    if kind == "street_city":
        return ", ".join(parts[:2]) if len(parts) >= 2 else address
    if kind == "street_only":
        return parts[0]
    if kind == "no_house_number":
        return ", ".join([strip_number(parts[0])] + parts[1:2]) if len(parts) >= 2 else address
    raise ValueError(kind)


def strip_number(street: str) -> str:
    toks = street.split()
    return " ".join(toks[1:]) if len(toks) > 1 and any(ch.isdigit() for ch in toks[0]) else street


QUERY_KINDS = (
    "verbatim", "lower_nopunct", "abbreviated", "typo", "typo_heavy",
    "reordered", "street_city", "street_only", "no_house_number",
)  # fmt: skip


def retrieval_experiments(emb: np.ndarray, model=None, n_targets: int = 600) -> dict[str, Any]:
    df = housing.load_labelled()
    docs = df["address"].tolist()
    norm_docs = [normalize(d) for d in docs]
    norm_to_ids: dict[str, list[int]] = {}
    for i, n in enumerate(norm_docs):
        norm_to_ids.setdefault(n, []).append(i)

    street_keys = [
        normalize(strip_number(str(st or "")) + " " + str(c or ""))
        for st, c in zip(df["street"], df["city"], strict=True)
    ]
    street_to_ids: dict[str, list[int]] = {}
    for i, key in enumerate(street_keys):
        street_to_ids.setdefault(key, []).append(i)

    t0 = time.perf_counter()
    tri, bm = TrigramIndex(docs), BM25Index(docs)
    build_ms = (time.perf_counter() - t0) * 1000
    emb_n = emb / np.linalg.norm(emb, axis=1, keepdims=True)

    rng = np.random.default_rng(SEED)
    targets = rng.choice(len(docs), n_targets, replace=False)
    queries = [(int(t), kind, perturb(docs[t], kind, rng)) for t in targets for kind in QUERY_KINDS]

    q_emb = None
    encode_ms = None
    if model is not None:
        t0 = time.perf_counter()
        q_emb = model.encode(
            ["search_query: " + q for _, _, q in queries], batch_size=64, normalize_embeddings=True
        )
        encode_ms = (time.perf_counter() - t0) * 1000 / len(queries)

    from rapidfuzz import fuzz, process

    def rank_exact(q: str, qi: int) -> list[int]:
        return norm_to_ids.get(normalize(q), [])

    def rank_fuzzy(q: str, qi: int) -> list[int]:
        res = process.extract(normalize(q), norm_docs, scorer=fuzz.WRatio, limit=50)
        return [r[2] for r in res]

    def rank_tri(q: str, qi: int) -> list[int]:
        return top_k(tri.scores(q), 50).tolist()

    def rank_bm25(q: str, qi: int) -> list[int]:
        s = bm.scores(q)
        return [i for i in top_k(s, 50).tolist() if s[i] > 0]

    def rank_sem(q: str, qi: int) -> list[int]:
        return top_k(emb_n @ q_emb[qi], 50).tolist()

    def fuse(*rankers):
        def r(q: str, qi: int) -> list[int]:
            fused = reciprocal_rank_fusion([rk(q, qi) for rk in rankers])
            return [d for d, _ in sorted(fused.items(), key=lambda kv: (-kv[1], kv[0]))][:50]

        return r

    methods: dict[str, Any] = {
        "exact_normalized": rank_exact,
        "fuzzy_wratio": rank_fuzzy,
        "trigram_tfidf": rank_tri,
        "bm25": rank_bm25,
        "hybrid_trigram_bm25": fuse(rank_tri, rank_bm25),
    }
    if q_emb is not None:
        methods["modernbert"] = rank_sem
        methods["hybrid_trigram_bm25_modernbert"] = fuse(rank_tri, rank_bm25, rank_sem)

    results: dict[str, Any] = {}
    for name, ranker in methods.items():
        per_kind: dict[str, dict[str, list[float]]] = {
            k: {"r1": [], "r5": [], "rr": []} for k in QUERY_KINDS
        }
        t0 = time.perf_counter()
        for qi, (target, kind, q) in enumerate(queries):
            ranking = ranker(q, qi)[:10]
            if kind == "no_house_number":
                relevant = set(street_to_ids[street_keys[target]])
            else:
                relevant = set(norm_to_ids[norm_docs[target]])
            rank = next((r for r, d in enumerate(ranking, start=1) if d in relevant), None)
            per_kind[kind]["r1"].append(float(rank == 1))
            per_kind[kind]["r5"].append(float(rank is not None and rank <= 5))
            per_kind[kind]["rr"].append(1.0 / rank if rank else 0.0)
        ms = (time.perf_counter() - t0) * 1000 / len(queries)
        if name in ("modernbert", "hybrid_trigram_bm25_modernbert") and encode_ms:
            ms += encode_ms
        results[name] = {
            "by_kind": {
                k: {
                    "recall_at_1": float(np.mean(v["r1"])),
                    "recall_at_5": float(np.mean(v["r5"])),
                    "mrr_at_10": float(np.mean(v["rr"])),
                }
                for k, v in per_kind.items()
            },
            "overall": {
                "recall_at_1": float(np.mean([x for v in per_kind.values() for x in v["r1"]])),
                "recall_at_5": float(np.mean([x for v in per_kind.values() for x in v["r5"]])),
                "mrr_at_10": float(np.mean([x for v in per_kind.values() for x in v["rr"]])),
            },
            "ms_per_query": ms,
        }
        print(f"  R1 {name}: MRR {results[name]['overall']['mrr_at_10']:.3f}  {ms:.2f} ms/q")

    r1 = {
        "description": f"Known-item search: for {n_targets} random dataset addresses, {len(QUERY_KINDS)} query "
        f"variants each ({len(queries):,} queries). A hit is any record whose normalised address equals "
        "the target's; for 'no_house_number' any record on the same street in the same city counts. "
        "Queries are synthetic perturbations; 'abbreviated' uses abbreviations the normaliser also "
        "knows, so it favours normalised lexical methods.",
        "n_targets": n_targets,
        "n_queries": len(queries),
        "query_kinds": list(QUERY_KINDS),
        "examples": {kind: q for (_, kind, q) in queries[: len(QUERY_KINDS)]},
        "index_build_ms": build_ms,
        "query_encoding_ms_cpu": encode_ms,
        "methods": results,
    }

    # R1b: out-of-corpus detection ---------------------------------------------
    # Most addresses a user types are NOT in this 6,425-record dataset. A good
    # search must say "not covered" instead of silently returning the nearest
    # string. Negatives: real target addresses with a house number that does not
    # exist on that street in the corpus, and invented street names in real cities.
    import re as _re

    from sklearn.metrics import roc_auc_score

    corpus = set(norm_docs)
    fake_streets = [
        "Juniper Hollow Lane",
        "Quarry Bend Road",
        "Larkspur Commons Way",
        "Osprey Meadow Court",
    ]
    negatives: list[str] = []
    for t in targets:
        parts = [p.strip() for p in docs[t].split(",") if p.strip()]
        m = _re.match(r"^(\d+)(.*)$", parts[0])
        if m:
            for off in (2, 4, 6, 8, 12, 20, 40):
                cand = f"{int(m.group(1)) + off}{m.group(2)}, " + ", ".join(parts[1:])
                if normalize(cand) not in corpus:
                    negatives.append(cand)
                    break
        if len(parts) >= 3:
            cand = (
                f"{int(rng.integers(10, 9999))} {fake_streets[int(rng.integers(len(fake_streets)))]}, "
                + ", ".join(parts[1:])
            )
            if normalize(cand) not in corpus:
                negatives.append(cand)
    positives = [q for (_, kind, q) in queries if kind in ("verbatim", "typo", "abbreviated")]
    neg_emb = None
    if model is not None:
        neg_emb = model.encode(
            ["search_query: " + q for q in negatives], batch_size=64, normalize_embeddings=True
        )
        pos_emb = np.asarray(
            [
                q_emb[i]
                for i, (_, kind, _q) in enumerate(queries)
                if kind in ("verbatim", "typo", "abbreviated")
            ]
        )

    def number_matches(q: str, doc_id: int) -> bool:
        qn = [t for t in normalize(q).split() if t.isdigit()]
        dn = [t for t in norm_docs[doc_id].split() if t.isdigit()]
        return bool(qn) and bool(dn) and qn[0] == dn[0]

    detectors = {
        "trigram_top_score": lambda qs, _e: [float(tri.scores(q).max()) for q in qs],
        "bm25_top_score": lambda qs, _e: [float(bm.scores(q).max()) for q in qs],
        "trigram_top_score_and_house_number": lambda qs, _e: [
            float(tri.scores(q).max())
            * (1.0 if number_matches(q, int(top_k(tri.scores(q), 1)[0])) else 0.5)
            for q in qs
        ],
    }
    if neg_emb is not None:
        detectors["modernbert_top_cosine"] = lambda qs, e: [float((emb_n @ v).max()) for v in e]
    ooc: dict[str, Any] = {
        "description": "Can the top score tell an address that IS in the dataset from one that is not? "
        f"{len(positives):,} in-corpus queries (verbatim/typo/abbreviated) vs {len(negatives):,} "
        "out-of-corpus queries (non-existent house number on a real street, or invented street "
        "in a real city). Threshold chosen to keep 95% of in-corpus queries.",
        "n_positive": len(positives),
        "n_negative": len(negatives),
        "methods": {},
    }
    for name, det in detectors.items():
        pos_s = np.array(det(positives, pos_emb if neg_emb is not None else None))
        neg_s = np.array(det(negatives, neg_emb))
        thr = float(np.quantile(pos_s, 0.05))
        ooc["methods"][name] = {
            "roc_auc": float(
                roc_auc_score(np.r_[np.ones(len(pos_s)), np.zeros(len(neg_s))], np.r_[pos_s, neg_s])
            ),
            "threshold_at_95_recall": thr,
            "false_accept_rate": float((neg_s >= thr).mean()),
        }
        print(
            f"  R1b {name}: AUC {ooc['methods'][name]['roc_auc']:.3f} FAR {ooc['methods'][name]['false_accept_rate']:.3f}"
        )
    r1["out_of_corpus"] = ooc

    # R2: what does "similar" mean? ---------------------------------------------
    lat, lon = df["lat"].to_numpy(), df["long"].to_numpy()
    state = df["state"].fillna(df["country"]).to_numpy()
    city = (df["city"].fillna("") + "|" + df["state"].fillna("")).to_numpy()
    zips = df["zip"].fillna("").to_numpy()
    ok = df["target_ok"].to_numpy()
    sims = emb_n @ emb_n.T
    np.fill_diagonal(sims, -np.inf)
    k = 5
    sem_nn = np.argsort(-sims, axis=1)[:, :k]
    lex = tri.matrix @ tri.matrix.T
    lex = lex.toarray()
    np.fill_diagonal(lex, -np.inf)
    lex_nn = np.argsort(-lex, axis=1)[:, :k]
    from sklearn.neighbors import BallTree

    tree = BallTree(np.radians(np.c_[lat, lon]), metric="haversine")
    _, geo_nn = tree.query(np.radians(np.c_[lat, lon]), k=k + 1)
    geo_nn = geo_nn[:, 1:]

    def describe(nn: np.ndarray) -> dict[str, float]:
        rows = np.repeat(np.arange(len(df)), k)
        cols = nn.ravel()
        d = haversine_km(lat[rows], lon[rows], lat[cols], lon[cols])
        same_label = (ok[rows] == ok[cols]).mean()
        return {
            "same_state": float((state[rows] == state[cols]).mean()),
            "same_city": float((city[rows] == city[cols]).mean()),
            "same_zip": float(((zips[rows] == zips[cols]) & (zips[rows] != "")).mean()),
            "median_km": float(np.median(d)),
            "share_within_5km": float((d < 5).mean()),
            "same_sidewalk_label": float(same_label),
        }

    p = ok.mean()
    r2 = {
        "description": f"Top-{k} neighbours of every labelled address under three notions of similarity.",
        "k": k,
        "chance_same_label": float(p**2 + (1 - p) ** 2),
        "modernbert": describe(sem_nn),
        "trigram_tfidf": describe(lex_nn),
        "geographic": describe(geo_nn),
    }
    return {"R1": r1, "R2": r2}


# ------------------------------------------------------------------------ Report
def fmt(x: Any) -> str:
    if isinstance(x, dict) and "mean" in x:
        return "–" if x["mean"] is None else f"{x['mean']:.3f} ± {x['std']:.3f}"
    if isinstance(x, float):
        return f"{x:.3f}"
    return str(x)


def markdown(res: dict[str, Any]) -> str:
    out = [
        "# AccessMap 2.0 — experiment results",
        "",
        "_Generated by `python -m pipeline.run_experiments`. Do not edit by hand._",
        "",
    ]
    p1 = res["pmr"]["P1"]
    out += [
        "## P1 · Replicating the Amsterdam model",
        "",
        f"- Random Forest test accuracy: **{p1['rf_accuracy']:.4f}** (majority baseline {p1['majority_baseline']:.4f}, n={p1['test_rows']:,})",
        f"- Depth-2 decision tree on width + curb only: **{p1['depth2_tree_accuracy']:.4f}**",
        f"- {p1['interpretation']}",
        "",
        "```",
        p1["depth2_tree_rules"],
        "```",
        "",
        "## P2 · Predicting accessibility without the rule's inputs",
        "",
        res["pmr"]["P2"]["description"],
        "",
        "| Features / evaluation | Model | Balanced acc. | ROC-AUC | PR-AUC | Recall (not acc.) |",
        "|---|---|---|---|---|---|",
    ]
    for key, models in res["pmr"]["P2"]["results"].items():
        for m, r in models.items():
            out.append(
                f"| {key} | {m} | {fmt(r['balanced_accuracy'])} | {fmt(r['roc_auc'])} | {fmt(r['pr_auc'])} | {fmt(r['recall_pos'])} |"
            )
    h1 = res["housing"]["H1"]
    out += [
        "",
        f"Prevalence of 'not accessible': {res['pmr']['P2']['prevalence']:.3f}.",
        "",
        "## H1 · Replicating the Housing model",
        "",
        "| Variant | Accuracy | Majority baseline | Recall (not OK) |",
        "|---|---|---|---|",
    ]
    for name, r in h1.items():
        out.append(
            f"| {name} | {r['accuracy']:.3f} | {r['majority_baseline']:.3f} | {r['recall_not_ok']:.3f} |"
        )
    out += [
        "",
        "## H2 · Geographic leakage",
        "",
        res["housing"]["H2"]["description"],
        "",
        "| Evaluation | Model | Balanced acc. | ROC-AUC | PR-AUC |",
        "|---|---|---|---|---|",
    ]
    for split, models in res["housing"]["H2"]["results"].items():
        for m, r in models.items():
            out.append(
                f"| {split} | {m} | {fmt(r['balanced_accuracy'])} | {fmt(r['roc_auc'])} | {fmt(r['pr_auc'])} |"
            )
    nn = res["housing"]["H2"]["nearest_neighbour_km"]
    out += [
        "",
        f"Median distance to nearest other labelled address: {nn['median']:.2f} km; {nn['share_within_1km']:.1%} within 1 km.",
        "",
    ]
    r1 = res["retrieval"]["R1"]
    out += [
        "## R1 · Address search",
        "",
        r1["description"],
        "",
        "| Method | Recall@1 | Recall@5 | MRR@10 | ms/query |",
        "|---|---|---|---|---|",
    ]
    for m, r in r1["methods"].items():
        o = r["overall"]
        out.append(
            f"| {m} | {o['recall_at_1']:.3f} | {o['recall_at_5']:.3f} | {o['mrr_at_10']:.3f} | {r['ms_per_query']:.2f} |"
        )
    out += [
        "",
        "MRR@10 by query type:",
        "",
        "| Method | " + " | ".join(r1["query_kinds"]) + " |",
        "|---|" + "---|" * len(r1["query_kinds"]),
    ]
    for m, r in r1["methods"].items():
        out.append(
            f"| {m} | "
            + " | ".join(f"{r['by_kind'][k]['mrr_at_10']:.3f}" for k in r1["query_kinds"])
            + " |"
        )
    r2 = res["retrieval"]["R2"]
    out += [
        "",
        "## R2 · What 'similar address' means",
        "",
        r2["description"],
        "",
        "| Neighbours | Same state | Same city | Same ZIP | Median km | Same sidewalk label |",
        "|---|---|---|---|---|---|",
    ]
    for m in ("modernbert", "trigram_tfidf", "geographic"):
        r = r2[m]
        out.append(
            f"| {m} | {r['same_state']:.3f} | {r['same_city']:.3f} | {r['same_zip']:.3f} | {r['median_km']:.1f} | {r['same_sidewalk_label']:.3f} |"
        )
    out += ["", f"Same-label rate expected by chance: {r2['chance_same_label']:.3f}.", ""]
    return "\n".join(out)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-semantic", action="store_true", help="skip ModernBERT query encoding")
    args = ap.parse_args(argv)

    emb = np.load(paths.HOUSING_EMBEDDINGS).astype(np.float32)
    model = None
    if not args.no_semantic:
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer("nomic-ai/modernbert-embed-base")

    t0 = time.time()
    print("[..] PMR experiments")
    res: dict[str, Any] = {"pmr": pmr_experiments()}
    print("[..] Housing experiments")
    res["housing"] = housing_experiments(emb)
    print("[..] Retrieval experiments")
    res["retrieval"] = retrieval_experiments(emb, model)
    res["meta"] = {
        "seed": SEED,
        "runtime_s": round(time.time() - t0, 1),
        "semantic_queries": model is not None,
        "generated_by": "python -m pipeline.run_experiments",
    }
    res = _round(res)
    paths.METRICS.mkdir(parents=True, exist_ok=True)
    (paths.METRICS / "experiments.json").write_text(
        json.dumps(res, indent=2), encoding="utf-8", newline="\n"
    )
    (paths.METRICS / "EXPERIMENTS.md").write_text(markdown(res), encoding="utf-8", newline="\n")
    (paths.WEB_DATA / "research.json").write_text(
        json.dumps(res, separators=(",", ":")), encoding="utf-8", newline="\n"
    )
    print(
        f"[ok] wrote reports/metrics/experiments.json, EXPERIMENTS.md, web/public/data/research.json "
        f"({res['meta']['runtime_s']} s)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
