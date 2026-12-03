"""Compact columnar encoding for map layers (one format for every source).

A layer file is JSON::

    {"format": "accessmap-layer/1", "layer": ..., "geometry": "point" | "line",
     "count": n, "coord_scale": 1e6, "source": {...},
     "fields": [{"name": "kind", "type": "enum", "values": [...]}, ...],
     "columns": {"kind": [0, 2, -1, ...], ...},
     "lon": [...], "lat": [...]          # points: absolute microdegrees
     "lines": [[dlon, dlat, ...], ...]}  # lines: delta-encoded microdegrees

Field types and their column encoding:

* ``enum``   – index into ``values``; ``-1`` = unknown
* ``number`` – ``round(value * scale)``; ``null`` = unknown
* ``string`` – the string or ``null``
* ``bool``   – ``1`` / ``0``; ``-1`` = unknown
* ``list``   – list of enum indices (e.g. Project Sidewalk tags)

The TypeScript decoder is ``web/src/lib/layers.ts``; ``tests/test_layers.py``
and the ``layer_parity`` fixture keep them identical.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

FORMAT = "accessmap-layer/1"
COORD_SCALE = 1_000_000


@dataclass(frozen=True)
class Field:
    name: str
    type: str  # enum | number | string | bool | list
    values: tuple[str, ...] = ()
    scale: float = 1.0

    def spec(self) -> dict[str, Any]:
        d: dict[str, Any] = {"name": self.name, "type": self.type}
        if self.type in ("enum", "list"):
            d["values"] = list(self.values)
        if self.type == "number":
            d["scale"] = self.scale
        return d

    def encode(self, v: Any) -> Any:
        if self.type == "enum":
            return self.values.index(v) if v in self.values else -1
        if self.type == "number":
            if v is None or (isinstance(v, float) and math.isnan(v)):
                return None
            return int(round(float(v) * self.scale))
        if self.type == "string":
            return None if v is None or v == "" else str(v)
        if self.type == "bool":
            return -1 if v is None else int(bool(v))
        if self.type == "list":
            return [self.values.index(x) for x in (v or []) if x in self.values]
        raise ValueError(self.type)

    def decode(self, v: Any) -> Any:
        if self.type == "enum":
            return None if v < 0 else self.values[v]
        if self.type == "number":
            return None if v is None else v / self.scale
        if self.type == "bool":
            return None if v < 0 else bool(v)
        if self.type == "list":
            return [self.values[i] for i in v]
        return v


def enum(name: str, values) -> Field:
    return Field(name, "enum", tuple(values))


def number(name: str, scale: float = 1.0) -> Field:
    return Field(name, "number", scale=scale)


def string(name: str) -> Field:
    return Field(name, "string")


def boolean(name: str) -> Field:
    return Field(name, "bool")


def listof(name: str, values) -> Field:
    return Field(name, "list", tuple(values))


def _q(x: float) -> int:
    return int(round(x * COORD_SCALE))


def encode_layer(
    layer: str,
    records: list[dict[str, Any]],
    fields: list[Field],
    geometry: str,
    source: dict[str, Any],
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "format": FORMAT,
        "layer": layer,
        "geometry": geometry,
        "count": len(records),
        "coord_scale": COORD_SCALE,
        "source": source,
        "fields": [f.spec() for f in fields],
        "columns": {f.name: [f.encode(r.get(f.name)) for r in records] for f in fields},
    }
    if geometry == "point":
        out["lon"] = [_q(r["lon"]) for r in records]
        out["lat"] = [_q(r["lat"]) for r in records]
    elif geometry == "line":
        lines = []
        for r in records:
            prev = (0, 0)
            flat: list[int] = []
            for lon, lat in r["geom"]:
                q = (_q(lon), _q(lat))
                if flat and q == prev:
                    continue  # drop duplicate vertices after quantisation
                flat += [q[0] - prev[0], q[1] - prev[1]]
                prev = q
            lines.append(flat)
        out["lines"] = lines
    else:
        raise ValueError(geometry)
    return out


def decode_layer(obj: dict[str, Any]) -> list[dict[str, Any]]:
    """Inverse of ``encode_layer`` (used by tests and parity fixtures)."""
    fields = [
        Field(f["name"], f["type"], tuple(f.get("values", ())), f.get("scale", 1.0))
        for f in obj["fields"]
    ]
    scale = obj["coord_scale"]
    recs = []
    for i in range(obj["count"]):
        r = {f.name: f.decode(obj["columns"][f.name][i]) for f in fields}
        if obj["geometry"] == "point":
            r["lon"], r["lat"] = obj["lon"][i] / scale, obj["lat"][i] / scale
        else:
            flat, x, y, geom = obj["lines"][i], 0, 0, []
            for j in range(0, len(flat), 2):
                x += flat[j]
                y += flat[j + 1]
                geom.append((x / scale, y / scale))
            r["geom"] = geom
        recs.append(r)
    return recs
