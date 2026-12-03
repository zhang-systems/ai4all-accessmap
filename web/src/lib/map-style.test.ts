import { expression, latest } from "@maplibre/maplibre-gl-style-spec";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { assess, PRESETS, type Criteria } from "./criteria";
import { changeExpression, emphasisWidth, statusExpression } from "./map-style";

interface Case {
  width: number | null;
  is_crossing: boolean;
  curb: number | null;
  width_fill: number | null;
}

const fx = JSON.parse(
  readFileSync(join(__dirname, "__fixtures__", "criteria_parity.json"), "utf-8"),
) as { cases: Case[] };

const variants: Criteria[] = [
  ...PRESETS.map((p) => p.criteria),
  { minWidthM: 1.2, maxCurbM: 0.08, unknownCurbPasses: false, widthEvidence: "exclude_imputed" },
  { minWidthM: 0.6, maxCurbM: 0.04, unknownCurbPasses: true, widthEvidence: "measured_only" },
];

describe("MapLibre status expression matches assess()", () => {
  it.each(variants.map((v, i) => [i, v] as const))("variant %i", (_i, c) => {
    const parsed = expression.createExpression(statusExpression(c), "status");
    expect(parsed.result).toBe("success");
    if (parsed.result !== "success") return;
    for (const cs of fx.cases) {
      const feature = {
        type: "LineString" as const,
        properties: {
          w: cs.width ?? -1,
          f: cs.width_fill ?? -1,
          x: cs.is_crossing ? 1 : 0,
          c: cs.curb ?? -1,
        },
      };
      const got = parsed.value.evaluate({ zoom: 14 }, feature as never);
      const want = assess(
        { width: cs.width, widthFill: cs.width_fill, isCrossing: cs.is_crossing, curb: cs.curb },
        c,
      ).status;
      expect(got).toBe(want);
    }
  });
});

describe("change-vs-baseline expression", () => {
  const v1 = PRESETS.find((p) => p.id === "accessmap_v1")!.criteria;
  const v2 = PRESETS.find((p) => p.id === "accessmap_v2")!.criteria;
  const parsed = expression.createExpression(changeExpression(v2, v1), "change");

  it("parses and classifies every fixture case consistently with assess()", () => {
    expect(parsed.result).toBe("success");
    if (parsed.result !== "success") return;
    for (const cs of fx.cases) {
      const props = { w: cs.width ?? -1, f: cs.width_fill ?? -1, x: cs.is_crossing ? 1 : 0, c: cs.curb ?? -1 };
      const seg = { width: cs.width, widthFill: cs.width_fill, isCrossing: cs.is_crossing, curb: cs.curb };
      const now = assess(seg, v2).status;
      const was = assess(seg, v1).status;
      const want = now === was ? "same" : now === "unknown" ? "to_unknown" : now === "fails" ? "to_fails" : "to_meets";
      expect(parsed.value.evaluate({ zoom: 14 }, { type: "LineString", properties: props } as never)).toBe(want);
    }
  });

  it("v2 differs from v1 only by turning crossings without curb data into unknowns", () => {
    if (parsed.result !== "success") return;
    const out = parsed.value.evaluate({ zoom: 14 }, { type: "LineString", properties: { w: 1.6, f: 4, x: 1, c: -1 } } as never);
    expect(out).toBe("to_unknown");
  });

  it("produces a valid zoom-dependent line-width property", () => {
    const spec = (latest as unknown as { paint_line: Record<string, unknown> }).paint_line["line-width"];
    const res = expression.createPropertyExpression(emphasisWidth(["==", ["get", "x"], 1]), "line-width", spec as never);
    expect(res.result).toBe("success");
  });
});
