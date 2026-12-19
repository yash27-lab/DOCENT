import { useEffect, useRef, useState } from "react";
import type { DocentBridge, DocumentInspection, InspectionProgress } from "../../shared/contracts";
import { inspectInBatches, inspectPickedPaths, offsetProgress, type InspectionBatchResult } from "./intake";

type InspectionBridge = Pick<DocentBridge, "pickDocumentPaths" | "inspectDocuments" | "onInspectionProgress">;

export function useInspection(bridge?: InspectionBridge) {
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopRequested = useRef(false);
  const [progress, setProgress] = useState<InspectionProgress | null>(null);
  const inFlight = useRef(false);
  const batch = useRef<{ offset: number; total: number } | null>(null);

  useEffect(() => bridge?.onInspectionProgress((update) => {
    if (!inFlight.current || update.stage === "Completed") return;
    const position = batch.current;
    setProgress(position ? offsetProgress(update, position.offset, position.total) : update);
  }), [bridge]);

  async function run(task: (api: InspectionBridge) => Promise<InspectionBatchResult<DocumentInspection>>) {
    if (!bridge || inFlight.current) return null;
    inFlight.current = true;
    stopRequested.current = false;
    setStopping(false);
    setBusy(true);
    setProgress(null);
    try {
      return await task(bridge);
    } finally {
      batch.current = null;
      inFlight.current = false;
      setBusy(false);
      setStopping(false);
    }
  }

  const startBatch = (offset: number, total: number) => { batch.current = { offset, total }; };

  const options = { batchSize: 4, shouldStop: () => stopRequested.current };
  return {
    busy,
    stopping,
    stop: () => { if (inFlight.current) { stopRequested.current = true; setStopping(true); } },
    progress,
    pick: (prepare?: (paths: string[]) => string[]) => run((api) => inspectPickedPaths(api.pickDocumentPaths, api.inspectDocuments, startBatch, options, prepare)),
    inspect: (paths: readonly string[]) => run((api) =>
      inspectInBatches(paths, api.inspectDocuments, startBatch, options)
    )
  };
}
