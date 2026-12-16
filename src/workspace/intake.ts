import type { InspectionProgress } from "../../shared/contracts";
import { inspectionBatchSize } from "../../shared/limits";

export async function inspectInBatches<T>(
  paths: readonly string[],
  inspect: (paths: string[]) => Promise<T[]>,
  startBatch?: (offset: number, total: number) => void
): Promise<T[]> {
  const unique = [...new Set(paths)];
  const results: T[] = [];
  for (let offset = 0; offset < unique.length; offset += inspectionBatchSize) {
    startBatch?.(offset, unique.length);
    results.push(...(await inspect(unique.slice(offset, offset + inspectionBatchSize))));
  }
  return results;
}

export function extractDroppedPaths<T>(files: ArrayLike<T>, getPath: (file: T) => string): string[] {
  // Electron resolves native File objects in preload. Web-created files have no path.
  return [...new Set(Array.from(files, getPath).filter(Boolean))];
}

export function offsetProgress(progress: InspectionProgress, offset: number, total: number): InspectionProgress {
  return { ...progress, currentFileIndex: offset + progress.currentFileIndex, totalFiles: total };
}
