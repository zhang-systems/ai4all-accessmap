"""Canonical repository paths. Everything is resolved relative to the repo root."""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
RAW = DATA / "raw"
PROCESSED = DATA / "processed"
MODELS = DATA / "models"
REPORTS = ROOT / "reports"
METRICS = REPORTS / "metrics"
WEB_DATA = ROOT / "web" / "public" / "data"
WEB_FIXTURES = ROOT / "web" / "src" / "lib" / "__fixtures__"

PMR_RAW = RAW / "accessibility_dataset.gpkg"
HOUSING_CLEAN = PROCESSED / "housing_clean.csv"
HOUSING_EMBEDDINGS = PROCESSED / "housing_address_embeddings.npy"
LEGACY_RF_PMR = MODELS / "rf_pmr.pkl"
LEGACY_CROSSING_ENCODER = MODELS / "crossing_encoder.pkl"
