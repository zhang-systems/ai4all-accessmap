"""Elevation from AWS Open Data Terrain Tiles (Mapzen/Tilezen "terrarium" PNGs).

``elevation_m = R * 256 + G + B / 256 - 32768``. Tiles are fetched once and cached
under ``data/raw/cache/terrain/`` (git-ignored). Sampling is bilinear at zoom 15
(about 4.8 m per pixel at the equator, less at higher latitudes); the underlying
data resolution is coarser in places (3DEP 1/3" in the US, EU-DEM ~25 m in Europe),
so grades are estimates.
"""

from __future__ import annotations

import io
import math
import time

import numpy as np

from accessmap import paths
from accessmap.sources.net import USER_AGENT

TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
ZOOM = 15
CACHE = paths.RAW / "cache" / "terrain"

SOURCE = {
    "name": "Terrain Tiles on AWS Open Data (Mapzen / Tilezen, terrarium encoding)",
    "url": "https://registry.opendata.aws/terrain-tiles/",
    "licence": "Mixed open sources; see https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
    "attribution": (
        "United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. "
        "Europe terrain data produced using Copernicus data and information funded by the European Union - EU-DEM layers."
    ),
    "zoom": ZOOM,
    "note": "Grades are estimates from a ~5-10 m elevation model; short-segment grades are smoothed by way.",
}


def decode_terrarium(rgb: np.ndarray) -> np.ndarray:
    """RGB uint8 array (..., 3) -> elevation in metres (float64).

    >>> float(decode_terrarium(np.array([[[128, 0, 0]]], dtype=np.uint8))[0, 0])
    0.0
    >>> float(decode_terrarium(np.array([[[128, 10, 128]]], dtype=np.uint8))[0, 0])
    10.5
    """
    rgb = rgb.astype(np.float64)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def lonlat_to_pixel(lon: float, lat: float, z: int = ZOOM) -> tuple[float, float]:
    """Global Web-Mercator pixel coordinates (256 px tiles)."""
    n = 2**z * 256
    x = (lon + 180.0) / 360.0 * n
    lr = math.radians(lat)
    y = (1.0 - math.asinh(math.tan(lr)) / math.pi) / 2.0 * n
    return x, y


def _fetch_tile_png(z: int, x: int, y: int) -> bytes | None:
    import requests

    p = CACHE / str(z) / str(x) / f"{y}.png"
    if p.exists():
        return p.read_bytes()
    url = TILE_URL.format(z=z, x=x, y=y)
    delay = 2.0
    for _ in range(5):
        try:
            r = requests.get(url, timeout=60, headers={"User-Agent": USER_AGENT})
        except requests.RequestException:
            time.sleep(delay)
            delay *= 2
            continue
        if r.status_code == 200:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(r.content)
            time.sleep(0.05)
            return r.content
        if r.status_code in (403, 404):
            return None
        time.sleep(delay)
        delay *= 2
    return None


