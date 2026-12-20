import type { ReviewStatus, WorkspaceDocument } from "../../shared/contracts";
import { maxReviewNotesLength } from "../../shared/limits";
import { truncateText } from "../../shared/text";
import { hasFingerprint } from "../../shared/field-review";
import { activityFingerprint, appendReviewActivity } from "../../shared/review-activity";

export function canApprove(document: WorkspaceDocument): boolean {
  return document.status !== "Error" && hasFingerprint(document) && !document.review.requiresReinspection;
}

export function changeReviewStatus(document: WorkspaceDocument, status: ReviewStatus, decidedAt: string): WorkspaceDocument {
  if (!Number.isFinite(Date.parse(decidedAt)) || document.review.requiresReinspection || document.review.status === status || (status === "Approved" && !canApprove(document))) return document;
  const { recheckReason: _reason, ...previous } = document.review;
  const review = appendReviewActivity({ ...previous, status, reviewedAt: status === "Pending" ? null : decidedAt }, {
    kind: "decision", at: decidedAt, sourceSha256: activityFingerprint(document.sha256), from: document.review.status, to: status
  });
  return { ...document, review };
}

export function changeReviewNotes(document: WorkspaceDocument, notes: string): WorkspaceDocument {
  const boundedNotes = truncateText(notes, maxReviewNotesLength);
  if (document.review.notes === boundedNotes) return document;
  return { ...document, review: { ...document.review, notes: boundedNotes } };
}

export function updateDocument(
  documents: WorkspaceDocument[],
  id: string,
  update: (document: WorkspaceDocument) => WorkspaceDocument
): WorkspaceDocument[] {
  const index = documents.findIndex((document) => document.id === id);
  if (index < 0) return documents;
  const next = update(documents[index]);
  if (next === documents[index]) return documents;
  return documents.map((document, position) => position === index ? next : document);
}
