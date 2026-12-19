import type { WorkspaceDocument } from "../../shared/contracts";

export function describePreviewCoverage(document: WorkspaceDocument, kind: "primary" | "ocr"): string {
  const text = kind === "ocr" ? document.ocr.textPreview : document.previewText;
  if (!text.trim()) return "";
  const pages = kind === "ocr" ? document.ocr.pagesProcessed : document.previewPages;
  const characters = kind === "ocr" ? document.ocr.extractedCharacters : document.extractedCharacters;
  const parts: string[] = [];
  if (pages > 0) {
    parts.push(document.pageCount !== null && document.pageCount >= pages
      ? `Text from ${pages} of ${document.pageCount} ${document.pageCount === 1 ? "page" : "pages"}.`
      : `Text from ${pages} ${pages === 1 ? "page" : "pages"}; total page count unavailable.`);
  }
  if (characters > text.length) parts.push("The displayed text is shortened.");
  if (document.ocr.status === "Partial" && (kind === "ocr" || document.parser.includes("tesseract"))) {
    parts.push("OCR did not finish every scheduled page.");
  }
  return parts.join(" ");
}
