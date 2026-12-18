import type { DocumentInspection, ReviewRecord, SourceProblem, WorkspaceDocument } from "../../shared/contracts";
import { maxWorkspaceDocuments } from "../../shared/limits";
import { activeCorrections, hasFingerprint } from "../../shared/field-review";

function reviewSignature(document: DocumentInspection) {
  const fields = document.extraction.fields
    .map(({ key, label, value, status, validation }) => [key, label, value, status, validation])
    .sort((left, right) => left[0].localeCompare(right[0]));
  return JSON.stringify([
    document.status, document.previewText, document.ocr.textPreview,
    document.analysis.documentClass, document.analysis.sensitivity,
    document.pii.riskLevel, document.pii.totalMatches, document.pii.findings,
    document.extraction.template, fields
  ]);
}

function reviewAfterRefresh(document: WorkspaceDocument, previous: WorkspaceDocument): ReviewRecord {
  const sameSource = document.status !== "Error" && hasFingerprint(document) && previous.sha256 === document.sha256;
  const corrections = sameSource ? activeCorrections(document) : [];
  const sameResults = sameSource && reviewSignature(document) === reviewSignature(previous) &&
    corrections.length === (previous.review.corrections?.length ?? 0);

  if (sameResults) {
    if (previous.review.requiresReinspection) {
      const { requiresReinspection: _required, recheckReason: _reason, ...review } = previous.review;
      return review;
    }
    return previous.review;
  }

  const status = previous.review.status === "Pending" && corrections.length === 0 ? "Pending" : "Needs review";
  return {
    status,
    notes: previous.review.notes,
    reviewedAt: null,
    ...(previous.review.corrections ? { corrections } : {}),
    ...(status === "Needs review" ? {
      recheckReason: document.status === "Error" || !hasFingerprint(document)
        ? "Inspection failed"
        : sameSource ? "Extraction changed" : "File changed"
    } : {})
  };
}

function stage(document: DocumentInspection, previous?: WorkspaceDocument): WorkspaceDocument {
  const staged: WorkspaceDocument = {
    ...document,
    id: document.path,
    review: previous?.review ?? { status: "Pending", notes: "", reviewedAt: null }
  };
  return previous ? { ...staged, review: reviewAfterRefresh(staged, previous) } : staged;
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

export function markUnverifiedSources(queue: readonly WorkspaceDocument[], problems: readonly SourceProblem[]): WorkspaceDocument[] {
  const paths = new Set(problems.map(item => item.path));
  return queue.map(document => paths.has(document.path) ? {
    ...document, review: { ...document.review, status: "Needs review", reviewedAt: null,
      recheckReason: "Source check failed", requiresReinspection: true }
  } : document);
}
