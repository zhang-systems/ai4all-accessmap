/**
 * Display filter for a Pareto front (presentation only; lib/pareto.ts stays the parity-tested
 * algorithm). The exact front keeps paths that win by a few decimetres of distance or of climb,
 * which no walker would notice. Paths are visited in the order (barriers, unknowns, length,
 * climb); a path is hidden when an already shown path is no worse on barriers and unknowns and
 * within `tolLength` of its distance and `tolClimb` of its climb. The first path is always shown,
 * two near-identical paths never remove each other, and every hidden path is covered by a shown one.
 */

export interface FrontPoint {
  length_m: number;
  climb_m: number;
  barriers: number;
  unknowns: number;
}

export const TOL_LENGTH_M = 10;
export const TOL_LENGTH_SHARE = 0.01;
export const TOL_CLIMB_M = 1;

function before(a: FrontPoint, b: FrontPoint): boolean {
  if (a.barriers !== b.barriers) return a.barriers < b.barriers;
  if (a.unknowns !== b.unknowns) return a.unknowns < b.unknowns;
  if (a.length_m !== b.length_m) return a.length_m < b.length_m;
  return a.climb_m < b.climb_m;
}

/** Indices of the paths to show, sorted by distance (then barriers, unknowns, climb). */
export function displayFront<T extends FrontPoint>(
  paths: T[],
  tolLengthM = TOL_LENGTH_M,
  tolShare = TOL_LENGTH_SHARE,
  tolClimbM = TOL_CLIMB_M,
): number[] {
  // Greedy in priority order: a path is hidden only by a path that is itself shown,
  // so every hidden path is covered by something on screen.
  const order = paths.map((_, i) => i).sort((a, b) => (before(paths[a], paths[b]) ? -1 : before(paths[b], paths[a]) ? 1 : a - b));
  const keep: number[] = [];
  for (const i of order) {
    const p = paths[i];
    const tolL = Math.max(tolLengthM, p.length_m * tolShare);
    const covered = keep.some((j) => {
      const q = paths[j];
      return q.barriers <= p.barriers && q.unknowns <= p.unknowns && q.length_m <= p.length_m + tolL && q.climb_m <= p.climb_m + tolClimbM;
    });
    if (!covered) keep.push(i);
  }
  return keep.sort((a, b) => {
    const x = paths[a];
    const y = paths[b];
    return x.length_m - y.length_m || x.barriers - y.barriers || x.unknowns - y.unknowns || x.climb_m - y.climb_m;
  });
}
