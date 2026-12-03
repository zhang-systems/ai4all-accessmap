import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { AddressSearch } from "./address-search";

const docs = (
  JSON.parse(readFileSync(join(__dirname, "..", "..", "public", "data", "us", "addresses.json"), "utf-8")) as {
    columns: { address: string[] };
  }
).columns.address;
const engine = new AddressSearch(docs);

describe("AddressSearch", () => {
  it("finds an exact address first and labels it exact", () => {
    const r = engine.search(docs[0]);
    expect(r[0].id).toBe(0);
    expect(r[0].matchType).toBe("exact");
  });

  it("tolerates abbreviations and typos", () => {
    const r = engine.search("4210 SW 167th Ave Beavertn OR");
    expect(r[0].id).toBe(0);
    expect(["strong", "exact"]).toContain(r[0].matchType);
  });

  it("flags a non-existent house number instead of claiming a match", () => {
    const r = engine.search("4212 Southwest 167th Avenue, Beaverton, OR 97007");
    expect(r[0].matchType).toBe("different_number");
  });

  it("reports street-level matches when no number is given", () => {
    const r = engine.search("Southwest 167th Avenue, Beaverton");
    expect(r[0].matchType).toBe("street_level");
  });

  it("returns weak matches for an invented address", () => {
    const r = engine.search("77 Larkspur Commons Way, Beaverton, OR");
    expect(r.every((x) => x.matchType !== "exact" && x.matchType !== "strong")).toBe(true);
  });

  it("returns nothing for empty input", () => {
    expect(engine.search(" ")).toEqual([]);
  });
});
