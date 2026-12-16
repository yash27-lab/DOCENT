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
