"""Build the static data artifacts consumed by the web app.

Usage::

    python -m pipeline.fetch_data        # once, downloads the raw PMR GeoPackage
    python -m pipeline.build_web_data    # writes web/public/data/** and test fixtures

Outputs (all deterministic for a given input):

* ``amsterdam/segments.json``   columnar segment attributes + delta-encoded geometry
* ``amsterdam/stops.json``      50 public-transport stops with source accessibility flag
* ``models/rf_pmr.json``        the legacy Random Forest, exported for in-browser inference
* ``us/addresses.json``         6,425 labelled addresses + precomputed ModernBERT neighbours
* ``summary.json``              dataset-level statistics used across the UI
* ``web/src/lib/generated/normalization.json`` shared address normalisation rules
* ``web/src/lib/__fixtures__/*.json`` cross-language parity fixtures
"""

from __future__ import annotations

import json
import shutil
import sys
import warnings
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from accessmap import criteria as C
from accessmap import housing, paths, pmr
from accessmap.forest import export_forest
from accessmap.retrieval.lexical import BM25Index, TrigramIndex, top_k
from accessmap.retrieval.normalize import normalize

warnings.filterwarnings("ignore", category=UserWarning)

PATH_TYPES = ["walk", "bike", "walk_bike_connection"]
CROSSING_TYPES = [
    "curb_height",
    "osm",
    "project_sidewalk",
    "traffic_sign",
    "osm_bike",
    "created_bike",
]
SIMPLIFY_TOLERANCE_M = 0.2  # Douglas-Peucker in RD New metres, before reprojection
COORD_SCALE = 1_000_000  # microdegrees (~0.07-0.11 m at Amsterdam's latitude)
SEMANTIC_NEIGHBOURS = 12


