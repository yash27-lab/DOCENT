import type { WorkspaceDocument } from "../../shared/contracts";
import { activeCorrections, fieldWarningCount, missingFieldCount } from "../../shared/field-review";
import { hasInspectionIssue } from "./inspection-state";

export function countFingerprints(queue: readonly WorkspaceDocument[]) {
  const counts = new Map<string, number>();
  for (const { sha256 } of queue) {
    if (sha256) counts.set(sha256, (counts.get(sha256) ?? 0) + 1);
  }
  return counts;
}

export function countFingerprint(document: WorkspaceDocument, counts: ReadonlyMap<string, number>) {
  return document.sha256 ? counts.get(document.sha256) ?? 1 : 0;
}

export function summarizeQueue(queue: readonly WorkspaceDocument[], fingerprints: ReadonlyMap<string, number>) {
  const summary = {
    documentsSelected: queue.length, parsedLocally: 0, ocrCompleted: 0, ocrPartial: 0, classified: 0, metadataOnly: 0,
    issues: 0, inspectionIssues: 0, restricted: 0, duplicates: 0, totalPages: 0, pendingReview: 0, approved: 0,
    needsReview: 0, rejected: 0, documentsWithPii: 0, highPiiRisk: 0, documentsWithEdits: 0, correctedFields: 0,
    documentsWithHistory: 0, retainedReviewEvents: 0, omittedReviewEvents: 0, documentsWithFormatWarnings: 0, formatWarnings: 0, documentsWithMissingFields: 0, missingFields: 0
  };
  for (const document of queue) {
    const { status, analysis, ocr, review, pii } = document;
    if (status === "Parsed locally") summary.parsedLocally++;
    if (status === "Error") summary.issues++;
    if (hasInspectionIssue(document)) summary.inspectionIssues++;
    if (status === "Metadata only") summary.metadataOnly++;
    if (ocr.status === "Completed") summary.ocrCompleted++;
    if (ocr.status === "Partial") summary.ocrPartial++;
    if (analysis.confidence >= 60) summary.classified++;
    if (analysis.sensitivity === "Restricted") summary.restricted++;
    if (countFingerprint(document, fingerprints) > 1) summary.duplicates++;
    summary.totalPages += document.pageCount ?? 0;
    if (review.status === "Pending") summary.pendingReview++;
    if (review.status === "Approved") summary.approved++;
    if (review.status === "Needs review") summary.needsReview++;
    if (review.status === "Rejected") summary.rejected++;
    if (pii.totalMatches > 0) summary.documentsWithPii++;
    if (pii.riskLevel === "High") summary.highPiiRisk++;
    const edits = activeCorrections(document).length;
    if (edits > 0) summary.documentsWithEdits++;
    summary.correctedFields += edits;
    const warnings = fieldWarningCount(document);
    if (warnings) summary.documentsWithFormatWarnings++;
    summary.formatWarnings += warnings;
    const missing = missingFieldCount(document);
    if (missing) summary.documentsWithMissingFields++;
    summary.missingFields += missing;
    const events = review.activity?.length ?? 0;
    if (events) summary.documentsWithHistory++;
    summary.retainedReviewEvents += events;
    summary.omittedReviewEvents = Math.min(Number.MAX_SAFE_INTEGER, summary.omittedReviewEvents + (review.activityOmitted ?? 0));
  }
  return summary;
}
