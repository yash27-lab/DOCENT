import path from "node:path";

export const supportedDocumentExtensions = new Set(["PDF", "DOC", "DOCX", "XLS", "XLSX", "CSV", "PNG", "JPG", "JPEG", "TIF", "TIFF"]);

export function getExtension(filePath: string) {
  return path.extname(filePath).replace(".", "").toUpperCase() || "FILE";
}

export function isSupportedDocumentPath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 32767 && !value.includes("\0") &&
    path.isAbsolute(value) && supportedDocumentExtensions.has(getExtension(value));
}
