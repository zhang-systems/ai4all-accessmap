import pytest

from accessmap import paths


def pytest_configure(config):
    config.addinivalue_line(
        "markers", "needs_raw_pmr: requires data/raw/accessibility_dataset.gpkg"
    )


def pytest_collection_modifyitems(config, items):
    """Skip tests that need the raw Amsterdam GeoPackage when it is absent
    (it is git-ignored; fetch with ``python -m pipeline.fetch_data``)."""
    if paths.PMR_RAW.exists():
        return
    skip = pytest.mark.skip(reason="raw PMR GeoPackage not downloaded")
    for item in items:
        if "needs_raw_pmr" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(scope="session")
def pmr_clean():
    from accessmap import pmr

    return pmr.clean(pmr.load_raw())
