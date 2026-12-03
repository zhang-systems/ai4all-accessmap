"""Small, dependency-light lexical indexes for ~6k addresses.

Both indexes are deliberately simple so that the web client can implement
them identically (``web/src/lib/search.ts``):

* :class:`TrigramIndex` – TF-IDF over padded character trigrams with
  smoothed IDF (``ln((1+N)/(1+df)) + 1``) and L2-normalised cosine scoring.
  Robust to typos, missing punctuation and partial words.
* :class:`BM25Index` – Okapi BM25 over normalised tokens (k1=1.2, b=0.75).
  Rewards exact house numbers, ZIP codes and street names.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Sequence

import numpy as np
from scipy import sparse

from .normalize import normalize, tokens


def trigrams(normalized: str) -> list[str]:
    padded = f"  {normalized} "
    return [padded[i : i + 3] for i in range(len(padded) - 2)]


class TrigramIndex:
    def __init__(self, documents: Sequence[str]):
        self.normalized = [normalize(d) for d in documents]
        grams = [Counter(trigrams(n)) for n in self.normalized]
        vocab: dict[str, int] = {}
        for g in grams:
            for t in g:
                vocab.setdefault(t, len(vocab))
        self.vocab = vocab
        n = len(documents)
        df = np.zeros(len(vocab))
        rows, cols, vals = [], [], []
        for i, g in enumerate(grams):
            for t, c in g.items():
                j = vocab[t]
                df[j] += 1
                rows.append(i)
                cols.append(j)
                vals.append(float(c))
        self.idf = np.log((1 + n) / (1 + df)) + 1.0
        m = sparse.csr_matrix((vals, (rows, cols)), shape=(n, len(vocab)))
        m = m.multiply(self.idf).tocsr()
        norms = np.sqrt(m.multiply(m).sum(axis=1)).A1
        norms[norms == 0] = 1.0
        self.matrix = sparse.diags(1.0 / norms) @ m

    def query_vector(self, query: str) -> sparse.csr_matrix:
        g = Counter(trigrams(normalize(query)))
        cols = [self.vocab[t] for t in g if t in self.vocab]
        vals = np.array([g[t] for t in g if t in self.vocab], dtype=float)
        if not cols:
            return sparse.csr_matrix((1, len(self.vocab)))
        vals = vals * self.idf[cols]
        # Norm over *all* query grams (unknown grams have idf of an unseen term),
        # so a query full of garbage scores lower than a clean one.
        unseen_idf = math.log((1 + self.matrix.shape[0]) / 1) + 1.0
        unseen_sq = sum((c * unseen_idf) ** 2 for t, c in g.items() if t not in self.vocab)
        norm = math.sqrt(float((vals**2).sum()) + unseen_sq)
        return sparse.csr_matrix((vals / norm, ([0] * len(cols), cols)), shape=(1, len(self.vocab)))

    def scores(self, query: str) -> np.ndarray:
        return (self.matrix @ self.query_vector(query).T).toarray().ravel()


class BM25Index:
    def __init__(self, documents: Sequence[str], k1: float = 1.2, b: float = 0.75):
        self.k1, self.b = k1, b
        self.docs = [tokens(d) for d in documents]
        self.lengths = np.array([len(d) for d in self.docs], dtype=float)
        self.avgdl = float(self.lengths.mean()) if len(self.docs) else 0.0
        self.postings: dict[str, list[tuple[int, int]]] = {}
        for i, d in enumerate(self.docs):
            for t, c in Counter(d).items():
                self.postings.setdefault(t, []).append((i, c))
        n = len(self.docs)
        self.idf = {
            t: math.log(1 + (n - len(p) + 0.5) / (len(p) + 0.5)) for t, p in self.postings.items()
        }

    def scores(self, query: str) -> np.ndarray:
        out = np.zeros(len(self.docs))
        for t in set(tokens(query)):
            for i, tf in self.postings.get(t, ()):
                denom = tf + self.k1 * (1 - self.b + self.b * self.lengths[i] / self.avgdl)
                out[i] += self.idf[t] * tf * (self.k1 + 1) / denom
        return out


def top_k(scores: np.ndarray, k: int) -> np.ndarray:
    """Indices of the k highest scores, ties broken by lower index (stable)."""
    k = min(k, len(scores))
    order = np.lexsort((np.arange(len(scores)), -scores))
    return order[:k]


def reciprocal_rank_fusion(rankings: Sequence[Sequence[int]], k: int = 60) -> dict[int, float]:
    """Standard RRF (Cormack et al., 2009): sum of 1 / (k + rank)."""
    fused: dict[int, float] = {}
    for ranking in rankings:
        for rank, doc in enumerate(ranking, start=1):
            fused[int(doc)] = fused.get(int(doc), 0.0) + 1.0 / (k + rank)
    return fused
