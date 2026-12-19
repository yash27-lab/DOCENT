export const supportedDocumentExtensions = new Set(["PDF", "DOC", "DOCX", "XLS", "XLSX", "CSV", "PNG", "JPG", "JPEG", "TIF", "TIFF"]);

export function hasSupportedDocumentSuffix(filePath: string): boolean {
  const name = filePath.split(/[\\/]/).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && supportedDocumentExtensions.has(name.slice(dot + 1).toUpperCase());
}

const sourceExtensions = new Set(["PDF", "PNG", "JPG", "JPEG"]);

export function canOpenSourceExtension(extension: string): boolean {
  return sourceExtensions.has(extension);
}
