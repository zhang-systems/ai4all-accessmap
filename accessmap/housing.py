"""Crowd-labelled "Housing and Wheelchair Accessibility" data.

Source: CrowdFlower / Figure Eight "Data for Everyone" library, re-published
on Kaggle (``peacehegemony/housing-and-accessibility``, CC0). Contributors
looked at Google Street View imagery and answered whether the area was
residential and whether the sidewalk looked wheelchair-friendly.

``data/processed/housing_clean.csv`` is the notebook-02 output and is the
input for everything here. Only rows with a ``yes``/``no`` sidewalk label
(6,425) were embedded with ModernBERT, in file order, so row ``i`` of the
labelled frame corresponds to row ``i`` of the embedding matrix.
"""

from __future__ import annotations

import re

import pandas as pd

from . import paths

LABELLED_ROWS = 6_425

_STATE_ZIP = re.compile(r"^(?P<state>[A-Z]{2})\s+(?P<zip>\d{5})(?:-\d{4})?$")
# Characters that only appear when the source CSV was decoded with the wrong
# code page (the raw file is latin-1 with already-broken UTF-8 sequences).
_MOJIBAKE = re.compile(r"[�ÃÂÌ]")


def load_labelled(path=None) -> pd.DataFrame:
    """Rows with a yes/no sidewalk label, in embedding order, with parsed fields."""
    path = path or paths.HOUSING_CLEAN
    df = pd.read_csv(path)
    df = df[df["sidewalk_ok"].isin(["yes", "no"])].reset_index(drop=True)
    parsed = df["aadress"].map(parse_address).apply(pd.Series)
    df = pd.concat([df, parsed], axis=1)
    df["address"] = df["aadress"].astype(str).str.strip()
    df["encoding_issue"] = df["address"].str.contains(_MOJIBAKE)
    df["target_ok"] = (df["sidewalk_ok"] == "yes").astype(int)
    return df


def parse_address(raw: object) -> dict[str, str | None]:
    """Split a geocoder-style address into street / city / state / zip / country.

    >>> parse_address("4210 Southwest 167th Avenue, Beaverton, OR 97007, USA ")["state"]
    'OR'
    """
    text = str(raw).strip()
    parts = [p.strip() for p in text.split(",") if p.strip()]
    out: dict[str, str | None] = {
        "street": None,
        "city": None,
        "state": None,
        "zip": None,
        "country": None,
    }
    if not parts:
        return out
    out["country"] = parts[-1]
    if parts[-1] in {"USA", "United States"} and len(parts) >= 3:
        m = _STATE_ZIP.match(parts[-2])
        if m:
            out["state"], out["zip"] = m.group("state"), m.group("zip")
            out["city"] = parts[-3]
            out["street"] = ", ".join(parts[:-3]) or None
        else:
            # e.g. "Springfield, IL, USA" without a ZIP code
            out["city"] = parts[-3] if len(parts) >= 3 else None
            out["street"] = ", ".join(parts[:-3]) or None
            if re.fullmatch(r"[A-Z]{2}", parts[-2]):
                out["state"] = parts[-2]
    else:
        out["street"] = parts[0] if len(parts) > 1 else None
        out["city"] = parts[-2] if len(parts) >= 2 else None
    return out
