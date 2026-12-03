import type { Assessment } from "./criteria";
import type { Criteria } from "./criteria";
import { DISTRICTS, type Segment } from "./data";

export const DATA_NOTICE =
  "Derived from 'Network for Persons With Reduced Mobility' by Amsterdam Intelligence (City of Amsterdam), " +
  "CC BY-NC-SA 4.0. Changes: deduplicated, simplified, reprojected, criteria evaluated by AccessMap.";

function csvCell(v: string | number | boolean | null): string {
  if (v === null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function midpoint(coords: Float64Array): [number, number] {
  const n = coords.length / 2;
  const i = Math.floor((n - 1) / 2) * 2;
  return [coords[i], coords[i + 1]];
}

export function segmentsToCsv(
  ids: number[],
  segments: Segment[],
  assessments: Assessment[],
  coords: Float64Array[],
  criteria: Criteria,
): string {
  const header = [
    "segment_id",
    "district",
    "path_type",
    "width_m",
    "width_fill",
    "is_crossing",
    "crossing_type",
    "curb_m",
    "length_m",
    "width_status",
    "curb_status",
    "status",
    "v1_label",
    "legacy_rf_p_accessible",
    "lon",
    "lat",
  ];
  const lines = [
    `# ${DATA_NOTICE}`,
    `# Criteria: min width ${criteria.minWidthM} m; max curb ${criteria.maxCurbM} m; unknown curb passes: ${criteria.unknownCurbPasses}; width evidence: ${criteria.widthEvidence}`,
    header.join(","),
  ];
  for (const id of ids) {
    const s = segments[id];
    const a = assessments[id];
    const [lon, lat] = midpoint(coords[id]);
    lines.push(
      [
        s.id,
        DISTRICTS[s.district],
        s.pathType,
        s.width,
        s.widthFill,
        s.isCrossing,
        s.crossingType,
        s.curb,
        s.lengthM,
        a.widthStatus,
        a.curbStatus,
        a.status,
        s.v1Label,
        s.rfProbability,
        lon.toFixed(6),
        lat.toFixed(6),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

export function segmentsToGeoJson(
  ids: number[],
  segments: Segment[],
  assessments: Assessment[],
  coords: Float64Array[],
): string {
  return JSON.stringify({
    type: "FeatureCollection",
    attribution: DATA_NOTICE,
    features: ids.map((id) => {
      const s = segments[id];
      const c = coords[id];
      const line: number[][] = [];
      for (let j = 0; j < c.length; j += 2) line.push([c[j], c[j + 1]]);
      return {
        type: "Feature",
        id,
        geometry: { type: "LineString", coordinates: line },
        properties: {
          district: DISTRICTS[s.district],
          path_type: s.pathType,
          width_m: s.width,
          width_fill: s.widthFill,
          is_crossing: s.isCrossing,
          crossing_type: s.crossingType,
          curb_m: s.curb,
          length_m: s.lengthM,
          ...assessments[id],
        },
      };
    }),
  });
}

export function download(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
