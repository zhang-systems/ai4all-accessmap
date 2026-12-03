/**
 * Hybrid lexical address search with explicit match classification.
 *
 * Design follows experiment R1 (see /research): trigram TF-IDF and BM25 both
 * saturate known-item recall on this corpus, ModernBERT adds nothing for
 * lookup while being 10-30x slower, and the top score alone cannot tell an
 * address that is in the dataset from one that is not (≈49% false accepts at
 * 95% recall). Combining the score with house-number agreement separates them
 * (AUC 0.999 on synthetic negatives), so every result carries a match type.
 */
import { BM25Index, normalize, reciprocalRankFusion, TrigramIndex, topK } from "./search";

export type MatchType = "exact" | "strong" | "different_number" | "street_level" | "weak";

export interface SearchResult {
  id: number;
  matchType: MatchType;
  /** Trigram cosine similarity, 0–1. */
  similarity: number;
  /** Normalised query tokens found in this address. */
  matchedTokens: string[];
}

/** Calibrated in experiment R1b: 5th percentile of in-corpus top-1 trigram scores. */
export const STRONG_MATCH_THRESHOLD = 0.69;

export const MATCH_LABEL: Record<MatchType, string> = {
  exact: "Exact match",
  strong: "Close match",
  different_number: "Same street, different house number",
  street_level: "Street-level match (no house number given)",
  weak: "Partial match",
};

const leadingNumber = (normalized: string): string | null => {
  const first = normalized.split(" ")[0];
  return first && /^\d+[a-z]?$/.test(first) ? first : null;
};

const streetPart = (normalized: string): string => {
  const toks = normalized.split(" ");
  return (leadingNumber(normalized) ? toks.slice(1) : toks).slice(0, 3).join(" ");
};

export class AddressSearch {
  private tri: TrigramIndex;
  private bm: BM25Index;
  private normalized: string[];

  constructor(private documents: string[]) {
    this.tri = new TrigramIndex(documents);
    this.bm = new BM25Index(documents);
    this.normalized = documents.map((d) => normalize(d));
  }

  classify(query: string, id: number, similarity: number): MatchType {
    const qn = normalize(query);
    const dn = this.normalized[id];
    if (qn === dn) return "exact";
    const qNum = leadingNumber(qn);
    const dNum = leadingNumber(dn);
    const sameStreet = streetPart(qn).length > 0 && dn.includes(streetPart(qn));
    if (qNum && dNum && qNum !== dNum && (sameStreet || similarity >= STRONG_MATCH_THRESHOLD - 0.15))
      return "different_number";
    if (!qNum && sameStreet) return "street_level";
    if (similarity >= STRONG_MATCH_THRESHOLD && (!qNum || qNum === dNum)) return "strong";
    return "weak";
  }

  search(query: string, k = 8): SearchResult[] {
    const q = query.trim();
    if (normalize(q).length < 2) return [];
    const triScores = this.tri.scores(q);
    const bmScores = this.bm.scores(q);
    const fused = reciprocalRankFusion([topK(triScores, 50, 0), topK(bmScores, 50, 0)]);
    const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k);
    const qTokens = new Set(normalize(q).split(" "));
    return ranked.map(([id]) => ({
      id,
      similarity: triScores[id],
      matchType: this.classify(q, id, triScores[id]),
      matchedTokens: this.normalized[id].split(" ").filter((t) => qTokens.has(t)),
    }));
  }
}
