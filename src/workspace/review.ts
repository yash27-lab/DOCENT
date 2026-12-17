import type { ReviewStatus, WorkspaceDocument } from "../../shared/contracts";
import { maxReviewNotesLength } from "../../shared/limits";

export function canApprove(document: WorkspaceDocument): boolean {
  return document.status !== "Error" && /^[a-f0-9]{64}$/i.test(document.sha256);
}

export function changeReviewStatus(document: WorkspaceDocument, status: ReviewStatus, decidedAt: string): WorkspaceDocument {
  if (document.review.status === status || (status === "Approved" && !canApprove(document))) return document;
  const review = { ...document.review, status, reviewedAt: status === "Pending" ? null : decidedAt };
  return { ...document, review };
}

export function changeReviewNotes(document: WorkspaceDocument, notes: string): WorkspaceDocument {
  const boundedNotes = notes.slice(0, maxReviewNotesLength);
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
