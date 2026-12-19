import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { atomicWriteFile } from "./atomic-write";
import { maxWorkspaceDocuments } from "../shared/limits";
import { isSupportedDocumentPath } from "./document-paths";

const comparable = (value: string) => {
  const normalized = path.resolve(value);
  return process.platform === "win32" || process.platform === "darwin" ? normalized.toLowerCase() : normalized;
};

async function location(file: string) {
  try { return { resolved: comparable(await realpath(file)), info: await stat(file, {bigint: true}) }; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {resolved: comparable(file), info: null};
  }
}

export async function writeExportSafely(target: string, contents: string, protectedPaths: readonly string[]) {
  const destination = await location(target);
  if (destination.info && !destination.info.isFile()) throw new Error("Choose a regular export file.");
  for (const source of protectedPaths) {
    if (comparable(source) === comparable(target)) throw new Error("Choose an export path different from the original files and workspace.");
    const original = await location(source);
    if (original.resolved === destination.resolved ||
      (original.info && destination.info && original.info.dev === destination.info.dev && original.info.ino === destination.info.ino)) {
      throw new Error("Choose an export path different from the original files and workspace.");
    }
  }
  await atomicWriteFile(target, contents);
}

export function protectedExportPaths(workspace: string, reportPaths: readonly string[], sourcePaths: unknown): string[] | null {
  if (!Array.isArray(sourcePaths) || sourcePaths.length > maxWorkspaceDocuments || !sourcePaths.every(isSupportedDocumentPath)) {
    return null;
  }
  return [...new Set([workspace, ...reportPaths, ...sourcePaths])];
}
