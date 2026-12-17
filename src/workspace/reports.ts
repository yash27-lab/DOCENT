import type { InspectionReport, WorkspaceDocument } from "../../shared/contracts";
import { countFingerprint, summarizeQueue } from "./summary";
import { activeCorrections, projectFieldValues } from "../../shared/field-review";

export function escapeCsvValue(value: string | number | null) {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^[\u0000-\u0020\u00a0\ufeff]*[=+\-@]|^[\t\r\n]/u.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildQueueCsv(queue: readonly WorkspaceDocument[], fingerprintCounts: ReadonlyMap<string, number>) {
  const header = [
    "Name",
    "Extension",
    "Size (bytes)",
    "Pages",
    "Inspection status",
    "Document class",
    "Sensitivity",
    "Classification confidence",
    "PII risk",
    "PII matches",
    "Extraction template",
    "Review status",
    "Reviewed at",
    "OCR status",
    "Duplicate",
    "SHA-256",
    "Path",
    "Edited fields"
  ];

  const rows = queue.map((item) => [
    item.name,
    item.extension,
    item.fileSizeBytes,
    item.pageCount ?? "",
    item.status,
    item.analysis.documentClass,
    item.analysis.sensitivity,
    item.analysis.confidence,
    item.pii.riskLevel,
    item.pii.totalMatches,
    item.extraction.template ?? "",
    item.review.status,
    item.review.reviewedAt ?? "",
    item.ocr.status,
    (countFingerprint(item, fingerprintCounts)) > 1 ? "Yes" : "No",
    item.sha256,
    item.path,
    activeCorrections(item).length
  ]);

  return `${[header, ...rows].map((row) => row.map(escapeCsvValue).join(",")).join("\n")}\n`;
}

export function buildInspectionReport(
  queue: readonly WorkspaceDocument[],
  fingerprintCounts: ReadonlyMap<string, number>,
  activeFilter: string
): InspectionReport {
  return {
    generatedAt: new Date().toISOString(),
    summary: { ...summarizeQueue(queue, fingerprintCounts), activeFilter: activeFilter.trim() || null },
    documents: queue.map((item) => {
      const duplicateCount = countFingerprint(item, fingerprintCounts);
      return { ...item, duplicate: duplicateCount > 1, duplicateCount, fieldValues: projectFieldValues(item) };
    })
  };
}
