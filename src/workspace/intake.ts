import type { DocumentInspection, InspectionProgress } from "../../shared/contracts";
import { inspectionBatchSize } from "../../shared/limits";

export interface InspectionBatchResult<T> {
  documents: T[];
  requested: number;
  error: string | null;
  stopped: boolean;
}

type BatchOptions = { shouldStop?: () => boolean; batchSize?: number };

export async function inspectInBatches<T>(
  paths: readonly string[],
  inspect: (paths: string[]) => Promise<T[]>,
  startBatch?: (offset: number, total: number) => void,
  options: BatchOptions = {}
): Promise<InspectionBatchResult<T>> {
  const unique = [...new Set(paths)];
  const documents: T[] = [];
  let error: string | null = null;
  let stopped = false;
  const requestedSize = options.batchSize ?? inspectionBatchSize;
  const size = Number.isSafeInteger(requestedSize) ? Math.max(1, Math.min(inspectionBatchSize, requestedSize)) : inspectionBatchSize;
  for (let offset = 0; offset < unique.length; offset += size) {
    if (options.shouldStop?.()) { stopped = true; break; }
    startBatch?.(offset, unique.length);
    try {
      documents.push(...(await inspect(unique.slice(offset, offset + size))));
    } catch (failure) {
      error = failure instanceof Error && failure.message ? failure.message : "Inspection could not continue.";
      break;
    }
  }
  return { documents, requested: unique.length, error, stopped };
}

export function extractDroppedPaths<T>(files: ArrayLike<T>, getPath: (file: T) => string): string[] {
  // Electron resolves native File objects in preload. Web-created files have no path.
  return [...new Set(Array.from(files, getPath).filter(Boolean))];
}

export function offsetProgress(progress: InspectionProgress, offset: number, total: number): InspectionProgress {
  return { ...progress, currentFileIndex: offset + progress.currentFileIndex, totalFiles: total };
}

export function describeReinspection(requested: number, results: readonly Pick<DocumentInspection, "status">[]): string {
  const failed = results.filter((result) => result.status === "Error").length;
  const missing = Math.max(0, requested - results.length);
  const parts = [results.length ? `Inspected ${results.length} ${results.length === 1 ? "file" : "files"} again.` : "No inspection results returned."];
  if (failed > 0) parts.push(`${failed} ${failed === 1 ? "file needs" : "files need"} attention.`);
  if (missing > 0) parts.push(`${missing} ${missing === 1 ? "file was" : "files were"} not returned.`);
  return parts.join(" ");
}

export async function inspectPickedPaths<T>(
  pick: () => Promise<string[]>,
  inspect: (paths: string[]) => Promise<T[]>,
  startBatch?: (offset: number, total: number) => void,
  options: BatchOptions = {}
): Promise<InspectionBatchResult<T>> {
  return inspectInBatches(await pick(), inspect, startBatch, options);
}
