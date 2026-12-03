/**
 * Address retrieval — TypeScript mirror of `accessmap/retrieval/`.
 *
 * Normalisation rules come from the same JSON file the Python package uses
 * (copied to `generated/normalization.json` by the pipeline), and scores are
 * checked against `__fixtures__/search_parity.json`.
 */

import rules from "./generated/normalization.json";

interface Rules {
  phrases: Record<string, string>;
  drop: string[];
  tokens: Record<string, string>;
}

const R = rules as unknown as Rules;
const PHRASES: Array<[string[], string]> = Object.entries(R.phrases)
  .map(([p, rep]) => [p.split(" "), rep] as [string[], string])
  // Longest phrases first; stable for equal lengths (matches Python's sorted()).
  .sort((a, b) => b[0].length - a[0].length);
const DROP = new Set(R.drop);
const TOKEN_MAP = new Map(Object.entries(R.tokens));

function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{Mn}/gu, "").toLowerCase();
}

export function tokens(text: string): string[] {
  const raw = fold(text)
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const merged: string[] = [];
  let i = 0;
  while (i < raw.length) {
    let matched = false;
    for (const [words, rep] of PHRASES) {
      if (words.every((w, j) => raw[i + j] === w)) {
        merged.push(rep);
        i += words.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      merged.push(raw[i]);
      i += 1;
    }
  }
  return merged.filter((t) => !DROP.has(t)).map((t) => TOKEN_MAP.get(t) ?? t);
}

export function normalize(text: string): string {
  return tokens(text).join(" ");
}

export function trigrams(normalized: string): string[] {
  const padded = `  ${normalized} `;
  const out: string[] = [];
  for (let i = 0; i + 3 <= padded.length; i++) out.push(padded.slice(i, i + 3));
  return out;
}

function counts<T>(items: T[]): Map<T, number> {
  const m = new Map<T, number>();
  for (const it of items) m.set(it, (m.get(it) ?? 0) + 1);
  return m;
}

/** TF-IDF over padded character trigrams, smoothed IDF, cosine scoring. */
export class TrigramIndex {
  readonly n: number;
  private vocab = new Map<string, number>();
  private idf: number[] = [];
  /** postings[term] = [docIndex, weight][] where weights are L2-normalised per doc. */
  private postings: Array<Array<[number, number]>> = [];

  constructor(documents: string[]) {
    this.n = documents.length;
    const grams = documents.map((d) => counts(trigrams(normalize(d))));
    const df: number[] = [];
    for (const g of grams) {
      for (const t of g.keys()) {
        let j = this.vocab.get(t);
        if (j === undefined) {
          j = this.vocab.size;
          this.vocab.set(t, j);
          df.push(0);
          this.postings.push([]);
        }
        df[j] += 1;
      }
    }
    this.idf = df.map((d) => Math.log((1 + this.n) / (1 + d)) + 1);
    grams.forEach((g, i) => {
      let sq = 0;
      const w: Array<[number, number]> = [];
      for (const [t, c] of g) {
        const j = this.vocab.get(t)!;
        const v = c * this.idf[j];
        w.push([j, v]);
        sq += v * v;
      }
      const norm = Math.sqrt(sq) || 1;
      for (const [j, v] of w) this.postings[j].push([i, v / norm]);
    });
  }

  scores(query: string): Float64Array {
    const out = new Float64Array(this.n);
    const g = counts(trigrams(normalize(query)));
    const unseenIdf = Math.log(1 + this.n) + 1;
    let sq = 0;
    const q: Array<[number, number]> = [];
    for (const [t, c] of g) {
      const j = this.vocab.get(t);
      if (j === undefined) {
        sq += c * unseenIdf * (c * unseenIdf);
        continue;
      }
      const v = c * this.idf[j];
      q.push([j, v]);
      sq += v * v;
    }
    if (q.length === 0) return out;
    const norm = Math.sqrt(sq);
    for (const [j, v] of q) {
      const qv = v / norm;
      for (const [doc, dv] of this.postings[j]) out[doc] += qv * dv;
    }
    return out;
  }
}

/** Okapi BM25 over normalised tokens (k1 = 1.2, b = 0.75). */
export class BM25Index {
  readonly n: number;
  private lengths: number[];
  private avgdl: number;
  private postings = new Map<string, Array<[number, number]>>();
  private idf = new Map<string, number>();

  constructor(
    documents: string[],
    private k1 = 1.2,
    private b = 0.75,
  ) {
    const docs = documents.map((d) => tokens(d));
    this.n = docs.length;
    this.lengths = docs.map((d) => d.length);
    this.avgdl = this.n ? this.lengths.reduce((a, b2) => a + b2, 0) / this.n : 0;
    docs.forEach((d, i) => {
      for (const [t, c] of counts(d)) {
        let p = this.postings.get(t);
        if (!p) this.postings.set(t, (p = []));
        p.push([i, c]);
      }
    });
    for (const [t, p] of this.postings) {
      this.idf.set(t, Math.log(1 + (this.n - p.length + 0.5) / (p.length + 0.5)));
    }
  }

  scores(query: string): Float64Array {
    const out = new Float64Array(this.n);
    for (const t of new Set(tokens(query))) {
      const p = this.postings.get(t);
      if (!p) continue;
      const idf = this.idf.get(t)!;
      for (const [i, tf] of p) {
        const denom = tf + this.k1 * (1 - this.b + (this.b * this.lengths[i]) / this.avgdl);
        out[i] += (idf * tf * (this.k1 + 1)) / denom;
      }
    }
    return out;
  }
}

/** Indices of the k highest scores; ties broken by lower index. */
export function topK(scores: ArrayLike<number>, k: number, minScore = -Infinity): number[] {
  const idx: number[] = [];
  for (let i = 0; i < scores.length; i++) if (scores[i] > minScore) idx.push(i);
  idx.sort((a, b) => scores[b] - scores[a] || a - b);
  return idx.slice(0, k);
}

/** Reciprocal rank fusion (Cormack et al., 2009). */
export function reciprocalRankFusion(rankings: number[][], k = 60): Map<number, number> {
  const fused = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((doc, r) => fused.set(doc, (fused.get(doc) ?? 0) + 1 / (k + r + 1)));
  }
  return fused;
}
