import type { ExportScope, InspectionReport, ReportContext, WorkspaceDocument } from "../../shared/contracts";
import { countFingerprint, summarizeQueue } from "./summary";
import { activeCorrections, hasFingerprint, projectFieldValues } from "../../shared/field-review";
import { lastReviewActivityAt } from "../../shared/review-activity";

export function escapeCsvValue(value: string | number | null) {
  let text = value === null ? "" : String(value);
  if (typeof value === "string" && /^[\s\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060\ufeff]*[=+\-@]|^[\t\r\n]/u.test(text.normalize("NFKC"))) {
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
    "Edited fields",
    "Retained review events",
    "Older review events omitted",
    "Last review activity"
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
    activeCorrections(item).length,
    item.review.activity?.length ?? 0,
    item.review.activityOmitted ?? 0,
    lastReviewActivityAt(item.review)
  ]);

  return `${[header, ...rows].map((row) => row.map(escapeCsvValue).join(",")).join("\n")}\n`;
}

export function buildInspectionReport(
  queue: readonly WorkspaceDocument[],
  fingerprintCounts: ReadonlyMap<string, number>,
  activeFilter: string,
  context?: ReportContext
): InspectionReport {
  return {
    generatedAt: new Date().toISOString(),
    ...(context ? { context } : {}),
    summary: { ...summarizeQueue(queue, fingerprintCounts), activeFilter: activeFilter.trim() || null },
    documents: queue.map((item) => {
      const duplicateCount = countFingerprint(item, fingerprintCounts);
      return { ...item, duplicate: duplicateCount > 1, duplicateCount, fieldValues: projectFieldValues(item) };
    })
  };
}

export function approvedFieldDocuments(queue: readonly WorkspaceDocument[]) {
  return queue.filter((document) =>
    document.review.status === "Approved" && !document.review.requiresReinspection && document.status === "Parsed locally" && hasFingerprint(document) &&
    Boolean(document.extraction.template) && document.extraction.fields.length > 0 &&
    activeCorrections(document).length === (document.review.corrections?.length ?? 0)
  );
}

export function buildApprovedFieldsCsv(queue: readonly WorkspaceDocument[]) {
  const header = ["Document", "SHA-256", "Template", "Field key", "Field label", "Value", "Value source", "Format check", "Approved at", "Source field status", "Source format check"];
  const rows = approvedFieldDocuments(queue).flatMap((document) =>
    projectFieldValues(document).map((field) => [
      document.name, document.sha256, document.extraction.template, field.fieldKey, field.label,
      field.value, field.valueSource, field.valueValidation, document.review.reviewedAt, field.sourceStatus, field.sourceValidation
    ])
  );
  return `${[header, ...rows].map((row) => row.map(escapeCsvValue).join(",")).join("\n")}\n`;
}

export function documentsForExport(queue: readonly WorkspaceDocument[], shown: readonly WorkspaceDocument[], scope: ExportScope, selectedId: string | null = null) {
  if (scope === "selected") return shown.filter(document=>document.id === selectedId);
  return scope === "shown" ? shown : queue;
}

export function reportContext(
  scope: ExportScope, totalQueueDocuments: number,
  view: Omit<NonNullable<ReportContext["appliedView"]>, "search"> & { search: string },
  selectedId: string | null = null
): ReportContext {
  return {
    scope, totalQueueDocuments, duplicateCountsScope: "queue",
    ...(scope==="selected" && selectedId ? {selectedDocumentId:selectedId} : {}),
    appliedView: scope === "shown" ? { ...view, search: view.search.trim() || null } : null
  };
}