def write_json(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    print(f"[ok] {path.relative_to(paths.ROOT)}  {path.stat().st_size / 1e3:,.0f} kB")


def _int_or(series: pd.Series, scale: float = 1.0, missing: int = -1) -> list[int]:
    vals = series.to_numpy(dtype=float) * scale
    return [missing if np.isnan(v) else int(round(v)) for v in vals]


def _code(series: pd.Series, vocab: list[str]) -> list[int]:
    lookup = {v: i for i, v in enumerate(vocab)}
    return [lookup.get(v, -1) if isinstance(v, str) else -1 for v in series]


def encode_lines(geoms) -> list[list[int]]:
    """Delta-encode LineString coordinates as integers (lon, lat interleaved)."""
    out = []
    for geom in geoms:
        coords = np.round(np.asarray(geom.coords) * COORD_SCALE).astype(np.int64)
        deltas = np.vstack([coords[:1], np.diff(coords, axis=0)])
        out.append(deltas.ravel().tolist())
    return out


def build_amsterdam(out_dir: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    gdf = pmr.clean(pmr.load_raw())
    assert len(gdf) == pmr.CLEAN_ROWS, len(gdf)

    model = joblib.load(paths.LEGACY_RF_PMR)
    feats = pmr.legacy_feature_frame(gdf)
    gdf["rf_proba"] = model.predict_proba(feats)[:, list(model.classes_).index(1)]
    gdf["v1_label"] = C.original_label(gdf["width"], gdf["curb"])

    stops = gdf[gdf["is_stop"]].to_crs(4326)
    segs = gdf[~gdf["is_stop"]].copy()
    segs["geometry"] = segs.geometry.simplify(SIMPLIFY_TOLERANCE_M, preserve_topology=False)
    segs = segs.to_crs(4326)

    columns = {
        "district": [0 if d == "osdorp" else 1 for d in segs["district"]],
        "path_type": _code(segs["path_type"], PATH_TYPES),
        "width_cm": _int_or(segs["width"], 100),
        "width_fill": _int_or(segs["width_fill"]),
        "crossing": segs["is_crossing"].astype(int).tolist(),
        "crossing_type": _code(segs["crossing_type"], CROSSING_TYPES),
        "curb_cm": _int_or(segs["curb"], 100),
        "length_dm": _int_or(segs["length"], 10),
        "sidewalk_id": _int_or(segs["sidewalk_id"]),
        "walk_bike": segs["walk_bike_connection"].eq("Yes").astype(int).tolist(),
        "walk_pt": segs["walk_pt_connection"].eq("Yes").astype(int).tolist(),
        "rf_pct": [int(round(p * 100)) for p in segs["rf_proba"]],
        "v1_label": segs["v1_label"].astype(int).tolist(),
    }
    payload = {
        "version": 1,
        "source": "Amsterdam Intelligence, Network for Persons With Reduced Mobility (CC BY-NC-SA 4.0)",
        "derivation": "Deduplicated (notebook 01), simplified at 0.2 m, reprojected EPSG:28992 -> 4326.",
        "count": len(segs),
        "districts": ["Osdorp-Midden", "Nieuwmarkt-Lastage"],
        "path_types": PATH_TYPES,
        "crossing_types": CROSSING_TYPES,
        "coord_scale": COORD_SCALE,
        "columns": columns,
        "geometry": encode_lines(segs.geometry),
    }
    write_json(out_dir / "amsterdam" / "segments.json", payload)

    write_json(
        out_dir / "amsterdam" / "stops.json",
        {
            "count": len(stops),
            "stops": [
                {
                    "name": r.stop_name,
                    "type": r.stop_type,
                    "wheelchair_accessible": r.wheelchair_accessible,
                    "district": 0 if r.district == "osdorp" else 1,
                    "lon": round(r.geometry.x, 6),
                    "lat": round(r.geometry.y, 6),
                }
                for r in stops.itertuples()
            ],
        },
    )

    write_json(out_dir / "models" / "rf_pmr.json", export_forest(model))
    return segs, {"model": model, "features": feats.loc[~gdf["is_stop"]]}


def amsterdam_summary(segs: pd.DataFrame) -> dict[str, Any]:
    presets = {}
    for key, preset in C.PRESETS.items():
        res = C.evaluate(segs, preset["criteria"])
        presets[key] = {
            "label": preset["label"],
            "source": preset["source"],
            "criteria": preset["criteria"].to_dict(),
            "status": res["status"].value_counts().to_dict(),
            "by_district": {
                d: res.loc[segs["district"] == d, "status"].value_counts().to_dict()
                for d in ("osdorp", "nieuwmarkt")
            },
        }
    # Counts per measured profile (width cm | curb cm | crossing), for the segment checker.
    w = segs["width"].mul(100).round().fillna(-1).astype(int)
    c = segs["curb"].mul(100).round().fillna(-1).astype(int)
    x = segs["is_crossing"].astype(int)
    profiles = (w.astype(str) + "|" + c.astype(str) + "|" + x.astype(str)).value_counts().to_dict()
    rf_pred = (segs["rf_proba"] >= 0.5).astype(int)
    disagree = segs[rf_pred != segs["v1_label"]]
    quality = C.width_quality(segs["width_fill"]).value_counts().to_dict()
    return {
        "segments": len(segs),
        "by_district": segs["district"].value_counts().to_dict(),
        "path_types": segs["path_type"].value_counts().to_dict(),
        "crossings": int(segs["is_crossing"].sum()),
        "crossings_with_curb": int((segs["is_crossing"] & segs["curb"].notna()).sum()),
        "width_categories": segs["width_category"].value_counts().to_dict(),
        "width_fill": {str(int(k)): int(v) for k, v in segs["width_fill"].value_counts().items()},
        "width_quality": quality,
        "curb_values": {f"{k:.2f}": int(v) for k, v in segs["curb"].value_counts().items()},
        "presets": presets,
        "profiles": {k: int(v) for k, v in profiles.items()},
        "legacy_model": {
            "agreement_with_v1_rule": float((rf_pred == segs["v1_label"]).mean()),
            "disagreements": len(disagree),
            "disagreements_with_missing_width": int(disagree["width"].isna().sum()),
        },
    }


def build_addresses(out_dir: Path) -> pd.DataFrame:
    df = housing.load_labelled()
    assert len(df) == housing.LABELLED_ROWS, len(df)
    emb = np.load(paths.HOUSING_EMBEDDINGS).astype(np.float32)
    assert emb.shape[0] == len(df), (emb.shape, len(df))
    emb /= np.linalg.norm(emb, axis=1, keepdims=True)

    # Exact cosine kNN (equivalent to the original IndexFlatL2 on unit vectors).
    sims = emb @ emb.T
    np.fill_diagonal(sims, -np.inf)
    nn_idx = np.argsort(-sims, axis=1, kind="stable")[:, :SEMANTIC_NEIGHBOURS]
    nn_sim = np.take_along_axis(sims, nn_idx, axis=1)

    norm = df["address"].map(normalize)
    dup_counts = norm.map(norm.value_counts())

    columns = {
        "address": df["address"].tolist(),
        "city": df["city"].fillna("").tolist(),
        "state": df["state"].fillna("").tolist(),
        "zip": df["zip"].fillna("").tolist(),
        "country": df["country"].fillna("").tolist(),
        "lat": [round(float(v), 6) for v in df["lat"]],
        "lon": [round(float(v), 6) for v in df["long"]],
        "ok": df["target_ok"].tolist(),
        "label_confidence": [round(float(v), 4) for v in df["sidewalk_ok:confidence"]],
        "house_type": df["house_types"].fillna("unknown").tolist(),
        "golden": df["_golden"].astype(bool).astype(int).tolist(),
        "judgments": df["_trusted_judgments"].astype(int).tolist(),
        "encoding_issue": df["encoding_issue"].astype(int).tolist(),
        "duplicate": (dup_counts > 1).astype(int).tolist(),
        "semantic_nn": nn_idx.tolist(),
        "semantic_sim": np.round(nn_sim, 4).tolist(),
    }
    write_json(
        out_dir / "us" / "addresses.json",
        {
            "version": 1,
            "source": "CrowdFlower 'Data for Everyone': Housing and Wheelchair Accessibility (CC0)",
            "embedding_model": "nomic-ai/modernbert-embed-base (768-d, 'search_document:' prefix)",
            "count": len(df),
            "columns": columns,
        },
    )
    return df


def address_summary(df: pd.DataFrame) -> dict[str, Any]:
    us = df[df["country"] == "USA"]
    by_state = (
        us.groupby("state")["target_ok"]
        .agg(["count", "mean"])
        .sort_values("count", ascending=False)
    )
    return {
        "labelled": len(df),
        "ok": int(df["target_ok"].sum()),
        "not_ok": int((1 - df["target_ok"]).sum()),
        "countries": df["country"].value_counts().to_dict(),
        "states": {
            s: {"count": int(r["count"]), "ok_rate": round(float(r["mean"]), 4)}
            for s, r in by_state.iterrows()
        },
        "golden": int(df["_golden"].sum()),
        "encoding_issues": int(df["encoding_issue"].sum()),
        "house_types": df["house_types"].fillna("unknown").value_counts().to_dict(),
        "label_confidence_below_0_7": int((df["sidewalk_ok:confidence"] < 0.7).sum()),
    }


def build_fixtures(segs: pd.DataFrame, forest_ctx: dict[str, Any], addresses: pd.DataFrame) -> None:
    fx = paths.WEB_FIXTURES
    rng = np.random.default_rng(7)

    # Forest parity: real rows plus synthetic edge cases.
    feats = forest_ctx["features"]
    sample = feats.sample(300, random_state=7)
    synth = pd.DataFrame(
        {
            "length": rng.uniform(0, 60, 200).round(2),
            "obstacle_free_width_float": rng.choice(
                [0.4, 0.5, 0.6, 0.8, 0.9, 1.0, 1.2, 1.6, 3.2], 200
            ),
            "crossing": rng.integers(0, 2, 200).astype(float),
            "width_fill": rng.choice([0, 1, 2, 3, 4, 9], 200).astype(float),
            "curb_height_max": rng.choice([0.0, 0.04, 0.05, 0.06, 0.07, 0.08, 0.2], 200),
            "curb_height_missing": rng.integers(0, 2, 200),
        }
    )
    X = pd.concat([sample, synth], ignore_index=True)[pmr.LEGACY_FEATURES]
    proba = forest_ctx["model"].predict_proba(X)[:, 1]
    write_json(fx / "forest_parity.json", {"X": X.to_numpy().tolist(), "proba": proba.tolist()})

    # Criteria parity: every combination of interesting inputs x every preset.
    cases = []
    for width in [None, 0.4, 0.6, 0.8, 0.9, 1.0, 1.6]:
        for crossing in (False, True):
            for curb in [None, 0.04, 0.06, 0.08]:
                for fill in [None, 0, 2, 4, 9]:
                    cases.append(
                        {"width": width, "is_crossing": crossing, "curb": curb, "width_fill": fill}
                    )
    criteria_variants = [p["criteria"] for p in C.PRESETS.values()] + [
        C.Criteria(1.2, 0.08, False, "exclude_imputed"),
        C.Criteria(0.6, 0.04, True, "measured_only"),
    ]
    expected = []
    for crit in criteria_variants:
        frame = pd.DataFrame(
            {
                "width": [np.nan if c["width"] is None else c["width"] for c in cases],
                "width_fill": [
                    np.nan if c["width_fill"] is None else c["width_fill"] for c in cases
                ],
                "is_crossing": [c["is_crossing"] for c in cases],
                "curb": [np.nan if c["curb"] is None else c["curb"] for c in cases],
            }
        )
        res = C.evaluate(frame, crit)
        expected.append({"criteria": crit.to_dict(), "results": res.to_dict(orient="records")})
    write_json(fx / "criteria_parity.json", {"cases": cases, "variants": expected})

    # Search parity: normalisation + top-5 for both lexical indexes.
    docs = addresses["address"].tolist()
    tri, bm = TrigramIndex(docs), BM25Index(docs)
    queries = [
        "4210 SW 167th Ave Beaverton",
        "4210 southwest 167th avenue, beaverton OR",
        "martha st portland",
        "beavertn",
        "97007",
        "Chicago, Illinois",
        "1 Allée Vauban",
        "NEW YORK, NEW YORK",
        "zzzz qqqq",
        "",
    ] + [docs[i] for i in rng.choice(len(docs), 10, replace=False)]
    write_json(
        fx / "search_parity.json",
        {
            "queries": [
                {
                    "q": q,
                    "normalized": normalize(q),
                    "trigram_top5": top_k(tri.scores(q), 5).tolist(),
                    "trigram_scores": [
                        round(float(s), 6) for s in np.sort(tri.scores(q))[::-1][:5]
                    ],
                    "bm25_top5": top_k(bm.scores(q), 5).tolist(),
                    "bm25_scores": [round(float(s), 6) for s in np.sort(bm.scores(q))[::-1][:5]],
                }
                for q in queries
            ]
        },
    )


def main() -> int:
    out = paths.WEB_DATA
    segs, forest_ctx = build_amsterdam(out)
    addresses = build_addresses(out)
    write_json(
        out / "summary.json",
        {"amsterdam": amsterdam_summary(segs), "us": address_summary(addresses)},
    )
    gen = paths.ROOT / "web" / "src" / "lib" / "generated"
    gen.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(
        paths.ROOT / "accessmap" / "retrieval" / "normalization.json", gen / "normalization.json"
    )
    build_fixtures(segs, forest_ctx, addresses)
    return 0


if __name__ == "__main__":
    sys.exit(main())
