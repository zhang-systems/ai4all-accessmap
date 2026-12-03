"""Render the home-page preview image from real data.

Usage::

    python -m pipeline.render_preview

Draws every Nieuwmarkt-Lastage segment coloured by the AccessMap v2 criteria
(blue meets, orange fails, dashed grey insufficient data) on a transparent
background and writes ``web/public/images/nieuwmarkt-v2.png``.
"""

from __future__ import annotations

import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from accessmap import criteria as C  # noqa: E402
from accessmap import paths, pmr  # noqa: E402

COLORS = {"meets": "#1f5fad", "fails": "#b93d0b", "unknown": "#8f949b"}


def main() -> int:
    gdf = pmr.clean(pmr.load_raw())
    segs = gdf[(~gdf["is_stop"]) & (gdf["district"] == "nieuwmarkt")].copy()
    segs["status"] = C.evaluate(segs, C.PRESETS["accessmap_v2"]["criteria"])["status"].to_numpy()
    fig, ax = plt.subplots(figsize=(8, 8), dpi=150)
    for status, width, style in (
        ("meets", 1.3, "-"),
        ("unknown", 1.5, (0, (2, 1.5))),
        ("fails", 2.1, "-"),
    ):
        part = segs[segs["status"] == status]
        part.plot(ax=ax, color=COLORS[status], linewidth=width, linestyle=style, capstyle="round")
    ax.set_axis_off()
    ax.set_aspect("equal")
    ax.margins(0.01)
    fig.subplots_adjust(0, 0, 1, 1)
    out = paths.ROOT / "web" / "public" / "images" / "nieuwmarkt-v2.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, transparent=True)
    print(
        f"[ok] {out.relative_to(paths.ROOT)} ({out.stat().st_size / 1e3:.0f} kB, {len(segs):,} segments)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
