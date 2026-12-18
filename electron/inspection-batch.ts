import path from "node:path";
import type { DocumentInspection, InspectionProgress } from "../shared/contracts";

export async function runInspectionBatch(
  paths: readonly string[],
  inspect: (filePath: string, index: number, total: number) => Promise<DocumentInspection>,
  failure: (filePath: string, note: string) => DocumentInspection,
  progress: (update: InspectionProgress) => void
): Promise<DocumentInspection[]> {
  const results: DocumentInspection[] = [];
  for (const [index, filePath] of paths.entries()) {
    progress({
      stage: "Inspecting file", currentFileIndex: index + 1, totalFiles: paths.length,
      fileName: path.basename(filePath), detail: "Inspecting file on this device.", ocrPage: null, ocrPageLimit: null
    });
    try {
      results.push(await inspect(filePath, index + 1, paths.length));
    } catch (error) {
      results.push(failure(filePath, `Inspection failed: ${error instanceof Error ? error.message : "Unknown error"}`));
    }
  }
  if (paths.length) {
    const failures = results.filter((file) => file.status === "Error").length;
    progress({
      stage: "Completed", currentFileIndex: paths.length, totalFiles: paths.length,
      fileName: path.basename(paths[paths.length - 1]), detail: `Inspected ${paths.length} files. ${failures} need attention.`,
      ocrPage: null, ocrPageLimit: null
    });
  }
  return results;
}

export function inspectionProgressSink(target: { isDestroyed: () => boolean; send: (channel: string, update: InspectionProgress) => void }) {
  return (update: InspectionProgress) => {
    if (!target.isDestroyed()) target.send("inspection:progress", update);
  };
}
