import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { canOpenSourceExtension } from "../shared/document-types";

export const supportedDocumentExtensions = new Set(["PDF", "DOC", "DOCX", "XLS", "XLSX", "CSV", "PNG", "JPG", "JPEG", "TIF", "TIFF"]);

export function getExtension(filePath: string) {
  return path.extname(filePath).replace(".", "").toUpperCase() || "FILE";
}

export function isSupportedDocumentPath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 32767 && !value.includes("\0") &&
    path.isAbsolute(value) && supportedDocumentExtensions.has(getExtension(value));
}

export async function existingDocumentPath(value: unknown): Promise<string | null> {
  if (!isSupportedDocumentPath(value)) return null;
  try {
    return (await stat(value)).isFile() ? value : null;
  } catch {
    return null;
  }
}

export async function existingPreviewPath(value: unknown): Promise<string | null> {
  const file = await existingDocumentPath(value);
  if (!file || !canOpenSourceExtension(getExtension(file))) return null;
  try {
    const resolved = await realpath(file);
    return canOpenSourceExtension(getExtension(resolved)) && (await stat(resolved)).isFile() ? resolved : null;
  } catch {
    return null;
  }
}
