import { describe, expect, it } from "vitest";

import fixture from "./__fixtures__/osm_parse_parity.json";
import { crossingUnits, liveQuery, parseElements, parseInclinePct, parseKerbHeightM, parseLengthM, toLiveLayers, type OsmElement } from "./osm-live";

// Python dicts serialise every key; drop undefined-vs-null noise by comparing JSON round-trips.
const norm = (x: unknown) => JSON.parse(JSON.stringify(x));

describe("live OSM parsing matches the Python pipeline on real Overpass data", () => {
  for (const c of fixture.cases) {
    const parsed = parseElements(c.elements as unknown as OsmElement[]);

    it(`${c.region}: paths`, () => {
      expect(norm(parsed.paths)).toEqual(norm(c.paths));
    });

    it(`${c.region}: points`, () => {
      expect(norm(parsed.points)).toEqual(norm(c.points));
    });

    it(`${c.region}: crossing units`, () => {
      const units = crossingUnits(parsed).map((u) => ({ ...u, kerbs: [...u.kerbs].sort() }));
      const expected = (c.units as Array<Record<string, unknown>>).map((u) => ({ ...u, kerbs: [...(u.kerbs as string[])].sort() })) as Array<Record<string, unknown>>;
      expect(units.length).toBe(expected.length);
      units.forEach((u, i) => {
        const e = expected[i];
        expect(u.osm).toBe(e.osm);
        expect(u.kerb_status).toBe(e.kerb_status);
        expect(u.kerb_source).toBe(e.kerb_source);
        expect(u.kerbs).toEqual(e.kerbs);
        expect(u.control).toBe(e.control);
        expect(u.tactile).toBe(e.tactile);
        expect(u.lon).toBeCloseTo(e.lon as number, 9);
      });
    });
  }
});

describe("tag parsers (same cases as the Python doctests)", () => {
  it("parseLengthM", () => {
    expect(["1.5", "1,5 m", "150 cm", "5'", `5'6"`, "4 ft", "wide", "0"].map((v) => parseLengthM(v))).toEqual([1.5, 1.5, 1.5, 1.524, 1.676, 1.219, null, null]);
  });
  it("parseKerbHeightM", () => {
    expect(["0.03", "3 cm", `6"`, "4", "0", "high"].map(parseKerbHeightM)).toEqual([0.03, 0.03, 0.152, null, 0, null]);
  });
  it("parseInclinePct", () => {
    expect(["5%", "-8 %", "10°", "up", "0.05", "steep"].map(parseInclinePct)).toEqual([5, -8, 17.6, null, null, null]);
  });
});

describe("live layers", () => {
  it("produce explorer-compatible point and path layers", () => {
    const parsed = parseElements(fixture.cases[0].elements as unknown as OsmElement[]);
    const { osm_paths, osm_points } = toLiveLayers(parsed);
    expect(osm_paths.props.length).toBe(osm_paths.coords.length);
    expect(osm_points.props.filter((p) => p.kind === "crossing").length).toBe(crossingUnits(parsed).length);
    expect(osm_points.props.every((p) => !("lon" in p))).toBe(true);
  });

  it("query is bounded by an around filter and a timeout", () => {
    const q = liveQuery(4.9, 52.37, 500);
    expect(q).toContain("(around:500,52.370000,4.900000)");
    expect(q).toMatch(/\[timeout:60\]/);
  });
});
