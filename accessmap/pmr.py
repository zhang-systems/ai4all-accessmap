"""Amsterdam "Network for Persons With Reduced Mobility" (PMR) data.

Source: Amsterdam Intelligence / City of Amsterdam, published on Kaggle
(``amsintelligence/network-for-persons-with-reduced-mobility``) under
CC BY-NC-SA 4.0. The raw GeoPackage is not committed; run
``python -m pipeline.fetch_data`` to download it.

Cleaning follows notebook 01 exactly (drop rows duplicated on attributes
*and* geometry), so row counts match the original research (72,274).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import numpy as np
import pandas as pd

from . import paths

if TYPE_CHECKING:  # pragma: no cover
    import geopandas as gpd

RAW_ROWS = 81_148
CLEAN_ROWS = 72_274

# The two districts are ~6 km apart in RD New (EPSG:28992); no segment
# centroid falls between x=115,500 and x=121,500, so a single split is exact.
DISTRICT_SPLIT_X = 118_000.0
DISTRICTS = {
    "osdorp": "Osdorp-Midden",
    "nieuwmarkt": "Nieuwmarkt-Lastage",
}

# Feature order the legacy Random Forest (data/models/rf_pmr.pkl) expects.
LEGACY_FEATURES = [
    "length",
    "obstacle_free_width_float",
    "crossing",
    "width_fill",
    "curb_height_max",
    "curb_height_missing",
]


def load_raw(path=None) -> gpd.GeoDataFrame:
    import geopandas as gpd

    path = path or paths.PMR_RAW
    if not path.exists():
        raise FileNotFoundError(
            f"{path} not found. Run `python -m pipeline.fetch_data` to download the "
            "Amsterdam PMR dataset (CC BY-NC-SA 4.0)."
        )
    return gpd.read_file(path)


def clean(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Notebook-01 cleaning plus a few derived columns used across the project."""
    geom_wkt = gdf.geometry.to_wkt()
    dup = gdf.drop(columns="geometry").assign(_g=geom_wkt).duplicated()
    out = gdf.loc[~dup].copy()
    out = out.reset_index(drop=True)

    centroid_x = out.geometry.centroid.x
    out["district"] = np.where(centroid_x < DISTRICT_SPLIT_X, "osdorp", "nieuwmarkt")
    out["is_stop"] = out["public_transport_stop"].eq("Yes")
    out["is_crossing"] = out["crossing"].eq("Yes")
    out["width"] = out["obstacle_free_width_float"]
    out["curb"] = out["curb_height_max"]
    out["width_category"] = out["obstacle_free_width"]
    return out


def legacy_feature_frame(df: pd.DataFrame, crossing_classes=("No", "Yes")) -> pd.DataFrame:
    """Rebuild the exact feature matrix notebook 03 trained ``rf_pmr`` on.

    Notebook 03 label-encoded ``crossing`` and filled NaNs with the column
    median of the *whole* cleaned table (a mild train/test leak that is
    irrelevant here because the label is a deterministic rule).
    """
    feats = pd.DataFrame(index=df.index)
    feats["length"] = df["length"]
    feats["obstacle_free_width_float"] = df["obstacle_free_width_float"]
    mapping = {c: i for i, c in enumerate(crossing_classes)}
    feats["crossing"] = df["crossing"].astype(str).map(mapping).astype(float)
    feats["width_fill"] = df["width_fill"]
    feats["curb_height_max"] = df["curb_height_max"]
    feats["curb_height_missing"] = df["curb_height_max"].isna().astype(int)
    feats = feats.fillna(feats.median(numeric_only=True))
    return feats[LEGACY_FEATURES]
