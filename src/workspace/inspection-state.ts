import type { WorkspaceDocument } from "../../shared/contracts";
import { hasFingerprint } from "../../shared/field-review";
import { canOpenSourceExtension } from "../../shared/document-types";

export function inspectionWarnings(document: WorkspaceDocument): string[] {
  const warnings: string[] = [];
  if (document.status === "Error") warnings.push("Inspection failed");
  if (document.review.requiresReinspection) warnings.push("Source needs inspection");
  if (document.ocr.status === "Partial") warnings.push("Partial OCR");
  if (document.ocr.status === "Failed" && document.status !== "Error") warnings.push("OCR failed");
  if (document.status === "Metadata only" && canOpenSourceExtension(document.extension)) warnings.push("Metadata only");
  if (!hasFingerprint(document) && document.status !== "Error") warnings.push("Fingerprint unavailable");
  return warnings;
}

export function hasInspectionIssue(document: WorkspaceDocument): boolean {
  return inspectionWarnings(document).length > 0;
}
