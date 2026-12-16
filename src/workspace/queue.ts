import type { DocumentInspection, ReviewRecord, WorkspaceDocument } from "../../shared/contracts";
import { maxWorkspaceDocuments } from "../../shared/limits";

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
) {
  const previous = new Map(queue.map((document) => [document.path, document]));
  const incoming = new Map(inspected.map((document) => [document.path, document]));
  const staged = new Map<string, WorkspaceDocument>();
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const document of incoming.values()) {
    const existing = previous.get(document.path);
    if (existing) {
      updated++;
    } else if (queue.length + added >= maxWorkspaceDocuments) {
      skipped++;
      continue;
    } else {
      added++;
    }
    staged.set(document.path, stage(document, existing));
  }

  return {
    queue: [...staged.values(), ...queue.filter((document) => !staged.has(document.path))],
    selectedId: staged.values().next().value?.id ?? null,
    added,
    updated,
    skipped
  };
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
