/**
 * Plan trips in a Web Worker so the map stays responsive; falls back to the main thread when
 * workers are unavailable. The worker answers twice: a fast partial result (preferences and
 * fixed profiles) and then the full one (adding the multi-objective trade-offs).
 */
import type { MobilityPrefs } from "./preferences";
import type { Avoid, TripResult } from "./trip";

type Pending = { resolve: (r: TripResult) => void; reject: (e: Error) => void; onPartial?: (r: TripResult) => void };

/** User Timing marks, readable in browser dev tools and by performance tests. */
const mark = (name: string) => typeof performance !== "undefined" && performance.mark?.(name);

let worker: Worker | null = null;
let failed = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (worker || failed || typeof Worker === "undefined") return worker;
  try {
    worker = new Worker(new URL("./trip.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: TripResult; partial?: boolean; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      mark(e.data.partial ? "am:trip-partial" : "am:trip-done");
      if (e.data.partial && e.data.result) return p.onPartial?.(e.data.result);
      pending.delete(e.data.id);
      if (e.data.result) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error ?? "trip planning failed"));
    };
    worker.onerror = () => {
      // A worker that cannot start (e.g. blocked script) fails every pending request; use the main thread from now on.
      failed = true;
      worker = null;
      for (const [, p] of pending) p.reject(new Error("worker unavailable"));
      pending.clear();
    };
  } catch {
    failed = true;
    worker = null;
  }
  return worker;
}

async function onMainThread(region: string, a: [number, number], b: [number, number], prefs: MobilityPrefs, avoid?: Avoid): Promise<TripResult> {
  const [{ loadGraph }, { planTrip }] = await Promise.all([import("./routing"), import("./trip")]);
  return planTrip(await loadGraph(region), a, b, prefs, { avoid });
}

export function planTripAsync(region: string, a: [number, number], b: [number, number], prefs: MobilityPrefs, opts: { avoid?: Avoid; onPartial?: (r: TripResult) => void } = {}): Promise<TripResult> {
  const { avoid, onPartial } = opts;
  const w = getWorker();
  if (!w) return onMainThread(region, a, b, prefs, avoid);
  const id = ++seq;
  mark("am:trip-request");
  return new Promise<TripResult>((resolve, reject) => {
    pending.set(id, { resolve, reject, onPartial });
    w.postMessage({ id, region, a, b, prefs, avoid });
  }).catch((e: Error) => (e.message === "worker unavailable" ? onMainThread(region, a, b, prefs, avoid) : Promise.reject(e)));
}

/** Start the worker and fetch a region's graph before anyone asks for a trip. */
export function warmTrips(region: string): void {
  getWorker()?.postMessage({ warm: region });
}
