"""Deterministic address normalisation shared with the web client.

The rules live in ``normalization.json`` so Python and TypeScript cannot
drift apart; ``tests/test_normalize.py`` and ``web/src/lib/search.test.ts``
both check the same fixture.
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import cache
from pathlib import Path

_RULES_PATH = Path(__file__).with_name("normalization.json")
_NON_ALNUM = re.compile(r"[^a-z0-9]+")


@cache
def rules() -> dict:
    return json.loads(_RULES_PATH.read_text(encoding="utf-8"))


def _fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


@cache
def _phrases() -> list[tuple[list[str], str]]:
    # Longest phrases first so "united states of america" wins over "united states".
    items = [(p.split(), rep) for p, rep in rules()["phrases"].items()]
    return sorted(items, key=lambda x: len(x[0]), reverse=True)


def tokens(text: object) -> list[str]:
    r = rules()
    raw = _NON_ALNUM.sub(" ", _fold(str(text))).split()
    merged: list[str] = []
    i = 0
    while i < len(raw):
        for words, rep in _phrases():
            if raw[i : i + len(words)] == words:
                merged.append(rep)
                i += len(words)
                break
        else:
            merged.append(raw[i])
            i += 1
    drop = set(r["drop"])
    mapping: dict[str, str] = r["tokens"]
    return [mapping.get(t, t) for t in merged if t not in drop]


def normalize(text: object) -> str:
    """Lower-case, strip accents/punctuation, canonicalise street suffixes,
    directions and US state names.

    >>> normalize("4210 Southwest 167th Avenue, Beaverton, OR 97007, USA")
    '4210 sw 167th ave beaverton or 97007'
    """
    return " ".join(tokens(text))
