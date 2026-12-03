import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { layerSpecs } from "@/components/explore/explore-map";

import fixture from "./__fixtures__/layer_parity.json";
import { analyzeArea, distanceM } from "./analysis";
import { BASEMAP_SOURCE, buildingLabelSpecs } from "./basemap";
import { decodeLayer, toGeoJson, type DecodedLayer, type LayerFile } from "./layers";
import { formatAddress, Gazetteer, parseCoordinates, type GazEntry } from "./location-search";
import { EMPTY_STATE, fromLegacy, parseWorkspace, serializeWorkspace } from "./workspace-state";

describe("layer codec parity with Python", () => {
  for (const c of fixture.cases) {
    it(`decodes ${c.encoded.layer} identically`, () => {
      const layer = decodeLayer(c.encoded as unknown as LayerFile);
      c.decoded.forEach((expected: Record<string, unknown>, i: number) => {
        const { lon, lat, geom, ...props } = expected as { lon?: number; lat?: number; geom?: number[][] };
        expect(layer.props[i]).toEqual(props);
        const coords = Array.from(layer.coords[i]);
        if (geom) expect(coords).toEqual(geom.flat());
        else expect(coords).toEqual([lon, lat]);
      });
    });
  }

  it("turns lists into joined strings for MapLibre and keeps row ids", () => {
    const layer = decodeLayer(fixture.cases[0].encoded as unknown as LayerFile);
    const fc = toGeoJson(layer);
    expect(fc.features).toHaveLength(layer.props.length);
    expect(fc.features[3].id).toBe(3);
    expect(fc.features[3].properties?._i).toBe(3);
  });
});

