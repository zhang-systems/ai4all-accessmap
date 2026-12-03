import { beforeEach, describe, expect, it } from "vitest";

import { isSaved, loadSaved, MAX_SAVED, parseSaved, toggleSaved } from "./saved-places";

describe("saved places", () => {
  beforeEach(() => window.localStorage.clear());

  it("toggles a place on and off, newest first", () => {
    toggleSaved({ name: "Library", lon: -122.32, lat: 47.62 });
    toggleSaved({ name: "Clinic", lon: -122.31, lat: 47.61 });
    expect(loadSaved().map((p) => p.name)).toEqual(["Clinic", "Library"]);
    expect(isSaved(loadSaved(), { lon: -122.32, lat: 47.62 })).toBe(true);
    toggleSaved({ name: "Library", lon: -122.32, lat: 47.62 });
    expect(loadSaved().map((p) => p.name)).toEqual(["Clinic"]);
  });

  it("reads stored data defensively", () => {
    expect(parseSaved("nope")).toEqual([]);
    expect(parseSaved([{ name: "<b>x</b>", lon: 1, lat: 2 }, { name: "bad", lon: 999, lat: 0 }, null])).toEqual([{ name: "bx/b", lon: 1, lat: 2, detail: null }]);
    expect(parseSaved(Array.from({ length: MAX_SAVED + 5 }, (_, i) => ({ name: `p${i}`, lon: i / 100, lat: 0 })))).toHaveLength(MAX_SAVED);
  });
});
