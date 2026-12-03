import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { assessAll, indexSidewalks, summarize, summarizeSidewalk } from "./aggregate";
import { PRESETS } from "./criteria";
import { decodeAddresses, decodeSegments, type AddressesFile, type SegmentsFile } from "./data";
import { segmentsToCsv } from "./export";

const pub = (p: string) => JSON.parse(readFileSync(join(__dirname, "..", "..", "public", "data", p), "utf-8"));

describe("decoded artifacts reproduce the Python pipeline", () => {
  const file = pub("amsterdam/segments.json") as SegmentsFile;
  const store = decodeSegments(file);
  const summary = pub("summary.json");

  it("decodes every segment with valid coordinates inside Amsterdam", () => {
    expect(store.segments).toHaveLength(summary.amsterdam.segments);
    const [[minLon, minLat], [maxLon, maxLat]] = store.bounds;
    expect(minLon).toBeGreaterThan(4.7);
    expect(maxLon).toBeLessThan(5.0);
    expect(minLat).toBeGreaterThan(52.3);
    expect(maxLat).toBeLessThan(52.4);
    expect(store.coords.every((c) => c.length >= 4 && c.length % 2 === 0)).toBe(true);
  });

  it.each(PRESETS.map((p) => [p.id, p] as const))("preset %s status counts match summary.json", (id, preset) => {
    const a = assessAll(store.segments, preset.criteria);
    const s = summarize(store.segments, a, () => true);
    const want = summary.amsterdam.presets[id].status;
    expect(s.status.meets).toBe(want.meets ?? 0);
    expect(s.status.fails).toBe(want.fails ?? 0);
    expect(s.status.unknown).toBe(want.unknown ?? 0);
  });

  it("v1 preset agrees with the stored v1 label wherever width is known", () => {
    const a = assessAll(store.segments, PRESETS.find((p) => p.id === "accessmap_v1")!.criteria);
    store.segments.forEach((s, i) => {
      if (s.width !== null) expect(a[i].status === "meets" ? 1 : 0).toBe(s.v1Label);
    });
  });

  it("groups segments by sidewalk and sums their status", () => {
    const sidewalks = indexSidewalks(store.segments);
    expect(sidewalks.size).toBeGreaterThan(100);
    const a = assessAll(store.segments, PRESETS[0].criteria);
    const [id, ids] = [...sidewalks.entries()][0];
    const sum = summarizeSidewalk(ids, store.segments, a);
    expect(sum.segments).toBe(ids.length);
    expect(sum.failing).toBe(ids.filter((i) => a[i].status === "fails").length);
    expect(ids.every((i) => store.segments[i].sidewalkId === id)).toBe(true);
  });

  it("exports CSV with an attribution header", () => {
    const a = assessAll(store.segments.slice(0, 3), PRESETS[0].criteria);
    const csv = segmentsToCsv([0, 1, 2], store.segments, a, store.coords, PRESETS[0].criteria);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toMatch(/CC BY-NC-SA 4.0/);
    expect(lines).toHaveLength(6);
  });
});

describe("address artifact", () => {
  const recs = decodeAddresses(pub("us/addresses.json") as AddressesFile);
  it("has 6,425 records with 12 semantic neighbours each, never including itself", () => {
    expect(recs).toHaveLength(6425);
    for (const r of recs) {
      expect(r.semanticNeighbours).toHaveLength(12);
      expect(r.semanticNeighbours.some((n) => n.id === r.id)).toBe(false);
    }
  });
});
