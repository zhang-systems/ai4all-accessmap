import { describe, expect, it } from "vitest";

import { latToY, lonToX, MAX_TILES, mergeParsed, MIN_GAP_MS, TileLoader, tileBBox, tilesForBounds, tilesForCircle } from "./live-tiles";
import type { Parsed } from "./osm-live";

describe("tile maths", () => {
  it("a tile's box contains the point it was computed from", () => {
    for (const [lon, lat] of [
      [-122.32, 47.615],
      [4.9, 52.37],
      [2.35, 48.86],
      [151.2, -33.87],
    ]) {
      const [s, w, n, e] = tileBBox(`${lonToX(lon)}/${latToY(lat)}`);
      expect(lon).toBeGreaterThanOrEqual(w);
      expect(lon).toBeLessThan(e);
      expect(lat).toBeGreaterThan(s);
      expect(lat).toBeLessThanOrEqual(n);
    }
  });

  it("covers a box with the centre tile first and no duplicates", () => {
    const tiles = tilesForBounds([2.33, 48.85, 2.37, 48.87]);
    expect(new Set(tiles).size).toBe(tiles.length);
    expect(tiles[0]).toBe(`${lonToX(2.35)}/${latToY(48.86)}`);
  });

  it("a small circle needs one to four tiles", () => {
    const t = tilesForCircle(2.35, 48.86, 150);
    expect(t.length).toBeGreaterThanOrEqual(1);
    expect(t.length).toBeLessThanOrEqual(4);
  });
});

describe("mergeParsed", () => {
  const path = (osm: string) => ({ osm, kind: "sidewalk", nodes: [], geom: [] as Array<[number, number]> });
  const point = (osm: string, kind = "crossing") => ({ osm, kind, id: 1, lon: 0, lat: 0 });
  it("keeps each OpenStreetMap object once", () => {
    const a: Parsed = { paths: [path("w1"), path("w2")], points: [point("n1")] };
    const b: Parsed = { paths: [path("w2"), path("w3")], points: [point("n1"), point("n1", "kerb"), point("n2")] };
    const m = mergeParsed([a, b]);
    expect(m.paths.map((p) => p.osm)).toEqual(["w1", "w2", "w3"]);
    expect(m.points.map((p) => `${p.osm}|${p.kind}`)).toEqual(["n1|crossing", "n1|kerb", "n2|crossing"]);
  });
});

describe("TileLoader", () => {
  const empty: Parsed = { paths: [], points: [] };
  function loader(stored: Record<string, Parsed> = {}) {
    let t = 0;
    const starts: number[] = [];
    const fetched: string[] = [];
    const saved: string[] = [];
    const l = new TileLoader(
      () => {},
      async (id) => {
        starts.push(t);
        fetched.push(id);
        return empty;
      },
      () => t,
      async (ms) => {
        t += ms;
      },
      { get: async (id) => stored[id] ?? null, put: async (id) => void saved.push(id) },
    );
    return { l, starts, fetched, saved };
  }

  it("uses tiles cached on the device without a request, a wait or budget, and caches new ones", async () => {
    const { l, fetched, saved } = loader({ "3/1": empty });
    l.request(["3/1", "3/2"]);
    for (let i = 0; i < 10; i++) await settle();
    expect(fetched).toEqual(["3/2"]);
    expect(saved).toEqual(["3/2"]);
    expect(l.tiles.get("3/1")?.status).toBe("ready");
    expect(l.budgetLeft).toBe(MAX_TILES - 1);
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("fetches each tile once, one at a time, at least MIN_GAP_MS apart", async () => {
    const { l, starts, fetched } = loader();
    l.request(["1/1", "1/2", "1/1"]);
    l.request(["1/2", "1/3"]);
    for (let i = 0; i < 10; i++) await settle();
    expect(fetched).toEqual(["1/1", "1/2", "1/3"]);
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(MIN_GAP_MS);
    l.request(["1/1"]);
    for (let i = 0; i < 5; i++) await settle();
    expect(fetched).toHaveLength(3);
  });

  it("stops at the session budget", async () => {
    const { l, fetched } = loader();
    l.request(Array.from({ length: MAX_TILES + 20 }, (_, i) => `0/${i}`));
    for (let i = 0; i < MAX_TILES * 3; i++) await settle();
    expect(fetched).toHaveLength(MAX_TILES);
    expect(l.budgetLeft).toBe(0);
  });

  it("drops queued tiles that are no longer in view", async () => {
    const { l, fetched } = loader();
    l.request(["2/1", "2/2", "2/3"]);
    l.retain(["2/1"]);
    for (let i = 0; i < 10; i++) await settle();
    expect(fetched).toEqual(["2/1"]);
  });
});
