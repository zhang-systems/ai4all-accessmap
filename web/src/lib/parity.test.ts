/**
 * Cross-language parity: the TypeScript implementations must reproduce the
 * Python reference outputs stored in `__fixtures__/` by the pipeline.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assess, type Criteria, type WidthEvidence } from "./criteria";
import { predictForest, type ExportedForest } from "./forest";
import { BM25Index, TrigramIndex, normalize, topK } from "./search";

const root = join(__dirname, "..", "..");
const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(join(__dirname, "__fixtures__", name), "utf-8")) as T;
const publicData = <T>(name: string): T =>
  JSON.parse(readFileSync(join(root, "public", "data", name), "utf-8")) as T;

describe("criteria parity with accessmap/criteria.py", () => {
  const fx = fixture<{
    cases: Array<{ width: number | null; is_crossing: boolean; curb: number | null; width_fill: number | null }>;
    variants: Array<{
      criteria: { min_width_m: number; max_curb_m: number; unknown_curb_passes: boolean; width_evidence: WidthEvidence };
      results: Array<{ width_status: string; curb_status: string; status: string }>;
    }>;
  }>("criteria_parity.json");

  it.each(fx.variants.map((v, i) => [i, v] as const))("variant %i", (_i, variant) => {
    const c: Criteria = {
      minWidthM: variant.criteria.min_width_m,
      maxCurbM: variant.criteria.max_curb_m,
      unknownCurbPasses: variant.criteria.unknown_curb_passes,
      widthEvidence: variant.criteria.width_evidence,
    };
    fx.cases.forEach((cs, j) => {
      const got = assess(
        { width: cs.width, widthFill: cs.width_fill, isCrossing: cs.is_crossing, curb: cs.curb },
        c,
      );
      const want = variant.results[j];
      expect([got.widthStatus, got.curbStatus, got.status]).toEqual([
        want.width_status,
        want.curb_status,
        want.status,
      ]);
    });
  });
});

describe("forest parity with scikit-learn predict_proba", () => {
  it("matches the reference probabilities", () => {
    const forest = publicData<ExportedForest>("models/rf_pmr.json");
    const fx = fixture<{ X: number[][]; proba: number[] }>("forest_parity.json");
    fx.X.forEach((x, i) => {
      expect(predictForest(forest, x).probability).toBeCloseTo(fx.proba[i], 5);
    });
  });
});

describe("search parity with accessmap/retrieval", () => {
  const fx = fixture<{
    queries: Array<{
      q: string;
      normalized: string;
      trigram_top5: number[];
      trigram_scores: number[];
      bm25_top5: number[];
      bm25_scores: number[];
    }>;
  }>("search_parity.json");
  const docs = publicData<{ columns: { address: string[] } }>("us/addresses.json").columns.address;
  const tri = new TrigramIndex(docs);
  const bm = new BM25Index(docs);

  it.each(fx.queries.map((q) => [q.q, q] as const))("query %j", (_q, q) => {
    expect(normalize(q.q)).toBe(q.normalized);
    const ts = tri.scores(q.q);
    const top = topK(ts, 5);
    // Compare score sequences (ranks may legitimately differ only between exact ties).
    top.forEach((d, i) => expect(ts[d]).toBeCloseTo(q.trigram_scores[i], 5));
    if (q.trigram_scores[0] > q.trigram_scores[1] + 1e-6) expect(top[0]).toBe(q.trigram_top5[0]);
    const bs = bm.scores(q.q);
    topK(bs, 5).forEach((d, i) => expect(bs[d]).toBeCloseTo(q.bm25_scores[i], 5));
  });
});