describe("explorer map style", () => {
  it("every layer is valid MapLibre style spec", () => {
    const sources = Object.fromEntries(
      ["slope", "results", "issues", "routes", "notes", "hover", "regions", "weak_links", "evidence", "disagreements", "survey_targets", "coverage", "ps_streets", "sidewalks", "pmr", "osm_paths", "ramps", "osm_points", "ps_labels", "circles", "selection"].map((id) => [
        id,
        { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      ]),
    );
    const errors = validateStyleMin({ version: 8, sources, layers: layerSpecs() } as never);
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it("building labels are valid MapLibre style spec", () => {
    const style = {
      version: 8,
      glyphs: "https://example.org/{fontstack}/{range}.pbf",
      sources: { [BASEMAP_SOURCE]: { type: "vector", tiles: ["https://example.org/{z}/{x}/{y}.pbf"] } },
      layers: buildingLabelSpecs(),
    };
    expect(validateStyleMin(style as never).map((e) => e.message)).toEqual([]);
  });
});

describe("parseCoordinates", () => {
  it.each([
    ["52.372, 4.900", { lat: 52.372, lon: 4.9 }],
    ["47.615 -122.32", { lat: 47.615, lon: -122.32 }],
    ["(38.9, -77.03)", { lat: 38.9, lon: -77.03 }],
    ["-122.32, 47.615", { lat: 47.615, lon: -122.32 }], // lon first is detected when lat is impossible
  ])("parses %s", (q, out) => expect(parseCoordinates(q)).toEqual(out));

  it("parses degrees-minutes-seconds with hemispheres", () => {
    const r = parseCoordinates(`47°36'54"N 122°19'12"W`)!;
    expect(r.lat).toBeCloseTo(47.615, 3);
    expect(r.lon).toBeCloseTo(-122.32, 3);
  });

  it.each(["12 34", "Damrak 12", "200.5, 300.2", ""])("rejects %s", (q) => expect(parseCoordinates(q)).toBeNull());
});

describe("Gazetteer", () => {
  const e = (kind: GazEntry["kind"], name: string, detail: string | null = null): GazEntry => ({ kind, name, detail, lon: 0, lat: 0, regionId: "r" });
  const g = new Gazetteer([
    e("street", "Nieuwmarkt"),
    e("place", "Capitol Hill", "neighbourhood"),
    e("address", "Kloveniersburgwal 12", "1012CT"),
    e("address", "Kloveniersburgwal 14", "1012CT"),
    e("poi", "Waag", "amenity=restaurant"),
  ]);

  it("finds names despite typos", () => {
    expect(g.search("capitol hil")[0].name).toBe("Capitol Hill");
    expect(g.search("nieuwmrkt")[0].name).toBe("Nieuwmarkt");
  });

  it("finds places by category words", () => {
    const g2 = new Gazetteer([e("poi", "Lemieux Library", "amenity=library"), e("poi", "Metro Center", "public_transport=station"), e("street", "Library Lane")]);
    expect(g2.search("library").map((r) => r.name)).toContain("Lemieux Library");
    expect(g2.search("subway station")[0].name).toBe("Metro Center");
  });

  it("completes an unfinished last word and prefers names that contain every typed word", () => {
    const many = [
      e("place", "Capitol Hill", "neighbourhood"),
      ...Array.from({ length: 80 }, (_, i) => e("poi", `Capitol Hill Shop ${i}`, "shop=clothes")),
      e("poi", "Capitol Hill Tool Library", "amenity=library"),
      e("poi", "Capitol Hill Branch Library", "amenity=library"),
    ];
    const res = new Gazetteer(many).search("capitol hill libr", 3).map((r) => r.name);
    expect(new Set(res.slice(0, 2))).toEqual(new Set(["Capitol Hill Branch Library", "Capitol Hill Tool Library"]));
  });

  it("flags addresses whose house number differs", () => {
    const res = g.search("Kloveniersburgwal 99");
    expect(res.length).toBeGreaterThan(0);
    expect(res.filter((r) => r.kind === "address").every((r) => r.match === "different_number")).toBe(true);
    const exact = g.search("Kloveniersburgwal 14");
    expect(exact[0].name).toBe("Kloveniersburgwal 14");
    expect(exact[0].match).not.toBe("different_number");
  });
});

function pointLayer(rows: Array<[number, number, Record<string, unknown>]>): DecodedLayer {
  return {
    layer: "osm_points",
    geometry: "point",
    source: { id: "osm" },
    fields: [],
    props: rows.map((r) => r[2] as never),
    coords: rows.map((r) => Float64Array.of(r[0], r[1])),
  };
}

describe("analyzeArea", () => {
  const lon = 4.9;
  const lat = 52.37;
  const near = 0.001; // ~68 m east
  const far = 0.02; // ~1.4 km east

  it("counts only features inside the radius and keeps unknowns separate", () => {
    const points = pointLayer([
      [lon + near, lat, { kind: "crossing", kerb_status: "step_free", tactile: "yes", control: "marked" }],
      [lon - near, lat, { kind: "crossing", kerb_status: "undocumented", tactile: null, control: null }],
      [lon + far, lat, { kind: "crossing", kerb_status: "raised", tactile: null, control: null }],
      [lon, lat + 0.0005, { kind: "place", name: "Cafe", wheelchair: null }],
      [lon, lat - 0.0005, { kind: "place", name: "Shop", wheelchair: "yes" }],
    ]);
    const a = analyzeArea({ osm_points: points }, lon, lat, 300);
    expect(a.crossings.total).toBe(2);
    expect(a.crossings.kerbStatus).toEqual({ step_free: 1, undocumented: 1 });
    const kerb = a.documentation.find((d) => d.key === "kerb")!;
    expect([kerb.numerator, kerb.denominator]).toEqual([1, 2]);
    const wc = a.documentation.find((d) => d.key === "wheelchair")!;
    expect([wc.numerator, wc.denominator]).toEqual([1, 2]);
    expect(a.ps).toBeNull(); // source absent in region -> null, not zero
  });

  it("measures line length inside the circle", () => {
    const paths: DecodedLayer = {
      layer: "osm_paths",
      geometry: "line",
      source: { id: "osm" },
      fields: [],
      props: [{ kind: "sidewalk", surface_class: "smooth", smoothness: null, width_m: 0.8, incline_pct: null }],
      // 10 segments of ~68 m across the centre, extending well outside a 150 m radius
      coords: [Float64Array.from(Array.from({ length: 11 }, (_, i) => [lon - 0.005 + i * 0.001, lat]).flat())],
    };
    const a = analyzeArea({ osm_paths: paths }, lon, lat, 150);
    expect(a.paths.totalM).toBeGreaterThan(200);
    expect(a.paths.totalM).toBeLessThan(300);
    expect(a.paths.narrowM).toBeCloseTo(a.paths.totalM);
  });

  it("lists the nearest documented barriers, nearest first, for keyboard access", () => {
    const points = pointLayer([
      [lon + 0.002, lat, { kind: "crossing", kerb_status: "raised", tactile: null, control: null }],
      [lon + 0.0005, lat, { kind: "barrier", barrier: "bollard", wheelchair: "no" }],
      [lon - 0.0005, lat, { kind: "barrier", barrier: "gate", wheelchair: null }], // not tagged as a barrier to wheelchairs
      [lon + 0.0003, lat, { kind: "crossing", kerb_status: "step_free", tactile: null, control: null }],
    ]);
    const a = analyzeArea({ osm_points: points }, lon, lat, 300);
    expect(a.nearby.map((n) => n.layer)).toEqual(["barriers", "crossings"]);
    expect(a.nearby[0].index).toBe(1);
    expect(a.nearby[0].distanceM).toBeLessThan(a.nearby[1].distanceM);
  });

  it("distanceM is haversine", () => {
    expect(distanceM(0, 0, 0, 1)).toBeCloseTo(111_195, -1);
  });
});

describe("workspace URL state", () => {
  it("round-trips a camera, place, directions, layers and selection", () => {
    const s = {
      ...EMPTY_STATE,
      cam: { lon: -122.3195, lat: 47.615, zoom: 16.25 },
      place: { lon: -122.32, lat: 47.62, name: "Capitol Hill Branch Library" },
      dir: true,
      from: { lon: -122.31, lat: 47.61, name: null },
      to: { lon: -122.33, lat: 47.63, name: "Swedish First Hill" },
      layers: ["paths", "ps", "crossings"] as never,
      sel: { layer: "ps" as const, index: 12 },
    };
    const back = parseWorkspace(serializeWorkspace(s));
    expect(back.cam).toEqual(s.cam);
    expect(back.place).toEqual(s.place);
    expect([back.dir, back.from, back.to]).toEqual([true, s.from, s.to]);
    expect(new Set(back.layers)).toEqual(new Set(s.layers));
    expect(back.sel).toEqual(s.sel);
  });

  it("ignores invalid values and strips markup from names", () => {
    const s = parseWorkspace("?region=../x&layers=paths,bogus&c=999,1,3&p=1,2&pn=<b>Hi</b>&sel=nope:1&dir=1&from=x");
    expect(s.region).toBeNull();
    expect(s.layers).toEqual(["paths"]);
    expect(s.cam).toBeNull();
    expect(s.place).toEqual({ lon: 1, lat: 2, name: "bHi/b" });
    expect(s.sel).toBeNull();
    expect(s.from).toBeNull();
  });

  it("defaults serialise to an empty query", () => expect(serializeWorkspace(EMPTY_STATE)).toBe(""));

  it("translates old explorer and journey links", () => {
    const ex = parseWorkspace(fromLegacy("explore", "?region=nyc-lower-east-side&at=-73.99003,40.71878&r=300&dest=tenement-museum&layers=paths,ramps"));
    expect(ex.place).toEqual({ lon: -73.99003, lat: 40.71878, name: "Lower East Side Tenement Museum" });
    expect(ex.layers).toEqual(["paths", "ramps"]);
    const j = parseWorkspace(fromLegacy("journey", "?region=seattle-capitol-hill&a=-122.3,47.6&b=-122.31,47.61&an=Home&bn=Work"));
    expect([j.dir, j.from?.name, j.to?.lon]).toEqual([true, "Home", -122.31]);
    const preset = parseWorkspace(fromLegacy("journey", "?preset=dc-metro-convention"));
    expect(preset.from?.name).toBe("Metro Center");
    expect(fromLegacy("explore", "?q=library")).toContain("q=library");
  });
});

describe("formatAddress", () => {
  it("puts the house number first in the US and leaves other countries alone", () => {
    expect(formatAddress("Broadway 1513", "US")).toBe("1513 Broadway");
    expect(formatAddress("East Pine Street 900A", "US")).toBe("900A East Pine Street");
    expect(formatAddress("Kloveniersburgwal 12", "NL")).toBe("Kloveniersburgwal 12");
    expect(formatAddress("Broadway", "US")).toBe("Broadway");
  });
});
