/**
 * The pedestrian network coloured by estimated grade, for the "Steepness" map detail.
 * Grades come from the graph's terrain-model rises (lib/routing edgeGrade); edges shorter
 * than 10 m and crossings (flat by construction in the model) are left out.
 */
import { edgeGrade, type Graph } from "./routing";

export function slopeGeoJson(g: Graph): GeoJSON.FeatureCollection {
  const s = g.file.coord_scale;
  const features: GeoJSON.Feature[] = [];
  g.file.lines.forEach((flat, e) => {
    if (g.kind[e] === "crossing" || g.kind[e] === "street_unknown") return;
    const grade = edgeGrade(g, e);
    if (grade === null) return;
    const coords: number[][] = [];
    let x = 0;
    let y = 0;
    for (let j = 0; j < flat.length; j += 2) {
      x += flat[j];
      y += flat[j + 1];
      coords.push([x / s, y / s]);
    }
    features.push({ type: "Feature", properties: { grade }, geometry: { type: "LineString", coordinates: coords } });
  });
  return { type: "FeatureCollection", features };
}
