"""Neighbourhood comparison: bootstrap behaviour and the built Seattle output."""

import json

import numpy as np
import pytest

from accessmap import divide, paths


def test_block_bootstrap_is_wider_when_blocks_are_correlated():
    rng = np.random.default_rng(0)
    num = np.array([1.0] * 50 + [0.0] * 50)
    den = np.ones(100)
    # Same data: 100 independent blocks vs 2 blocks that are each internally uniform.
    indep = divide.block_bootstrap_ratio(num, den, np.arange(100), rng, 500)
    clustered = divide.block_bootstrap_ratio(num, den, np.repeat([0, 1], 50), rng, 500)
    assert indep[0] == clustered[0] == 0.5
    assert (clustered[2] - clustered[1]) > (indep[2] - indep[1])


def test_seattle_output_is_consistent():
    f = paths.WEB_DATA / "divide" / "seattle.json"
    if not f.exists():
        pytest.skip("divide not built")
    d = json.loads(f.read_text(encoding="utf-8"))
    assert len(d["districts"]) == 13
    for dist in d["districts"]:
        assert dist["rings"]
        for key in d["metrics"]:
            ci = dist[key]
            if ci is None:
                continue
            est, lo, hi = ci
            assert 0 <= lo <= est <= hi <= 1, (dist["name"], key)
    assert sum(x["corners"] for x in d["districts"]) == d["citywide"]["corners"]
