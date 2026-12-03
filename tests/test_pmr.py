import pytest

from accessmap import pmr


@pytest.mark.needs_raw_pmr
def test_cleaning_matches_notebook_counts(pmr_clean):
    assert len(pmr_clean) == pmr.CLEAN_ROWS
    assert pmr_clean["is_stop"].sum() == 50
    assert set(pmr_clean["district"]) == {"osdorp", "nieuwmarkt"}


@pytest.mark.needs_raw_pmr
def test_districts_are_geographically_separated(pmr_clean):
    x = pmr_clean.geometry.centroid.x
    assert x[(x > 115_500) & (x < 121_500)].empty


@pytest.mark.needs_raw_pmr
def test_legacy_feature_frame_shape(pmr_clean):
    X = pmr.legacy_feature_frame(pmr_clean)
    assert list(X.columns) == pmr.LEGACY_FEATURES
    assert not X.isna().any().any()
