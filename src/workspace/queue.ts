import type { DocumentInspection, ReviewRecord, WorkspaceDocument } from "../../shared/contracts";

function stage(document: DocumentInspection, previous?: WorkspaceDocument): WorkspaceDocument {
  const unchanged = document.status !== "Error" && Boolean(document.sha256) && previous?.sha256 === document.sha256;
  const review: ReviewRecord =
    previous && unchanged
      ? previous.review
      : {
          status: previous && previous.review.status !== "Pending" ? "Needs review" : "Pending",
          notes: previous?.review.notes ?? "",
          reviewedAt: null
        };
  return { ...document, id: document.path, review };
}

export function mergeInspectedDocuments(
  queue: readonly WorkspaceDocument[],
  inspected: readonly DocumentInspection[]
): WorkspaceDocument[] {
  const previous = new Map(queue.map((document) => [document.path, document]));
  const incoming = new Map(inspected.map((document) => [document.path, document]));
  return [
    ...Array.from(incoming.values(), (document) => stage(document, previous.get(document.path))),
    ...queue.filter((document) => !incoming.has(document.path))
  ];
}

export function applyReinspection(
  queue: readonly WorkspaceDocument[],
  inspected: readonly DocumentInspection[]
): WorkspaceDocument[] {
  const refreshed = new Map(inspected.map((document) => [document.path, document]));
  return queue.map((document) => {
    const result = refreshed.get(document.path);
    return result ? stage(result, document) : document;
  });
}
