/**
 * Build-time helpers for the Coverage page: read region files from
 * `public/data/regions` and turn H3 coverage cells into SVG paths, so the page
 * ships as static HTML with no map library.
 */
import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";

import { decodeLayer, type DecodedLayer, type LayerFile } from "./layers";
import type { RegionsIndex } from "./regions";

const ROOT = path.join(process.cwd(), "public", "data", "regions");

export function readRegionsIndex(): RegionsIndex {
  return JSON.parse(readFileSync(path.join(ROOT, "index.json"), "utf-8")) as RegionsIndex;
}

export function readLayer(regionId: string, file: string): DecodedLayer {
  return decodeLayer(JSON.parse(readFileSync(path.join(ROOT, regionId, `${file}.json`), "utf-8")) as LayerFile);
}

export interface HexPath {
  d: string;
  value: number | null;
  title: string;
}

/** Equirectangular projection scaled to `width`; y grows downward. */
export function hexPaths(layer: DecodedLayer, bbox: [number, number, number, number], width: number, metric: (p: DecodedLayer["props"][number]) => number | null, title: (p: DecodedLayer["props"][number]) => string) {
  const [w, s, e, n] = bbox;
  const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
  const sx = width / ((e - w) * k);
  const height = Math.round((n - s) * sx);
  const paths: HexPath[] = layer.props.map((p, i) => {
    const c = layer.coords[i];
    let d = "";
    for (let j = 0; j < c.length; j += 2) {
      const x = ((c[j] - w) * k * sx).toFixed(1);
      const y = ((n - c[j + 1]) * sx).toFixed(1);
      d += `${j ? "L" : "M"}${x},${y}`;
    }
    return { d: `${d}Z`, value: metric(p), title: title(p) };
  });
  return { paths, width, height };
}

/** Same stops as the explorer's coverage layer. */
export function rampColor(v: number | null): string {
  if (v === null) return "none";
  const stops: Array<[number, [number, number, number]]> = [
    [0, [0xef, 0xe9, 0xdb]],
    [0.25, [0xcf, 0xe0, 0xdc]],
    [0.5, [0x93, 0xbf, 0xba]],
    [0.75, [0x4a, 0x91, 0x92]],
    [1, [0x0b, 0x4f, 0x57]],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    const [v0, c0] = stops[i - 1];
    if (v <= v1) {
      const t = (v - v0) / (v1 - v0);
      const c = c0.map((x, j) => Math.round(x + t * (c1[j] - x)));
      return `rgb(${c.join(",")})`;
    }
  }
  return "rgb(11,79,87)";
}
