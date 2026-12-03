"""Polite, cached HTTP for public data APIs.

* Every response is cached on disk under ``data/raw/cache/<namespace>/`` keyed by
  a hash of the request, so re-running the pipeline never re-hits the service.
  The cache is git-ignored (raw third-party data is not redistributed as-is).
* Requests are sequential, rate-limited per host, and retried with exponential
  backoff on 429/5xx, honouring ``Retry-After``.
* A generic User-Agent is sent; no personal or project contact details.
"""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from accessmap import paths

USER_AGENT = "accessibility-research-pipeline/0.2 (open data research; python-requests)"
CACHE_ROOT = paths.RAW / "cache"
MIN_INTERVAL_S = 1.5  # between requests to the same host
_last_call: dict[str, float] = {}


class FetchError(RuntimeError):
    pass


def _cache_path(namespace: str, key: str) -> Path:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]
    return CACHE_ROOT / namespace / f"{digest}.json"


def _throttle(host: str) -> None:
    wait = MIN_INTERVAL_S - (time.monotonic() - _last_call.get(host, 0.0))
    if wait > 0:
        time.sleep(wait)
    _last_call[host] = time.monotonic()


def fetch_json(
    namespace: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    data: dict[str, Any] | None = None,
    mirrors: tuple[str, ...] = (),
    refresh: bool = False,
    timeout: float = 240,
    retries: int = 5,
) -> Any:
    """GET (or POST when ``data`` is given) JSON with an on-disk cache.

    ``mirrors`` are alternative base URLs tried in order when ``url`` keeps failing
    (used for Overpass). The cache key ignores which mirror answered.
    """
    import requests  # local import: only the pipeline needs it

    key = json.dumps({"url": url, "params": params, "data": data}, sort_keys=True)
    cached = _cache_path(namespace, key)
    if cached.exists() and not refresh:
        return json.loads(cached.read_text(encoding="utf-8"))["body"]

    last_err: Exception | None = None
    for endpoint in (url, *mirrors):
        host = urlparse(endpoint).netloc
        delay = 5.0
        for _attempt in range(retries):
            _throttle(host)
            try:
                if data is not None:
                    r = requests.post(
                        endpoint, data=data, timeout=timeout, headers={"User-Agent": USER_AGENT}
                    )
                else:
                    r = requests.get(
                        endpoint, params=params, timeout=timeout, headers={"User-Agent": USER_AGENT}
                    )
            except requests.RequestException as e:  # network error: back off and retry
                last_err = e
                time.sleep(delay)
                delay *= 2
                continue
            if r.status_code == 200:
                try:
                    body = r.json()
                except ValueError as e:
                    last_err = e
                    time.sleep(delay)
                    delay *= 2
                    continue
                cached.parent.mkdir(parents=True, exist_ok=True)
                envelope = {
                    "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "url": endpoint,
                    "body": body,
                }
                cached.write_text(json.dumps(envelope), encoding="utf-8")
                return body
            last_err = FetchError(f"{endpoint} -> HTTP {r.status_code}: {r.text[:200]}")
            if r.status_code in (429, 502, 503, 504):
                retry_after = r.headers.get("Retry-After")
                time.sleep(float(retry_after) if retry_after and retry_after.isdigit() else delay)
                delay *= 2
                continue
            break  # other 4xx: try the next mirror
        print(f"  [warn] giving up on {host}: {last_err}")
    raise FetchError(str(last_err))


def cache_info(namespace: str, url: str, *, params=None, data=None) -> dict[str, Any] | None:
    """Return ``{"fetched_at", "url"}`` for a cached request, or None."""
    key = json.dumps({"url": url, "params": params, "data": data}, sort_keys=True)
    p = _cache_path(namespace, key)
    if not p.exists():
        return None
    env = json.loads(p.read_text(encoding="utf-8"))
    return {"fetched_at": env["fetched_at"], "url": env["url"]}
