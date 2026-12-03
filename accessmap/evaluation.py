"""Evaluation helpers shared by the experiment pipeline and tests.

Conventions
-----------
* The *positive* class is always the minority "problem" class
  (PMR: not accessible under the v1 rule; Housing: sidewalk not OK),
  because that is the class a user of an accessibility tool cares about
  and the one that majority-class accuracy hides.
* Every model is reported next to a majority-class baseline evaluated on
  exactly the same folds.
* Cross-validation results are reported as mean and standard deviation
  across folds; fold assignment is part of the experiment definition.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any

import numpy as np
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    balanced_accuracy_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

METRIC_NAMES = (
    "accuracy",
    "balanced_accuracy",
    "f1_macro",
    "recall_pos",
    "precision_pos",
    "roc_auc",
    "pr_auc",
    "brier",
    "prevalence",
)


def binary_metrics(
    y_true: np.ndarray, score: np.ndarray, threshold: float = 0.5
) -> dict[str, float]:
    y_true = np.asarray(y_true).astype(int)
    score = np.clip(np.asarray(score, dtype=float), 0.0, 1.0)
    pred = (score >= threshold).astype(int)
    single_class = len(np.unique(y_true)) < 2
    return {
        "accuracy": float(accuracy_score(y_true, pred)),
        "balanced_accuracy": float(balanced_accuracy_score(y_true, pred)),
        "f1_macro": float(f1_score(y_true, pred, average="macro", zero_division=0)),
        "recall_pos": float(recall_score(y_true, pred, zero_division=0)),
        "precision_pos": float(precision_score(y_true, pred, zero_division=0)),
        "roc_auc": float("nan") if single_class else float(roc_auc_score(y_true, score)),
        "pr_auc": float("nan") if single_class else float(average_precision_score(y_true, score)),
        "brier": float(brier_score_loss(y_true, score)),
        "prevalence": float(y_true.mean()),
    }


@dataclass
class FoldResult:
    metrics: dict[str, float]
    n_test: int


def summarize(folds: list[FoldResult]) -> dict[str, Any]:
    out: dict[str, Any] = {"folds": len(folds), "n_test": int(sum(f.n_test for f in folds))}
    for name in METRIC_NAMES:
        vals = np.array([f.metrics[name] for f in folds], dtype=float)
        vals = vals[~np.isnan(vals)]
        out[name] = {
            "mean": round(float(vals.mean()), 4) if len(vals) else None,
            "std": round(float(vals.std(ddof=0)), 4) if len(vals) else None,
        }
    return out


def run_cv(
    splits: Iterable[tuple[np.ndarray, np.ndarray]],
    y: np.ndarray,
    fit_predict: Callable[[np.ndarray, np.ndarray], np.ndarray],
) -> dict[str, Any]:
    """``fit_predict(train_idx, test_idx)`` returns P(positive) for the test rows."""
    folds = []
    for train_idx, test_idx in splits:
        score = fit_predict(train_idx, test_idx)
        folds.append(FoldResult(binary_metrics(y[test_idx], score), len(test_idx)))
    return summarize(folds)


def majority_baseline(y: np.ndarray) -> Callable[[np.ndarray, np.ndarray], np.ndarray]:
    """Predicts the training-fold prior for every test row (AUC = 0.5, AP = prevalence)."""

    def fp(train_idx: np.ndarray, test_idx: np.ndarray) -> np.ndarray:
        return np.full(len(test_idx), y[train_idx].mean())

    return fp


def haversine_km(lat1, lon1, lat2, lon2) -> np.ndarray:
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = (
        np.sin((lat2 - lat1) / 2) ** 2
        + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    )
    return 6371.0088 * 2 * np.arcsin(np.sqrt(a))
