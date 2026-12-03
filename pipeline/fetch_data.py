"""Download the raw Amsterdam PMR GeoPackage into ``data/raw/``.

Usage::

    python -m pipeline.fetch_data

The dataset is public on Kaggle and can be fetched without credentials via
Kaggle's public download endpoint. Licence: CC BY-NC-SA 4.0 (Amsterdam
Intelligence / City of Amsterdam). The raw file is git-ignored; only small,
attributed derivatives are committed (see ``web/public/data/LICENSE.md``).
"""

from __future__ import annotations

import argparse
import hashlib
import io
import sys
import urllib.request
import zipfile

from accessmap import paths

PMR_URL = (
    "https://www.kaggle.com/api/v1/datasets/download/"
    "amsintelligence/network-for-persons-with-reduced-mobility"
)
PMR_SHA256 = "7901aab93db3bae901efe298b63e9bbefeb6e3c290f17ee3e73fc5990ce437f6"


def sha256(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch_pmr(force: bool = False) -> None:
    target = paths.PMR_RAW
    if target.exists() and not force:
        digest = sha256(target)
        if digest == PMR_SHA256:
            print(f"[ok] {target} already present (sha256 verified)")
            return
        print(f"[warn] {target} checksum mismatch ({digest}); re-downloading")
    print(f"[..] downloading {PMR_URL}")
    req = urllib.request.Request(PMR_URL, headers={"User-Agent": "accessmap-pipeline/2.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:  # noqa: S310 - fixed https URL
        payload = resp.read()
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        member = "accessibility_dataset.gpkg"
        if member not in zf.namelist():
            raise RuntimeError(f"unexpected archive contents: {zf.namelist()}")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(zf.read(member))
    digest = sha256(target)
    if digest != PMR_SHA256:
        raise RuntimeError(
            f"checksum mismatch for {target}: {digest}. The upstream dataset may have "
            "changed; review it before updating PMR_SHA256."
        )
    print(f"[ok] wrote {target} ({target.stat().st_size / 1e6:.1f} MB, sha256 verified)")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="re-download even if present")
    args = parser.parse_args(argv)
    fetch_pmr(force=args.force)
    return 0


if __name__ == "__main__":
    sys.exit(main())
