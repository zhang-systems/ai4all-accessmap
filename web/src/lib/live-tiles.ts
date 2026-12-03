/**
 * OpenStreetMap details outside the curated areas, loaded as people explore.
 *
 * The world is cut into slippy-map tiles at zoom 15 (about 1.2 km across at the equator,
 * 0.8 km at Seattle's latitude). When the map rests at street zoom outside a detailed area,
 * the tiles in view are fetched from Overpass, one request at a time, at least MIN_GAP_MS
 * apart, never twice in a session, and at most MAX_TILES per session. Tiles are merged by
 * OpenStreetMap id (ways crossing a tile border come back from both tiles) and normalised by
 * the same parser as the pipeline (lib/osm-live).
 *
 * Fair use: Overpass is a shared, volunteer-run service. These limits keep one visitor well
 * under its published guidance; anyone can switch auto-loading off.
 */

import { bboxQuery, fetchQuery, type Parsed } from "./osm-live";
import { getTile, putTile } from "./tile-cache";

export const TILE_ZOOM = 15;
export const MIN_VIEW_ZOOM = 15.5;
export const MAX_TILES_IN_VIEW = 4;
export const MAX_TILES = 60;
export const MIN_GAP_MS = 3000;

export type TileId = string; // "x/y" at TILE_ZOOM

const n = 2 ** TILE_ZOOM;
export const lonToX = (lon: number) => Math.floor(((lon + 180) / 360) * n);
export const latToY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
};
const xToLon = (x: number) => (x / n) * 360 - 180;
const yToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

/** [south, west, north, east] of a tile. */
export function tileBBox(id: TileId): [number, number, number, number] {
  const [x, y] = id.split("/").map(Number);
  return [yToLat(y + 1), xToLon(x), yToLat(y), xToLon(x + 1)];
}

/** Tiles covering a lon/lat box [west, south, east, north], nearest to its centre first. */
export function tilesForBounds(b: [number, number, number, number]): TileId[] {
  const [w, s, e, nn] = b;
  const x0 = lonToX(w);
  const x1 = lonToX(e);
  const y0 = latToY(nn);
  const y1 = latToY(s);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const out: Array<[TileId, number]> = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([`${x}/${y}`, (x - cx) ** 2 + (y - cy) ** 2]);
  return out.sort((a, b2) => a[1] - b2[1] || (a[0] < b2[0] ? -1 : 1)).map((t) => t[0]);
}

/** Tiles touching a circle (for a place's "around here" summary). */
export function tilesForCircle(lon: number, lat: number, radiusM: number): TileId[] {
  const dLat = radiusM / 111_320;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  return tilesForBounds([lon - dLon, lat - dLat, lon + dLon, lat + dLat]);
}

/** Union of parsed tiles, keeping the first copy of each OpenStreetMap object. */
export function mergeParsed(parts: Parsed[]): Parsed {
  const seenP = new Set<string>();
  const seenQ = new Set<string>();
  const out: Parsed = { paths: [], points: [] };
  for (const p of parts) {
    for (const x of p.paths) {
      if (seenP.has(x.osm)) continue;
      seenP.add(x.osm);
      out.paths.push(x);
    }
    for (const x of p.points) {
      const k = `${x.osm}|${x.kind}`;
      if (seenQ.has(k)) continue;
      seenQ.add(k);
      out.points.push(x);
    }
  }
  return out;
}

/** Where loaded tiles are kept between visits (IndexedDB in the browser). */
export interface TileCache {
  get: (id: TileId) => Promise<Parsed | null>;
  put: (id: TileId, data: Parsed) => Promise<void>;
}
const browserCache: TileCache = { get: getTile, put: putTile };

export type TileState = { status: "loading" } | { status: "ready"; data: Parsed } | { status: "error" };

/**
 * Sequential, rate-limited tile loader. `request` queues tiles (deduplicated); `onChange`
 * fires whenever a tile's state changes. `now` and `wait` are injectable for tests.
 */
export class TileLoader {
  readonly tiles = new Map<TileId, TileState>();
  private queue: TileId[] = [];
  private running = false;
  private lastStart = -Infinity;
  private requested = 0;

  constructor(
    private onChange: () => void,
    private fetchTile: (id: TileId) => Promise<Parsed> = (id) => {
      const [s, w, nn, e] = tileBBox(id);
      return fetchQuery(`tile:${id}`, bboxQuery(s, w, nn, e));
    },
    private now: () => number = () => Date.now(),
    private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private cache: TileCache | null = browserCache,
  ) {}

  get budgetLeft() {
    return MAX_TILES - this.requested;
  }

  /** Queue tiles (most important first). Tiles already loaded, loading or queued are skipped. */
  request(ids: TileId[]): void {
    for (const id of ids) {
      if (this.tiles.has(id) || this.queue.includes(id)) continue;
      if (this.requested + this.queue.length >= MAX_TILES) break;
      this.queue.push(id);
    }
    void this.pump();
  }

  /** Let failed tiles be requested again (after the person asks to retry). */
  retryFailed(): void {
    for (const [id, t] of this.tiles) if (t.status === "error") this.tiles.delete(id);
    this.onChange();
  }

  /** Forget queued tiles that are no longer wanted (e.g. the map moved on). */
  retain(ids: TileId[]): void {
    const keep = new Set(ids);
    this.queue = this.queue.filter((id) => keep.has(id));
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const id = this.queue[0];
        // A tile cached on this device costs nothing: no wait, no budget, no request.
        const cached = id && this.cache ? await this.cache.get(id).catch(() => null) : null;
        if (cached && id) {
          this.queue.shift();
          if (!this.tiles.has(id)) {
            this.tiles.set(id, { status: "ready", data: cached });
            this.onChange();
          }
          continue;
        }
        const gap = this.lastStart + MIN_GAP_MS - this.now();
        if (gap > 0) await this.wait(gap);
        const next = this.queue.shift();
        if (!next || this.tiles.has(next)) continue;
        const tid = next;
        this.lastStart = this.now();
        this.requested++;
        this.tiles.set(tid, { status: "loading" });
        this.onChange();
        try {
          const data = await this.fetchTile(tid);
          this.tiles.set(tid, { status: "ready", data });
          void this.cache?.put(tid, data).catch(() => {});
        } catch {
          this.tiles.set(tid, { status: "error" });
        }
        this.onChange();
      }
    } finally {
      this.running = false;
    }
  }
}
