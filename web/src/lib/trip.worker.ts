/// <reference lib="webworker" />
/**
 * Trip planning off the main thread. The worker keeps each region's graph (fetched once) and
 * answers {id, region, a, b, prefs} with a fast partial {id, result, partial: true}, then
 * {id, result}, or {id, error}.
 */
import { loadLayer } from "./layers";
import { layerUrl } from "./regions";
import { loadGraph } from "./routing";
import { planTrip, type Avoid, type Entrance } from "./trip";
import type { MobilityPrefs } from "./preferences";

export type WorkerRequest = TripRequest | { warm: string };

export interface TripRequest {
  id: number;
  region: string;
  a: [number, number];
  b: [number, number];
  prefs: MobilityPrefs;
  avoid?: Avoid;
}

/** Mapped entrances of an area (from its OSM points), decoded here so the main thread never pays for it. */
const entranceCache = new Map<string, Promise<Entrance[]>>();
function entrances(region: string): Promise<Entrance[]> {
  let p = entranceCache.get(region);
  if (!p) {
    p = loadLayer(layerUrl(region, "osm_points"))
      .then((layer) => {
        if (!layer) return [];
        const out: Entrance[] = [];
        layer.props.forEach((q, i) => {
          if (q.kind !== "entrance") return;
          const c = layer.coords[i];
          out.push({ lon: c[0], lat: c[1], stepFree: typeof q.step_free === "boolean" ? q.step_free : null, name: typeof q.name === "string" ? q.name : null });
        });
        return out;
      })
      .catch(() => []);
    entranceCache.set(region, p);
  }
  return p;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  if ("warm" in e.data) {
    loadGraph(e.data.warm).catch(() => {});
    void entrances(e.data.warm);
    return;
  }
  const { id, region, a, b, prefs, avoid } = e.data;
  try {
    const [g, ents] = await Promise.all([loadGraph(region), entrances(region)]);
    // Fast searches first so paths appear at once; the slower trade-off search completes the list.
    ctx.postMessage({ id, result: planTrip(g, a, b, prefs, { front: false, entrances: ents, avoid }), partial: true });
    ctx.postMessage({ id, result: planTrip(g, a, b, prefs, { entrances: ents, avoid }) });
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
