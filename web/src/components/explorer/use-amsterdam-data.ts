"use client";

import { useCallback, useEffect, useState } from "react";

import { decodeSegments, loadJson, type SegmentStore, type SegmentsFile, type StopsFile } from "@/lib/data";

export type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; store: SegmentStore; stops: StopsFile };

export function useAmsterdamData(): { state: LoadState; retry: () => void } {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadJson<SegmentsFile>("/data/amsterdam/segments.json"),
      loadJson<StopsFile>("/data/amsterdam/stops.json"),
    ])
      .then(([segments, stops]) => {
        if (!cancelled) setState({ kind: "ready", store: decodeSegments(segments), stops });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((a) => a + 1);
  }, []);

  return { state, retry };
}
