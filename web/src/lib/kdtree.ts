/**
 * Static 2-d tree over lon/lat points for nearest-neighbour and radius queries.
 *
 * Built once (O(n log n) by recursive median partitioning with quickselect), stored in flat
 * typed arrays, queried without allocation per visited node. Distances use a local
 * equirectangular projection around each query point, accurate to well under 1% at the
 * city scale AccessMap works at (< 5 km), which is what reverse geocoding and "nearby"
 * search need. Ties are broken by insertion index so results are deterministic.
 */

const EARTH_M_PER_DEG = 111_320;

export class KDTree {
  readonly size: number;
  private ids: Uint32Array;
  private xs: Float64Array;
  private ys: Float64Array;

  constructor(lon: ArrayLike<number>, lat: ArrayLike<number>) {
    const n = lon.length;
    this.size = n;
    this.ids = new Uint32Array(n);
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.ids[i] = i;
      this.xs[i] = lon[i];
      this.ys[i] = lat[i];
    }
    this.build(0, n - 1, 0);
  }

  private swap(i: number, j: number) {
    const id = this.ids[i];
    this.ids[i] = this.ids[j];
    this.ids[j] = id;
    const x = this.xs[i];
    this.xs[i] = this.xs[j];
    this.xs[j] = x;
    const y = this.ys[i];
    this.ys[i] = this.ys[j];
    this.ys[j] = y;
  }

  private key(i: number, axis: number) {
    return axis === 0 ? this.xs[i] : this.ys[i];
  }

  /** Floyd–Rivest-style quickselect (Hoare partition) so that index k holds the median on `axis`. */
  private select(k: number, lo: number, hi: number, axis: number) {
    while (hi > lo) {
      const pivot = this.key(k, axis);
      let i = lo;
      let j = hi;
      this.swap(lo, k);
      if (this.key(hi, axis) > pivot) this.swap(lo, hi);
      while (i < j) {
        this.swap(i, j);
        i++;
        j--;
        while (this.key(i, axis) < pivot) i++;
        while (this.key(j, axis) > pivot) j--;
      }
      if (this.key(lo, axis) === pivot) this.swap(lo, j);
      else {
        j++;
        this.swap(j, hi);
      }
      if (j <= k) lo = j + 1;
      if (k <= j) hi = j - 1;
    }
  }

  private build(lo: number, hi: number, axis: number) {
    if (hi - lo < 1) return;
    const mid = (lo + hi) >> 1;
    this.select(mid, lo, hi, axis);
    this.build(lo, mid - 1, 1 - axis);
    this.build(mid + 1, hi, 1 - axis);
  }

  /**
   * The k nearest points to (lon, lat) within `maxM` metres that pass `accept`, nearest first,
   * as [index, distanceM] pairs.
   */
  nearest(lon: number, lat: number, k = 1, maxM = Infinity, accept?: (i: number) => boolean): Array<[number, number]> {
    const kx = EARTH_M_PER_DEG * Math.cos((lat * Math.PI) / 180);
    const ky = EARTH_M_PER_DEG;
    const best: Array<[number, number]> = []; // sorted ascending by distance
    let worst = maxM * maxM; // squared metres; shrinks once k results are held
    const visit = (lo: number, hi: number, axis: number) => {
      if (hi < lo) return;
      const mid = (lo + hi) >> 1;
      const dx = (this.xs[mid] - lon) * kx;
      const dy = (this.ys[mid] - lat) * ky;
      const d2 = dx * dx + dy * dy;
      if (d2 <= worst) {
        const id = this.ids[mid];
        if (!accept || accept(id)) {
          let pos = best.length;
          while (pos > 0 && (best[pos - 1][1] > d2 || (best[pos - 1][1] === d2 && best[pos - 1][0] > id))) pos--;
          best.splice(pos, 0, [id, d2]);
          if (best.length > k) best.pop();
          if (best.length === k) worst = best[k - 1][1];
        }
      }
      const diff = axis === 0 ? dx : dy;
      const [first, second] = diff > 0 ? [[lo, mid - 1], [mid + 1, hi]] : [[mid + 1, hi], [lo, mid - 1]];
      visit(first[0], first[1], 1 - axis);
      if (diff * diff <= worst) visit(second[0], second[1], 1 - axis);
    };
    visit(0, this.size - 1, 0);
    return best.map(([i, d2]) => [i, Math.sqrt(d2)]);
  }

  /** Every point within `radiusM` metres, nearest first. */
  within(lon: number, lat: number, radiusM: number, accept?: (i: number) => boolean): Array<[number, number]> {
    return this.nearest(lon, lat, Infinity, radiusM, accept);
  }
}
