import type { DocumentInspection, InspectionProgress } from "../../shared/contracts";
import { inspectionBatchSize, maxWorkspaceDocuments } from "../../shared/limits";
import { hasSupportedDocumentSuffix } from "../../shared/document-types";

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
  const paths = new Set<string>();
  for (const file of Array.from(files)) {
    try {
      const path = getPath(file);
      if (typeof path === "string" && path) paths.add(path);
    } catch {
      // A web-created or invalid file must not discard other native files.
    }
  }
  return [...paths];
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
  options: BatchOptions = {},
  prepare: (paths: string[]) => string[] = paths => paths
): Promise<InspectionBatchResult<T>> {
  return inspectInBatches(prepare(await pick()), inspect, startBatch, options);
}

export type IntakePlan = { paths: string[]; unsupported: number; overCapacity: number };

export function planIntakePaths(paths: readonly string[], existingPaths: readonly string[], limit = maxWorkspaceDocuments): IntakePlan {
  const plan: IntakePlan = {paths: [], unsupported: 0, overCapacity: 0};
  const existing = new Set(existingPaths);
  let remaining = Math.max(0, limit - existing.size);
  for (const file of new Set(paths)) {
    if (!hasSupportedDocumentSuffix(file)) { plan.unsupported++; continue; }
    if (existing.has(file)) { plan.paths.push(file); continue; }
    if (remaining > 0) { plan.paths.push(file); remaining--; }
    else plan.overCapacity++;
  }
  return plan;
}

export function describeIntakeOutcome(result: InspectionBatchResult<Pick<DocumentInspection,"status">>, plan?: IntakePlan): string[] {
  const parts: string[] = [];
  if (result.stopped) parts.push("Stopped after the current group.");
  if (result.error) parts.push(`Inspection stopped: ${result.error}`);
  const missing = Math.max(0, result.requested - result.documents.length);
  if (missing) parts.push(`${missing} ${missing===1?"file was":"files were"} not returned.`);
  const failed = result.documents.filter(item=>item.status==="Error").length;
  if (failed) parts.push(`${failed} ${failed===1?"file needs":"files need"} attention.`);
  if (plan?.unsupported) parts.push(`${plan.unsupported} unsupported ${plan.unsupported===1?"file":"files"} skipped.`);
  if (plan?.overCapacity) parts.push(`${plan.overCapacity} ${plan.overCapacity===1?"file":"files"} skipped because the queue is full.`);
  return parts;
}
