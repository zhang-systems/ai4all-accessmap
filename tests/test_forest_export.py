import json

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.ensemble import RandomForestClassifier

from accessmap import paths
from accessmap.forest import export_forest, predict_proba_json


def test_roundtrip_on_fresh_forest():
    rng = np.random.default_rng(0)
    cols = list("abcd")
    X = pd.DataFrame(rng.normal(size=(400, 4)), columns=cols)
    y = (X["a"] + X["b"] ** 2 > 0.5).astype(int)
    m = RandomForestClassifier(n_estimators=15, max_depth=5, random_state=0).fit(X, y)
    Xt = pd.DataFrame(rng.normal(size=(200, 4)), columns=cols)
    np.testing.assert_allclose(
        predict_proba_json(export_forest(m), Xt.to_numpy()), m.predict_proba(Xt)[:, 1], atol=1e-5
    )


@pytest.mark.skipif(not paths.LEGACY_RF_PMR.exists(), reason="legacy model missing")
def test_legacy_model_parity():
    fixture = paths.WEB_FIXTURES / "forest_parity.json"
    if not fixture.exists():
        pytest.skip("run `python -m pipeline.build_web_data` first")
    data = json.loads(fixture.read_text())
    exported = export_forest(joblib.load(paths.LEGACY_RF_PMR))
    np.testing.assert_allclose(
        predict_proba_json(exported, np.array(data["X"])), data["proba"], atol=1e-5
    )
