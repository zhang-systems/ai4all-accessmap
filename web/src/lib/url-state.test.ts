import { describe, expect, it } from "vitest";

import { DEFAULT_STATE, parseState, serializeState, type ExplorerState } from "./url-state";

describe("explorer URL state", () => {
  it("defaults serialise to an empty query", () => {
    expect(serializeState(DEFAULT_STATE)).toBe("");
    expect(parseState("")).toEqual(DEFAULT_STATE);
  });

  it("round-trips a non-default state", () => {
    const s: ExplorerState = {
      criteria: { minWidthM: 1.2, maxCurbM: 0.04, unknownCurbPasses: true, widthEvidence: "measured_only" },
      district: 1,
      statuses: ["fails", "unknown"],
      pathTypes: [0, 2],
      colorBy: "evidence",
      selected: 4211,
    };
    expect(parseState(serializeState(s))).toEqual(s);
  });

  it("ignores malformed values", () => {
    const s = parseState("?w=abc&c=9&uc=maybe&ev=lol&d=7&s=bogus&p=x,1&seg=-3");
    expect(s.criteria).toEqual(DEFAULT_STATE.criteria);
    expect(s.district).toBeNull();
    expect(s.statuses).toEqual(DEFAULT_STATE.statuses);
    expect(s.pathTypes).toEqual([1]);
    expect(s.selected).toBeNull();
  });
});