class DEM:
    """Bilinear elevation sampler over cached terrarium tiles."""

    def __init__(self, z: int = ZOOM) -> None:
        self.z = z
        self._tiles: dict[tuple[int, int], np.ndarray | None] = {}

    def _tile(self, tx: int, ty: int) -> np.ndarray | None:
        key = (tx, ty)
        if key not in self._tiles:
            from PIL import Image

            data = _fetch_tile_png(self.z, tx, ty)
            if data is None:
                self._tiles[key] = None
            else:
                img = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
                self._tiles[key] = decode_terrarium(img)
        return self._tiles[key]

    def _px(self, px: int, py: int) -> float | None:
        t = self._tile(px // 256, py // 256)
        if t is None:
            return None
        return float(t[py % 256, px % 256])

    def sample(self, lon: float, lat: float) -> float | None:
        x, y = lonlat_to_pixel(lon, lat, self.z)
        # pixel centres are at +0.5
        x -= 0.5
        y -= 0.5
        x0, y0 = math.floor(x), math.floor(y)
        fx, fy = x - x0, y - y0
        vals = [
            self._px(x0, y0),
            self._px(x0 + 1, y0),
            self._px(x0, y0 + 1),
            self._px(x0 + 1, y0 + 1),
        ]
        if any(v is None for v in vals):
            return None
        v00, v10, v01, v11 = vals  # type: ignore[misc]
        top = v00 * (1 - fx) + v10 * fx
        bot = v01 * (1 - fx) + v11 * fx
        return top * (1 - fy) + bot * fy

    def prefetch(self, bbox: tuple[float, float, float, float], margin_px: int = 2) -> int:
        """Load every tile covering bbox (w, s, e, n). Returns tile count."""
        w, s, e, n = bbox
        x0, y0 = lonlat_to_pixel(w, n, self.z)
        x1, y1 = lonlat_to_pixel(e, s, self.z)
        tx0, tx1 = int((x0 - margin_px) // 256), int((x1 + margin_px) // 256)
        ty0, ty1 = int((y0 - margin_px) // 256), int((y1 + margin_px) // 256)
        count = 0
        for tx in range(tx0, tx1 + 1):
            for ty in range(ty0, ty1 + 1):
                self._tile(tx, ty)
                count += 1
        return count


# --------------------------------------------------------------------------- high-resolution DEMs

HIRES_CACHE = paths.RAW / "cache" / "elevation"

USGS_3DEP = {
    "name": "USGS 3D Elevation Program (3DEP) bare-earth DEM, 3DEPElevation ImageServer",
    "url": "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer",
    "licence": "Public domain (USGS: data 'considered to be in the U.S. public domain')",
    "attribution": "USGS National Map 3D Elevation Program (3DEP)",
    "resolution_m": 1.0,
}
AHN4 = {
    "name": "AHN4 DTM 0.5 m (Actueel Hoogtebestand Nederland) via PDOK WCS",
    "url": "https://service.pdok.nl/rws/ahn/wcs/v1_0",
    "licence": "CC0 1.0 (PDOK access constraints: no restrictions)",
    "attribution": "Actueel Hoogtebestand Nederland (AHN), via PDOK",
    "resolution_m": 0.5,
}
TERRARIUM_FALLBACK_NOTE = "Samples with no high-resolution value (e.g. under buildings or over water) fall back to AWS Terrain Tiles."


def _fetch_binary(path, url: str, params: dict) -> bytes | None:
    """GET a GeoTIFF with an on-disk cache, polite retries and a generic User-Agent."""
    import requests

    if path.exists():
        return path.read_bytes()
    delay = 3.0
    for _ in range(5):
        try:
            r = requests.get(url, params=params, timeout=300, headers={"User-Agent": USER_AGENT})
        except requests.RequestException:
            time.sleep(delay)
            delay *= 2
            continue
        if r.status_code == 200 and r.content[:4] in (b"II*\x00", b"MM\x00*"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(r.content)
            time.sleep(1.0)
            return r.content
        time.sleep(delay)
        delay *= 2
    return None


def _read_tiff(data: bytes) -> np.ndarray:
    import logging

    import tifffile

    # AHN's GDAL_NODATA tag (float32 max written as a double) triggers a harmless parse warning.
    logging.getLogger("tifffile").setLevel(logging.ERROR)

    a = tifffile.imread(io.BytesIO(data)).astype(np.float64)
    if a.ndim == 3:
        a = a[..., 0]
    a[(a > 1e30) | (a < -1e4)] = np.nan  # AHN nodata is float32 max; 3DEP uses very negative values
    return a


class GridDEM:
    """Elevation on a regular grid in its own CRS, with nodata-aware bilinear sampling.

    ``x0``/``ytop`` are the outer edges of the top-left pixel, ``dx``/``dy`` pixel sizes,
    and ``to_xy`` maps (lon, lat) to grid coordinates. Missing pixels are NaN. Near
    nodata, bilinear weights are renormalised over valid neighbours (if they carry
    more than a quarter of the weight); otherwise the median of a small window is
    used; otherwise ``fallback.sample``. ``counts`` records how often each path ran.

    >>> g = GridDEM(np.array([[0.0, 10.0], [0.0, 10.0]]), 0, 2, 1, 1, lambda lon, lat: (lon, lat))
    >>> g.sample(1.0, 1.0)  # centre of the 2x2 grid
    5.0
    >>> g.grid[0, 1] = np.nan; round(g.sample(1.0, 1.0), 3)  # renormalised over 3 valid pixels
    3.333
    """

    def __init__(
        self,
        grid,
        x0,
        ytop,
        dx,
        dy,
        to_xy,
        fallback=None,
        window_px: int = 2,
        buffer_m=None,
        res_m=None,
        to_lonlat=None,
    ):
        self.grid, self.x0, self.ytop, self.dx, self.dy = grid, x0, ytop, dx, dy
        self.to_xy = to_xy
        self.fallback = fallback
        self.window_px = window_px
        self.to_lonlat = to_lonlat
        self._offset: float | None = None
        # Optional robust sampling: median of valid pixels within ``buffer_m`` of the point.
        self.buffer_px = None if not buffer_m or not res_m else max(1, round(buffer_m / res_m))
        self.counts = {"samples": 0, "primary": 0, "window": 0, "fallback": 0, "missing": 0}

    def _primary(self, lon: float, lat: float) -> tuple[float | None, str]:
        x, y = self.to_xy(lon, lat)
        c = (x - self.x0) / self.dx - 0.5
        r = (self.ytop - y) / self.dy - 0.5
        h, w = self.grid.shape
        c0, r0 = math.floor(c), math.floor(r)
        if c0 < 0 or r0 < 0 or c0 + 1 >= w or r0 + 1 >= h:
            return None, "missing"
        if self.buffer_px:
            k = self.buffer_px
            cc, rc = round(c), round(r)
            win = self.grid[max(0, rc - k) : rc + k + 1, max(0, cc - k) : cc + k + 1]
            good = win[np.isfinite(win)]
            if good.size:
                return float(np.median(good)), "primary"
            # Nothing valid nearby (building, canal): widen to the window before any fallback,
            # so that one edge does not mix two elevation models.
            k = max(self.window_px, k)
            win = self.grid[max(0, rc - k) : rc + k + 1, max(0, cc - k) : cc + k + 1]
            good = win[np.isfinite(win)]
            return (float(np.median(good)), "window") if good.size else (None, "missing")
        fx, fy = c - c0, r - r0
        vals = self.grid[r0 : r0 + 2, c0 : c0 + 2]
        wts = np.array([[(1 - fx) * (1 - fy), fx * (1 - fy)], [(1 - fx) * fy, fx * fy]])
        ok = np.isfinite(vals)
        if ok.all():
            return float((vals * wts).sum()), "primary"
        if ok.any() and wts[ok].sum() > 0.25:
            return float((vals[ok] * wts[ok]).sum() / wts[ok].sum()), "primary"
        k = self.window_px
        win = self.grid[max(0, r0 - k) : r0 + k + 2, max(0, c0 - k) : c0 + k + 2]
        good = win[np.isfinite(win)]
        if good.size:
            return float(np.median(good)), "window"
        return None, "missing"

    def sample(self, lon: float, lat: float) -> float | None:
        self.counts["samples"] += 1
        v, how = self._primary(lon, lat)
        if v is not None:
            self.counts[how] += 1
            return v
        if self.fallback is not None:
            fv = self.fallback.sample(lon, lat)
            if fv is not None:
                self.counts["fallback"] += 1
                return fv + self.fallback_offset()
        self.counts["missing"] += 1
        return None

    def fallback_offset(self, n: int = 2000, seed: int = 0) -> float:
        """Median (grid - fallback) over random valid pixels, so fallback values share the
        grid's vertical datum (AHN uses NAP; the terrain tiles use a global datum)."""
        if self._offset is None:
            diffs = []
            rows, cols = np.nonzero(np.isfinite(self.grid))
            if rows.size and self.to_lonlat is not None and self.fallback is not None:
                pick = np.random.default_rng(seed).choice(
                    rows.size, size=min(n, rows.size), replace=False
                )
                for i in pick:
                    lon, lat = self.to_lonlat(
                        self.x0 + (cols[i] + 0.5) * self.dx, self.ytop - (rows[i] + 0.5) * self.dy
                    )
                    fv = self.fallback.sample(lon, lat)
                    if fv is not None:
                        diffs.append(self.grid[rows[i], cols[i]] - fv)
            self._offset = float(np.median(diffs)) if diffs else 0.0
        return self._offset

    def prefetch(self, bbox) -> int:  # same interface as DEM; grids are loaded eagerly
        return 0


def _mosaic(tiles, shape: tuple[int, int]) -> np.ndarray:
    out = np.full(shape, np.nan)
    for r, c, a in tiles:
        if r < 0 or c < 0:
            raise ValueError("tile outside mosaic")
        h = min(a.shape[0], shape[0] - r)
        w = min(a.shape[1], shape[1] - c)
        out[r : r + h, c : c + w] = a[:h, :w]
    return out


def _geotiff_origin(data: bytes) -> tuple[float, float, float, float]:
    """(x_left, y_top, scale_x, scale_y) of a north-up GeoTIFF from its model tags."""
    import tifffile

    with tifffile.TiffFile(io.BytesIO(data)) as t:
        tags = t.pages[0].tags
        sc = tags["ModelPixelScaleTag"].value
        tp = tags["ModelTiepointTag"].value
    # Tie point maps raster (i, j) = (tp[0], tp[1]) to model (tp[3], tp[4]).
    return tp[3] - tp[0] * sc[0], tp[4] + tp[1] * sc[1], sc[0], sc[1]


def usgs_3dep_grid(
    bbox,
    fallback=None,
    res_m: float = 1.0,
    tile_px: int = 2000,
    margin_deg: float = 0.002,
    buffer_m=None,
) -> GridDEM:
    """3DEP elevation over a lon/lat bbox, requested in EPSG:4326 at about ``res_m`` metres.

    Pixels are square in degrees (the ImageServer enforces this and would otherwise
    silently expand the requested extent), so they are about ``res_m`` north-south and
    a little finer east-west. Every tile is placed by the georeferencing in its own
    GeoTIFF, and a scale mismatch raises instead of producing a shifted grid.
    """
    w, s, e, n = bbox
    w, s, e, n = w - margin_deg, s - margin_deg, e + margin_deg, n + margin_deg
    d = res_m / 110_574
    W, H = math.ceil((e - w) / d), math.ceil((n - s) / d)
    tiles = []
    for r in range(0, H, tile_px):
        for c in range(0, W, tile_px):
            tw, th = min(tile_px, W - c), min(tile_px, H - r)
            tb = (w + c * d, n - (r + th) * d, w + (c + tw) * d, n - r * d)
            key = f"sq_{tb[0]:.6f}_{tb[1]:.6f}_{tb[2]:.6f}_{tb[3]:.6f}_{tw}x{th}"
            data = _fetch_binary(
                HIRES_CACHE / "3dep" / f"{key}.tif",
                USGS_3DEP["url"] + "/exportImage",
                {
                    "bbox": ",".join(f"{v:.9f}" for v in tb),
                    "bboxSR": 4326,
                    "imageSR": 4326,
                    "size": f"{tw},{th}",
                    "format": "tiff",
                    "pixelType": "F32",
                    "interpolation": "RSP_BilinearInterpolation",
                    "f": "image",
                },
            )
            if data is None:
                continue
            x_left, y_top, sx, sy = _geotiff_origin(data)
            if abs(sx - d) > d * 1e-4 or abs(sy - d) > d * 1e-4:
                raise ValueError(f"3DEP tile {key}: pixel size {sx}, {sy} != requested {d}")
            rr, cc = round((n - y_top) / d), round((x_left - w) / d)
            if abs((n - y_top) / d - rr) > 0.05 or abs((x_left - w) / d - cc) > 0.05:
                raise ValueError(f"3DEP tile {key}: origin not on the requested grid")
            tiles.append((rr, cc, _read_tiff(data)))
    return GridDEM(
        _mosaic(tiles, (H, W)),
        w,
        n,
        d,
        d,
        lambda lon, lat: (lon, lat),
        fallback,
        window_px=round(10.0 / res_m),
        buffer_m=buffer_m,
        res_m=res_m,
        to_lonlat=lambda x, y: (x, y),
    )


def ahn4_grid(
    bbox, fallback=None, tile_m: float = 1000.0, margin_m: float = 150.0, buffer_m=None
) -> GridDEM:
    """AHN4 DTM (0.5 m) over a lon/lat bbox, requested in EPSG:28992 (RD New)."""
    from pyproj import Transformer

    tf = Transformer.from_crs(4326, 28992, always_xy=True)
    w, s, e, n = bbox
    xs, ys = tf.transform([w, e, w, e], [s, s, n, n])
    x0 = math.floor((min(xs) - margin_m) / tile_m) * tile_m
    y0 = math.floor((min(ys) - margin_m) / tile_m) * tile_m
    x1 = math.ceil((max(xs) + margin_m) / tile_m) * tile_m
    y1 = math.ceil((max(ys) + margin_m) / tile_m) * tile_m
    res = AHN4["resolution_m"]
    W, H = round((x1 - x0) / res), round((y1 - y0) / res)
    tiles = []
    ty = y1
    while ty > y0:
        tx = x0
        while tx < x1:
            key = f"{int(tx)}_{int(ty - tile_m)}_{int(tile_m)}"
            data = _fetch_binary(
                HIRES_CACHE / "ahn4" / f"{key}.tif",
                AHN4["url"],
                {
                    "service": "WCS",
                    "version": "2.0.1",
                    "request": "GetCoverage",
                    "coverageId": "dtm_05m",
                    "format": "image/tiff",
                    "subset": [f"x({tx:.0f},{tx + tile_m:.0f})", f"y({ty - tile_m:.0f},{ty:.0f})"],
                },
            )
            if data is not None:
                xl, yt, sx, sy = _geotiff_origin(data)
                if abs(sx - res) > 1e-6 or abs(sy - res) > 1e-6:
                    raise ValueError(f"AHN tile {key}: pixel size {sx}, {sy} != {res}")
                tiles.append((round((y1 - yt) / res), round((xl - x0) / res), _read_tiff(data)))
            tx += tile_m
        ty -= tile_m

    def to_xy(lon, lat):
        return tf.transform(lon, lat)

    inv = Transformer.from_crs(28992, 4326, always_xy=True)
    return GridDEM(
        _mosaic(tiles, (H, W)),
        x0,
        y1,
        res,
        res,
        to_xy,
        fallback,
        window_px=round(10.0 / res),
        buffer_m=buffer_m,
        res_m=res,
        to_lonlat=lambda x, y: inv.transform(x, y),
    )
