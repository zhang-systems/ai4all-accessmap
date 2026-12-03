/**
 * In-browser evaluator for the legacy PMR Random Forest exported by
 * `accessmap/forest.py`. Reproduces scikit-learn's `predict_proba`:
 * inputs are rounded to float32, a sample goes left when
 * `x[feature] <= threshold`, and the forest averages each tree's leaf
 * class distribution (soft voting).
 */

export interface ExportedTree {
  feature: number[];
  threshold: number[];
  left: number[];
  right: number[];
  /** Probability of the positive class ("accessible") at each node. */
  p: number[];
}

export interface ExportedForest {
  type: "random_forest_classifier";
  features: string[];
  positive_class: number;
  n_estimators: number;
  max_depth: number | null;
  trees: ExportedTree[];
}

export interface ForestPrediction {
  /** Mean P(accessible) across trees. */
  probability: number;
  /** Fraction of trees whose own P(accessible) is >= 0.5. */
  treeAgreement: number;
}

export function predictForest(forest: ExportedForest, x: number[]): ForestPrediction {
  if (x.length !== forest.features.length) {
    throw new Error(`expected ${forest.features.length} features, got ${x.length}`);
  }
  const xf = x.map((v) => Math.fround(v));
  let sum = 0;
  let agree = 0;
  for (const t of forest.trees) {
    let node = 0;
    while (t.left[node] !== -1) {
      node = xf[t.feature[node]] <= t.threshold[node] ? t.left[node] : t.right[node];
    }
    sum += t.p[node];
    if (t.p[node] >= 0.5) agree += 1;
  }
  return { probability: sum / forest.trees.length, treeAgreement: agree / forest.trees.length };
}

/** Median fills notebook 03 used for missing values (whole cleaned table). */
export const LEGACY_FILL = { curbHeightMax: 0.06, widthFill: 0 } as const;

export interface LegacyInput {
  lengthM: number;
  widthM: number;
  isCrossing: boolean;
  widthFill: number;
  curbM: number | null;
}

/** Build the 6-feature vector in the order the legacy model expects. */
export function legacyFeatures(i: LegacyInput): number[] {
  return [
    i.lengthM,
    i.widthM,
    i.isCrossing ? 1 : 0,
    i.widthFill,
    i.curbM ?? LEGACY_FILL.curbHeightMax,
    i.curbM === null ? 1 : 0,
  ];
}
