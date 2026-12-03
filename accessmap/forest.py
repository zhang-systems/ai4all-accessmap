"""Export a fitted scikit-learn Random Forest to portable JSON.

The legacy PMR model (200 trees, 6,660 nodes in total) is small enough to
run in the browser, which keeps the deployed app free of a Python inference
service. Parity with ``predict_proba`` is enforced by
``tests/test_forest_export.py`` and ``web/src/lib/forest.test.ts``.

Semantics reproduced exactly:

* inputs are cast to float32 before comparison (scikit-learn does this),
* a sample goes left when ``x[feature] <= threshold``,
* each tree contributes its leaf's class distribution (normalised), and the
  forest averages those distributions (soft voting, not hard votes).
"""

from __future__ import annotations

from typing import Any

import numpy as np


def export_forest(model: Any, positive_class: int = 1) -> dict[str, Any]:
    classes = list(model.classes_)
    pos = classes.index(positive_class)
    trees = []
    for est in model.estimators_:
        t = est.tree_
        value = t.value[:, 0, :]
        totals = value.sum(axis=1, keepdims=True)
        totals[totals == 0] = 1.0
        proba = value / totals
        trees.append(
            {
                "feature": t.feature.astype(int).tolist(),
                "threshold": [float(x) for x in t.threshold],
                "left": t.children_left.astype(int).tolist(),
                "right": t.children_right.astype(int).tolist(),
                "p": [round(float(x), 6) for x in proba[:, pos]],
            }
        )
    return {
        "type": "random_forest_classifier",
        "features": [str(f) for f in model.feature_names_in_],
        "positive_class": positive_class,
        "n_estimators": len(trees),
        "max_depth": model.max_depth,
        "trees": trees,
    }


def predict_proba_json(forest: dict[str, Any], X: np.ndarray) -> np.ndarray:
    """Reference implementation of the JSON evaluator (mirrors the TS code)."""
    # scikit-learn casts inputs to float32, then compares against float64 thresholds.
    X = np.asarray(X, dtype=np.float32).astype(np.float64)
    out = np.zeros(len(X))
    for tree in forest["trees"]:
        feat, thr, left, right, p = (
            tree["feature"],
            tree["threshold"],
            tree["left"],
            tree["right"],
            tree["p"],
        )
        for i, row in enumerate(X):
            node = 0
            while left[node] != -1:
                node = left[node] if row[feat[node]] <= thr[node] else right[node]
            out[i] += p[node]
    return out / len(forest["trees"])
