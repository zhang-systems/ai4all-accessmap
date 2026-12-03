/**
 * On-device cache of OpenStreetMap tiles (IndexedDB), so a place explored once loads at
 * once next time and the shared Overpass service is asked less often. Entries expire after
 * MAX_AGE_MS. Every failure (private mode, quota, old browser) degrades to "not cached".
 */

import type { Parsed } from "./osm-live";

const DB = "accessmap";
const STORE = "osm-tiles-v1";
export const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (!dbPromise)
    dbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null);
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  return dbPromise;
}

export async function getTile(id: string, now = Date.now()): Promise<Parsed | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE, "readonly").objectStore(STORE).get(id);
      req.onsuccess = () => {
        const v = req.result as { at: number; data: Parsed } | undefined;
        resolve(v && now - v.at < MAX_AGE_MS ? v.data : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putTile(id: string, data: Parsed, now = Date.now()): Promise<void> {
  const d = await db();
  if (!d) return;
  try {
    d.transaction(STORE, "readwrite").objectStore(STORE).put({ at: now, data }, id);
  } catch {
    // quota or private mode: not cached
  }
}
