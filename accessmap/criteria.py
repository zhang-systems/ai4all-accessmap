"""Transparent accessibility criteria for Amsterdam PMR segments.

This module replaces the binary ``pmr_accessible`` label from notebook 03
with an explicit, configurable *criteria check* that keeps three outcomes
separate:

* ``meets``   – every applicable measurement satisfies the thresholds
* ``fails``   – at least one applicable measurement violates a threshold
* ``unknown`` – nothing fails, but a required measurement is missing or
  (depending on settings) only estimated

Why not a binary label? In the source data, curb height exists only for
crossings whose curb was derived from curb-height data. The original rule
treated *every* missing curb as passable. For the ~70% of segments that are
not crossings that is correct (there is no curb to cross), but for crossings
whose curb was never recorded it silently turns "unknown" into "accessible".

Important data facts (verified in ``tests/test_criteria.py`` against the
pipeline output):

* ``obstacle_free_width_float`` is, for >99.9% of segments, the *lower
  bound* of a width category (category ``0.8-1.0m`` is stored as 0.8 for
  1,803 of its 1,807 segments; the other 4 carry 0.90/0.91). A threshold that
  falls inside a category (such as the original 0.9 m) therefore behaves
  almost exactly like the next category edge (1.0 m).
* ``curb_height_max`` only takes the values 0.04, 0.06 and 0.08 m.

The same logic is mirrored in TypeScript (``web/src/lib/criteria.ts``) and
both implementations are checked against a shared fixture.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Literal

import numpy as np
import pandas as pd

Status = Literal["meets", "fails", "unknown"]
CurbStatus = Literal["meets", "fails", "unknown", "not_applicable"]
WidthEvidence = Literal["any", "exclude_imputed", "measured_only"]

# Width category edges present in the data (metres). Values below 0.6 are
# stored as 0.4 or 0.5 ("<0.6m"); values above 1.6 are stored as 1.6 or more.
WIDTH_CATEGORY_EDGES: tuple[float, ...] = (0.6, 0.8, 1.0, 1.2, 1.4, 1.6)
CURB_VALUES: tuple[float, ...] = (0.04, 0.06, 0.08)

# width_fill codes from the dataset documentation (Amsterdam Intelligence).
WIDTH_FILL_MEANING: dict[int, str] = {
    0: "Calculated with the general width procedure",
    1: "Obstacle-free width exceeded full width; capped at full width",
    2: "Not calculable; imputed from the narrowest neighbouring segment",
    3: "Not calculable and no neighbours; set to the smallest category",
    4: "Crossing / bike path / connection with unknown width; standard category",
    9: "Driveway entrance; full width assumed",
}
# Grouping used by the "width evidence" setting and the data-quality layer.
WIDTH_QUALITY: dict[int, str] = {
    0: "measured",
    1: "measured",
    9: "assumed",
    4: "assumed",
    2: "imputed",
    3: "imputed",
}

# Tolerance for float comparisons on values that are stored with 2 decimals.
_EPS = 1e-9


@dataclass(frozen=True)
class Criteria:
    """User-adjustable thresholds. Defaults reproduce the original project rule
    except that unknown curb heights stay ``unknown``."""

    min_width_m: float = 0.9
    max_curb_m: float = 0.06
    unknown_curb_passes: bool = False
    width_evidence: WidthEvidence = "any"

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


# Presets shown in the UI. Every preset is traceable to a source.
PRESETS: dict[str, dict[str, object]] = {
    "accessmap_v1": {
        "label": "AccessMap v1 rule",
        "source": "Notebook 03 (AI4ALL Group 13A): width >= 0.9 m, curb <= 0.06 m, "
        "missing curb counted as passable.",
        "criteria": Criteria(0.9, 0.06, unknown_curb_passes=True, width_evidence="any"),
    },
    "accessmap_v2": {
        "label": "AccessMap v2 default",
        "source": "Same thresholds as v1, but crossings without a recorded curb height "
        "are reported as unknown instead of accessible.",
        "criteria": Criteria(0.9, 0.06, unknown_curb_passes=False, width_evidence="any"),
    },
    "amsterdam_demo": {
        "label": "Amsterdam route-planner demo",
        "source": "Example preferences in the City of Amsterdam Accessible_Route_Planning "
        "README: minimum width 0.8 m, maximum curb height 0.04 m.",
        "criteria": Criteria(0.8, 0.04, unknown_curb_passes=False, width_evidence="any"),
    },
}


def width_quality(width_fill: pd.Series) -> pd.Series:
    """Map ``width_fill`` codes to measured / assumed / imputed / missing."""
    return width_fill.map(
        lambda v: WIDTH_QUALITY.get(int(v), "missing") if pd.notna(v) else "missing"
    )


def evaluate(df: pd.DataFrame, criteria: Criteria) -> pd.DataFrame:
    """Vectorised criteria check.

    Expects columns ``width`` (float, may be NaN), ``width_fill`` (float code,
    may be NaN), ``is_crossing`` (bool) and ``curb`` (float, may be NaN).
    Returns a frame with ``width_status``, ``curb_status`` and ``status``.
    """
    width = df["width"].to_numpy(dtype=float)
    fill = df["width_fill"].to_numpy(dtype=float)
    crossing = df["is_crossing"].to_numpy(dtype=bool)
    curb = df["curb"].to_numpy(dtype=float)

    width_unknown = np.isnan(width)
    if criteria.width_evidence == "exclude_imputed":
        width_unknown |= np.isin(fill, (2, 3))
    elif criteria.width_evidence == "measured_only":
        width_unknown |= ~np.isin(fill, (0, 1))
    width_ok = width + _EPS >= criteria.min_width_m
    width_status = np.where(width_unknown, "unknown", np.where(width_ok, "meets", "fails"))

    curb_missing = np.isnan(curb)
    curb_ok = curb <= criteria.max_curb_m + _EPS
    curb_status = np.select(
        [~crossing & curb_missing, curb_missing, curb_ok],
        ["not_applicable", "meets" if criteria.unknown_curb_passes else "unknown", "meets"],
        default="fails",
    )

    any_fail = (width_status == "fails") | (curb_status == "fails")
    any_unknown = (width_status == "unknown") | (curb_status == "unknown")
    status = np.where(any_fail, "fails", np.where(any_unknown, "unknown", "meets"))
    return pd.DataFrame(
        {"width_status": width_status, "curb_status": curb_status, "status": status},
        index=df.index,
    )


def evaluate_one(
    width: float | None,
    is_crossing: bool,
    curb: float | None,
    criteria: Criteria,
    width_fill: int | None = 0,
) -> dict[str, str]:
    """Scalar convenience wrapper around :func:`evaluate`."""
    frame = pd.DataFrame(
        {
            "width": [np.nan if width is None else width],
            "width_fill": [np.nan if width_fill is None else width_fill],
            "is_crossing": [is_crossing],
            "curb": [np.nan if curb is None else curb],
        }
    )
    row = evaluate(frame, criteria).iloc[0]
    return {k: str(v) for k, v in row.items()}


def original_label(width: pd.Series, curb: pd.Series) -> pd.Series:
    """The exact ``pmr_accessible`` rule from notebook 03 (1 = accessible)."""
    width_ok = width >= 0.9
    curb_ok = curb.isna() | (curb <= 0.06)
    return (width_ok & curb_ok).astype(int)
